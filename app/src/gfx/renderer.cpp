#include "gfx/renderer.h"

#include <algorithm>
#include <cmath>
#include <string>

#include "app/log.h"

namespace gfx {
namespace {

constexpr size_t kMaxQuads = 4096;

const char* kVertex = R"(
attribute vec2 a_pos;
attribute vec2 a_local;
attribute vec2 a_half;
attribute vec2 a_shape;
attribute vec2 a_uv;
attribute vec4 a_color;
attribute float a_mode;
uniform vec2 u_screen;
varying vec2 v_local;
varying vec2 v_half;
varying vec2 v_shape;
varying vec2 v_uv;
varying vec4 v_color;
varying float v_mode;
void main() {
  v_local = a_local; v_half = a_half; v_shape = a_shape; v_uv = a_uv; v_color = a_color; v_mode = a_mode;
  gl_Position = vec4(a_pos.x / u_screen.x * 2.0 - 1.0, 1.0 - a_pos.y / u_screen.y * 2.0, 0.0, 1.0);
})";

const char* kFragment = R"(
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform sampler2D u_tex;
varying vec2 v_local;
varying vec2 v_half;
varying vec2 v_shape;
varying vec2 v_uv;
varying vec4 v_color;
varying float v_mode;
void main() {
  vec4 c = v_color;
  if (v_mode > 2.5) {
    vec4 t = texture2D(u_tex, v_uv);
    float y = dot(t.rgb, vec3(0.3, 0.59, 0.11));
    c *= vec4(y, y, y, t.a);
  } else if (v_mode > 1.5) {
    c.a *= texture2D(u_tex, v_uv).a;
  } else if (v_mode > 0.5) {
    c *= texture2D(u_tex, v_uv);
  }
  float r = v_shape.x;
  if (r > 0.0 || v_shape.y > 0.0) {
    vec2 q = abs(v_local) - v_half + vec2(r);
    float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
    float a = clamp(0.5 - d, 0.0, 1.0);
    if (v_shape.y > 0.0) a *= clamp(d + v_shape.y + 0.5, 0.0, 1.0);
    c.a *= a;
  }
  gl_FragColor = c;
})";

GLuint compile(GLenum type, const char* src) {
  const GLuint s = glCreateShader(type);
  glShaderSource(s, 1, &src, nullptr);
  glCompileShader(s);
  GLint ok = 0;
  glGetShaderiv(s, GL_COMPILE_STATUS, &ok);
  if (!ok) {
    char log[1024];
    glGetShaderInfoLog(s, sizeof log, nullptr, log);
    logx::error(std::string("shader: ") + log);
  }
  return s;
}

}  // namespace

bool Renderer::init(int width, int height) {
  w_ = width;
  h_ = height;
  program_ = glCreateProgram();
  glAttachShader(program_, compile(GL_VERTEX_SHADER, kVertex));
  glAttachShader(program_, compile(GL_FRAGMENT_SHADER, kFragment));
  const char* names[] = {"a_pos", "a_local", "a_half", "a_shape", "a_uv", "a_color", "a_mode"};
  for (GLuint i = 0; i < 7; ++i) glBindAttribLocation(program_, i, names[i]);
  glLinkProgram(program_);
  GLint ok = 0;
  glGetProgramiv(program_, GL_LINK_STATUS, &ok);
  if (!ok) {
    logx::error("the shader didn't link");
    return false;
  }
  u_screen_ = glGetUniformLocation(program_, "u_screen");
  u_tex_ = glGetUniformLocation(program_, "u_tex");
  glGenBuffers(1, &vbo_);
  glGenBuffers(1, &ibo_);
  std::vector<uint16_t> idx(kMaxQuads * 6);
  for (size_t q = 0; q < kMaxQuads; ++q) {
    const auto b = static_cast<uint16_t>(q * 4);
    const uint16_t six[] = {b, static_cast<uint16_t>(b + 1), static_cast<uint16_t>(b + 2), b, static_cast<uint16_t>(b + 2), static_cast<uint16_t>(b + 3)};
    std::copy(six, six + 6, idx.begin() + static_cast<std::ptrdiff_t>(q * 6));
  }
  glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo_);
  glBufferData(GL_ELEMENT_ARRAY_BUFFER, static_cast<GLsizeiptr>(idx.size() * sizeof(uint16_t)), idx.data(), GL_STATIC_DRAW);
  const uint8_t white[4] = {255, 255, 255, 255};
  white_ = make_texture(white, 1, 1, 4).id;
  verts_.reserve(kMaxQuads * 4);
  GLint bits = 0;
  glGetIntegerv(GL_STENCIL_BITS, &bits);
  stencil_ = bits > 0;
  logx::info("stencil bits: " + std::to_string(bits));
  return true;
}

