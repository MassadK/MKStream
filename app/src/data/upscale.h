// Upscaling anime to 4K, which the PC does: what it answers, and whether it keeps up.
#pragma once

#include <cstdint>
#include <string>
#include <string_view>

namespace data {

// The upscaled video the PC has begun to make.
struct Upscaled {
  // How the TV gets to a place in the middle. List: what it plays begins there, and a move loads another one; the others play the whole video.
  enum class Begin { List, Place, Seek, Both };
  std::string path;
  std::string note;  // something to know about it ("" for none)
  int width = 0, height = 0;
  int64_t from_ms = 0;  // where in the video its beginning is
  Begin begin = Begin::Both;
};

// path is "" when the answer can't be read.
Upscaled read_upscaled(std::string_view json);

// Watches the upscaled video, to give it up when the picture doesn't come or stops again and again.
class UpscaleWatch {
 public:
  enum class Verdict { Fine, NeverCame, TooSlow };
  // The video begins, or jumps: it may take a while.
  void moved(float now) {
    moved_at_ = last_ = now;
    came_ = false;
  }
  // Once a frame. waiting: the picture isn't there. paused: nobody waits for it.
  Verdict look(float now, bool waiting, bool paused);

 private:
  float moved_at_ = 0, last_ = 0, waited_ = 0;
  bool came_ = false;
};

}  // namespace data
