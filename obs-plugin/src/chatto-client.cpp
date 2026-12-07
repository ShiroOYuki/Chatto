// SPDX-License-Identifier: GPL-3.0-or-later
#include "chatto-client.hpp"

#include <obs-module.h>
#include <util/platform.h>

#include <windows.h>
#include <winhttp.h>

#include <cstring>
#include <memory>

namespace chatto {
namespace {

/** Short timeouts: Chatto is on the same machine, and the properties dialog waits for the answer. */
constexpr int kTimeoutMs = 800;
/** Answers are a few KB; anything larger is not Chatto. */
constexpr size_t kMaxBody = 256 * 1024;

struct HandleCloser {
	void operator()(HINTERNET handle) const { WinHttpCloseHandle(handle); }
};
using Handle = std::unique_ptr<void, HandleCloser>;

struct DataReleaser {
	void operator()(obs_data_t *data) const { obs_data_release(data); }
};
using Data = std::unique_ptr<obs_data_t, DataReleaser>;

std::wstring widen(const std::string &text)
{
	if (text.empty())
		return {};
	const int size = MultiByteToWideChar(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), nullptr, 0);
	std::wstring out(static_cast<size_t>(size), L'\0');
	MultiByteToWideChar(CP_UTF8, 0, text.data(), static_cast<int>(text.size()), out.data(), size);
	return out;
}

/**
 * One request to http://127.0.0.1:<port><path>; the body on HTTP 200, nothing otherwise.
 * No Origin header is ever sent: Chatto's control API refuses requests that carry one (web pages).
 */
std::optional<std::string> http_request(int port, const wchar_t *method, const std::wstring &path,
					const std::wstring &headers = L"", const std::string &body = "")
{
	if (port <= 0 || port > 65535)
		return std::nullopt;
	Handle session(WinHttpOpen(L"obs-chatto", WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_NO_PROXY_NAME,
				   WINHTTP_NO_PROXY_BYPASS, 0));
	if (!session)
		return std::nullopt;
	WinHttpSetTimeouts(session.get(), kTimeoutMs, kTimeoutMs, kTimeoutMs, kTimeoutMs);
	Handle connection(WinHttpConnect(session.get(), L"127.0.0.1", static_cast<INTERNET_PORT>(port), 0));
	if (!connection)
		return std::nullopt;
	Handle request(WinHttpOpenRequest(connection.get(), method, path.c_str(), nullptr, WINHTTP_NO_REFERER,
					  WINHTTP_DEFAULT_ACCEPT_TYPES, 0));
	if (!request)
		return std::nullopt;
	const DWORD length = static_cast<DWORD>(body.size());
	if (!WinHttpSendRequest(request.get(), headers.empty() ? WINHTTP_NO_ADDITIONAL_HEADERS : headers.c_str(),
				headers.empty() ? 0 : static_cast<DWORD>(-1L),
				body.empty() ? WINHTTP_NO_REQUEST_DATA : const_cast<char *>(body.data()), length, length,
				0) ||
	    !WinHttpReceiveResponse(request.get(), nullptr))
		return std::nullopt;

	DWORD status = 0;
	DWORD size = sizeof(status);
	if (!WinHttpQueryHeaders(request.get(), WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
				 WINHTTP_HEADER_NAME_BY_INDEX, &status, &size, WINHTTP_NO_HEADER_INDEX) ||
	    status != 200)
		return std::nullopt;

	std::string answer;
	for (;;) {
		DWORD available = 0;
		if (!WinHttpQueryDataAvailable(request.get(), &available))
			return std::nullopt;
		if (available == 0)
			break;
		if (answer.size() + available > kMaxBody)
			return std::nullopt;
		const size_t offset = answer.size();
		answer.resize(offset + available);
		DWORD read = 0;
		if (!WinHttpReadData(request.get(), answer.data() + offset, available, &read))
			return std::nullopt;
		answer.resize(offset + read);
	}
	return answer;
}

/** Percent-encodes everything but unreserved characters (RFC 3986). */
std::string encode_component(const std::string &value)
{
	static const char *hex = "0123456789ABCDEF";
	std::string out;
	for (const unsigned char c : value) {
		if ((c >= 'A' && c <= 'Z') || (c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '-' || c == '_' ||
		    c == '.' || c == '~') {
			out += static_cast<char>(c);
		} else {
			out += '%';
			out += hex[c >> 4];
			out += hex[c & 0xF];
		}
	}
	return out;
}

} // namespace

std::optional<int> ping(int port)
{
	const auto body = http_request(port, L"GET", L"/api/ping");
	if (!body)
		return std::nullopt;
	Data data(obs_data_create_from_json(body->c_str()));
	if (!data || strcmp(obs_data_get_string(data.get(), "app"), "chatto") != 0)
		return std::nullopt;
	const long long api = obs_data_get_int(data.get(), "api");
	return api > 0 ? static_cast<int>(api) : 1;
}

std::optional<std::vector<ThemeSummary>> fetch_themes(int port)
{
	const auto body = http_request(port, L"GET", L"/api/themes");
	if (!body)
		return std::nullopt;
	// obs_data only parses JSON objects, so the array is wrapped in one.
	Data data(obs_data_create_from_json(("{\"themes\":" + *body + "}").c_str()));
	if (!data)
		return std::nullopt;
	obs_data_array_t *array = obs_data_get_array(data.get(), "themes");
	if (!array)
		return std::nullopt;
	std::vector<ThemeSummary> themes;
	const size_t count = obs_data_array_count(array);
	for (size_t i = 0; i < count; i++) {
		Data item(obs_data_array_item(array, i));
		const char *id = obs_data_get_string(item.get(), "id");
		const char *name = obs_data_get_string(item.get(), "name");
		if (*id)
			themes.push_back({id, *name ? name : id});
	}
	obs_data_array_release(array);
	return themes;
}

std::string embed_url(int port, const std::string &theme_id)
{
	std::string url = "http://127.0.0.1:" + std::to_string(port) + "/embed";
	if (!theme_id.empty())
		url += "?theme=" + encode_component(theme_id);
	return url;
}

std::optional<ServerInfo> read_server_info()
{
	// %APPDATA%\@chatto\desktop is Electron's user data folder for Chatto.
	char *path = os_get_config_path_ptr("@chatto\\desktop\\server.json");
	if (!path)
		return std::nullopt;
	Data data(obs_data_create_from_json_file(path));
	bfree(path);
	if (!data || strcmp(obs_data_get_string(data.get(), "app"), "chatto") != 0)
		return std::nullopt;
	ServerInfo info;
	info.port = static_cast<int>(obs_data_get_int(data.get(), "port"));
	info.token = obs_data_get_string(data.get(), "token");
	info.api = static_cast<int>(obs_data_get_int(data.get(), "api"));
	if (info.port <= 0 || info.port > 65535)
		return std::nullopt;
	return info;
}

bool control(int port, const std::string &token, const char *action, const std::string &json_body)
{
	if (token.empty())
		return false;
	const std::wstring path = L"/api/control/" + widen(action);
	const std::wstring headers = L"Authorization: Bearer " + widen(token) + L"\r\nContent-Type: application/json";
	return http_request(port, L"POST", path, headers, json_body).has_value();
}

std::string json_string(const std::string &value)
{
	static const char *hex = "0123456789abcdef";
	std::string out = "\"";
	for (const unsigned char c : value) {
		if (c == '"' || c == '\\') {
			out += '\\';
			out += static_cast<char>(c);
		} else if (c < 0x20) {
			out += "\\u00";
			out += hex[c >> 4];
			out += hex[c & 0xF];
		} else {
			out += static_cast<char>(c);
		}
	}
	return out + "\"";
}

} // namespace chatto