Renderer::~Renderer() {
  if (program_) glDeleteProgram(program_);
  if (vbo_) glDeleteBuffers(1, &vbo_);
  if (ibo_) glDeleteBuffers(1, &ibo_);
  if (white_) glDeleteTextures(1, &white_);
}

void Renderer::begin(Color clear) {
  glViewport(0, 0, w_, h_);
  glDisable(GL_SCISSOR_TEST);
  glClearColor(clear.r / 255.f, clear.g / 255.f, clear.b / 255.f, clear.a / 255.f);
  if (stencil_) {
    glStencilMask(0xff);
    glClearStencil(0);
  }
  glClear(GL_COLOR_BUFFER_BIT | (stencil_ ? GL_STENCIL_BUFFER_BIT : 0));
  glDisable(GL_STENCIL_TEST);
  glEnable(GL_BLEND);
  glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
  glUseProgram(program_);
  glUniform2f(u_screen_, static_cast<float>(w_), static_cast<float>(h_));
  glUniform1i(u_tex_, 0);
  glActiveTexture(GL_TEXTURE0);
  glBindBuffer(GL_ARRAY_BUFFER, vbo_);
  glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo_);
  const auto stride = static_cast<GLsizei>(sizeof(Vertex));
  const auto at = [](size_t off) { return reinterpret_cast<const void*>(off); };
  for (GLuint i = 0; i < 7; ++i) glEnableVertexAttribArray(i);
  glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, stride, at(offsetof(Vertex, x)));
  glVertexAttribPointer(1, 2, GL_FLOAT, GL_FALSE, stride, at(offsetof(Vertex, lx)));
  glVertexAttribPointer(2, 2, GL_FLOAT, GL_FALSE, stride, at(offsetof(Vertex, hx)));
  glVertexAttribPointer(3, 2, GL_FLOAT, GL_FALSE, stride, at(offsetof(Vertex, radius)));
  glVertexAttribPointer(4, 2, GL_FLOAT, GL_FALSE, stride, at(offsetof(Vertex, u)));
  glVertexAttribPointer(5, 4, GL_UNSIGNED_BYTE, GL_TRUE, stride, at(offsetof(Vertex, rgba)));
  glVertexAttribPointer(6, 1, GL_FLOAT, GL_FALSE, stride, at(offsetof(Vertex, mode)));
  bound_ = 0;
  draw_calls_ = 0;
  clips_.clear();
}

void Renderer::end() {
  flush();
  last_draw_calls_ = draw_calls_;
}

void Renderer::flush() {
  if (verts_.empty()) return;
  glBindTexture(GL_TEXTURE_2D, bound_ ? bound_ : white_);
  glBufferData(GL_ARRAY_BUFFER, static_cast<GLsizeiptr>(verts_.size() * sizeof(Vertex)), verts_.data(), GL_STREAM_DRAW);
  glDrawElements(GL_TRIANGLES, static_cast<GLsizei>(verts_.size() / 4 * 6), GL_UNSIGNED_SHORT, nullptr);
  verts_.clear();
  ++draw_calls_;
}

