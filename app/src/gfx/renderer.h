// One batched renderer for the whole UI: rounded rectangles, rings and pictures (with rounded corners), and text
// glyphs, all through one shader. Calls between texture changes become one draw call.
#pragma once

#include <GLES2/gl2.h>

#include <cstdint>
#include <initializer_list>
#include <vector>

#include "gfx/path.h"
#include "theme/theme.h"
#include "ui/grid.h"

namespace gfx {

using theme::Color;
using ui::Rect;

struct Texture {
  GLuint id = 0;
  int w = 0, h = 0;
  size_t bytes = 0;
};

class Renderer {
 public:
  bool init(int width, int height);
  ~Renderer();
  void begin(Color clear);
  void end();

  void rect(const Rect& r, Color c, float radius = 0);
  // A ring drawn inside r (its outer edge is r's edge), `width` thick.
  void ring(const Rect& r, Color c, float radius, float width);
  // A picture in r; uv picks the part of the texture (object-fit: cover is done by the caller's uv).
  void image(const Rect& r, const Texture& t, const Rect& uv, float radius = 0, Color tint = theme::kWhite);
  // The picture in grey (CSS grayscale(1)), times `tint`.
  void image_grey(const Rect& r, const Texture& t, const Rect& uv, float radius = 0, Color tint = theme::kWhite);
  // A glyph from an alpha atlas (text.cpp).
  void glyph(const Rect& r, GLuint atlas, const Rect& uv, Color c);

  // A CSS linear-gradient in r: t runs 0 → 1 in direction `to` (Right = left edge to right edge, Up = bottom to
  // top), colours between stops blend per pixel (one quad per stop pair, no strips).
  struct Stop {
    float at;
    Color c;
  };
  void gradient(const Rect& r, ui::Dir to, std::initializer_list<Stop> stops);

  // A rounded rectangle with a colour at each corner (top-left, top-right, bottom-right, bottom-left), blended
  // between them: a diagonal gradient in one quad (cards, chips), no mask needed.
  void rect4(const Rect& r, const Color (&corners)[4], float radius = 0);
  // Everything drawn from here (shapes, pictures, text) is turned by `deg` around (cx, cy) until unturn(): the
  // hand's fanned cards. Corners stay rounded (the shader works in the shape's own space); clips stay upright.
  void turn(float deg, float cx, float cy);
  void unturn() { turned_ = false; }
  void push_clip(const Rect& r);
  void pop_clip();

  // A four-cornered shape (corners in order around it, any shape), a colour at each corner blended between them;
  // and a picture stretched over such a shape, `uv` the texture point at each corner, tinted per corner. For pictures
  // bent in space (the comic's page turn: thin strips, so the straight-line mapping inside each looks right).
  void piece4(const Pt (&p)[4], const Color (&k)[4]) { piece(p, k); }
  void image4(const Pt (&p)[4], const Texture& t, const Pt (&uv)[4], const Color (&tint)[4]);

  // Filled shapes: an SVG-like outline filled even-odd, with a soft 1 px edge.
  void fill(const Path& p, Color c);
  // A line along the outline, `width` thick, soft-edged.
  void stroke(const Path& p, Color c, float width);
  // Shape masks: shapes added to masks 0 to 6, then whatever is drawn between use() and
  // end() shows only where every mask in `masks` (bits: 1 << n) covers. Needs the stencil buffer: without one the
  // drawing shows uncut (logged once).
  void mask_add(const Path& p, int mask);
  void mask_use(uint8_t masks);
  void mask_end();
  // Empties one mask (the others stay): the next shape inside the same outline can use it.
  void mask_clear(int mask);
  bool has_stencil() const { return stencil_; }

  // The video plane shows through r (a video in a box): the window is made see-through there, corners rounded.
  void punch(const Rect& r, float radius = 0);

  int draw_calls() const { return last_draw_calls_; }
  // RGBA pixels of the screen (bottom row first, as GL reads them).
  std::vector<uint8_t> read_pixels() const;

 private:
  struct Vertex {
    float x, y;      // screen position
    float lx, ly;    // position relative to the shape's centre
    float hx, hy;    // the shape's half size
    float radius, ring;
    float u, v;
    uint8_t rgba[4];
    float mode;      // 0 colour, 1 picture, 2 alpha glyph, 3 grey picture
  };
  void quad(const Rect& r, Color c, float radius, float ring, const Rect& uv, float mode, GLuint tex);
  // Corner colours: top-left, top-right, bottom-right, bottom-left.
  void quad4(const Rect& r, const Color (&c)[4], float radius, float ring, const Rect& uv, float mode, GLuint tex);
  void flush();
  void apply_clip();
  // A triangle as a quad with its last corner doubled (the batch draws quads), and a four-cornered piece.
  void tri(Pt a, Pt b, Pt c, Color k);
  void piece(const Pt (&p)[4], const Color (&k)[4]);
  void fan(const Path& p);  // every outline as a fan of triangles (for the stencil)
  bool turned_ = false;
  float turn_cos_ = 1, turn_sin_ = 0, turn_x_ = 0, turn_y_ = 0;
  bool stencil_ = false;
  bool warned_stencil_ = false;

  int w_ = 0, h_ = 0;
  GLuint program_ = 0, vbo_ = 0, ibo_ = 0;
  GLint u_screen_ = -1, u_tex_ = -1;
  GLuint white_ = 0;
  GLuint bound_ = 0;
  std::vector<Vertex> verts_;
  std::vector<Rect> clips_;
  int draw_calls_ = 0, last_draw_calls_ = 0;
};

// A texture from RGB(A) pixels (rows top-first). channels: 3 or 4.
Texture make_texture(const uint8_t* pixels, int w, int h, int channels);
void free_texture(Texture& t);

}  // namespace gfx
