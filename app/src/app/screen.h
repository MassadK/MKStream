// A screen of the app. The app keeps a stack of them: Back closes the top one. At the bottom of the stack is a section,
// one of the places the menu on the left goes to.
#pragma once

#include <memory>
#include <optional>
#include <string>

#include "platform/input.h"
#include "ui/draw.h"

namespace app {

class Screen;

enum class Section { Welcome, SignIn, FirstLibraries, Movies, Shows, Anime, Settings };

// What a screen asks of the app after an input, or once an answer came.
struct Outcome {
  bool close = false;                  // close this screen (the last one leaves the app)
  bool menu = false;                   // the menu takes over: Left at the left edge
  bool leave = false;                  // Back with nothing left to go back to: the menu, and Back again leaves the app
  std::unique_ptr<Screen> open;        // a new screen on top
  std::optional<Section> go;           // this section instead of everything open
  std::string note;                    // a short message at the top
};

class Screen {
 public:
  virtual ~Screen() = default;
  virtual const char* name() const = 0;
  virtual void update(ui::Ctx&) {}
  virtual void draw(ui::Ctx&) = 0;
  virtual Outcome input(ui::Ctx&, const platform::Input&) = 0;
  // Asked every frame of the top screen: what an answer from the PC or the TV led to.
  virtual Outcome poll() { return {}; }
  // The screen above it closed.
  virtual void back_on_top() {}
  // A full-screen video under the UI: the app clears to transparent.
  virtual bool video() const { return false; }
  // Drawn over the screen below it (a dialog): the screens under it stay visible.
  virtual bool overlay() const { return false; }
  // The menu's icons stand at the left.
  virtual bool menu() const { return false; }
};

}  // namespace app
