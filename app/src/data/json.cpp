#include "data/json.h"

#include <cstdlib>

#include <cstdio>

#include "yyjson.h"

namespace json {

Value Value::operator[](const char* key) const { return Value(v_ ? yyjson_obj_get(v_, key) : nullptr); }
Value Value::at(size_t i) const {
  if (i >= size()) return Value();
  if (last_ && i >= last_i_) {
    for (; last_i_ < i; ++last_i_) last_ = unsafe_yyjson_get_next(last_);
  } else {
    last_ = yyjson_arr_get(v_, i);
    last_i_ = i;
  }
  return Value(last_);
}
size_t Value::size() const { return v_ && yyjson_is_arr(v_) ? yyjson_arr_size(v_) : 0; }
bool Value::is_array() const { return v_ && yyjson_is_arr(v_); }
bool Value::is_object() const { return v_ && yyjson_is_obj(v_); }

std::string Value::raw() const {
  if (!v_) return {};
  size_t len = 0;
  char* text = yyjson_val_write(v_, 0, &len);
  if (!text) return {};
  std::string out(text, len);
  std::free(text);
  return out;
}

void Value::each(const std::function<void(std::string_view, Value)>& fn) const {
  if (!v_ || !yyjson_is_obj(v_)) return;
  yyjson_obj_iter it = yyjson_obj_iter_with(v_);
  while (yyjson_val* k = yyjson_obj_iter_next(&it)) fn({yyjson_get_str(k), yyjson_get_len(k)}, Value(yyjson_obj_iter_get_val(k)));
}

std::string Value::str(std::string_view fallback) const {
  if (v_ && yyjson_is_str(v_)) return {yyjson_get_str(v_), yyjson_get_len(v_)};
  return std::string(fallback);
}
double Value::num(double fallback) const { return v_ && yyjson_is_num(v_) ? yyjson_get_num(v_) : fallback; }
int64_t Value::integer(int64_t fallback) const {
  if (!v_) return fallback;
  if (yyjson_is_int(v_)) return yyjson_get_sint(v_);
  if (yyjson_is_real(v_)) return static_cast<int64_t>(yyjson_get_real(v_));
  return fallback;
}
bool Value::boolean(bool fallback) const { return v_ && yyjson_is_bool(v_) ? yyjson_get_bool(v_) : fallback; }

void Doc::Free::operator()(yyjson_doc* d) const { yyjson_doc_free(d); }

Doc Doc::parse(std::string_view text) {
  Doc d;
  d.doc_.reset(yyjson_read(text.data(), text.size(), 0));
  return d;
}
Value Doc::root() const { return Value(doc_ ? yyjson_doc_get_root(doc_.get()) : nullptr); }

std::string quote(std::string_view s) {
  std::string out = "\"";
  for (const char ch : s) {
    const auto c = static_cast<unsigned char>(ch);
    switch (c) {
      case '"': out += "\\\""; break;
      case '\\': out += "\\\\"; break;
      case '\n': out += "\\n"; break;
      case '\r': out += "\\r"; break;
      case '\t': out += "\\t"; break;
      default:
        if (c < 0x20) {
          char buf[8];
          std::snprintf(buf, sizeof buf, "\\u%04x", c);
          out += buf;
        } else {
          out += ch;
        }
    }
  }
  return out + "\"";
}

}  // namespace json
