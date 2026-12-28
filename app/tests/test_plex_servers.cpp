#include "check.h"
#include "data/plex_servers.h"

TEST("the Plex servers in the menu") {
  const auto all = data::read_plex_servers(R"({"servers":[{"id":"home","name":"Upstairs","chosen":false,"up":true},{"id":"b","name":"attic","chosen":true,"up":false}]})");
  CHECK_EQ(all.size(), size_t{2});
  CHECK(all[0].up && !all[0].chosen && !all[1].up && all[1].chosen);
  CHECK_EQ(data::chosen_name(all), std::string("attic"));
  CHECK_EQ(data::chosen_name({all[1]}), std::string());
  CHECK(data::read_plex_servers("broken").empty());
}
