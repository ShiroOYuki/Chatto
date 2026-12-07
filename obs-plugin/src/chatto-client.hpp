// SPDX-License-Identifier: GPL-3.0-or-later
// Talks to the Chatto desktop app's local server (127.0.0.1 only).
#pragma once

#include <optional>
#include <string>
#include <vector>

namespace chatto {

inline constexpr int kDefaultPort = 4820;
/** Chatto's plugin API with `/api/control/*` (#43); older versions answer ping without `api`. */
inline constexpr int kControlApi = 2;

struct ThemeSummary {
	std::string id;
	std::string name;
};

/** What `server.json` in Chatto's user data folder says (#48), while Chatto runs. */
struct ServerInfo {
	int port = 0;
	std::string token;
	int api = 0;
};

/** Chatto's API level on this port (1 before the control API), or nothing when Chatto does not answer. */
std::optional<int> ping(int port);

/** Chatto's themes (id and name in its interface language), or nothing when it is not reachable. */
std::optional<std::vector<ThemeSummary>> fetch_themes(int port);

/** The embed page for an OBS source; an empty theme follows the OBS theme chosen in Chatto. */
std::string embed_url(int port, const std::string &theme_id);

/** Reads `%APPDATA%\@chatto\desktop\server.json`; nothing when Chatto is not running or wrote no file. */
std::optional<ServerInfo> read_server_info();

/** POSTs `/api/control/<action>` with the token; whether Chatto accepted it. */
bool control(int port, const std::string &token, const char *action, const std::string &json_body = "{}");

/** A JSON string literal (quotes included) for building small request bodies. */
std::string json_string(const std::string &value);

} // namespace chatto