void Renderer::quad(const Rect& r, Color c, float radius, float ring_w, const Rect& uv, float mode, GLuint tex) {
  if (c.a == 0) return;
  const Color cs[4] = {c, c, c, c};
  quad4(r, cs, radius, ring_w, uv, mode, tex);
}

void Renderer::quad4(const Rect& r, const Color (&c)[4], float radius, float ring_w, const Rect& uv, float mode, GLuint tex) {
  if (r.w <= 0 || r.h <= 0) return;
  if (tex != bound_ && mode > 0.5f) {
    flush();
    bound_ = tex;
  }
  if (verts_.size() >= kMaxQuads * 4) flush();
  // Rounded shapes get a pixel of room for their soft edge.
  const float pad = (radius > 0 || ring_w > 0) ? 1.f : 0.f;
  const float hx = r.w / 2, hy = r.h / 2;
  const float cx = r.x + hx, cy = r.y + hy;
  const float x0 = r.x - pad, y0 = r.y - pad, x1 = r.x + r.w + pad, y1 = r.y + r.h + pad;
  const float du = uv.w / r.w * pad, dv = uv.h / r.h * pad;
  const float u0 = uv.x - du, v0 = uv.y - dv, u1 = uv.x + uv.w + du, v1 = uv.y + uv.h + dv;
  const float rad = std::min(radius, std::min(hx, hy));
  const auto v = [&](float x, float y, float u, float vv, const Color& k) {
    // Turned: only the screen position moves; the shape's own coordinates (corners, ring) stay as they are.
    const float sx = turned_ ? turn_x_ + (x - turn_x_) * turn_cos_ - (y - turn_y_) * turn_sin_ : x;
    const float sy = turned_ ? turn_y_ + (x - turn_x_) * turn_sin_ + (y - turn_y_) * turn_cos_ : y;
    return Vertex{sx, sy, x - cx, y - cy, hx, hy, rad, ring_w, u, vv, {k.r, k.g, k.b, k.a}, mode};
  };
  verts_.push_back(v(x0, y0, u0, v0, c[0]));
  verts_.push_back(v(x1, y0, u1, v0, c[1]));
  verts_.push_back(v(x1, y1, u1, v1, c[2]));
  verts_.push_back(v(x0, y1, u0, v1, c[3]));
}

void Renderer::gradient(const Rect& r, ui::Dir to, std::initializer_list<Stop> stops) {
  if (stops.size() < 2 || r.w <= 0 || r.h <= 0) return;
  const bool across = to == ui::Dir::Left || to == ui::Dir::Right;
  const bool flip = to == ui::Dir::Left || to == ui::Dir::Up;
  const float len = across ? r.w : r.h;
  // The part of r between t0 and t1 (in the gradient's own direction).
  const auto band = [&](float t0, float t1) {
    float a = (flip ? 1 - t1 : t0) * len, b = (flip ? 1 - t0 : t1) * len;
    return across ? Rect{r.x + a, r.y, b - a, r.h} : Rect{r.x, r.y + a, r.w, b - a};
  };
  const Stop* s = stops.begin();
  const auto paint = [&](float t0, float t1, Color c0, Color c1) {
    if (t1 <= t0 || (c0.a == 0 && c1.a == 0)) return;
    // c0 is at t0's edge: left/top unless flipped.
    const Color a = flip ? c1 : c0, b = flip ? c0 : c1;
    const Color cs[4] = {a, across ? b : a, b, across ? a : b};
    quad4(band(t0, t1), cs, 0, 0, {0, 0, 1, 1}, 0, 0);
  };
  // Before the first stop and after the last, the end colours hold (as CSS).
  paint(0, std::clamp(s[0].at, 0.f, 1.f), s[0].c, s[0].c);
  for (size_t i = 1; i < stops.size(); ++i) paint(std::clamp(s[i - 1].at, 0.f, 1.f), std::clamp(s[i].at, 0.f, 1.f), s[i - 1].c, s[i].c);
  paint(std::clamp(s[stops.size() - 1].at, 0.f, 1.f), 1, s[stops.size() - 1].c, s[stops.size() - 1].c);
}

