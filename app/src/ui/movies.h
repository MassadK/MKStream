// How movies and shows look wherever they are shown: the artwork at the top with the title and its facts, and the posters.
#pragma once

#include <string>
#include <vector>

#include "data/movies.h"
#include "ui/draw.h"
#include "ui/strip.h"

namespace ui {

// The artwork behind the top of the screen. It follows the selected movie once that has stayed selected for a moment,
// and changes softly.
class Backdrop {
 public:
  // height: how far down it reaches, at the right. The screen's own height fills the whole screen.
  explicit Backdrop(float height = 810) : height_(height) {}
  void show(const std::string& art) { want_ = art; }
  // strength: 1 = full, less further down a page.
  void draw(Ctx& c, float strength = 1);

 private:
  float height_;
  std::string want_, waiting_, now_, before_;
  float since_ = 0, faded_at_ = -1e9f;
};

// The title in its own lettering (else its name), the facts with the rating, and what it is about.
void movie_head(Ctx& c, const data::MovieCard& m, size_t most_lines = 3);
// Its parts, for a page laid out in another way. The facts: one line, 38 high. Returns where the text ends.
void movie_facts(Ctx& c, const data::MovieCard& m, float x, float y);
float paragraph(Ctx& c, const std::string& text, float x, float y, float w, size_t most_lines);
// IMDb's badge and score; it must have one. Returns how wide it is.
float rating(Ctx& c, const data::MovieCard& m, float x, float y, float size);
// Only the title, in a box w x h.
void movie_title(Ctx& c, const data::MovieCard& m, const Rect& box, float size);

// The watched mark on a picture, and how far it got (0 = not started).
void marks(Ctx& c, const Rect& r, bool watched, float progress, float radius);
// A poster with its watched mark or how far it got. on: selected.
void poster(Ctx& c, const data::MovieCard& m, const Rect& r, bool on, int priority);
// Under it its name, then its note, else its year and rating.
void caption(Ctx& c, const data::MovieCard& m, const Rect& poster, bool on);
// Any picture in a rounded box, filled; a plain box while there is none.
void picture(Ctx& c, const std::string& path, const Rect& r, float radius, int priority);

// Seven posters across the page.
Strip poster_strip(float aspect);
void poster_row(Ctx& c, const std::vector<data::MovieCard>& items, const Strip& strip, float y, bool focused, int priority);
// Small arrows beside a row that goes on, for the pointer; which one is under it (-1, 1, 0 for neither).
void strip_arrows(Ctx& c, const Strip& strip, float y);
int strip_arrow_at(const Strip& strip, float y, float px, float py);

}  // namespace ui
