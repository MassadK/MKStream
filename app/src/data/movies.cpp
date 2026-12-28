#include "data/movies.h"

#include "data/http.h"
#include "data/json.h"
#include "data/read.h"

namespace data {
namespace {

MovieCard card(json::Value v) {
  MovieCard m;
  m.id = v["id"].str();
  m.title = v["title"].str();
  m.year = v["year"].str();
  m.rating = v["rating"].str();
  m.about = v["about"].str();
  m.facts = read_strings(v["facts"]);
  m.poster = v["poster"].str();
  m.art = v["art"].str();
  m.logo = v["logo"].str();
  m.watched = v["watched"].boolean();
  m.progress = static_cast<float>(v["progress"].num());
  m.series = v["series"].boolean();
  m.note = v["note"].str();
  return m;
}

MovieRow row(json::Value v) { return {v["title"].str(), v["note"].str(), read_items<MovieCard>(v["items"], card)}; }

void add_list(std::string& path, const char* name, const std::vector<std::string>& values) {
  if (values.empty()) return;
  std::string joined;
  for (const auto& v : values) joined += (joined.empty() ? "" : "|") + v;
  path += "&" + std::string(name) + "=" + http::encode(joined);
}

}  // namespace

std::vector<std::string> read_strings(json::Value v) {
  return read_items<std::string>(v, [](json::Value one) { return one.str(); });
}

const KindWords& words(Kind k) {
  static constexpr KindWords kMovies{"/api/movies", "Movies", "All movies", "movie", "movies", "Getting your movies from Plex…", "No movies here yet. Choose a movie library in Settings, Libraries."};
  static constexpr KindWords kShows{"/api/shows", "TV shows", "All shows", "show", "shows", "Getting your shows from Plex…", "No shows here yet. Choose a TV library in Settings, Libraries."};
  static constexpr KindWords kAnime{"/api/anime", "Anime", "All anime", "title", "titles", "Getting your anime from Plex…", "No anime here yet. Mark your anime libraries in Settings, Libraries."};
  return k == Kind::Movies ? kMovies : k == Kind::Shows ? kShows : kAnime;
}

std::string counted(Kind k, int n) { return count_text(n) + " " + (n == 1 ? words(k).one : words(k).many); }

std::string MovieChoice::path() const {
  std::string p = std::string(words(kind).api) + "?sort=" + http::encode(sort);
  add_list(p, "genre", genres);
  add_list(p, "decade", decades);
  add_list(p, "quality", qualities);
  if (!watched.empty()) p += "&watched=" + watched;
  if (!person.empty()) p += "&person=" + http::encode(person);
  return p;
}

MovieRows read_movie_rows(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  const auto r = doc.root();
  return {static_cast<int>(r["total"].integer()), read_items<MovieRow>(r["rows"], row)};
}

MovieList read_movie_list(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  return {static_cast<int>(doc.root()["total"].integer()), read_items<MovieCard>(doc.root()["items"], card)};
}

MovieFilters read_movie_filters(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  const auto r = doc.root();
  return {read_items<SortWay>(r["sorts"], [](json::Value v) { return SortWay{v["id"].str(), v["name"].str()}; }), read_strings(r["genres"]), read_strings(r["decades"]), read_strings(r["qualities"])};
}

void read_title(json::Value v, TitlePage& p) {
  p.card = card(v);
  p.summary = v["summary"].str();
  p.tagline = v["tagline"].str();
  p.age = v["age"].str();
  p.file_name = v["fileName"].str();
  p.trailer = v["trailer"].str();
  p.anime = v["anime"].boolean();
  const auto one = [&](json::Value s) { return Switch{s.is_object(), s["on"].boolean(), s["why"].str(), s["wait"].boolean()}; };
  p.true_hd = one(v["trueHd"]);
  p.dolby_vision = one(v["dolbyVision"]);
  p.languages = read_languages(v["languages"]);
  p.genres = read_strings(v["genres"]);
  p.cast = read_items<Person>(v["cast"], [](json::Value x) { return Person{x["id"].str(), x["name"].str(), x["role"].str(), x["picture"].str()}; });
  p.extras = read_items<Extra>(v["extras"], [](json::Value x) { return Extra{x["id"].str(), x["title"].str(), x["length"].str(), x["picture"].str()}; });
}

MoviePage read_movie_page(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  const auto r = doc.root();
  MoviePage p;
  read_title(r, p);
  p.resume_ms = r["resumeMs"].integer();
  p.duration_ms = r["durationMs"].integer();
  p.directors = read_strings(r["directors"]);
  p.file = read_items<std::pair<std::string, std::string>>(r["file"], [](json::Value v) { return std::pair{v.at(0).str(), v.at(1).str()}; });
  if (r["collection"].is_object()) {
    p.collection = row(r["collection"]);
    p.collection.title = r["collection"]["name"].str();
  }
  return p;
}

std::vector<Match> read_matches(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  return read_items<Match>(doc.root()["items"], [](json::Value v) {
    return Match{v["guid"].str(), v["name"].str(), v["year"].str(), v["about"].str(), v["picture"].str(), v["current"].boolean()};
  });
}

std::vector<Library> read_libraries(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  return read_items<Library>(doc.root()["libraries"], [](json::Value v) {
    return Library{v["key"].str(), v["name"].str(), v["type"].str() == "show", static_cast<int>(v["count"].integer()), v["shown"].boolean(), v["anime"].boolean()};
  });
}

std::string libraries_choice(const std::vector<Library>& all) {
  std::string shown, anime;
  for (const auto& l : all) {
    if (l.shown) shown += (shown.empty() ? "" : ",") + json::quote(l.key);
    if (l.anime) anime += (anime.empty() ? "" : ",") + json::quote(l.key);
  }
  return "{\"shown\":[" + shown + "],\"anime\":[" + anime + "]}";
}

std::string sized(const std::string& picture, float w, float h) {
  if (picture.empty()) return "";
  return picture + "&w=" + std::to_string(static_cast<int>(w + 0.5f)) + "&h=" + std::to_string(static_cast<int>(h + 0.5f));
}

std::string count_text(int n) {
  std::string s = std::to_string(n);
  for (int at = static_cast<int>(s.size()) - 3; at > 0; at -= 3) s.insert(static_cast<size_t>(at), ",");
  return s;
}

}  // namespace data