void Renderer::rect4(const Rect& r, const Color (&corners)[4], float radius) { quad4(r, corners, radius, 0, {0, 0, 1, 1}, 0, 0); }

void Renderer::turn(float deg, float cx, float cy) {
  const float a = deg * 3.14159265f / 180.f;
  turned_ = deg != 0;
  turn_cos_ = std::cos(a);
  turn_sin_ = std::sin(a);
  turn_x_ = cx;
  turn_y_ = cy;
}

void Renderer::rect(const Rect& r, Color c, float radius) { quad(r, c, radius, 0, {0, 0, 1, 1}, 0, 0); }
void Renderer::ring(const Rect& r, Color c, float radius, float width) { quad(r, c, radius, width, {0, 0, 1, 1}, 0, 0); }
void Renderer::image(const Rect& r, const Texture& t, const Rect& uv, float radius, Color tint) {
  if (t.id) quad(r, tint, radius, 0, uv, 1, t.id);
}
void Renderer::image_grey(const Rect& r, const Texture& t, const Rect& uv, float radius, Color tint) {
  if (t.id) quad(r, tint, radius, 0, uv, 3, t.id);
}
void Renderer::glyph(const Rect& r, GLuint atlas, const Rect& uv, Color c) { quad(r, c, 0, 0, uv, 2, atlas); }

void Renderer::push_clip(const Rect& r) {
  flush();
  Rect c = r;
  if (!clips_.empty()) {
    const Rect& p = clips_.back();
    const float x0 = std::max(c.x, p.x), y0 = std::max(c.y, p.y);
    const float x1 = std::min(c.x + c.w, p.x + p.w), y1 = std::min(c.y + c.h, p.y + p.h);
    c = {x0, y0, std::max(0.f, x1 - x0), std::max(0.f, y1 - y0)};
  }
  clips_.push_back(c);
  apply_clip();
}

void Renderer::pop_clip() {
  flush();
  if (!clips_.empty()) clips_.pop_back();
  apply_clip();
}

void Renderer::apply_clip() {
  if (clips_.empty()) {
    glDisable(GL_SCISSOR_TEST);
    return;
  }
  const Rect& c = clips_.back();
  glEnable(GL_SCISSOR_TEST);
  glScissor(static_cast<GLint>(c.x), static_cast<GLint>(static_cast<float>(h_) - c.y - c.h), static_cast<GLsizei>(c.w), static_cast<GLsizei>(c.h));
}

void Renderer::piece(const Pt (&p)[4], const Color (&k)[4]) {
  if (verts_.size() >= kMaxQuads * 4) flush();  // colour only: any bound texture is fine
  for (int i = 0; i < 4; ++i) verts_.push_back(Vertex{p[i].x, p[i].y, 0, 0, 0, 0, 0, 0, 0, 0, {k[i].r, k[i].g, k[i].b, k[i].a}, 0});
}

void Renderer::image4(const Pt (&p)[4], const Texture& t, const Pt (&uv)[4], const Color (&tint)[4]) {
  if (!t.id) return;
  if (t.id != bound_) {
    flush();
    bound_ = t.id;
  }
  if (verts_.size() >= kMaxQuads * 4) flush();
  for (int i = 0; i < 4; ++i)
    verts_.push_back(Vertex{p[i].x, p[i].y, 0, 0, 0, 0, 0, 0, uv[i].x, uv[i].y, {tint[i].r, tint[i].g, tint[i].b, tint[i].a}, 1});
}

void Renderer::tri(Pt a, Pt b, Pt c, Color k) {
  const Pt p[4] = {a, b, c, c};
  const Color ks[4] = {k, k, k, k};
  piece(p, ks);
}

void Renderer::fan(const Path& p) {
  for (const auto& c : p.contours())
    for (size_t i = 1; i + 1 < c.size(); ++i) tri(c[0], c[i], c[i + 1], theme::kWhite);
}

