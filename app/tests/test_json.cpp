#include "check.h"
#include "data/json.h"

TEST("json reads values and never throws on missing ones") {
  const auto d = json::Doc::parse(R"({"a":"x","n":3,"f":2.5,"b":true,"l":[1,2,3]})");
  CHECK(d.ok());
  CHECK_EQ(d.root()["a"].str(), std::string("x"));
  CHECK_EQ(d.root()["n"].integer(), 3);
  CHECK_NEAR(d.root()["f"].num(), 2.5, 1e-9);
  CHECK(d.root()["b"].boolean());
  CHECK_EQ(d.root()["l"].size(), size_t{3});
  CHECK_EQ(d.root()["missing"]["deeper"].str("none"), std::string("none"));
  CHECK(!json::Doc::parse("{broken").ok());
}

TEST("json quotes strings for report lines") {
  CHECK_EQ(json::quote("a\"b\\c\n"), std::string("\"a\\\"b\\\\c\\n\""));
}

TEST("json gives an array's items in any order") {
  const auto d = json::Doc::parse(R"({"l":[{"k":[1,2]},"b",[3],4]})");
  const auto l = d.root()["l"];
  CHECK_EQ(l.at(0)["k"].at(1).integer(), 2);
  CHECK_EQ(l.at(1).str(), std::string("b"));
  CHECK_EQ(l.at(3).integer(), 4);
  CHECK_EQ(l.at(3).integer(), 4);
  CHECK_EQ(l.at(2).at(0).integer(), 3);  // back
  CHECK_EQ(l.at(0)["k"].size(), size_t{2});
  CHECK(!l.at(4).valid());
  CHECK_EQ(l.at(1).str(), std::string("b"));
  CHECK(!d.root().at(0).valid());  // not an array
}
