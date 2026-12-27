// The app's one full-screen window with an OpenGL ES 2 context (SDL2; on the TV, LG's webOS build of SDL).
#pragma once

#include <string>

struct SDL_Window;

namespace platform {

class Window {
 public:
  bool open(const char* title, int width, int height);
  ~Window();
  void swap();
  int width() const { return w_; }
  int height() const { return h_; }
  // Where the app's own files are (fonts, pictures): beside the program on the TV, or MKS_ASSETS on a desktop.
  static std::string assets_dir();
  static std::string app_dir();
  // The Magic Remote's cursor shown or hidden (LG's SDL_webOSCursorVisibility, looked up when first needed so a TV
  // whose SDL lacks it still starts). Nothing on a desktop.
  static void show_cursor(bool on);

 private:
  SDL_Window* window_ = nullptr;
  void* gl_ = nullptr;
  int w_ = 0, h_ = 0;
};

}  // namespace platform
