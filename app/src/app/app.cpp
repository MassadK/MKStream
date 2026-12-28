// Start-up and the main loop: starts the helper or finds the PC, keeps the stack of screens, hands inputs to the top one, draws.
#include "app/app.h"

#include <SDL.h>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <future>
#include <memory>
#include <sstream>
#include <thread>
#include <vector>

#include "app/log.h"
#include "app/menu.h"
#include "app/request.h"
#include "app/screen.h"
#include "app/sections.h"
#include "app/server.h"
#include "app/services.h"
#include "data/images.h"
#include "data/reporter.h"
#include "gfx/icons.h"
#include "gfx/text.h"
#include "platform/helper.h"
#include "platform/luna.h"
#include "platform/window.h"
#include "stb_image_write.h"
#include "theme/theme.h"
#include "ui/cursor_rule.h"

namespace app {

using namespace theme;
using platform::Action;
using Clock = std::chrono::steady_clock;

namespace {

// Picture memory: the TV closes an app that uses too much.
constexpr size_t kTextureBudget = 160u << 20, kJpegBudget = 48u << 20;
constexpr float kReportMs = 5000;

float ms_since(Clock::time_point t) { return std::chrono::duration<float, std::milli>(Clock::now() - t).count(); }

// see_through: keeps the window's alpha, so a test can lay the picture over a frame of the video.
std::vector<uint8_t> png_of_screen(const gfx::Renderer& r, int w, int h, bool see_through) {
  const std::vector<uint8_t> px = r.read_pixels();
  std::vector<uint8_t> flipped(px.size());  // GL rows are bottom-first
  const size_t row = static_cast<size_t>(w) * 4;
  for (size_t y = 0; y < static_cast<size_t>(h); ++y)
    std::copy_n(px.begin() + static_cast<std::ptrdiff_t>((static_cast<size_t>(h) - 1 - y) * row), row, flipped.begin() + static_cast<std::ptrdiff_t>(y * row));
  if (!see_through)
    for (size_t i = 3; i < flipped.size(); i += 4) flipped[i] = 255;
  std::vector<uint8_t> png;
  stbi_write_png_to_func(
      [](void* ctx, void* data, int size) {
        const auto* b = static_cast<const uint8_t*>(data);
        static_cast<std::vector<uint8_t>*>(ctx)->insert(static_cast<std::vector<uint8_t>*>(ctx)->end(), b, b + size);
      },
      &png, w, h, 4, flipped.data(), w * 4);
  return png;
}

// A scripted run for the desktop build: MKS_KEYS="3000:Down,3200:Ok,4000:shot=/tmp/a.png,6000:quit" (ms since start).
struct Script {
  struct Step {
    float at;
    std::string what;
  };
  std::vector<Step> steps;
  size_t next = 0;
  explicit Script(const char* text) {
    std::stringstream s(text ? text : "");
    for (std::string item; std::getline(s, item, ',');)
      if (const auto colon = item.find(':'); colon != std::string::npos) steps.push_back({std::stof(item.substr(0, colon)), item.substr(colon + 1)});
  }
};

platform::Input scripted(const std::string& what) {
  platform::Input in;
  constexpr std::pair<const char*, Action> kNames[] = {{"Up", Action::Up},     {"Down", Action::Down}, {"Left", Action::Left},           {"Right", Action::Right},
                                                       {"Ok", Action::Ok},     {"Back", Action::Back}, {"PlayPause", Action::PlayPause}, {"Stop", Action::Stop},
                                                       {"Rewind", Action::Rewind}, {"Forward", Action::Forward}};
  for (const auto& [name, action] : kNames)
    if (what == name) in.action = action;
  if (what.starts_with("point=")) in.pointer_moved = std::sscanf(what.c_str() + 6, "%fx%f", &in.px, &in.py) == 2;
  if (what.starts_with("click=")) in.pointer_click = std::sscanf(what.c_str() + 6, "%fx%f", &in.px, &in.py) == 2;
  if (what.starts_with("wheel=")) std::sscanf(what.c_str() + 6, "%f@%fx%f", &in.wheel, &in.px, &in.py);
  return in;
}

bool is_arrow(Action a) { return a == Action::Up || a == Action::Down || a == Action::Left || a == Action::Right; }

// Before the PC is found: the name, and what is happening.
void draw_waiting(ui::Ctx& c, const std::string& status) {
  ui::app_name(c, (kScreenW - ui::app_name_width(100)) / 2, 440, 100);
  c.text.draw_centered(c.r, {Font::Regular, 27, kMuted}, kScreenW / 2, 570, status);
}

// Frame times since the last report, for the PC's log.
struct Frames {
  std::vector<float> ms;
  void report(const char* screen) {
    if (ms.size() < 10) return;
    std::sort(ms.begin(), ms.end());
    char b[160];
    std::snprintf(b, sizeof b, R"({"kind":"frames","screen":"%s","count":%zu,"p50":%.1f,"p95":%.1f,"max":%.1f})", screen, ms.size(),
                  static_cast<double>(ms[ms.size() / 2]), static_cast<double>(ms[ms.size() * 95 / 100]), static_cast<double>(ms.back()));
    logx::json_line(b);
    ms.clear();
  }
};

}  // namespace

int run() {
  logx::install_crash_log();
  logx::info("MKStream " MKS_VERSION " starting");
  platform::Helper helper;
  helper.start(platform::Window::app_dir());
  platform::Window window;
  if (!window.open("MKStream", static_cast<int>(kScreenW), static_cast<int>(kScreenH))) return 1;
  gfx::Renderer renderer;
  if (!renderer.init(window.width(), window.height())) return 1;
  gfx::Text text;
  if (!text.init(platform::Window::assets_dir() + "fonts/")) return 1;
  gfx::Icons icons;
  if (!icons.load(platform::Window::assets_dir())) logx::error("icons missing");
  SDL_StopTextInput();

  const auto start = Clock::now();
  auto last_frame = start;
  std::string status = helper.there() ? "" : "Looking for the PC…";
  // A helper that never answers (a TV it doesn't run on) leaves the PC, as before.
  const auto find = [on_tv = helper.there()] {
    if (on_tv)
      if (Server s = wait_for_helper(platform::Helper::kPort); !s.host.empty()) return s;
    return find_server(platform::Window::app_dir());
  };
  auto finding = std::async(std::launch::async, find);
  data::Images no_images("", 0, 0, 0, 0);  // until the PC is found
  std::unique_ptr<data::Images> images;
  std::unique_ptr<data::Reporter> reporter;
  Services svc;
  std::vector<std::unique_ptr<Screen>> stack;  // after svc: the screens go first
  data::Alive alive;
  Menu menu;
  ui::Toast toast;
  ui::CursorRule cursor;
  Script script(std::getenv("MKS_KEYS"));
  Frames frames;
  float last_report = 0;

  bool running = true;

  const auto ask_plex_servers = [&] {
    request<std::vector<data::PlexServer>>(svc, alive, {"/api/servers", "", true}, data::read_plex_servers, [&svc](std::vector<data::PlexServer> all, const std::string& problem) {
      if (problem.empty()) svc.plex_servers = std::move(all);
    });
  };
  const auto go_to = [&](Section s) {
    menu.set_current(s);
    menu.close();
    stack.clear();  // before the new one: a player must let go of the TV's video first
    stack.push_back(make_section(svc, s));
    ask_plex_servers();
  };
  const auto go_to_server = [&](const data::PlexServer& server) {
    for (auto& s : svc.plex_servers) s.chosen = s.id == server.id;
    menu.close();
    stack.clear();
    stack.push_back(make_opening(svc, server, menu.current()));
    ask_plex_servers();
  };
  const auto open_menu = [&](bool leaving) {
    menu.open(leaving);
    ask_plex_servers();
  };
  // What a screen asked for. The top one closes before anything opens in its place.
  const auto follow = [&](Outcome out, float now, float note_ms) {
    if (!out.note.empty()) toast.show(out.note, now, note_ms);
    if (out.go) return go_to(*out.go);
    if (out.close) {
      stack.pop_back();
      if (stack.empty()) running = false;
      else if (!out.open) stack.back()->back_on_top();
    }
    if (out.open) stack.push_back(std::move(out.open));
    if ((out.menu || out.leave) && !stack.empty() && stack.back()->menu()) open_menu(out.leave);
    else if (out.leave) running = false;
  };

  while (running) {
    const float now = ms_since(start), dt = ms_since(last_frame);
    last_frame = Clock::now();

    if (!images && finding.wait_for(std::chrono::seconds(0)) == std::future_status::ready) {
      const Server server = finding.get();
      if (server.host.empty()) {
        status = "The PC isn't answering. Start MKStream on the PC with start.cmd.";
        finding = std::async(std::launch::async, [find] {
          std::this_thread::sleep_for(std::chrono::seconds(3));
          return find();
        });
      } else {
        logx::info(server.host == "127.0.0.1" ? "the helper on the TV answers" : "the PC is found");
        svc.server = server;
        images = std::make_unique<data::Images>(server.host, server.port, 3, kTextureBudget, kJpegBudget);
        reporter = std::make_unique<data::Reporter>(server.host, server.port);
        go_to(Section::Welcome);
      }
    }

    std::vector<platform::Input> inputs;
    for (SDL_Event e; SDL_PollEvent(&e);) inputs.push_back(platform::translate(e));
    std::string shot_file;
    for (; script.next < script.steps.size() && script.steps[script.next].at <= now; ++script.next) {
      const std::string& what = script.steps[script.next].what;
      if (what == "quit") running = false;
      else if (what.starts_with("shot=")) shot_file = what.substr(5);
      else inputs.push_back(scripted(what));
    }

    helper.watch();
    platform::luna::pump();
    svc.video.pump();
    svc.worker.run_done();
    svc.orderly.run_done();
    if (images) images->next_frame();

    ui::Ctx ctx{renderer, text, icons, images ? *images : no_images, now, dt};
    bool send_shot = false;
    for (const auto& in : inputs) {
      if (in.action == Action::Quit) running = false;
      if (in.action == Action::Screenshot) {
        send_shot = !in.repeat;
        continue;
      }
      // The Magic Remote's cursor goes when an arrow is used and comes back when the pointer really moves.
      if (in.pointer_shown || in.pointer_hidden) cursor.tv_shown(in.pointer_shown);
      if (is_arrow(in.action) && cursor.arrow()) platform::Window::show_cursor(false);
      if (in.pointer_moved) {
        if (cursor.moved(in.px, in.py)) platform::Window::show_cursor(true);
        if (!cursor.shown()) continue;  // a jitter of the hand while pressing keys selects nothing
      }
      if (in.pointer_click && cursor.clicked()) platform::Window::show_cursor(true);
      if (stack.empty()) {
        if (in.action == Action::Back) running = false;
        continue;
      }
      if (stack.back()->menu() && !menu.is_open() && in.pointer_moved && Menu::over_icons(in.px)) open_menu(false);
      if (menu.is_open()) {
        const auto answer = menu.input(in, svc.plex_servers);
        if (answer.quit) running = false;
        if (answer.go) go_to(*answer.go);
        if (answer.server) go_to_server(*answer.server);
        continue;
      }
      follow(stack.back()->input(ctx, in), now, 5000);
      if (!running) break;
    }

    if (!stack.empty()) follow(stack.back()->poll(), now, 12'000);
    if (!running) break;

    // The screens on view: the top one and, under dialogs, the ones they cover.
    size_t base = stack.empty() ? 0 : stack.size() - 1;
    while (base > 0 && stack[base]->overlay()) --base;
    for (size_t i = base; i < stack.size(); ++i) stack[i]->update(ctx);

    renderer.begin(!stack.empty() && stack[base]->video() ? hex(0, 0) : kBackground);
    if (stack.empty()) draw_waiting(ctx, status);
    for (size_t i = base; i < stack.size(); ++i) {
      stack[i]->draw(ctx);
      if (i == base && stack[i]->menu()) menu.draw(ctx, svc.plex_servers);
    }
    toast.draw(ctx);
    if (images) images->pump(4.f);
    renderer.end();
    // Before the swap: after it the buffer is undefined on the TV.
    if (!shot_file.empty()) {
      const auto png = png_of_screen(renderer, window.width(), window.height(), true);
      if (FILE* f = std::fopen(shot_file.c_str(), "wb")) {
        std::fwrite(png.data(), 1, png.size(), f);
        std::fclose(f);
      }
    }
    if (send_shot && reporter) {
      reporter->shot("tv-" + std::to_string(std::time(nullptr)) + ".png", png_of_screen(renderer, window.width(), window.height(), false));
      toast.show("Picture sent to the PC", now, 2000);
    }
    window.swap();

    frames.ms.push_back(dt);
    if (now - last_report > kReportMs) {
      last_report = now;
      frames.report(stack.empty() ? "waiting" : stack.back()->name());
    }
  }
  logx::info("leaving");
  stack.clear();
  if (reporter) reporter->flush_now();
  return 0;
}

}  // namespace app
