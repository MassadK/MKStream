// The Plex servers the menu offers, as the PC lists them: the one on the PC first.
#pragma once

#include <string>
#include <string_view>
#include <vector>

namespace data {

struct PlexServer {
  std::string id, name;
  bool chosen = false;
  bool up = true;  // it answered when the PC last tried
};

std::vector<PlexServer> read_plex_servers(std::string_view json);
// The chosen one's name when there is more than one to tell apart, "" otherwise.
std::string chosen_name(const std::vector<PlexServer>& all);

}  // namespace data
