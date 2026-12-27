// Text: HarfBuzz shapes it (Arabic letters join, marks sit where they belong), SheenBidi orders it (right-to-left
// words among left-to-right ones), FreeType draws each glyph once into an alpha atlas. The app's own fonts come first,
// then the TV's fonts for anything they lack (Japanese titles).
#pragma once

#include <GLES2/gl2.h>

#include <cstdint>
#include <limits>
#include <string>
#include <string_view>
#include <unordered_map>
#include <vector>

#include "gfx/renderer.h"
#include "theme/theme.h"

typedef struct FT_LibraryRec_* FT_Library;
typedef struct FT_FaceRec_* FT_Face;
struct hb_font_t;
struct hb_buffer_t;

namespace gfx {

// Which way a line runs. Auto: from its first letter that has a direction.
enum class Flow : uint8_t { Auto, RightToLeft };

struct TextStyle {
  theme::Font font = theme::Font::Regular;
  float size = 25;                 // px
  Color color = theme::kWhite;
  float line_height = 0;           // px; 0 = the font's normal line
  Flow flow = Flow::Auto;
};

class Text {
 public:
  bool init(const std::string& fonts_dir);
  Text() = default;
  Text(const Text&) = delete;
  Text& operator=(const Text&) = delete;
  ~Text();
  // Width of one line in px.
  float measure(const TextStyle& s, std::string_view text);
  // Draws one line in a line box whose top is y (CSS-like: half-leading above), cut with "…" at max_w. x is its left
  // edge whichever way it runs. Returns the drawn width.
  float draw(Renderer& r, const TextStyle& s, float x, float y, std::string_view text, float max_w = std::numeric_limits<float>::infinity());
  // The same, its middle at cx.
  void draw_centered(Renderer& r, const TextStyle& s, float cx, float y, std::string_view text);
  float line_box(const TextStyle& s);
  // The text's lines: split at '\n', each wrapped at spaces to fit max_w.
  std::vector<std::string> wrap(const TextStyle& s, float max_w, std::string_view text);

 private:
  struct Glyph {
    float u0 = 0, v0 = 0, u1 = 0, v1 = 0;
    float left = 0, top = 0, w = 0, h = 0;  // bitmap placement (px) from the pen on the baseline
  };
  struct Face {
    FT_Face face = nullptr;
    hb_font_t* shaper = nullptr;
    float ascent = 0, descent = 0;  // per px of size
  };
  struct Placed {
    int face = 0;
    uint32_t glyph = 0;
    float x = 0, y = 0;  // from the line's start on the baseline
  };
  // A line in the order it is drawn, left to right.
  struct Line {
    std::vector<Placed> glyphs;
    float width = 0;
  };
  bool open_face(const std::string& path);
  const Line& line(const TextStyle& s, std::string_view text);
  Line shape(const TextStyle& s, std::string_view text);
  void shape_run(Line& out, int face, float size, std::string_view text, size_t from, size_t to, bool rtl);
  const Glyph& glyph(int face, float size, uint32_t id);
  int face_for(theme::Font f, uint32_t cp);
  float baseline(const TextStyle& s);
  void list_fallbacks();
  bool open_next_fallback();
  void reset_atlas();

  FT_Library lib_ = nullptr;
  hb_buffer_t* buffer_ = nullptr;
  std::vector<Face> faces_;  // theme fonts in theme::Font order, their Arabic partners, then the TV's own
  std::vector<std::string> fallback_files_;
  size_t next_fallback_ = 0;
  bool fallbacks_listed_ = false;
  std::unordered_map<uint64_t, int> face_of_;  // (font, letter) → face
  std::unordered_map<uint64_t, Glyph> glyphs_;
  std::unordered_map<std::string, Line> lines_;
  GLuint atlas_ = 0;
  int atlas_size_ = 2048;
  int pen_x_ = 1, pen_y_ = 1, row_h_ = 0;
  std::vector<uint8_t> scratch_;
};

}  // namespace gfx
