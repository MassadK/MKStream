// Full-screen video with the TV's own player (LG's media server, luna://com.webos.media), shown on the TV's video
// plane under the app's window. On a desktop build it only says it can't play.
#pragma once

#include <atomic>
#include <cstdint>
#include <memory>
#include <mutex>
#include <string>

#include "data/standstill.h"

namespace platform {

class Video {
 public:
  Video();
  ~Video();
  // Starts loading a URL (asynchronous). width/height: the video's own size (for the window's source rectangle);
  // start_ms: where to begin (sought once the TV's player has loaded it).
  // after_unload: a start right after a stop waits for the stopped video's decoder to be given back (the full-screen
  // player's fail-over from one way to the next). Not for previews: they switch clips at once, their crop set after.
  // how: LG's player finds its place in most videos when told twice, while loading and once loaded. In others it freezes then.
  // from_ms: the stream's own beginning is this far into the video. Every time given and told counts from the video's.
  enum class How { Both, Place, Seek };
  bool start(const std::string& url, int width, int height, int64_t start_ms = 0, bool after_unload = false, How how = How::Both, int64_t from_ms = 0);
  // Nothing to load yet, the PC is still making it: the last video stops, and this one waits at start_ms.
  void hold(int64_t start_ms);
  // Where on screen the picture goes (a preview in a box): x, y, w, h in screen pixels, filled edge to edge
  // (the video's middle kept, as CSS object-fit: cover). w = 0: the whole screen. Can move while it plays; the app
  // makes its window see-through there (gfx::Renderer::punch).
  struct Box {
    int x = 0, y = 0, w = 0, h = 0;
    bool operator==(const Box&) const = default;
  };
  void set_box(Box box);
  Box box() const { return box_; }
  // The picture inside the frame when the file has black bars baked in (the PC's cropdetect): x, y, w, h in the
  // file's pixels out of frame_w x frame_h. A box then crops from it, not from the whole frame. Cleared by start().
  void set_picture(Box picture, int frame_w, int frame_h);
  // Sound off or on.
  void set_muted(bool muted);
  bool muted() const { return muted_; }
  void play();
  void pause();
  void seek(int64_t ms);
  // 1, 1.25, 1.5, 2.
  void set_rate(float rate);
  void stop();
  // Once a frame: delivers the TV player's answers.
  void pump();
  // Plain words for the screen: "Loading…", "Playing", "Paused", "Ended", or what went wrong.
  std::string state() const;
  bool playing() const { return playing_; }
  bool ended() const { return ended_; }
  void unload_late(const std::string& load_answer);  // a load answered after its video closed
  bool failed() const { return failed_; }
  // It failed because what it was sent stopped coming, while it played or loaded: the same again may well work.
  bool cut_off() const { return failed_ && cut_off_; }
  bool buffering() const { return buffering_; }
  // A video is loaded (playing or paused) and hasn't failed: the app's window stays see-through over it.
  bool active() const { return active_ && !failed_; }
  // The picture has moved at least once (the position went past where it started): the stream really plays.
  bool shown() const { return shown_; }
  // For how long the picture has stood still although it should play.
  uint64_t still_ms() const;
  // A seek was asked for that the TV's player hasn't answered.
  bool seeking() const { return seeks_out_ > 0; }
  int64_t position_ms() const { return position_ms_; }
  // The clip's length as the TV's player reports it (0 until it does; for a trailer the PC doesn't measure).
  int64_t duration_ms() const { return duration_ms_; }

  // The picture's size as the TV's player decodes it, 0 until it says.
  int seen_width() const { return seen_w_; }
  int seen_height() const { return seen_h_; }

  // Called from LG's luna thread.
  void on_message(const char* kind, const std::string& json);
  // LG's player answered an unload (of any generation): the decoder it held is being given back.
  void unload_answered();
  // Each start and stop begins a new generation: answers to an earlier one (a load answered after Back) are dropped.
  unsigned generation() const { return gen_.load(); }

 private:
  std::atomic<unsigned> gen_{0};
  void call(const char* method, const std::string& payload);
  struct Luna;
  std::unique_ptr<Luna> luna_;
  mutable std::mutex mu_;
  std::string media_id_, window_id_, state_ = "Loading…";
  std::atomic<bool> playing_{false}, ended_{false}, failed_{false}, buffering_{false}, active_{false}, shown_{false};
  // pending_seek_: where to go once the TV's player has the video, -1 for nowhere.
  std::atomic<int64_t> position_ms_{0}, pending_seek_{-1}, started_at_{0}, duration_ms_{0};
  std::atomic<bool> loaded_{false}, cut_off_{false};
  data::Standstill still_;  // under mu_
  uint64_t time_told_at_ = 0;
  // Seeks LG's player hasn't answered, and when the last was asked: until then it still tells the place it left.
  std::atomic<int> seeks_out_{0};
  std::atomic<uint64_t> seek_asked_at_{0};
  // A computer has no TV player: the desktop build pretends to play (no picture) so the controls can be tried.
  bool fake_ = false;
  std::atomic<float> rate_{1};
  // The position between the TV player's currentTime events (webOS 6 sends few or none): counted from the last
  // known point while it plays. 0 = not counting.
  std::atomic<int64_t> clock_base_ms_{0};
  std::atomic<uint64_t> clock_since_{0};
  // When LG's player said it can't play a soundtrack and nothing has played since; 0 = never.
  std::atomic<uint64_t> doubt_at_{0};
  // The player told the video's size (it decodes a picture) or its time: a stream that plays, not just loads.
  std::atomic<bool> picture_known_{false}, reseeked_{false};
  // The start was sought at loadCompleted and the player said it's there; the first time it tells must agree.
  std::atomic<bool> sought_{false}, start_unproven_{false};
  // currentTime's unit: 0 not known yet, 1 ms, 1000 s (from two events some time apart).
  int time_scale_ = 0, time_events_ = 0;
  double time_first_ = 0;
  uint64_t time_first_at_ = 0;
  void clock_run(bool on);
  void clock_at(int64_t ms);
  uint64_t fake_tick_ = 0;
  // The window's source size, and the size the TV's player told (videoInfo).
  int src_w_ = 0, src_h_ = 0;
  Box box_{}, placed_{};
  float pic_x_ = 0, pic_y_ = 0, pic_w_ = 1, pic_h_ = 1;  // the picture inside the frame, as shares of it
  bool muted_ = false;
  void place();  // the window's source and screen rectangles from the video's size and the box
  // A start asked while the last video's unload is still on its way (a fail-over to the next way): LG's player gives
  // a 4K decoder to one video at a time, and the next one loaded too soon lost it ("VDEC resource is released by
  // policy action"). So it waits in pump() for the unload's answer (and a moment more), at most
  // kUnloadWaitMs. load() does the loading itself.
  struct Deferred {
    std::string url;
    int width = 0, height = 0;
    int64_t start_ms = 0;
  };
  bool deferred_ = false;
  Deferred later_;
  How how_ = How::Both;
  std::atomic<int64_t> from_ms_{0};
  std::atomic<bool> unloading_{false};
  std::atomic<uint64_t> unload_asked_at_{0}, unload_answered_at_{0};
  bool load(const std::string& url, int width, int height, int64_t start_ms);
  std::atomic<int> seen_w_{0}, seen_h_{0};
};

}  // namespace platform
