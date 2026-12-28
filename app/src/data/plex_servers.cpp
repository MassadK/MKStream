#include "data/plex_servers.h"

#include "data/json.h"
#include "data/read.h"

namespace data {

std::vector<PlexServer> read_plex_servers(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  return read_items<PlexServer>(doc.root()["servers"], [](json::Value v) { return PlexServer{v["id"].str(), v["name"].str(), v["chosen"].boolean(), v["up"].boolean()}; });
}

std::string chosen_name(const std::vector<PlexServer>& all) {
  if (all.size() < 2) return "";
  for (const auto& s : all)
    if (s.chosen) return s.name;
  return "";
}

}  // namespace data
