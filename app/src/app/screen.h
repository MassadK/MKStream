// A screen of the app. The app keeps a stack of them: Back closes the top one.
#pragma once

#include <memory>
#include <string>

#include "platform/input.h"
#include "ui/draw.h"

namespace app {

class Screen;

// What a screen asks of the app after an input.
struct Outcome {
  bool close = false;                  // close this screen (the last one leaves the app)
  std::unique_ptr<Screen> open;        // a new screen on top
  std::string note;                    // a short message at the top
};

class Screen {
 public:
  virtual ~Screen() = default;
  virtual const char* name() const = 0;
  virtual void update(ui::Ctx&) {}
  virtual void draw(ui::Ctx&) = 0;
  virtual Outcome input(ui::Ctx&, const platform::Input&) = 0;
  // A full-screen video under the UI: the app clears to transparent.
  virtual bool video() const { return false; }
  // Drawn over the screen below it (a dialog): the screens under it stay visible.
  virtual bool overlay() const { return false; }
  // A message the screen wants shown that came from the PC or the TV rather than a key ("" for none).
  virtual std::string take_note() { return ""; }
};

}  // namespace app
