#include "gfx/text.h"

#include <SheenBidi/SheenBidi.h>
#include <ft2build.h>
#include FT_FREETYPE_H
#include <hb-ot.h>
#include <hb.h>

#include <dirent.h>
#include <sys/stat.h>

#include <algorithm>
#include <cctype>
#include <cmath>

#include "app/log.h"
#include "theme/text_util.h"

namespace gfx {
namespace {

// theme::Font order, then the Arabic partner of each.
constexpr const char* kFiles[] = {"Poppins-Regular.ttf",         "Poppins-Medium.ttf",          "Poppins-SemiBold.ttf",
                                  "BalooBhaijaan2-SemiBold.ttf",  "Amiri-Bold.ttf",
                                  "IBMPlexSansArabic-Medium.ttf", "IBMPlexSansArabic-SemiBold.ttf"};
constexpr int kArabic[] = {5, 5, 6, 3, 4};  // Round and Classic have Arabic letters themselves
static_assert(sizeof(kArabic) / sizeof(kArabic[0]) == static_cast<size_t>(theme::Font::Count));
constexpr const char* kEllipsis = "\xE2\x80\xA6";
// HarfBuzz measures in 1/64 px, as FreeType does.
constexpr float kUnits = 64.f;
constexpr size_t kKeepLines = 1500;

std::string lower(std::string s) {
  for (char& c : s) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
  return s;
}

void walk(const std::string& dir, int depth, std::vector<std::string>& out) {
  if (depth > 4) return;
  DIR* d = opendir(dir.c_str());
  if (!d) return;
  while (const dirent* e = readdir(d)) {
    const std::string name = e->d_name;
    if (name == "." || name == "..") continue;
    const std::string path = dir + "/" + name;
    struct stat st {};
    if (stat(path.c_str(), &st) != 0) continue;
    const std::string low = lower(name);
    if (S_ISDIR(st.st_mode)) walk(path, depth + 1, out);
    else if (low.size() > 4 && (low.ends_with(".ttf") || low.ends_with(".otf") || low.ends_with(".ttc"))) out.push_back(path);
  }
  closedir(d);
}

// Letters that take the font of the text around them: spaces, joiners, direction marks, vowel marks.
bool follows_neighbour(uint32_t cp) {
  return cp == ' ' || cp == 0xA0 || (cp >= 0x200B && cp <= 0x200F) || (cp >= 0x202A && cp <= 0x202E) || (cp >= 0x2066 && cp <= 0x2069) ||
         cp == 0xFEFF || (cp >= 0x0300 && cp <= 0x036F) || (cp >= 0x064B && cp <= 0x065F) || cp == 0x0670;
}

}  // namespace

bool Text::open_face(const std::string& path) {
  FT_Face face = nullptr;
  if (FT_New_Face(lib_, path.c_str(), 0, &face) != 0) return false;
  if (!FT_IS_SCALABLE(face)) {
    FT_Done_Face(face);
    return false;
  }
  hb_blob_t* blob = hb_blob_create_from_file(path.c_str());
  hb_face_t* hf = hb_face_create(blob, 0);
  hb_font_t* font = hb_font_create(hf);
  hb_ot_font_set_funcs(font);
  hb_face_destroy(hf);  // the font keeps them
  hb_blob_destroy(blob);
  const float em = face->units_per_EM;
  faces_.push_back({face, font, static_cast<float>(face->ascender) / em, static_cast<float>(-face->descender) / em});
  return true;
}

bool Text::init(const std::string& fonts_dir) {
  if (FT_Init_FreeType(&lib_) != 0) return false;
  buffer_ = hb_buffer_create();
  for (const char* file : kFiles)
    if (!open_face(fonts_dir + file)) {
      logx::error("font missing: " + fonts_dir + file);
      return false;
    }
  glGenTextures(1, &atlas_);
  reset_atlas();
  return true;
}

Text::~Text() {
  for (auto& f : faces_) {
    hb_font_destroy(f.shaper);
    FT_Done_Face(f.face);
  }
  if (buffer_) hb_buffer_destroy(buffer_);
  if (lib_) FT_Done_FreeType(lib_);
  if (atlas_) glDeleteTextures(1, &atlas_);
}

void Text::reset_atlas() {
  const std::vector<uint8_t> zero(static_cast<size_t>(atlas_size_) * static_cast<size_t>(atlas_size_), 0);
  glBindTexture(GL_TEXTURE_2D, atlas_);
  glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
  glTexImage2D(GL_TEXTURE_2D, 0, GL_ALPHA, atlas_size_, atlas_size_, 0, GL_ALPHA, GL_UNSIGNED_BYTE, zero.data());
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
  glyphs_.clear();
  pen_x_ = pen_y_ = 1;
  row_h_ = 0;
}

void Text::list_fallbacks() {
  // Only listed here, those with Japanese first; each is opened when a letter first needs it (opening a dozen at once
  // holds up a frame).
  fallbacks_listed_ = true;
  for (const char* dir : {"/usr/share/fonts", "/usr/local/share/fonts", "/usr/palm/fonts"}) walk(dir, 0, fallback_files_);
  std::stable_partition(fallback_files_.begin(), fallback_files_.end(), [](const std::string& p) {
    const std::string n = lower(p);
    for (const char* w : {"cjk", "jp", "japan", "gothic", "droidsansfallback"})
      if (n.find(w) != std::string::npos) return true;
    return false;
  });
}

bool Text::open_next_fallback() {
  while (next_fallback_ < fallback_files_.size()) {
    const std::string& path = fallback_files_[next_fallback_++];
    if (!open_face(path)) continue;
    logx::info("fallback font: " + path);
    return true;
  }
  return false;
}

int Text::face_for(theme::Font f, uint32_t cp) {
  const int own = static_cast<int>(f);
  const uint64_t key = (static_cast<uint64_t>(own) << 32) | cp;
  if (const auto it = face_of_.find(key); it != face_of_.end()) return it->second;
  const auto has = [&](size_t i) { return FT_Get_Char_Index(faces_[i].face, cp) != 0; };
  int found = -1;
  if (has(static_cast<size_t>(own))) found = own;
  else if (has(static_cast<size_t>(kArabic[own]))) found = kArabic[own];
  constexpr size_t kOwnFaces = sizeof(kFiles) / sizeof(kFiles[0]);
  if (found < 0 && !fallbacks_listed_) list_fallbacks();
  for (size_t i = kOwnFaces; found < 0 && i < faces_.size(); ++i)
    if (has(i)) found = static_cast<int>(i);
  // None of the open ones has it: more are opened, one at a time (at most 4 per letter).
  for (int tries = 0; found < 0 && tries < 4 && open_next_fallback(); ++tries)
    if (has(faces_.size() - 1)) found = static_cast<int>(faces_.size() - 1);
  if (found < 0) found = own;  // the font's own "missing" box
  face_of_[key] = found;
  return found;
}

void Text::shape_run(Line& out, int face, float size, std::string_view text, size_t from, size_t to, bool rtl) {
  hb_font_t* font = faces_[static_cast<size_t>(face)].shaper;
  const int scale = static_cast<int>(std::lround(size * kUnits));
  hb_font_set_scale(font, scale, scale);
  hb_buffer_clear_contents(buffer_);
  // The whole line is given for context, so letters at the run's edges still join as they should.
  hb_buffer_add_utf8(buffer_, text.data(), static_cast<int>(text.size()), static_cast<unsigned>(from), static_cast<int>(to - from));
  hb_buffer_set_direction(buffer_, rtl ? HB_DIRECTION_RTL : HB_DIRECTION_LTR);
  hb_buffer_guess_segment_properties(buffer_);
  hb_shape(font, buffer_, nullptr, 0);
  unsigned n = 0;
  const hb_glyph_info_t* info = hb_buffer_get_glyph_infos(buffer_, &n);
  const hb_glyph_position_t* pos = hb_buffer_get_glyph_positions(buffer_, &n);
  for (unsigned i = 0; i < n; ++i) {
    out.glyphs.push_back({face, info[i].codepoint, out.width + static_cast<float>(pos[i].x_offset) / kUnits, static_cast<float>(pos[i].y_offset) / kUnits});
    out.width += static_cast<float>(pos[i].x_advance) / kUnits;
  }
}

Text::Line Text::shape(const TextStyle& s, std::string_view text) {
  Line out;
  if (text.empty()) return out;
  // Pieces of one font, in reading order.
  struct Piece {
    size_t from, to;
    int face;
  };
  std::vector<Piece> pieces;
  for (size_t i = 0; i < text.size();) {
    const size_t at = i;
    const uint32_t cp = text::next_codepoint(text, i);
    const int face = follows_neighbour(cp) && !pieces.empty() ? pieces.back().face : face_for(s.font, cp);
    if (!pieces.empty() && pieces.back().face == face) pieces.back().to = i;
    else pieces.push_back({at, i, face});
  }
  // Each run of one direction, left to right as drawn; the pieces inside a right-to-left run go last to first.
  const auto run = [&](size_t from, size_t to, bool rtl) {
    const auto one = [&](const Piece& p) {
      const size_t a = std::max(from, p.from), b = std::min(to, p.to);
      if (a < b) shape_run(out, p.face, s.size, text, a, b, rtl);
    };
    if (rtl) std::for_each(pieces.rbegin(), pieces.rend(), one);
    else std::for_each(pieces.begin(), pieces.end(), one);
  };
  if (s.flow == Flow::Auto && !text::has_rtl(text)) {
    run(0, text.size(), false);
    return out;
  }
  const SBCodepointSequence seq{SBStringEncodingUTF8, text.data(), text.size()};
  SBAlgorithmRef algorithm = SBAlgorithmCreate(&seq);
  SBParagraphRef paragraph = algorithm ? SBAlgorithmCreateParagraph(algorithm, 0, text.size(), s.flow == Flow::RightToLeft ? 1 : SBLevelDefaultLTR) : nullptr;
  SBLineRef line = paragraph ? SBParagraphCreateLine(paragraph, 0, SBParagraphGetLength(paragraph)) : nullptr;
  if (line) {
    const SBRun* runs = SBLineGetRunsPtr(line);
    for (SBUInteger i = 0; i < SBLineGetRunCount(line); ++i) run(runs[i].offset, runs[i].offset + runs[i].length, (runs[i].level & 1) != 0);
    SBLineRelease(line);
  } else {
    run(0, text.size(), false);
  }
  if (paragraph) SBParagraphRelease(paragraph);
  if (algorithm) SBAlgorithmRelease(algorithm);
  return out;
}

const Text::Line& Text::line(const TextStyle& s, std::string_view text) {
  std::string key;
  key.reserve(text.size() + 8);
  key += static_cast<char>(s.font);
  key += static_cast<char>(s.flow);
  key += std::to_string(std::lround(s.size * 4));
  key += ':';
  key += text;
  if (const auto it = lines_.find(key); it != lines_.end()) return it->second;
  if (lines_.size() >= kKeepLines) lines_.clear();
  return lines_.emplace(std::move(key), shape(s, text)).first->second;
}

const Text::Glyph& Text::glyph(int face, float size, uint32_t id) {
  const auto q = static_cast<uint64_t>(std::lround(size * 4));
  const uint64_t key = (static_cast<uint64_t>(face) << 56) | (q << 32) | id;
  if (const auto it = glyphs_.find(key); it != glyphs_.end()) return it->second;
  Glyph g;
  FT_Face f = faces_[static_cast<size_t>(face)].face;
  FT_Set_Char_Size(f, 0, static_cast<FT_F26Dot6>(std::lround(size * 64)), 72, 72);
  if (FT_Load_Glyph(f, id, FT_LOAD_RENDER | FT_LOAD_TARGET_LIGHT) == 0) {
    const FT_Bitmap& bm = f->glyph->bitmap;
    g.left = static_cast<float>(f->glyph->bitmap_left);
    g.top = static_cast<float>(f->glyph->bitmap_top);
    g.w = static_cast<float>(bm.width);
    g.h = static_cast<float>(bm.rows);
    const int bw = static_cast<int>(bm.width), bh = static_cast<int>(bm.rows);
    if (bw > 0 && bh > 0 && bw < atlas_size_ / 2 && bh < atlas_size_ / 2) {
      if (pen_x_ + bw + 1 >= atlas_size_) {
        pen_x_ = 1;
        pen_y_ += row_h_ + 1;
        row_h_ = 0;
      }
      if (pen_y_ + bh + 1 >= atlas_size_) {
        logx::info("glyph atlas full: starting it again");
        reset_atlas();
      }
      scratch_.resize(static_cast<size_t>(bw) * static_cast<size_t>(bh));
      for (int row = 0; row < bh; ++row) std::copy_n(bm.buffer + row * bm.pitch, bw, scratch_.begin() + static_cast<std::ptrdiff_t>(row * bw));
      glBindTexture(GL_TEXTURE_2D, atlas_);
      glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
      glTexSubImage2D(GL_TEXTURE_2D, 0, pen_x_, pen_y_, bw, bh, GL_ALPHA, GL_UNSIGNED_BYTE, scratch_.data());
      const auto a = static_cast<float>(atlas_size_);
      g.u0 = static_cast<float>(pen_x_) / a;
      g.v0 = static_cast<float>(pen_y_) / a;
      g.u1 = static_cast<float>(pen_x_ + bw) / a;
      g.v1 = static_cast<float>(pen_y_ + bh) / a;
      pen_x_ += bw + 1;
      row_h_ = std::max(row_h_, bh);
    } else {
      g.w = g.h = 0;
    }
  }
  return glyphs_.emplace(key, g).first->second;
}

float Text::line_box(const TextStyle& s) {
  if (s.line_height > 0) return s.line_height;
  const Face& f = faces_[static_cast<size_t>(s.font)];
  return std::round((f.ascent + f.descent) * s.size);
}

float Text::baseline(const TextStyle& s) {
  const Face& f = faces_[static_cast<size_t>(s.font)];
  return std::round((line_box(s) - (f.ascent + f.descent) * s.size) / 2 + f.ascent * s.size);
}

float Text::measure(const TextStyle& s, std::string_view text) { return line(s, text).width; }

float Text::draw(Renderer& r, const TextStyle& s, float x, float y, std::string_view text, float max_w) {
  std::string cut;
  if (max_w < std::numeric_limits<float>::infinity() && line(s, text).width > max_w + 0.5f) {
    // The longest start of the text that fits with "…" after it.
    size_t lo = 0, hi = text.size();
    const auto upto = [&](size_t n) {
      while (n > 0 && n < text.size() && (static_cast<uint8_t>(text[n]) & 0xC0) == 0x80) --n;  // whole letters only
      while (n > 0 && text[n - 1] == ' ') --n;
      return std::string(text.substr(0, n)) + kEllipsis;
    };
    while (lo < hi) {
      const size_t mid = (lo + hi + 1) / 2;
      if (shape(s, upto(mid)).width <= max_w) lo = mid;
      else hi = mid - 1;
    }
    cut = upto(lo);
    text = cut;
  }
  const Line& l = line(s, text);
  const float base = y + baseline(s);
  const float left = std::round(x);
  for (const Placed& p : l.glyphs) {
    const Glyph& g = glyph(p.face, s.size, p.glyph);
    if (g.w > 0) r.glyph({left + std::round(p.x) + g.left, base - std::round(p.y) - g.top, g.w, g.h}, atlas_, {g.u0, g.v0, g.u1 - g.u0, g.v1 - g.v0}, s.color);
  }
  return l.width;
}

void Text::draw_centered(Renderer& r, const TextStyle& s, float cx, float y, std::string_view text) { draw(r, s, cx - measure(s, text) / 2, y, text); }

std::vector<std::string> Text::wrap(const TextStyle& s, float max_w, std::string_view text) {
  std::vector<std::string> out;
  for (size_t at = 0; at <= text.size();) {
    const size_t nl = std::min(text.find('\n', at), text.size());
    std::string_view rest = text.substr(at, nl - at);
    while (!rest.empty()) {
      size_t end = rest.size();
      if (line(s, rest).width > max_w) {
        size_t best = 0;
        for (size_t sp = rest.find(' '); sp != std::string_view::npos; sp = rest.find(' ', sp + 1)) {
          if (line(s, rest.substr(0, sp)).width > max_w) break;
          best = sp;
        }
        if (best) end = best;
      }
      out.emplace_back(rest.substr(0, end));
      rest.remove_prefix(std::min(rest.size(), end + 1));
    }
    at = nl + 1;
  }
  return out;
}

}  // namespace gfx
