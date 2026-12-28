// Reading the PC's answers: the pieces the readers in movies.cpp and shows.cpp share.
#pragma once

#include <string>
#include <vector>

#include "data/json.h"
#include "data/movies.h"

namespace data {

std::vector<std::string> read_strings(json::Value v);

template <class T, class F>
std::vector<T> read_items(json::Value v, F read) {
  std::vector<T> out;
  out.reserve(v.size());
  for (size_t i = 0; i < v.size(); ++i) out.push_back(read(v.at(i)));
  return out;
}

// What the pages of a movie and of a show both have.
void read_title(json::Value v, TitlePage& into);

}  // namespace data
