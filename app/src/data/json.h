// A thin read-only view over yyjson: a parsed document and values that never throw.
#pragma once

#include <cstdint>
#include <functional>
#include <memory>
#include <string>
#include <string_view>

struct yyjson_doc;
struct yyjson_val;

namespace json {

class Value {
 public:
  Value() = default;
  explicit Value(yyjson_val* v) : v_(v) {}
  bool valid() const { return v_ != nullptr; }
  Value operator[](const char* key) const;
  // Item i of an array. Going through them in order is quick: each one starts from the last (from the first every time,
  // a library of 6,000 took a tenth of a second on a PC).
  Value at(size_t i) const;
  size_t size() const;
  std::string str(std::string_view fallback = {}) const;
  double num(double fallback = 0) const;
  int64_t integer(int64_t fallback = 0) const;
  bool boolean(bool fallback = false) const;
  bool is_array() const;
  bool is_object() const;
  // The value written back as JSON text ("" when invalid).
  std::string raw() const;
  // Each key and value of an object, in order.
  void each(const std::function<void(std::string_view, Value)>& fn) const;

 private:
  yyjson_val* v_ = nullptr;
  mutable yyjson_val* last_ = nullptr;  // what at() gave last, and its place
  mutable size_t last_i_ = 0;
};

class Doc {
 public:
  static Doc parse(std::string_view text);
  bool ok() const { return doc_ != nullptr; }
  Value root() const;

 private:
  struct Free {
    void operator()(yyjson_doc* d) const;
  };
  std::unique_ptr<yyjson_doc, Free> doc_;
};

// A string as a JSON literal ("…" with escapes), for the reports the app writes.
std::string quote(std::string_view s);

}  // namespace json
