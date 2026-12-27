#include "data/cues.h"

#include <algorithm>

#include "data/json.h"

namespace data {

std::vector<Cue> read_cues(std::string_view text) {
  std::vector<Cue> out;
  const auto doc = json::Doc::parse(text);
  const auto list = doc.root()["cues"];
  out.reserve(list.size());
  for (size_t i = 0; i < list.size(); ++i) {
    const auto c = list.at(i);
    Cue cue{c["s"].integer(), c["e"].integer(), c["t"].str()};
    if (cue.end > cue.start && !cue.text.empty()) out.push_back(std::move(cue));
  }
  return out;
}

std::string text_at(const std::vector<Cue>& cues, int64_t ms) {
  // Everything that began by now; a cue rarely lasts long, so looking back a few is enough to find overlaps.
  constexpr int kLookBack = 8;
  auto it = std::upper_bound(cues.begin(), cues.end(), ms, [](int64_t t, const Cue& c) { return t < c.start; });
  std::vector<const Cue*> on;
  for (int n = 0; it != cues.begin() && n < kLookBack; ++n) {
    --it;
    if (it->end > ms) on.push_back(&*it);
  }
  std::string out;
  for (auto c = on.rbegin(); c != on.rend(); ++c) {
    if (!out.empty()) out += '\n';
    out += (*c)->text;
  }
  return out;
}

}  // namespace data
