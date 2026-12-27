// The player: the TV plays the video on its own layer, this draws the controls and the subtitles over it.
#pragma once

#include <vector>

#include "app/screen.h"
#include "app/services.h"
#include "data/cues.h"
#include "data/video_item.h"

namespace features {

class PlayerScreen : public app::Screen {
 public:
  // at_ms: where to begin.
  PlayerScreen(app::Services& svc, data::VideoItem video, int64_t at_ms);
  ~PlayerScreen() override;
  const char* name() const override { return "player"; }
  bool video() const override { return true; }
  void update(ui::Ctx& c) override;
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;
  app::Outcome poll() override;

 private:
  enum class Btn { Subtitles, Back10, Play, Forward10, Service };
  struct Placed {
    Btn id;
    ui::Rect box;
  };
  static const std::vector<Placed>& buttons();
  std::string label(Btn b) const;

  void start(int64_t at_ms);
  app::Outcome press(Btn b, ui::Ctx& c);
  void toggle_play();
  void show(ui::Ctx& c);
  // One step through the video: the picture jumps kCommitMs after the last one. min_ms: at least this far.
  void nudge(int way, int64_t min_ms, bool repeat, float now);
  void seek_to(int64_t ms);
  void choose_subtitles(int track);  // -1 = off
  // Tells the PC where the video is, so Plex can go on from there on any device.
  void report(const char* state);
  int64_t length_ms() const;
  // Where the bar stands: where a move in progress would land, else where the video is.
  int64_t shown_ms() const { return pending_ >= 0 ? pending_ : svc_.video.position_ms(); }

  void draw_controls(ui::Ctx& c);
  void draw_moving_line(ui::Ctx& c);

  app::Services& svc_;
  data::VideoItem item_;
  std::vector<data::Cue> cues_;
  int track_ = -1;

  bool controls_ = true;
  float shown_at_ = -1;        // when the controls were last used; -1 = not drawn yet
  bool on_bar_ = false;        // the time bar is selected, not a button
  size_t focus_ = 0;

  float reported_at_ = 0;
  bool was_playing_ = false;

  int64_t pending_ = -1;       // a move in progress: where it would land
  float pending_at_ = 0;
  int64_t step_ = 0;
  int streak_ = 0, way_ = 0;
  float last_nudge_ = -1e9f;

  data::Alive alive_;
};

}  // namespace features
