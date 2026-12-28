// The languages spoken in a video, when there are several.
#pragma once

#include <string>
#include <vector>

#include "data/json.h"

namespace data {

struct Languages {
  std::string now;
  std::vector<std::string> all;  // none when there is nothing to choose
};

inline Languages read_languages(json::Value v) {
  Languages l{v["now"].str(), {}};
  for (size_t i = 0; i < v["all"].size(); ++i) l.all.push_back(v["all"].at(i).str());
  return l;
}

}  // namespace data
