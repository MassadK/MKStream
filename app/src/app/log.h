// Plain-words log lines: printed, and queued for the PC (the reporter sends them with the frame reports).
#pragma once

#include <string>
#include <vector>

namespace logx {

// Write every line to a file too, and note a crash there.
void install_crash_log();
void info(const std::string& text);
void error(const std::string& text);
// A report line already in JSON (frame summaries).
void json_line(std::string line);
// Everything queued since the last call.
std::vector<std::string> drain();

}  // namespace logx
