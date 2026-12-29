#include "data/cues.h"

#include <algorithm>

#include "data/json.h"

namespace data {

Cues read_cues(std::string_view text) {
  Cues out;
  const auto doc = json::Doc::parse(text);
  out.done = doc.root()["done"].boolean(true);
  const auto list = doc.root()["cues"];
  out.list.reserve(list.size());
  for (size_t i = 0; i < list.size(); ++i) {
    const auto c = list.at(i);
    Cue cue{c["s"].integer(), c["e"].integer(), c["t"].str(), c["n"].valid() ? static_cast<int>(c["n"].integer()) : -1};
    if (cue.end > cue.start && (!cue.text.empty() || cue.picture >= 0)) out.list.push_back(std::move(cue));
  }
  return out;
}

std::string text_at(const std::vector<Cue>& cues, int64_t ms) {
  // Everything that began by now. A sign can stay while many short lines come and go, and styled subtitles draw one
  // text several times over itself: each is shown once.
  constexpr int kLookBack = 300;
  constexpr size_t kMost = 8;
  auto it = std::upper_bound(cues.begin(), cues.end(), ms, [](int64_t t, const Cue& c) { return t < c.start; });
  std::vector<const Cue*> on;
  for (int n = 0; it != cues.begin() && n < kLookBack && on.size() < kMost; ++n) {
    --it;
    if (it->end > ms && !it->text.empty() && std::none_of(on.begin(), on.end(), [&](const Cue* c) { return c->text == it->text; })) on.push_back(&*it);
  }
  std::string out;
  for (auto c = on.rbegin(); c != on.rend(); ++c) {
    if (!out.empty()) out += '\n';
    out += (*c)->text;
  }
  return out;
}

Pictures pictures_at(const std::vector<Cue>& cues, int64_t ms) {
  Pictures out;
  auto it = std::upper_bound(cues.begin(), cues.end(), ms, [](int64_t t, const Cue& c) { return t < c.start; });
  if (it != cues.begin() && std::prev(it)->end > ms) out.now = std::prev(it)->picture;
  for (int& n : out.next)
    if (it != cues.end()) n = (it++)->picture;
  return out;
}

}  // namespace data
