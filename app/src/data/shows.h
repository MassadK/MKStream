// One show's page as the PC describes it: its seasons, their episodes, and what to watch next.
#pragma once

#include <string>
#include <string_view>
#include <vector>

#include "data/movies.h"

namespace data {

struct Episode {
  std::string id, title, about, length, picture;  // title: "5. The Window Across"; length: "51min", "24min left"
  bool watched = false;
  float progress = 0;  // 0 to 1, 0 = not started
};

struct Season {
  std::string id, name;
  std::vector<Episode> episodes;
  bool watched() const;
};

struct ShowPage : TitlePage {
  int seen = 0, total = 0;         // episodes, without the specials
  std::string next_id, next_label;  // the episode to go on with ("" for none) and its button: "Resume S2 E5"
  bool resume = false;             // it was left in the middle
  std::vector<Season> seasons;
  // Where an episode is. False when it isn't there.
  bool find(const std::string& episode, size_t& season, size_t& at) const;
};

ShowPage read_show_page(std::string_view json);

}  // namespace data
