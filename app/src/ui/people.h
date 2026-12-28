// The rows further down a title's page: its people, and its trailers and extras.
#pragma once

#include <string>
#include <vector>

#include "data/movies.h"
#include "ui/draw.h"
#include "ui/strip.h"

namespace ui {

Strip strip_of(size_t shown, float x, float w, float h, float gap);
// Seven faces across the page, the first at x.
Strip cast_strip(float x);

// Each with its heading above y, where its pictures begin.
void cast_row(Ctx& c, const std::vector<data::Person>& cast, const Strip& s, float y, bool focused);
void extras_row(Ctx& c, const std::vector<data::Extra>& extras, const Strip& s, float y, bool focused);

// "Tomas Reed, Hana Okoye"
std::string listed(const std::vector<std::string>& names, size_t most);
// The same for those who play in it, without who directed it.
std::string cast_names(const std::vector<data::Person>& cast, size_t most);

}  // namespace ui
