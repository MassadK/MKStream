#include "platform/window.h"

#include <SDL.h>

#include <cstdlib>

#ifdef MKS_WEBOS
#include <dlfcn.h>
#endif

#include "app/log.h"

namespace platform {

bool Window::open(const char* title, int width, int height) {
#ifdef MKS_WEBOS
  // The TV's Back and Exit keys come to the app (Back steps back; at the top it leaves).
  SDL_SetHint(SDL_HINT_WEBOS_ACCESS_POLICY_KEYS_BACK, "true");
  SDL_SetHint(SDL_HINT_WEBOS_ACCESS_POLICY_KEYS_EXIT, "true");
  SDL_SetHint(SDL_HINT_WEBOS_CURSOR_SLEEP_TIME, "5000");
#endif
  if (SDL_Init(SDL_INIT_VIDEO | SDL_INIT_EVENTS | SDL_INIT_TIMER) != 0) {
    logx::error(std::string("SDL couldn't start: ") + SDL_GetError());
    return false;
  }
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_ES);
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 2);
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 0);
  SDL_GL_SetAttribute(SDL_GL_RED_SIZE, 8);
  SDL_GL_SetAttribute(SDL_GL_GREEN_SIZE, 8);
  SDL_GL_SetAttribute(SDL_GL_BLUE_SIZE, 8);
  SDL_GL_SetAttribute(SDL_GL_ALPHA_SIZE, 8);  // a see-through window over the video plane
  SDL_GL_SetAttribute(SDL_GL_DOUBLEBUFFER, 1);
  // Filled shapes are cut out with the stencil buffer; a TV that has none still gets a window.
  SDL_GL_SetAttribute(SDL_GL_STENCIL_SIZE, 8);
  Uint32 flags = SDL_WINDOW_OPENGL | SDL_WINDOW_SHOWN;
#ifdef MKS_WEBOS
  flags |= SDL_WINDOW_FULLSCREEN;
#else
  if (std::getenv("MKS_FULLSCREEN")) flags |= SDL_WINDOW_FULLSCREEN_DESKTOP;
#endif
  window_ = SDL_CreateWindow(title, SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED, width, height, flags);
  if (!window_) {
    logx::error(std::string("No window with a stencil buffer (") + SDL_GetError() + "): trying without");
    SDL_GL_SetAttribute(SDL_GL_STENCIL_SIZE, 0);
    window_ = SDL_CreateWindow(title, SDL_WINDOWPOS_CENTERED, SDL_WINDOWPOS_CENTERED, width, height, flags);
  }
  if (!window_) {
    logx::error(std::string("No window: ") + SDL_GetError());
    return false;
  }
  gl_ = SDL_GL_CreateContext(window_);
  if (!gl_) {
    logx::error(std::string("No OpenGL ES 2: ") + SDL_GetError());
    return false;
  }
  if (SDL_GL_SetSwapInterval(1) != 0) logx::error("vsync is off: frames may tear");
  SDL_GL_GetDrawableSize(window_, &w_, &h_);
  SDL_ShowCursor(SDL_ENABLE);
  logx::info("window " + std::to_string(w_) + "x" + std::to_string(h_));
  return true;
}

Window::~Window() {
  if (gl_) SDL_GL_DeleteContext(gl_);
  if (window_) SDL_DestroyWindow(window_);
  SDL_Quit();
}

void Window::swap() { SDL_GL_SwapWindow(window_); }

void Window::show_cursor(bool on) {
#ifdef MKS_WEBOS
  using Fn = SDL_bool (*)(SDL_bool);
  static Fn fn = [] {
    Fn f = reinterpret_cast<Fn>(dlsym(RTLD_DEFAULT, "SDL_webOSCursorVisibility"));
    if (!f) logx::error("this TV's SDL can't hide the remote's cursor");
    return f;
  }();
  if (fn) fn(on ? SDL_TRUE : SDL_FALSE);
#else
  (void)on;
#endif
}

std::string Window::app_dir() {
  char* base = SDL_GetBasePath();  // .../bin/
  std::string dir = base ? base : "./";
  SDL_free(base);
  if (dir.size() > 4 && dir.compare(dir.size() - 4, 4, "bin/") == 0) dir.resize(dir.size() - 4);
  return dir;
}

std::string Window::assets_dir() {
  if (const char* env = std::getenv("MKS_ASSETS")) return std::string(env) + "/";
  return app_dir() + "assets/";
}

}  // namespace platform