void Renderer::mask_add(const Path& p, int mask) {
  if (!stencil_) return;
  flush();
  // Each triangle of the fan flips the mask's bit: inside the outline ends flipped an odd number of times.
  glEnable(GL_STENCIL_TEST);
  glColorMask(GL_FALSE, GL_FALSE, GL_FALSE, GL_FALSE);
  const auto bit = static_cast<GLuint>(1u << std::clamp(mask, 0, 6));
  glStencilMask(bit);
  glStencilFunc(GL_ALWAYS, 0, 0xff);
  glStencilOp(GL_KEEP, GL_KEEP, GL_INVERT);
  fan(p);
  flush();
  glColorMask(GL_TRUE, GL_TRUE, GL_TRUE, GL_TRUE);
  glStencilMask(0);
  glDisable(GL_STENCIL_TEST);
}

void Renderer::mask_use(uint8_t masks) {
  if (!stencil_) {
    if (!warned_stencil_) logx::error("no stencil buffer: shapes are drawn uncut");
    warned_stencil_ = true;
    return;
  }
  flush();
  glEnable(GL_STENCIL_TEST);
  glStencilMask(0);
  glStencilFunc(GL_EQUAL, masks, masks);
  glStencilOp(GL_KEEP, GL_KEEP, GL_KEEP);
}

void Renderer::mask_end() {
  if (!stencil_) return;
  flush();
  // Cleared for the next shape (within the clip rectangle: shapes never reach past it).
  glStencilMask(0xff);
  glClear(GL_STENCIL_BUFFER_BIT);
  glDisable(GL_STENCIL_TEST);
}

void Renderer::mask_clear(int mask) {
  if (!stencil_) return;
  flush();
  glStencilMask(static_cast<GLuint>(1u << std::clamp(mask, 0, 6)));
  glClear(GL_STENCIL_BUFFER_BIT);
  glStencilMask(0);
}

void Renderer::fill(const Path& p, Color c) {
  if (p.empty() || c.a == 0) return;
  if (stencil_) {
    mask_add(p, 0);
    mask_use(1);
    rect(p.bounds(), c);
    mask_end();
  } else {
    // No stencil: a fan from each outline's middle (right for the shapes the app draws, which are star-shaped).
    for (const auto& ct : p.contours()) {
      Pt m{};
      for (const Pt& q : ct) m = {m.x + q.x, m.y + q.y};
      m = {m.x / static_cast<float>(ct.size()), m.y / static_cast<float>(ct.size())};
      for (size_t i = 0; i < ct.size(); ++i) tri(m, ct[i], ct[(i + 1) % ct.size()], c);
    }
  }
  // The soft edge: a pixel-wide strip outside each outline, fading out.
  const Color clear = c.with_alpha(0);
  for (const auto& ct : p.contours()) {
    const float out = signed_area(ct) > 0 ? -1.f : 1.f;  // which side is outside
    for (size_t i = 0, n = ct.size(); i < n; ++i) {
      const Pt a = ct[i], b = ct[(i + 1) % n];
      const float len = std::hypot(b.x - a.x, b.y - a.y);
      if (len < 1e-3f) continue;
      const float nx = (b.y - a.y) / len * out, ny = -(b.x - a.x) / len * out;
      const Pt q[4] = {a, b, {b.x + nx, b.y + ny}, {a.x + nx, a.y + ny}};
      const Color k[4] = {c, c, clear, clear};
      piece(q, k);
    }
  }
}

