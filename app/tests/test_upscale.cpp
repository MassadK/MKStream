#include "check.h"
#include "data/upscale.h"
#include "data/video_item.h"

using data::UpscaleWatch;

namespace {
// From one time to another at 50 frames a second; the first verdict that isn't fine.
UpscaleWatch::Verdict run(UpscaleWatch& w, float from, float to, bool waiting, bool paused = false) {
  for (float t = from; t < to; t += 20)
    if (const auto v = w.look(t, waiting, paused); v != UpscaleWatch::Verdict::Fine) return v;
  return UpscaleWatch::Verdict::Fine;
}
}  // namespace

TEST("upscaling is given up when the picture never comes") {
  UpscaleWatch w;
  w.moved(1000);
  CHECK(run(w, 1000, 30'000, true) == UpscaleWatch::Verdict::Fine);
  CHECK(run(w, 30'000, 40'000, true) == UpscaleWatch::Verdict::NeverCame);
}

TEST("upscaling is given up when it stops again and again, not for a jump or a pause") {
  UpscaleWatch w;
  w.moved(0);
  CHECK(run(w, 0, 5000, true) == UpscaleWatch::Verdict::Fine);
  CHECK(run(w, 5000, 60'000, false) == UpscaleWatch::Verdict::Fine);
  w.moved(60'000);
  CHECK(run(w, 60'000, 72'000, true) == UpscaleWatch::Verdict::Fine);
  CHECK(run(w, 72'000, 80'000, false) == UpscaleWatch::Verdict::Fine);
  CHECK(run(w, 80'000, 200'000, true, true) == UpscaleWatch::Verdict::Fine);
  // Three stops of three seconds.
  CHECK(run(w, 200'000, 203'000, true) == UpscaleWatch::Verdict::Fine);
  CHECK(run(w, 203'000, 220'000, false) == UpscaleWatch::Verdict::Fine);
  CHECK(run(w, 220'000, 223'000, true) == UpscaleWatch::Verdict::Fine);
  CHECK(run(w, 223'000, 240'000, false) == UpscaleWatch::Verdict::Fine);
  CHECK(run(w, 240'000, 243'000, true) == UpscaleWatch::Verdict::TooSlow);
}

TEST("only anime can be upscaled, and the PC remembers that it is on") {
  const auto v = data::read_video_item(R"({"title":"One","path":"/x","upscale":{"ask":"/api/episodes/1/upscale","on":true}})");
  CHECK_EQ(v.upscale, std::string("/api/episodes/1/upscale"));
  CHECK(v.upscale_on);
  CHECK(v.prepare.empty());
  CHECK_EQ(data::read_video_item(R"({"title":"One","path":"/x","prepare":"/api/episodes/1/converted"})").prepare, std::string("/api/episodes/1/converted"));
  CHECK(data::read_video_item(R"({"title":"One","path":"/x","upscale":null})").upscale.empty());
  const auto up = data::read_upscaled(R"({"path":"/stream/episode/1/upscaled.m3u8","width":3840,"height":2160,"note":""})");
  CHECK_EQ(up.path, std::string("/stream/episode/1/upscaled.m3u8"));
  CHECK_EQ(up.height, 2160);
  CHECK(up.begin == data::Upscaled::Begin::Both);
  const auto list = data::read_upscaled(R"({"path":"/stream/episode/1/upscaled-29.m3u8","fromMs":58058,"begin":"list","width":3840,"height":2160,"note":""})");
  CHECK(list.begin == data::Upscaled::Begin::List);
  CHECK_EQ(list.from_ms, 58058);
}
