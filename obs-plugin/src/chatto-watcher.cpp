// SPDX-License-Identifier: GPL-3.0-or-later
#include "chatto-watcher.hpp"

#include <obs-module.h>
#include <plugin-support.h>

#include <chrono>
#include <utility>
#include <vector>

namespace chatto {
namespace {
constexpr auto kInterval = std::chrono::seconds(3);
/** At most this many control calls wait; a hotkey held down must not pile up. */
constexpr size_t kMaxCalls = 16;

std::string outputs_json(const OutputState &outputs)
{
	auto flag = [](bool on) { return on ? "true" : "false"; };
	return std::string("{\"streaming\":") + flag(outputs.streaming) + ",\"recording\":" + flag(outputs.recording) +
	       ",\"virtualcam\":" + flag(outputs.virtualcam) + "}";
}
} // namespace

Watcher &Watcher::instance()
{
	static Watcher watcher;
	return watcher;
}

void Watcher::start()
{
	std::lock_guard lock(mutex_);
	if (thread_.joinable())
		return;
	stopping_ = false;
	thread_ = std::thread([this] { run(); });
}

void Watcher::stop()
{
	{
		std::lock_guard lock(mutex_);
		stopping_ = true;
	}
	wake_.notify_all();
	if (thread_.joinable())
		thread_.join();
}

void Watcher::watch(int port)
{
	{
		std::lock_guard lock(mutex_);
		if (ports_[port].users++ == 0)
			check_now_ = true;
	}
	wake_.notify_all();
}

void Watcher::unwatch(int port)
{
	std::lock_guard lock(mutex_);
	auto entry = ports_.find(port);
	if (entry != ports_.end() && --entry->second.users <= 0)
		ports_.erase(entry);
}

bool Watcher::connected(int port)
{
	return api(port).has_value();
}

std::optional<int> Watcher::api(int port)
{
	std::lock_guard lock(mutex_);
	auto entry = ports_.find(port);
	return entry != ports_.end() ? entry->second.api : std::nullopt;
}

ServerInfo Watcher::server_info()
{
	std::lock_guard lock(mutex_);
	return info_;
}

void Watcher::send(const std::string &action, const std::string &json_body)
{
	{
		std::lock_guard lock(mutex_);
		if (calls_.size() >= kMaxCalls)
			return;
		calls_.push_back({action, json_body});
	}
	wake_.notify_all();
}

void Watcher::set_outputs(const OutputState &outputs)
{
	{
		std::lock_guard lock(mutex_);
		outputs_ = outputs;
		check_now_ = true;
	}
	wake_.notify_all();
}

OutputState Watcher::outputs()
{
	std::lock_guard lock(mutex_);
	return outputs_;
}

void Watcher::run()
{
	std::unique_lock lock(mutex_);
	auto next_check = std::chrono::steady_clock::now();
	while (!stopping_) {
		std::deque<Call> calls;
		calls.swap(calls_);
		const bool due = check_now_ || std::chrono::steady_clock::now() >= next_check;
		check_now_ = false;
		std::vector<int> ports;
		for (const auto &[port, entry] : ports_)
			ports.push_back(port);
		const OutputState outputs = outputs_;
		const ServerInfo known = info_;

		// Network work runs unlocked: a slow answer must not block the graphics thread asking connected().
		lock.unlock();
		const std::optional<ServerInfo> info = due ? read_server_info() : std::nullopt;
		std::vector<std::pair<int, std::optional<int>>> results;
		if (due) {
			for (const int port : ports)
				results.emplace_back(port, ping(port));
		}
		const ServerInfo target = due ? info.value_or(ServerInfo{}) : known;
		for (const Call &call : calls)
			control(target.port, target.token, call.action.c_str(), call.body);
		// Chatto treats OBS as closed when the reports stop (#49).
		if (due && target.api >= kControlApi)
			control(target.port, target.token, "obs-outputs", outputs_json(outputs));
		lock.lock();

		if (due) {
			info_ = info.value_or(ServerInfo{});
			for (const auto &[port, api] : results) {
				auto entry = ports_.find(port);
				if (entry == ports_.end() || entry->second.api == api)
					continue;
				entry->second.api = api;
				obs_log(LOG_INFO, api ? "Chatto found on port %d" : "Chatto is gone from port %d", port);
			}
			next_check = std::chrono::steady_clock::now() + kInterval;
		}

		wake_.wait_until(lock, next_check, [this] { return stopping_ || check_now_ || !calls_.empty(); });
	}
}

} // namespace chatto
