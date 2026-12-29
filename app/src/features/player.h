// The player: the TV plays the video on its own layer, this draws the controls and the subtitles over it. An episode
// also has "Skip intro", and goes on with the next one.
#pragma once

#include <optional>
#include <string>
#include <utility>
#include <vector>

#include "app/screen.h"
#include "app/services.h"
#include "data/cues.h"
#include "data/subtitle_look.h"
#include "data/upscale.h"
#include "data/video_item.h"
#include "features/subtitle_panel.h"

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
  void back_on_top() override;

 private:
  enum class Btn { Subtitles, Back10, Play, Forward10, Upscale, Stats, Service };
  struct Placed {
    Btn id;
    ui::Rect box;
  };
  // One row, play in the exact middle of the screen. Which ones there are depends on the video.
  std::vector<Placed> buttons() const;
  void select(Btn b);
  std::string label(Btn b) const;

  // Plays it from here: as it is, or upscaled when that is on, once the PC has begun.
  void begin(int64_t at_ms);
  void start(int64_t at_ms);  // as it is
  // The next episode in place of this one: the TV has one video at a time, so the player stays and changes what it plays.
  void go_on(data::VideoItem next);
  void follow_episode(ui::Ctx& c);  // shows the next episode when the credits begin, and counts down
  bool intro_shown() const;
  app::Outcome press_next();
  app::Outcome next_input(const platform::Input& in);
  app::Outcome press(Btn b, ui::Ctx& c);
  void toggle_play();
  void show(ui::Ctx& c);
  // One step through the video: the picture jumps kCommitMs after the last one. min_ms: at least this far.
  void nudge(int way, int64_t min_ms, bool repeat, float now);
  void seek_to(int64_t ms);
  void choose_subtitles(int track);  // -1 = off
  void search_subtitles();           // on the internet, through the PC
  void get_subtitles(size_t find);   // one of those found
  void complain(const std::string& what);   // over the video, or in the subtitles' panel while that is open
  void speak(const std::string& language);  // changes the language: the video starts again where it is
  void ask_cues();                   // its lines from the PC, and again while it still finds more
  int usual_subtitles() const;       // what the owner chose before, else Arabic or English
  void draw_subtitles(ui::Ctx& c, const ui::SubtitlePlace& at);
  void draw_beside_panel(ui::Ctx& c);  // what stays while the subtitles' panel is open
  data::Rows stats() const;
  void follow_sent(float now);         // asks the PC how the converting goes, while the small print shows
  void save_look();
  // Tells the PC where the video is, so Plex can go on from there on any device.
  void report(const char* state);

  // Upscaling, for anime. The PC needs a few seconds to begin: what plays goes on meanwhile.
  void ask_upscaled();
  void play_upscaled(const data::Upscaled& up);
  void load_upscaled(int64_t at_ms);
  void move_upscaled(int64_t to_ms);  // the PC begins anew there, and nothing plays until it has
  // The PC's list begins where the video was asked for: any other place needs another list.
  bool own_list() const { return up_held_ || (up_ == Up::On && up_now_.begin == data::Upscaled::Begin::List); }
  void skip(int64_t by_ms);
  void leave_upscaled(const std::string& why, int64_t still_ms = 0);  // back to the video as it is; why: "" when the owner turned it off; still_ms: how long the picture had stood still
  void follow_upscale(float now);
  bool upscaled() const { return up_ == Up::On && !up_plain_; }
  int64_t length_ms() const;
  // Where the bar stands: where a move in progress would land, else where the video is.
  int64_t shown_ms() const { return pending_ >= 0 ? pending_ : svc_.video.position_ms(); }

  void draw_controls(ui::Ctx& c);
  void draw_moving_line(ui::Ctx& c);
  void draw_intro(ui::Ctx& c);
  void draw_next(ui::Ctx& c);

  app::Services& svc_;
  data::VideoItem item_;
  std::vector<data::Cue> cues_;
  int track_ = -1;
  bool cues_done_ = true, asking_cues_ = false;
  float last_ms_ = 0;             // the time at the last frame
  float cues_again_at_ = 0;       // when to ask for the rest
  std::string wanted_, note_;     // the label the owner chose; a message to show
  bool subtitles_off_ = false;    // the owner turned them off
  data::SubtitleLook look_;
  std::string saved_look_;        // as the PC has it, "" until it said
  SubtitlePanel::Online online_;
  int language_asks_ = 0;
  int language_ask_ = 0;          // the same for the language, 0 when none is on its way
  int online_ask_ = 0;            // only the newest ask's answer counts
  bool panel_ = false;            // the subtitles' panel is open
  bool stats_ = false;            // the small print is on
  data::Rows sent_;               // what the PC said last of the converting
  std::string sent_from_;         // where it is asked, "" when nothing is converted
  float sent_again_at_ = 0;
  bool asking_sent_ = false;

  bool controls_ = true;
  float shown_at_ = -1;        // when the controls were last used; -1 = not drawn yet
  bool on_bar_ = false;        // the time bar is selected, not a button
  size_t focus_ = 0;

  float reported_at_ = 0;
  float again_at_ = -1e9f;     // when a video that was cut off was last loaded again
  bool was_playing_ = false;

  int64_t pending_ = -1;       // a move in progress: where it would land
  float pending_at_ = 0;
  int64_t step_ = 0;
  int streak_ = 0, way_ = 0;
  float last_nudge_ = -1e9f;

  bool intro_left_ = false;    // Back was pressed on "Skip intro"
  ui::Rect intro_{};

  // The next episode's picture and countdown over the credits. Left alone, it comes back when the video ends.
  enum class Next { Not, Shown, Left };
  Next next_ = Next::Not;
  float next_wait_ = 0;        // how long it still waits
  int next_answer_ = 0;        // 0 play now, 1 the credits (or not now)
  ui::Rect next_answers_[2]{};
  bool next_asked_ = false, next_wanted_ = false;
  std::optional<data::VideoItem> next_video_;  // once the PC described it
  std::string next_problem_;

  enum class Up { Off, Asked, On };
  Up up_ = Up::Off;
  bool up_plain_ = false;      // what the PC makes is not upscaled, only turned into something the TV can play
  bool up_held_ = false;       // nothing plays until the PC answers
  bool up_paused_ = false;     // it was paused when the picture or the language changed
  int up_ask_ = 0;             // only the newest ask's answer counts
  data::UpscaleWatch up_watch_;
  data::Upscaled up_now_;  // what plays while it is on
  int up_stills_ = 0;  // how often its picture stood still

  data::Alive alive_;
};

}  // namespace features
