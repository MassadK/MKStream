// Remote keys, the Magic Remote's pointer and a keyboard, turned into the app's own actions.
#pragma once

#include <cstdint>
#include <string>

union SDL_Event;

namespace platform {

enum class Action : uint8_t {
  None, Up, Down, Left, Right, Ok, Back, Play, Pause, PlayPause, Stop, Rewind, Forward, ChannelUp, ChannelDown,
  Debug,       // the blue button (or 1): measurements on screen
  Screenshot,  // the yellow button (or 2): a picture of the screen sent to the PC
  Quit,
};

struct Input {
  Action action = Action::None;
  bool repeat = false;
  // Pointer: where it is (screen pixels), whether it moved, clicked, scrolled (wheel notches), or went away.
  bool pointer_moved = false, pointer_click = false, pointer_hidden = false, pointer_shown = false;
  bool pointer_down = false, pointer_up = false;
  float px = 0, py = 0;
  float wheel = 0;
  // Typing (a keyboard, or the TV's own keyboard when SDL text input is on): the characters typed (UTF-8);
  // `backspace` is the Backspace key (its action is still Back, for the remote's sake); `digit_key` marks 1/2 when
  // they came from a typing key, so a text field can take them instead of the measurements/screenshot shortcuts.
  std::string text;
  bool backspace = false;
  bool digit_key = false;
};

// One SDL event as an Input (Action::None when it means nothing to the app).
Input translate(const SDL_Event& e);

}  // namespace platform