void Renderer::stroke(const Path& p, Color c, float width) {
  if (c.a == 0 || width <= 0) return;
  const float h = width / 2;
  const Color clear = c.with_alpha(0);
  for (size_t ci = 0; ci < p.contours().size(); ++ci) {
    // Points closer than a tenth of a pixel are one (a curve's flattening can repeat its end).
    std::vector<Pt> pts;
    for (const Pt& q : p.contours()[ci])
      if (pts.empty() || std::hypot(q.x - pts.back().x, q.y - pts.back().y) > 0.1f) pts.push_back(q);
    const bool closed = p.closed(ci) && pts.size() > 2;
    if (closed && std::hypot(pts.front().x - pts.back().x, pts.front().y - pts.back().y) <= 0.1f) pts.pop_back();
    const size_t n = pts.size();
    if (n < 2) continue;
    // One continuous strip: each point's offset is the mean of its two pieces' normals, lengthened at a bend
    // (a mitre, at most twice), so pieces neither overlap (no darker dots on a see-through line) nor leave gaps.
    std::vector<Pt> normal(n);
    const auto seg_normal = [&](size_t a, size_t b) {
      const float dx = pts[b].x - pts[a].x, dy = pts[b].y - pts[a].y, len = std::hypot(dx, dy);
      return Pt{-dy / len, dx / len};
    };
    for (size_t i = 0; i < n; ++i) {
      const bool has_prev = closed || i > 0, has_next = closed || i + 1 < n;
      const Pt a = has_prev ? seg_normal((i + n - 1) % n, i) : seg_normal(i, i + 1);
      const Pt b = has_next ? seg_normal(i, (i + 1) % n) : a;
      Pt m{a.x + b.x, a.y + b.y};
      const float ml = std::hypot(m.x, m.y);
      if (ml < 1e-3f) m = a;
      else {
        m = {m.x / ml, m.y / ml};
        const float cosh = m.x * a.x + m.y * a.y;  // cos of half the bend
        const float k = 1 / std::max(0.5f, cosh);
        m = {m.x * k, m.y * k};
      }
      normal[i] = m;
    }
    const auto off = [&](size_t i, float d) { return Pt{pts[i].x + normal[i].x * d, pts[i].y + normal[i].y * d}; };
    for (size_t i = 0, segs = closed ? n : n - 1; i < segs; ++i) {
      const size_t j = (i + 1) % n;
      const Pt core[4] = {off(i, h), off(j, h), off(j, -h), off(i, -h)};
      const Color kc[4] = {c, c, c, c};
      piece(core, kc);
      const Pt top[4] = {off(i, h + 1), off(j, h + 1), off(j, h), off(i, h)};
      const Color kt[4] = {clear, clear, c, c};
      piece(top, kt);
      const Pt bottom[4] = {off(i, -h), off(j, -h), off(j, -h - 1), off(i, -h - 1)};
      const Color kb[4] = {c, c, clear, clear};
      piece(bottom, kb);
    }
  }
}

void Renderer::punch(const Rect& r, float radius) {
  flush();
  // What's drawn there already goes (the window's colour and alpha multiplied by 1 - the shape's coverage).
  glBlendFuncSeparate(GL_ZERO, GL_ONE_MINUS_SRC_ALPHA, GL_ZERO, GL_ONE_MINUS_SRC_ALPHA);
  quad(r, theme::kBlack, radius, 0, {0, 0, 1, 1}, 0, 0);
  flush();
  glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
}

std::vector<uint8_t> Renderer::read_pixels() const {
  std::vector<uint8_t> px(static_cast<size_t>(w_) * static_cast<size_t>(h_) * 4);
  glReadPixels(0, 0, w_, h_, GL_RGBA, GL_UNSIGNED_BYTE, px.data());
  return px;
}

Texture make_texture(const uint8_t* pixels, int w, int h, int channels) {
  Texture t;
  glGenTextures(1, &t.id);
  glBindTexture(GL_TEXTURE_2D, t.id);
  glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
  const GLenum format = channels == 4 ? GL_RGBA : GL_RGB;
  glTexImage2D(GL_TEXTURE_2D, 0, static_cast<GLint>(format), w, h, 0, format, GL_UNSIGNED_BYTE, pixels);
  t.w = w;
  t.h = h;
  t.bytes = static_cast<size_t>(w) * static_cast<size_t>(h) * static_cast<size_t>(channels);
  return t;
}

void free_texture(Texture& t) {
  if (t.id) glDeleteTextures(1, &t.id);
  t = {};
}

}  // namespace gfx
