#include "gfx/path.h"

#include <algorithm>
#include <cmath>
#include <limits>

namespace gfx {
namespace {
constexpr float kPi = 3.14159265358979f;
float dist(Pt a, Pt b) { return std::hypot(b.x - a.x, b.y - a.y); }
}  // namespace

Path::Path(float scale, float dx, float dy, float turn_deg, float ox, float oy) : scale_(scale), dx_(dx), dy_(dy) {
  if (turn_deg != 0) {
    turned_ = true;
    cos_ = std::cos(turn_deg * kPi / 180);
    sin_ = std::sin(turn_deg * kPi / 180);
    ox_ = ox;
    oy_ = oy;
  }
}

int Path::pieces(float length_px) { return std::clamp(static_cast<int>(std::ceil(length_px / 3.f)), 2, 96); }

std::vector<Pt>& Path::current() {
  if (!open_) {
    contours_.push_back({at(last_.x, last_.y)});
    closed_.push_back(false);
    start_ = last_;
    open_ = true;
  }
  return contours_.back();
}

Path& Path::move(float x, float y) {
  open_ = false;
  last_ = start_ = {x, y};
  return *this;
}

Path& Path::line(float x, float y) {
  current().push_back(at(x, y));
  last_ = {x, y};
  return *this;
}

Path& Path::quad(float cx, float cy, float x, float y) {
  auto& c = current();
  const Pt p0 = last_, p1{cx, cy}, p2{x, y};
  const int n = pieces((dist(p0, p1) + dist(p1, p2)) * scale_);
  for (int i = 1; i <= n; ++i) {
    const float t = static_cast<float>(i) / static_cast<float>(n), u = 1 - t;
    c.push_back(at(u * u * p0.x + 2 * u * t * p1.x + t * t * p2.x, u * u * p0.y + 2 * u * t * p1.y + t * t * p2.y));
  }
  last_ = p2;
  return *this;
}

Path& Path::cubic(float c1x, float c1y, float c2x, float c2y, float x, float y) {
  auto& c = current();
  const Pt p0 = last_, p1{c1x, c1y}, p2{c2x, c2y}, p3{x, y};
  const int n = pieces((dist(p0, p1) + dist(p1, p2) + dist(p2, p3)) * scale_);
  for (int i = 1; i <= n; ++i) {
    const float t = static_cast<float>(i) / static_cast<float>(n), u = 1 - t;
    const float a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
    c.push_back(at(a * p0.x + b * p1.x + d * p2.x + e * p3.x, a * p0.y + b * p1.y + d * p2.y + e * p3.y));
  }
  last_ = p3;
  return *this;
}

Path& Path::arc(float rx, float ry, float turn_deg, bool large, bool sweep, float x, float y) {
  // SVG 1.1 F.6.5: from the two end points to the ellipse's centre and angles.
  const Pt p0 = last_, p1{x, y};
  rx = std::fabs(rx);
  ry = std::fabs(ry);
  if (rx == 0 || ry == 0 || (p0.x == p1.x && p0.y == p1.y)) return line(x, y);
  const float phi = turn_deg * kPi / 180, cs = std::cos(phi), sn = std::sin(phi);
  const float hx = (p0.x - p1.x) / 2, hy = (p0.y - p1.y) / 2;
  const float x1 = cs * hx + sn * hy, y1 = -sn * hx + cs * hy;
  // Radii too small for the two points grow just enough.
  if (const float k = x1 * x1 / (rx * rx) + y1 * y1 / (ry * ry); k > 1) {
    rx *= std::sqrt(k);
    ry *= std::sqrt(k);
  }
  const float num = rx * rx * ry * ry - rx * rx * y1 * y1 - ry * ry * x1 * x1;
  const float den = rx * rx * y1 * y1 + ry * ry * x1 * x1;
  float co = std::sqrt(std::max(0.f, num / den));
  if (large == sweep) co = -co;
  const float cx1 = co * rx * y1 / ry, cy1 = -co * ry * x1 / rx;
  const float cx = cs * cx1 - sn * cy1 + (p0.x + p1.x) / 2, cy = sn * cx1 + cs * cy1 + (p0.y + p1.y) / 2;
  const auto angle = [](float ux, float uy, float vx, float vy) {
    const float a = std::atan2(ux * vy - uy * vx, ux * vx + uy * vy);
    return a;
  };
  const float t1 = angle(1, 0, (x1 - cx1) / rx, (y1 - cy1) / ry);
  float dt = angle((x1 - cx1) / rx, (y1 - cy1) / ry, (-x1 - cx1) / rx, (-y1 - cy1) / ry);
  if (!sweep && dt > 0) dt -= 2 * kPi;
  if (sweep && dt < 0) dt += 2 * kPi;
  auto& c = current();
  const int n = pieces(std::fabs(dt) * std::max(rx, ry) * scale_);
  for (int i = 1; i <= n; ++i) {
    const float t = t1 + dt * static_cast<float>(i) / static_cast<float>(n);
    const float ex = rx * std::cos(t), ey = ry * std::sin(t);
    c.push_back(i == n ? at(p1.x, p1.y) : at(cs * ex - sn * ey + cx, sn * ex + cs * ey + cy));
  }
  last_ = p1;
  return *this;
}

Path& Path::close() {
  if (open_) {
    closed_.back() = true;
    open_ = false;
  }
  last_ = start_;
  return *this;
}

Path& Path::ellipse(float cx, float cy, float rx, float ry) {
  move(cx + rx, cy);
  arc(rx, ry, 0, false, true, cx - rx, cy);
  arc(rx, ry, 0, false, true, cx + rx, cy);
  return close();
}

ui::Rect Path::bounds() const {
  float x0 = std::numeric_limits<float>::max(), y0 = x0, x1 = -x0, y1 = -x0;
  for (const auto& c : contours_)
    for (const Pt& p : c) {
      x0 = std::min(x0, p.x);
      y0 = std::min(y0, p.y);
      x1 = std::max(x1, p.x);
      y1 = std::max(y1, p.y);
    }
  return x1 < x0 ? ui::Rect{} : ui::Rect{x0, y0, x1 - x0, y1 - y0};
}

bool Path::empty() const {
  return std::none_of(contours_.begin(), contours_.end(), [](const auto& c) { return c.size() >= 2; });
}

float signed_area(const std::vector<Pt>& pts) {
  float a = 0;
  for (size_t i = 0, n = pts.size(); i < n; ++i) {
    const Pt& p = pts[i];
    const Pt& q = pts[(i + 1) % n];
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

}  // namespace gfx
