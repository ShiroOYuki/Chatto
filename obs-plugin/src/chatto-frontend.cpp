// SPDX-License-Identifier: GPL-3.0-or-later
#include "chatto-frontend.hpp"

#include "chatto-watcher.hpp"

#include <obs-frontend-api.h>
#include <obs-module.h>
#include <obs-hotkey.h>

#include <array>

namespace chatto {
namespace {

/** OBS-wide hotkeys (Settings > Hotkeys); each one calls Chatto's control API (#46). */
struct Hotkey {
	const char *name;
	const char *text;
	const char *action;
	obs_hotkey_id id = OBS_INVALID_HOTKEY_ID;
};

std::array<Hotkey, 4> hotkeys = {{
	{"obs_chatto.clear", "Hotkey.Clear", "clear"},
	{"obs_chatto.pause", "Hotkey.Pause", "pause"},
	{"obs_chatto.resume", "Hotkey.Resume", "resume"},
	{"obs_chatto.unpin", "Hotkey.Unpin", "unpin"},
}};

/** The key that holds the hotkey bindings in the scene collection. */
constexpr const char *kSaveKey = "obs-chatto";

void hotkey_pressed(void *data, obs_hotkey_id, obs_hotkey_t *, bool pressed)
{
	if (!pressed)
		return;
	Watcher::instance().send(static_cast<const Hotkey *>(data)->action);
}

void read_outputs()
{
	OutputState outputs;
	outputs.streaming = obs_frontend_streaming_active();
	outputs.recording = obs_frontend_recording_active();
	outputs.virtualcam = obs_frontend_virtualcam_active();
	Watcher::instance().set_outputs(outputs);
}

void on_event(enum obs_frontend_event event, void *)
{
	switch (event) {
	case OBS_FRONTEND_EVENT_FINISHED_LOADING:
	case OBS_FRONTEND_EVENT_STREAMING_STARTED:
	case OBS_FRONTEND_EVENT_STREAMING_STOPPED:
	case OBS_FRONTEND_EVENT_RECORDING_STARTED:
	case OBS_FRONTEND_EVENT_RECORDING_STOPPED:
	case OBS_FRONTEND_EVENT_VIRTUALCAM_STARTED:
	case OBS_FRONTEND_EVENT_VIRTUALCAM_STOPPED:
		read_outputs();
		break;
	case OBS_FRONTEND_EVENT_EXIT:
		Watcher::instance().set_outputs({});
		break;
	default:
		break;
	}
}

/** Keeps the hotkey bindings with the scene collection, as OBS does for its own. */
void on_save(obs_data_t *save_data, bool saving, void *)
{
	if (saving) {
		obs_data_t *bindings = obs_data_create();
		for (const Hotkey &hotkey : hotkeys) {
			obs_data_array_t *keys = obs_hotkey_save(hotkey.id);
			obs_data_set_array(bindings, hotkey.name, keys);
			obs_data_array_release(keys);
		}
		obs_data_set_obj(save_data, kSaveKey, bindings);
		obs_data_release(bindings);
		return;
	}
	obs_data_t *bindings = obs_data_get_obj(save_data, kSaveKey);
	if (!bindings)
		return;
	for (const Hotkey &hotkey : hotkeys) {
		obs_data_array_t *keys = obs_data_get_array(bindings, hotkey.name);
		obs_hotkey_load(hotkey.id, keys);
		obs_data_array_release(keys);
	}
	obs_data_release(bindings);
}

} // namespace

void frontend_load()
{
	for (Hotkey &hotkey : hotkeys)
		hotkey.id = obs_hotkey_register_frontend(hotkey.name, obs_module_text(hotkey.text), hotkey_pressed, &hotkey);
	obs_frontend_add_save_callback(on_save, nullptr);
	obs_frontend_add_event_callback(on_event, nullptr);
}

void frontend_unload()
{
	obs_frontend_remove_event_callback(on_event, nullptr);
	obs_frontend_remove_save_callback(on_save, nullptr);
	for (Hotkey &hotkey : hotkeys) {
		if (hotkey.id != OBS_INVALID_HOTKEY_ID)
			obs_hotkey_unregister(hotkey.id);
		hotkey.id = OBS_INVALID_HOTKEY_ID;
	}
}

} // namespace chatto
