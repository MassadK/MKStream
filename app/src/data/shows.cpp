#include "data/shows.h"

#include <algorithm>

#include "data/read.h"

namespace data {

bool Season::watched() const {
  return std::all_of(episodes.begin(), episodes.end(), [](const auto& e) { return e.watched; });
}

bool ShowPage::find(const std::string& episode, size_t& season, size_t& at) const {
  for (size_t s = 0; s < seasons.size(); ++s)
    for (size_t e = 0; e < seasons[s].episodes.size(); ++e)
      if (seasons[s].episodes[e].id == episode) {
        season = s;
        at = e;
        return true;
      }
  return false;
}

ShowPage read_show_page(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  const auto r = doc.root();
  ShowPage p;
  read_title(r, p);
  p.seen = static_cast<int>(r["seen"].integer());
  p.total = static_cast<int>(r["total"].integer());
  p.next_id = r["next"]["id"].str();
  p.next_label = r["next"]["label"].str();
  p.resume = r["next"]["resume"].boolean();
  p.seasons = read_items<Season>(r["seasons"], [](json::Value s) {
    return Season{s["id"].str(), s["name"].str(), read_items<Episode>(s["episodes"], [](json::Value v) {
                    return Episode{v["id"].str(), v["title"].str(), v["about"].str(), v["length"].str(), v["picture"].str(), v["watched"].boolean(), static_cast<float>(v["progress"].num())};
                  })};
  });
  return p;
}

}  // namespace data
