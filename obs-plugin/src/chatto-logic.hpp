// SPDX-License-Identifier: GPL-3.0-or-later
// Decisions the source makes, as plain functions with no OBS calls, so they read (and can be
// checked) on their own.
#pragma once

#include <cstring>

namespace chatto {

/** What the source shows when Chatto is not running (#44). */
enum class WaitingMode { Auto, Always, Never };

/** What the inner browser shows. */
enum class View { Chat, Waiting, Blank };

inline WaitingMode parse_waiting_mode(const char *value)
{
	if (value && std::strcmp(value, "always") == 0)
		return WaitingMode::Always;
	if (value && std::strcmp(value, "never") == 0)
		return WaitingMode::Never;
	return WaitingMode::Auto;
}

/**
 * The chat while Chatto runs. Otherwise the waiting page, except that by default (`Auto`) it
 * turns transparent while OBS streams, records or runs the virtual camera, so viewers never see
 * it: OBS draws the preview and the output alike, so the output state is the only way to tell.
 */
inline View choose_view(bool chatto_running, WaitingMode mode, bool output_active)
{
	if (chatto_running)
		return View::Chat;
	switch (mode) {
	case WaitingMode::Always:
		return View::Waiting;
	case WaitingMode::Never:
		return View::Blank;
	case WaitingMode::Auto:
	default:
		return output_active ? View::Blank : View::Waiting;
	}
}

/**
 * The port a source talks to (#48): with "automatic" on, the one Chatto wrote in server.json
 * (the default port while there is no file); otherwise the one typed in.
 */
inline int resolve_port(bool automatic, int manual_port, int server_info_port, int default_port)
{
	if (!automatic)
		return manual_port;
	return server_info_port > 0 ? server_info_port : default_port;
}

/**
 * Whether a saved source uses the automatic port. Sources saved before it existed that had a
 * port typed in keep it; everything else starts automatic.
 */
inline bool automatic_port(bool has_auto_value, bool auto_value, bool has_port_value)
{
	return has_auto_value ? auto_value : !has_port_value;
}

} // namespace chatto
