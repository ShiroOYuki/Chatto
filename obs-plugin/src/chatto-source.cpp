// SPDX-License-Identifier: GPL-3.0-or-later
//
// The "Chatto Chat" source: a private obs-browser source that shows Chatto's
// embed page, or a bundled waiting page while Chatto is not running. The
// chat itself is drawn by Chatto's page; this plugin only points the browser
// at the right place.
#include "chatto-source.hpp"

#include "chatto-client.hpp"
#include "chatto-logic.hpp"
#include "chatto-watcher.hpp"

#include <obs-module.h>
#include <plugin-support.h>

#include <mutex>
#include <optional>
#include <string>

namespace chatto {
namespace {

constexpr const char *kSourceId = "chatto_chat";
constexpr int kDefaultWidth = 420;
constexpr int kDefaultHeight = 600;
/** obs-browser's own default, so the page's transparent background shows through. */
constexpr const char *kTransparentCss = "body { background-color: rgba(0, 0, 0, 0); margin: 0px auto; overflow: hidden; }";

struct ChattoSource {
	obs_source_t *self = nullptr;
	obs_source_t *browser = nullptr;

	std::mutex mutex;
	std::string theme;
	/** Follow the port in Chatto's server.json (#48), or use `manual_port`. */
	bool auto_port = true;
	int manual_port = kDefaultPort;
	/** The port in use now, watched by the Watcher. */
	int port = kDefaultPort;
	int width = kDefaultWidth;
	int height = kDefaultHeight;
	WaitingMode waiting = WaitingMode::Auto;
	/** What the browser shows now; empty before the first load. */
	std::optional<View> view;
};

std::string waiting_page()
{
	char *path = obs_module_file("waiting.html");
	std::string result = path ? path : "";
	bfree(path);
	return result;
}

/** Settings for the inner browser source. Caller holds the mutex. */
obs_data_t *browser_settings(const ChattoSource &source, View view)
{
	obs_data_t *settings = obs_data_create();
	obs_data_set_bool(settings, "is_local_file", view == View::Waiting);
	if (view == View::Chat)
		obs_data_set_string(settings, "url", embed_url(source.port, source.theme).c_str());
	else if (view == View::Waiting)
		obs_data_set_string(settings, "local_file", waiting_page().c_str());
	else
		obs_data_set_string(settings, "url", "about:blank");
	obs_data_set_int(settings, "width", source.width);
	obs_data_set_int(settings, "height", source.height);
	// The chat page (and the blank one) are transparent; the waiting page paints its own background,
	// which obs-browser's default CSS (a transparent body) would otherwise cover up.
	obs_data_set_string(settings, "css", view == View::Waiting ? "" : kTransparentCss);
	obs_data_set_bool(settings, "reroute_audio", false);
	obs_data_set_bool(settings, "shutdown", false);
	obs_data_set_bool(settings, "restart_when_active", false);
	// The page needs no access to OBS.
	obs_data_set_int(settings, "webpage_control_level", 0);
	return settings;
}

/** Points the browser at the chat, the waiting page or nothing. Caller holds the mutex. */
void show(ChattoSource &source, View view, bool force)
{
	if (!source.browser || (!force && source.view == view))
		return;
	source.view = view;
	obs_data_t *settings = browser_settings(source, view);
	obs_source_update(source.browser, settings);
	obs_data_release(settings);
}

View current_view(const ChattoSource &source)
{
	return choose_view(Watcher::instance().connected(source.port), source.waiting,
			   Watcher::instance().outputs().any());
}

int current_port(const ChattoSource &source)
{
	return resolve_port(source.auto_port, source.manual_port, Watcher::instance().server_info().port,
			    kDefaultPort);
}

/** Moves the source to another port, keeping the Watcher's counts right. Caller holds the mutex. */
bool move_to(ChattoSource &source, int port)
{
	if (port == source.port)
		return false;
	Watcher::instance().watch(port);
	Watcher::instance().unwatch(source.port);
	source.port = port;
	return true;
}

void read_settings(ChattoSource &source, obs_data_t *settings)
{
	source.theme = obs_data_get_string(settings, "theme");
	source.auto_port = automatic_port(obs_data_has_user_value(settings, "auto_port"),
					  obs_data_get_bool(settings, "auto_port"),
					  obs_data_has_user_value(settings, "port"));
	source.manual_port = static_cast<int>(obs_data_get_int(settings, "port"));
	source.width = static_cast<int>(obs_data_get_int(settings, "width"));
	source.height = static_cast<int>(obs_data_get_int(settings, "height"));
	source.waiting = parse_waiting_mode(obs_data_get_string(settings, "waiting"));
}

// ---------- properties ----------

/** Fills the theme list from Chatto; returns whether Chatto answered. */
bool fill_themes(obs_property_t *list, const std::string &current, int port)
{
	obs_property_list_clear(list);
	obs_property_list_add_string(list, obs_module_text("Theme.Follow"), "");
	const auto themes = fetch_themes(port);
	bool has_current = current.empty();
	if (themes) {
		for (const auto &theme : *themes) {
			obs_property_list_add_string(list, theme.name.c_str(), theme.id.c_str());
			has_current = has_current || theme.id == current;
		}
	}
	// Keep a theme Chatto no longer lists (or cannot list now) selectable, so opening the dialog does not change it.
	if (!has_current)
		obs_property_list_add_string(list, current.c_str(), current.c_str());
	return themes.has_value();
}

/**
 * The status line, and which control buttons work: they need a Chatto with the control API
 * (#43) that wrote its token, on the port this source uses.
 */
void describe_status(obs_properties_t *props, int port)
{
	const std::optional<int> api = ping(port);
	const ServerInfo info = read_server_info().value_or(ServerInfo{});
	const bool controllable = api && *api >= kControlApi && info.port == port && !info.token.empty();
	obs_property_t *status = obs_properties_get(props, "status");
	const char *text = !api ? "Status.Waiting" : controllable ? "Status.Connected" : "Status.Outdated";
	obs_property_set_description(status, obs_module_text(text));
	obs_property_text_set_info_type(status, api && controllable ? OBS_TEXT_INFO_NORMAL : OBS_TEXT_INFO_WARNING);
	obs_property_set_enabled(obs_properties_get(props, "test"), controllable);
	obs_property_set_enabled(obs_properties_get(props, "edit_theme"), controllable);
	// Test messages show on stream too while OBS is live (#45): say so rather than block it.
	obs_property_set_visible(obs_properties_get(props, "test_live"), controllable && Watcher::instance().outputs().any());
}

struct Snapshot {
	std::string theme;
	int port;
};

Snapshot snapshot(void *data)
{
	auto *source = static_cast<ChattoSource *>(data);
	std::lock_guard lock(source->mutex);
	return {source->theme, source->port};
}

bool refresh_clicked(obs_properties_t *props, obs_property_t *, void *data)
{
	const Snapshot now = snapshot(data);
	fill_themes(obs_properties_get(props, "theme"), now.theme, now.port);
	describe_status(props, now.port);
	return true;
}

bool test_clicked(obs_properties_t *, obs_property_t *, void *)
{
	Watcher::instance().send("test-messages");
	return false;
}

bool edit_theme_clicked(obs_properties_t *, obs_property_t *, void *data)
{
	Watcher::instance().send("open-theme", "{\"themeId\":" + json_string(snapshot(data).theme) + "}");
	return false;
}

/** The port field only matters while the automatic port is off. */
bool auto_port_modified(obs_properties_t *props, obs_property_t *, obs_data_t *settings)
{
	obs_property_set_visible(obs_properties_get(props, "port"), !obs_data_get_bool(settings, "auto_port"));
	return true;
}

obs_properties_t *get_properties(void *data)
{
	Snapshot now{"", kDefaultPort};
	if (data)
		now = snapshot(data);

	obs_properties_t *props = obs_properties_create();
	obs_properties_add_text(props, "status", "", OBS_TEXT_INFO);
	obs_property_t *live = obs_properties_add_text(props, "test_live", obs_module_text("Test.Live"), OBS_TEXT_INFO);
	obs_property_text_set_info_type(live, OBS_TEXT_INFO_WARNING);
	obs_property_t *list = obs_properties_add_list(props, "theme", obs_module_text("Theme"), OBS_COMBO_TYPE_LIST,
						      OBS_COMBO_FORMAT_STRING);
	fill_themes(list, now.theme, now.port);
	obs_properties_add_button(props, "refresh", obs_module_text("Theme.Refresh"), refresh_clicked);
	obs_property_t *edit = obs_properties_add_button(props, "edit_theme", obs_module_text("EditTheme"), edit_theme_clicked);
	obs_property_set_long_description(edit, obs_module_text("EditTheme.Hint"));
	obs_property_t *test = obs_properties_add_button(props, "test", obs_module_text("Test"), test_clicked);
	obs_property_set_long_description(test, obs_module_text("Test.Hint"));
	obs_properties_add_int(props, "width", obs_module_text("Width"), 100, 3840, 1);
	obs_properties_add_int(props, "height", obs_module_text("Height"), 100, 3840, 1);
	obs_property_t *waiting = obs_properties_add_list(props, "waiting", obs_module_text("Waiting"),
							  OBS_COMBO_TYPE_LIST, OBS_COMBO_FORMAT_STRING);
	obs_property_list_add_string(waiting, obs_module_text("Waiting.Auto"), "auto");
	obs_property_list_add_string(waiting, obs_module_text("Waiting.Always"), "always");
	obs_property_list_add_string(waiting, obs_module_text("Waiting.Never"), "never");
	obs_property_set_long_description(waiting, obs_module_text("Waiting.Hint"));
	obs_property_t *auto_port = obs_properties_add_bool(props, "auto_port", obs_module_text("AutoPort"));
	obs_property_set_long_description(auto_port, obs_module_text("AutoPort.Hint"));
	obs_property_set_modified_callback(auto_port, auto_port_modified);
	obs_property_t *port_field = obs_properties_add_int(props, "port", obs_module_text("Port"), 1024, 65535, 1);
	obs_property_set_long_description(port_field, obs_module_text("Port.Hint"));
	describe_status(props, now.port);
	return props;
}

// ---------- lifecycle ----------

const char *get_name(void *)
{
	return obs_module_text("ChattoChat");
}

void get_defaults(obs_data_t *settings)
{
	obs_data_set_default_string(settings, "theme", "");
	obs_data_set_default_bool(settings, "auto_port", true);
	obs_data_set_default_int(settings, "port", kDefaultPort);
	obs_data_set_default_int(settings, "width", kDefaultWidth);
	obs_data_set_default_int(settings, "height", kDefaultHeight);
	obs_data_set_default_string(settings, "waiting", "auto");
}

void *create(obs_data_t *settings, obs_source_t *self)
{
	auto *source = new ChattoSource();
	source->self = self;
	read_settings(*source, settings);
	// A scene saved before the automatic port, with a port typed in, keeps that port (#48).
	if (!obs_data_has_user_value(settings, "auto_port"))
		obs_data_set_bool(settings, "auto_port", source->auto_port);
	source->port = current_port(*source);
	Watcher::instance().watch(source->port);

	std::lock_guard lock(source->mutex);
	const View view = current_view(*source);
	obs_data_t *browser = browser_settings(*source, view);
	source->browser = obs_source_create_private("browser_source", "Chatto Chat (browser)", browser);
	obs_data_release(browser);
	if (source->browser)
		source->view = view;
	else
		obs_log(LOG_WARNING, "obs-browser is not available; the Chatto source stays empty");
	return source;
}

void destroy(void *data)
{
	auto *source = static_cast<ChattoSource *>(data);
	Watcher::instance().unwatch(source->port);
	obs_source_release(source->browser);
	delete source;
}

void update(void *data, obs_data_t *settings)
{
	auto *source = static_cast<ChattoSource *>(data);
	std::lock_guard lock(source->mutex);
	read_settings(*source, settings);
	move_to(*source, current_port(*source));
	show(*source, current_view(*source), true);
}

/** Follows Chatto starting, quitting and changing port, and OBS's outputs (#44). */
void video_tick(void *data, float)
{
	auto *source = static_cast<ChattoSource *>(data);
	std::lock_guard lock(source->mutex);
	const bool moved = move_to(*source, current_port(*source));
	show(*source, current_view(*source), moved);
}

void video_render(void *data, gs_effect_t *)
{
	auto *source = static_cast<ChattoSource *>(data);
	if (source->browser)
		obs_source_video_render(source->browser);
}

uint32_t get_width(void *data)
{
	auto *source = static_cast<ChattoSource *>(data);
	std::lock_guard lock(source->mutex);
	return static_cast<uint32_t>(source->width);
}

uint32_t get_height(void *data)
{
	auto *source = static_cast<ChattoSource *>(data);
	std::lock_guard lock(source->mutex);
	return static_cast<uint32_t>(source->height);
}

// The inner browser is private, so its visibility follows this source by hand.
void on_show(void *data)
{
	auto *source = static_cast<ChattoSource *>(data);
	if (source->browser)
		obs_source_inc_showing(source->browser);
}

void on_hide(void *data)
{
	auto *source = static_cast<ChattoSource *>(data);
	if (source->browser)
		obs_source_dec_showing(source->browser);
}

void on_activate(void *data)
{
	auto *source = static_cast<ChattoSource *>(data);
	if (source->browser)
		obs_source_inc_active(source->browser);
}

void on_deactivate(void *data)
{
	auto *source = static_cast<ChattoSource *>(data);
	if (source->browser)
		obs_source_dec_active(source->browser);
}

void enum_sources(void *data, obs_source_enum_proc_t callback, void *param)
{
	auto *source = static_cast<ChattoSource *>(data);
	if (source->browser)
		callback(source->self, source->browser, param);
}

} // namespace

void register_source()
{
	obs_source_info info = {};
	info.id = kSourceId;
	info.type = OBS_SOURCE_TYPE_INPUT;
	info.output_flags = OBS_SOURCE_VIDEO | OBS_SOURCE_CUSTOM_DRAW | OBS_SOURCE_DO_NOT_DUPLICATE | OBS_SOURCE_SRGB;
	info.icon_type = OBS_ICON_TYPE_BROWSER;
	info.get_name = get_name;
	info.create = create;
	info.destroy = destroy;
	info.update = update;
	info.get_defaults = get_defaults;
	info.get_properties = get_properties;
	info.get_width = get_width;
	info.get_height = get_height;
	info.video_tick = video_tick;
	info.video_render = video_render;
	info.show = on_show;
	info.hide = on_hide;
	info.activate = on_activate;
	info.deactivate = on_deactivate;
	info.enum_active_sources = enum_sources;
	info.enum_all_sources = enum_sources;
	obs_register_source(&info);
}

} // namespace chatto
