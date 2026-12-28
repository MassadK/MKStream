// Titles as the PC describes them: cards for rows and lists, the filters, one movie's page, and Plex's matches. A show's
// own page is in shows.h.
#pragma once

#include <cstdint>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

#include "data/languages.h"

namespace data {

// The three sections that list titles. Anime has shows and movies.
enum class Kind { Movies, Shows, Anime };

// What a section is called, and where the PC has it.
struct KindWords {
  const char* api;                // "/api/shows"
  const char *name, *all;         // "TV shows", "All shows"
  const char *one, *many;         // "show", "shows"
  const char *getting, *nothing;  // while it loads, and when it is empty
};
const KindWords& words(Kind k);
// "1 show", "1,284 shows"
std::string counted(Kind k, int n);

// Picture addresses ("" for none) take the size wanted: see sized().
struct MovieCard {
  std::string id, title, year, rating, about;
  std::vector<std::string> facts;
  std::string poster, art, logo;
  bool watched = false;
  float progress = 0;  // 0 to 1, 0 = not started
  bool series = false;     // a show: it opens on the show's page
  std::string note = {};   // under the poster instead of the year and score: "S3 E8, today"
};

struct MovieRow {
  std::string title, note;
  std::vector<MovieCard> items;
};

struct MovieRows {
  int total = 0;
  std::vector<MovieRow> rows;
};

struct MovieList {
  int total = 0;
  std::vector<MovieCard> items;
};

struct SortWay {
  std::string id, name;
};

struct MovieFilters {
  std::vector<SortWay> sorts;
  std::vector<std::string> genres, decades, qualities;
};

// What the full list is sorted and filtered by. Several genres, decades or qualities: any of them.
struct MovieChoice {
  Kind kind = Kind::Movies;
  std::string sort = "new";
  std::vector<std::string> genres = {}, decades = {}, qualities = {};
  std::string watched = {};  // "", "yes" or "no"
  std::string person = {};   // only movies with this person ("" for all)
  bool operator==(const MovieChoice&) const = default;
  // "/api/movies?sort=new&genre=Drama%7CCrime"
  std::string path() const;
};

struct Person {
  std::string id, name, role, picture;
};

struct Extra {
  std::string id, title, length, picture;
};

// A switch on the page: whether the title has it, and is it on.
struct Switch {
  bool there = false, on = false;
  std::string why;    // what keeps it from being changed ("" when it can be)
  bool wait = false;  // the PC is still getting it ready
};

// What the pages of a movie and of a show both have.
struct TitlePage {
  MovieCard card;
  std::string summary, tagline, age, file_name, trailer;  // trailer: its number among the extras, "" for none
  bool anime = false;
  Switch true_hd, dolby_vision;
  Languages languages;  // of a show's next episode
  std::vector<std::string> genres;
  std::vector<Person> cast;
  std::vector<Extra> extras;
};

struct MoviePage : TitlePage {
  int64_t resume_ms = 0, duration_ms = 0;
  std::vector<std::string> directors;
  std::vector<std::pair<std::string, std::string>> file;  // "Picture", "4K, HDR10, HEVC"
  MovieRow collection;  // no items for none
};

struct Match {
  std::string guid, name, year, about, picture;
  bool current = false;
};

struct Library {
  std::string key, name;
  bool series = false;  // TV shows, not movies
  int count = 0;
  bool shown = false, anime = false;
};

MovieRows read_movie_rows(std::string_view json);
MovieList read_movie_list(std::string_view json);
MovieFilters read_movie_filters(std::string_view json);
MoviePage read_movie_page(std::string_view json);
std::vector<Match> read_matches(std::string_view json);
std::vector<Library> read_libraries(std::string_view json);
// The picker's answer to the PC.
std::string libraries_choice(const std::vector<Library>& all);

// A picture's address at a size.
std::string sized(const std::string& picture, float w, float h);
// "1,284"
std::string count_text(int n);

}  // namespace data
