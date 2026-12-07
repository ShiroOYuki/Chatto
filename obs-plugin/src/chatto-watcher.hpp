// SPDX-License-Identifier: GPL-3.0-or-later
// One background thread that checks whether Chatto is running (for every port a source uses),
// reads Chatto's server.json, and sends control calls so no OBS thread waits on the network.
#pragma once

#include "chatto-client.hpp"

#include <condition_variable>
#include <deque>
#include <map>
#include <mutex>
#include <optional>
#include <string>
#include <thread>

namespace chatto {

struct OutputState {
	bool streaming = false;
	bool recording = false;
	bool virtualcam = false;
	bool any() const { return streaming || recording || virtualcam; }
};

class Watcher {
public:
	static Watcher &instance();

	void start();
	void stop();

	/** A source starts using this port; checked right away and then every few seconds. */
	void watch(int port);
	/** A source stops using this port. */
	void unwatch(int port);
	/** The last check's result: Chatto answered on this port. */
	bool connected(int port);
	/** Chatto's plugin API level on this port, while it answers. */
	std::optional<int> api(int port);
	/** What server.json said at the last check; port 0 when there is no file. */
	ServerInfo server_info();

	/** Sends `/api/control/<action>` to the Chatto in server.json, from the watcher thread. */
	void send(const std::string &action, const std::string &json_body = "{}");
	/** OBS's outputs changed (frontend events); reported to Chatto now and then every few seconds (#49). */
	void set_outputs(const OutputState &outputs);
	OutputState outputs();

private:
	struct Entry {
		int users = 0;
		std::optional<int> api;
	};
	struct Call {
		std::string action;
		std::string body;
	};

	void run();

	std::mutex mutex_;
	std::condition_variable wake_;
	std::map<int, Entry> ports_;
	std::deque<Call> calls_;
	ServerInfo info_;
	OutputState outputs_;
	std::thread thread_;
	bool stopping_ = false;
	bool check_now_ = false;
};

} // namespace chatto
