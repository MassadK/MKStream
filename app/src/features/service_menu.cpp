#include "features/service_menu.h"

#include "app/log.h"
#include "data/http.h"
#include "data/json.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr ui::Rect kBox{460, 250, 1000, 560};
struct Row {
  platform::ServiceMenu menu;
  const char* title;
  const char* about;
};
constexpr Row kRows[] = {
    {platform::ServiceMenu::InStart, "In Start", "Same as the IN START button on LG's service remote"},
    {platform::ServiceMenu::EzAdjust, "Ez Adjust", "Same as the EZ ADJUST button on LG's service remote"},
};
constexpr int kRowCount = sizeof(kRows) / sizeof(kRows[0]);
}  // namespace

ui::Rect ServiceMenuScreen::row_box(int i) { return {kBox.x + 80, kBox.y + 178 + static_cast<float>(i) * 90, 840, 84}; }

void ServiceMenuScreen::draw(ui::Ctx& c) {
  c.r.rect({0, 0, kScreenW, kScreenH}, hex(0x060809, 128));
  c.r.rect(kBox, kSheet, 40);
  const float cx = kScreenW / 2;
  c.text.draw_centered(c.r, {Font::SemiBold, 38, kWhite}, cx, kBox.y + 34, "LG service menu");
  c.text.draw_centered(c.r, {Font::Regular, 25, kSoft, 38}, cx, kBox.y + 104,
                       asking_ ? "Opening it and entering the code. Please don't press anything…" : paused_video_ ? "The video is paused and waits here until you come back." : "Choose which one to open.");
  for (int i = 0; i < kRowCount; ++i) {
    const ui::Rect r = row_box(i);
    const bool on = i == row_;
    if (on) c.r.rect(r, kWhite, 22);
    c.text.draw(c.r, {on ? Font::SemiBold : Font::Medium, 25, on ? kBackground : kWhite, 32}, r.x + 62, r.y + 11, kRows[i].title);
    c.text.draw(c.r, {Font::Regular, 21, on ? kOnWhite : kMuted, 29}, r.x + 62, r.y + 43, kRows[i].about);
  }
  const gfx::TextStyle foot{Font::Regular, 25, kSoft, 39};
  c.text.draw_centered(c.r, foot, cx, kBox.y + 400, "The red button on the remote brings you back here from LG's menu.");
  c.text.draw_centered(c.r, foot, cx, kBox.y + 439, "Changes in there apply to the whole TV, not only MKStream.");
}

app::Outcome ServiceMenuScreen::input(ui::Ctx&, const platform::Input& in) {
  app::Outcome out;
  if (in.pointer_moved || in.pointer_click) {
    for (int i = 0; i < kRowCount; ++i)
      if (row_box(i).contains(in.px, in.py)) {
        row_ = i;
        if (in.pointer_click) open(i);
        return out;
      }
    out.close = in.pointer_click && !kBox.contains(in.px, in.py);
    return out;
  }
  switch (in.action) {
    case Action::Back: out.close = true; break;
    case Action::Up: row_ = 0; break;
    case Action::Down: row_ = kRowCount - 1; break;
    case Action::Ok:
      if (!in.repeat) open(row_);
      break;
    default: break;
  }
  return out;
}

void ServiceMenuScreen::open(int row) {
  if (asking_) return;
  asking_ = true;
  const auto menu = kRows[row].menu;
  svc_.worker.post([this, menu, server = svc_.server, alive = alive_.watch()]() -> std::function<void()> {
    http::Client client(server.host, server.port, 20'000);
    const auto r = client.post("/api/tv/service-menu", "{\"menu\":" + json::quote(platform::service_menu_key(menu)) + "}");
    const auto doc = json::Doc::parse(r.body);
    const bool ok = r.ok() && doc.root()["ok"].boolean(false);
    const bool type_code = doc.root()["typeCode"].boolean(false);
    const std::string why = ok ? doc.root()["why"].str("") : doc.root()["error"].str(r.error.empty() ? "no answer" : r.error);
    logx::info("service menu through the PC: " + (ok ? "opened" + (type_code ? ", code left to type: " + why : "") : why));
    return [this, menu, ok, type_code, why, alive] {
      if (alive.expired()) return;
      if (!ok) return ask_tv(menu, why);
      asking_ = false;
      if (type_code) note_ = "The code couldn't be entered for you: " + why + ". It is 0413.";
    };
  });
}

void ServiceMenuScreen::ask_tv(platform::ServiceMenu menu, const std::string& pc_why) {
  platform::open_service_menu(menu, [this, pc_why, alive = alive_.watch()](const std::string& why) {
    if (alive.expired()) return;
    asking_ = false;
    note_ = why.empty() ? "The PC couldn't help, so type 0413 yourself, and leave the menu with the Home button."
                        : "The service menu didn't open. The TV said: " + why + "\nThrough the PC: " + pc_why;
  });
}

}  // namespace features
