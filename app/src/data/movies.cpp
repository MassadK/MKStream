#include "data/movies.h"

#include "data/http.h"
#include "data/json.h"

namespace data {
namespace {

std::vector<std::string> strings(json::Value v) {
  std::vector<std::string> out;
  for (size_t i = 0; i < v.size(); ++i) out.push_back(v.at(i).str());
  return out;
}

template <class T, class F>
std::vector<T> items(json::Value v, F read) {
  std::vector<T> out;
  out.reserve(v.size());
  for (size_t i = 0; i < v.size(); ++i) out.push_back(read(v.at(i)));
  return out;
}

MovieCard card(json::Value v) {
  MovieCard m;
  m.id = v["id"].str();
  m.title = v["title"].str();
  m.year = v["year"].str();
  m.rating = v["rating"].str();
  m.about = v["about"].str();
  m.facts = strings(v["facts"]);
  m.poster = v["poster"].str();
  m.art = v["art"].str();
  m.logo = v["logo"].str();
  m.watched = v["watched"].boolean();
  m.progress = static_cast<float>(v["progress"].num());
  return m;
}

MovieRow row(json::Value v) { return {v["title"].str(), v["note"].str(), items<MovieCard>(v["items"], card)}; }

void add_list(std::string& path, const char* name, const std::vector<std::string>& values) {
  if (values.empty()) return;
  std::string joined;
  for (const auto& v : values) joined += (joined.empty() ? "" : "|") + v;
  path += "&" + std::string(name) + "=" + http::encode(joined);
}

}  // namespace

std::string MovieChoice::path() const {
  std::string p = "/api/movies?sort=" + http::encode(sort);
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
  return {static_cast<int>(r["total"].integer()), strings(r["tabs"]), items<MovieRow>(r["rows"], row)};
}

MovieList read_movie_list(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  return {static_cast<int>(doc.root()["total"].integer()), items<MovieCard>(doc.root()["items"], card)};
}

MovieFilters read_movie_filters(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  const auto r = doc.root();
  return {items<SortWay>(r["sorts"], [](json::Value v) { return SortWay{v["id"].str(), v["name"].str()}; }), strings(r["genres"]), strings(r["decades"]), strings(r["qualities"])};
}

MoviePage read_movie_page(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  const auto r = doc.root();
  MoviePage p;
  p.card = card(r);
  p.summary = r["summary"].str();
  p.tagline = r["tagline"].str();
  p.age = r["age"].str();
  p.file_name = r["fileName"].str();
  p.trailer = r["trailer"].str();
  p.resume_ms = r["resumeMs"].integer();
  p.duration_ms = r["durationMs"].integer();
  p.directors = strings(r["directors"]);
  p.scores = strings(r["scores"]);
  p.genres = strings(r["genres"]);
  p.cast = items<Person>(r["cast"], [](json::Value v) { return Person{v["id"].str(), v["name"].str(), v["role"].str(), v["picture"].str()}; });
  p.extras = items<Extra>(r["extras"], [](json::Value v) { return Extra{v["id"].str(), v["title"].str(), v["length"].str(), v["picture"].str()}; });
  p.file = items<std::pair<std::string, std::string>>(r["file"], [](json::Value v) { return std::pair{v.at(0).str(), v.at(1).str()}; });
  p.similar = items<MovieCard>(r["similar"], card);
  if (r["collection"].is_object()) {
    p.collection = row(r["collection"]);
    p.collection.title = r["collection"]["name"].str();
  }
  return p;
}

std::vector<Match> read_matches(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  return items<Match>(doc.root()["items"], [](json::Value v) {
    return Match{v["guid"].str(), v["name"].str(), v["year"].str(), v["about"].str(), v["picture"].str(), v["current"].boolean()};
  });
}

std::vector<Library> read_libraries(std::string_view text) {
  const auto doc = json::Doc::parse(text);
  return items<Library>(doc.root()["libraries"], [](json::Value v) {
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
