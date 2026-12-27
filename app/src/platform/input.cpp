#include "platform/input.h"

#include <SDL.h>

#include <string>

#include "app/log.h"

namespace platform {
namespace {

Action from_key(SDL_Scancode sc, SDL_Keycode key) {
  switch (sc) {
    case SDL_SCANCODE_UP: return Action::Up;
    case SDL_SCANCODE_DOWN: return Action::Down;
    case SDL_SCANCODE_LEFT: return Action::Left;
    case SDL_SCANCODE_RIGHT: return Action::Right;
    case SDL_SCANCODE_RETURN:
    case SDL_SCANCODE_KP_ENTER:
    case SDL_SCANCODE_SELECT: return Action::Ok;
    case SDL_SCANCODE_ESCAPE:
    case SDL_SCANCODE_BACKSPACE:
    case SDL_SCANCODE_AC_BACK: return Action::Back;
    case SDL_SCANCODE_AUDIOPLAY: return Action::PlayPause;
    case SDL_SCANCODE_AUDIOSTOP: return Action::Stop;
    case SDL_SCANCODE_AUDIOREWIND: return Action::Rewind;
    case SDL_SCANCODE_AUDIOFASTFORWARD: return Action::Forward;
    case SDL_SCANCODE_1: return Action::Debug;
    case SDL_SCANCODE_2: return Action::Screenshot;
    case SDL_SCANCODE_PAGEUP: return Action::ChannelUp;
    case SDL_SCANCODE_PAGEDOWN: return Action::ChannelDown;
    default: break;
  }
#ifdef MKS_WEBOS
  switch (static_cast<int>(sc)) {
    case SDL_WEBOS_SCANCODE_BACK: return Action::Back;
    case SDL_WEBOS_SCANCODE_EXIT: return Action::Quit;
    case SDL_WEBOS_SCANCODE_CH_UP: return Action::ChannelUp;
    case SDL_WEBOS_SCANCODE_CH_DOWN: return Action::ChannelDown;
    case SDL_WEBOS_SCANCODE_BLUE: return Action::Debug;
    case SDL_WEBOS_SCANCODE_YELLOW: return Action::Screenshot;
    default: break;
  }
#endif
  switch (key) {
    case SDLK_AUDIOPLAY: return Action::PlayPause;
    case SDLK_AUDIOSTOP: return Action::Stop;
    default: break;
  }
  return Action::None;
}

}  // namespace

Input translate(const SDL_Event& e) {
  Input in;
  switch (e.type) {
    case SDL_QUIT:
      in.action = Action::Quit;
      break;
    case SDL_KEYDOWN: {
      in.action = from_key(e.key.keysym.scancode, e.key.keysym.sym);
      in.repeat = e.key.repeat != 0;
      in.backspace = e.key.keysym.scancode == SDL_SCANCODE_BACKSPACE;
      in.digit_key = e.key.keysym.scancode == SDL_SCANCODE_1 || e.key.keysym.scancode == SDL_SCANCODE_2;
      const int sc = static_cast<int>(e.key.keysym.scancode);
      if (in.action == Action::None && sc != 484 && sc != 485)  // 484/485: the Magic Remote's pointer shown/hidden
        logx::info("unknown key: scancode " + std::to_string(static_cast<int>(e.key.keysym.scancode)) + " key " + std::to_string(e.key.keysym.sym));
#ifdef MKS_WEBOS
      if (static_cast<int>(e.key.keysym.scancode) == SDL_WEBOS_SCANCODE_CURSOR_HIDE) in.pointer_hidden = true;
      if (static_cast<int>(e.key.keysym.scancode) == SDL_WEBOS_SCANCODE_CURSOR_SHOW) in.pointer_shown = true;
#endif
      break;
    }
    case SDL_TEXTINPUT:
      in.text = e.text.text;
      break;
    case SDL_MOUSEMOTION:
      in.pointer_moved = true;
      in.px = static_cast<float>(e.motion.x);
      in.py = static_cast<float>(e.motion.y);
      break;
    case SDL_MOUSEBUTTONUP:
    case SDL_MOUSEBUTTONDOWN:
      if (e.button.button == SDL_BUTTON_LEFT) {
        in.pointer_up = e.type == SDL_MOUSEBUTTONUP;
        in.pointer_click = in.pointer_down = !in.pointer_up;
        in.px = static_cast<float>(e.button.x);
        in.py = static_cast<float>(e.button.y);
      }
      break;
    case SDL_MOUSEWHEEL:
      in.wheel = static_cast<float>(e.wheel.y);
      break;
    default:
      break;
  }
  return in;
}

}  // namespace platform
