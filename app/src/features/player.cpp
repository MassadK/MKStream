#include "features/player.h"

#include <algorithm>
#include <cmath>
#include <ctime>
#include <utility>

#include "app/log.h"
#include "app/request.h"
#include "data/seek.h"
#include "features/service_menu.h"
#include "theme/text_util.h"
#include "ui/movies.h"

namespace features {

using namespace theme;
using platform::Action;

namespace {
constexpr float kHideMs = 4000;    // the controls go this long after the last press
constexpr float kCommitMs = 700;   // the video jumps this long after the last left or right
constexpr int64_t kSkipMs = 10'000;
constexpr int64_t kKeyMs = 30'000;  // the remote's rewind and forward keys move at least this far
constexpr float kReportMs = 10'000;
constexpr float kCuesAgainMs = 1500, kCuesAfterProblemMs = 5000;
constexpr int kSearchMs = 45'000;      // a site on the internet answers, then Plex fetches the file
constexpr uint64_t kStillMs = 6000;    // LG's player sometimes stands still in the upscaled video: brought back after this long (well, it never stood for 4 s)
constexpr uint64_t kStillSeekingMs = 15'000;  // while it looks for another place: the PC has to make that first
constexpr int kStills = 2;             // as many times, then the video goes on without
constexpr float kCutOffMs = 60'000;     // a video that is cut off is loaded again by itself, but not sooner than this after the last time
constexpr int64_t kMovedMs = 40'000;    // the video is this far past the place the PC was asked for: it was moved, not only played on
constexpr int kUpscaleAskMs = 90'000;  // the PC answers once the first pieces are made
constexpr float kNextMs = 10'000;  // the next episode starts this long after its picture came
constexpr float kIntroY = 924, kSubtitleBottomIntro = 890;
constexpr float kBarY = 808, kBarH = 10;
constexpr float kSubtitleBottom = 1010, kSubtitleBottomControls = 760, kSubtitleBottomMoving = 960;
constexpr float kSentAgainMs = 3000;
constexpr float kStatsRight = 1896, kStatsBottom = 1056, kStatsBottomControls = 780, kStatsBottomMoving = 960;
}  // namespace

PlayerScreen::PlayerScreen(app::Services& svc, data::VideoItem video, int64_t at_ms) : svc_(svc), item_(std::move(video)) {
  select(Btn::Play);
  begin(at_ms);
  choose_subtitles(usual_subtitles());
  app::request<data::SubtitleLook>(svc_, alive_, {.path = "/api/subtitle-look", .in_order = true}, data::read_subtitle_look, [this](data::SubtitleLook look, const std::string& problem) {
    // Not over a change made meanwhile.
    if (!problem.empty() || panel_ || !saved_look_.empty()) return;
    look_ = look;
    saved_look_ = data::to_json(look_);
  });
}

PlayerScreen::~PlayerScreen() {
  if (panel_) save_look();
  report("stopped");
  svc_.video.stop();
}

std::vector<PlayerScreen::Placed> PlayerScreen::buttons() const {
  constexpr float y = 880, big = 108, small = 76, gap = 20, group = 54, mid = kScreenW / 2;
  constexpr float top = y + (big - small) / 2;
  constexpr float left = mid - big / 2 - gap - small, right = mid + big / 2 + gap;
  std::vector<Placed> all = {
      {Btn::Subtitles, {left - group - small, top, small, small}},
      {Btn::Back10, {left, top, small, small}},
      {Btn::Play, {mid - big / 2, y, big, big}},
      {Btn::Forward10, {right, top, small, small}},
  };
  float x = right + small + group;
  const auto add = [&](Btn b) {
    all.push_back({b, {x, top, small, small}});
    x += small + gap;
  };
  if (!item_.upscale.empty()) add(Btn::Upscale);
  if (!item_.stats.empty()) add(Btn::Stats);
  add(Btn::Service);
  return all;
}

void PlayerScreen::select(Btn b) {
  const auto all = buttons();
  for (size_t i = 0; i < all.size(); ++i)
    if (all[i].id == b) focus_ = i;
}

std::string PlayerScreen::label(Btn b) const {
  switch (b) {
    case Btn::Subtitles: return item_.subtitles.empty() ? item_.subtitle_search.empty() ? "No subtitles" : "Find subtitles" : "Subtitles: " + (track_ < 0 ? "off" : item_.subtitles[static_cast<size_t>(track_)].label);
    case Btn::Back10: return "Back 10 seconds";
    case Btn::Play: return svc_.video.playing() ? "Pause" : "Play";
    case Btn::Forward10: return "Forward 10 seconds";
    case Btn::Stats: return stats_ ? "Hide stats" : "Show stats";
    case Btn::Upscale: return upscaled() ? "Upscale is on" : up_ == Up::Asked && !up_plain_ ? "Upscale is starting" : "Upscale to 4K";
    case Btn::Service: return "LG service menu";
  }
  return "";
}

void PlayerScreen::begin(int64_t at_ms) {
  up_ = Up::Off;
  up_held_ = up_paused_ = false;
  up_stills_ = 0;
  ++up_ask_;
  // The PC cuts the whole video into pieces, so it needs its length: one it doesn't know is told by the TV's player first.
  up_plain_ = !item_.upscale_on;
  if ((up_plain_ && item_.prepare.empty()) || length_ms() <= 0) return start(at_ms);
  svc_.video.hold(at_ms);
  up_held_ = true;
  ask_upscaled();
}

void PlayerScreen::start(int64_t at_ms) {
  const std::string url = "http://" + svc_.server.host + ":" + std::to_string(svc_.server.port) + item_.path;
  svc_.video.start(url, item_.width, item_.height, at_ms, true);
}

void PlayerScreen::go_on(data::VideoItem next) {
  report("stopped");
  svc_.video.stop();
  item_ = std::move(next);
  select(Btn::Play);
  pending_ = -1;
  controls_ = on_bar_ = intro_left_ = was_playing_ = false;
  next_ = Next::Not;
  next_asked_ = next_wanted_ = false;
  next_video_.reset();
  next_problem_.clear();
  online_ = {};
  ++online_ask_;
  language_ask_ = 0;
  begin(item_.resume_ms);
  choose_subtitles(usual_subtitles());
}

void PlayerScreen::follow_episode(ui::Ctx& c) {
  const auto& v = svc_.video;
  if (item_.next.play.empty()) return;
  const int64_t at = v.position_ms();
  const bool credits = item_.credits_ms > 0 && at >= item_.credits_ms;
  if (!v.ended() && !credits) {
    // Moved back into the episode.
    next_ = Next::Not;
    return;
  }
  const bool begins = v.ended() ? next_ != Next::Shown : next_ == Next::Not && v.shown() && pending_ < 0;
  if (begins) {
    next_ = Next::Shown;
    next_wait_ = kNextMs;
    next_answer_ = 0;
    next_wanted_ = controls_ = false;
    next_problem_.clear();
  }
  if (next_ != Next::Shown) return;
  if (!next_asked_) {
    next_asked_ = true;
    app::request<data::VideoItem>(svc_, alive_, {item_.next.play}, data::read_video_item, [this](data::VideoItem next, const std::string& problem) {
      next_problem_ = problem;
      if (problem.empty()) next_video_ = std::move(next);
      else next_wanted_ = false;
    });
  }
  // Paused, it waits too.
  if (next_problem_.empty() && (v.ended() || v.playing())) next_wait_ -= c.dt_ms;
  if ((next_wanted_ || next_wait_ <= 0) && next_video_) go_on(*std::exchange(next_video_, std::nullopt));
}

bool PlayerScreen::intro_shown() const {
  const int64_t at = svc_.video.position_ms();
  // Gone just before its end: nothing left to skip.
  return !controls_ && !intro_left_ && pending_ < 0 && svc_.video.shown() && !svc_.video.failed() && item_.intro_to_ms > 0 && at >= item_.intro_from_ms && at < item_.intro_to_ms - 1500;
}

int64_t PlayerScreen::length_ms() const { return item_.duration_ms > 0 ? item_.duration_ms : svc_.video.duration_ms(); }

void PlayerScreen::show(ui::Ctx& c) {
  controls_ = true;
  shown_at_ = c.now_ms;
}

void PlayerScreen::toggle_play() {
  auto& v = svc_.video;
  if (up_held_) return;
  if (v.failed()) {
    // The TV took the video away (another app needed the player) or it broke: from where it was.
    const int64_t at = v.position_ms();
    v.stop();
    begin(at);
  } else if (v.playing()) {
    v.pause();
  } else {
    v.play();
  }
}

void PlayerScreen::nudge(int way, int64_t min_ms, bool repeat, float now) {
  const int64_t length = length_ms();
  if (length <= 0) return;
  streak_ = data::seek_streak(streak_, way == way_, repeat, now - last_nudge_);
  way_ = way;
  last_nudge_ = now;
  step_ = std::max(min_ms, data::seek_step(streak_, length));
  // Never onto the very end: the TV would close the video.
  pending_ = std::clamp<int64_t>(shown_ms() + way * step_, 0, std::max<int64_t>(0, length - 2000));
  pending_at_ = now;
}

void PlayerScreen::skip(int64_t by_ms) {
  const int64_t length = length_ms();
  if (length <= 0) return;
  const int64_t to = std::clamp<int64_t>(shown_ms() + by_ms, 0, std::max<int64_t>(0, length - 2000));
  if (up_ != Up::On && !up_held_ && !item_.path.ends_with(".m3u8")) return seek_to(to);
  // The PC starts over at each new place, so several presses count as one jump.
  pending_ = to;
  pending_at_ = last_ms_;
}

void PlayerScreen::seek_to(int64_t ms) {
  pending_ = -1;
  if (own_list()) return move_upscaled(ms);
  svc_.video.seek(ms);
  up_watch_.moved(last_ms_);
}

void PlayerScreen::ask_upscaled() {
  up_ = Up::Asked;
  const int64_t length = length_ms();
  const std::string body = std::string("{") + (up_plain_ ? "" : "\"on\":true,") + "\"atMs\":" + std::to_string(svc_.video.position_ms()) + ",\"lengthMs\":" + std::to_string(length) + "}";
  app::request<data::Upscaled>(svc_, alive_, {up_plain_ ? item_.prepare : item_.upscale, body, false, kUpscaleAskMs}, data::read_upscaled, [this, ask = ++up_ask_](data::Upscaled up, const std::string& problem) {
    if (ask != up_ask_) return;
    if (!problem.empty() || up.path.empty()) return leave_upscaled(problem.empty() ? "The PC's answer can't be read." : problem);
    play_upscaled(up);
  });
}

void PlayerScreen::play_upscaled(const data::Upscaled& up) {
  auto& v = svc_.video;
  const int64_t at = v.position_ms();
  if (!up_held_) {
    up_paused_ = !v.playing();
    up_stills_ = 0;
    // Moved while the PC prepared another place.
    if (up.begin == data::Upscaled::Begin::List && (at < up.from_ms || at - up.from_ms > kMovedMs)) return move_upscaled(at);
  }
  up_held_ = false;
  up_ = Up::On;
  item_.upscale_on = !up_plain_;
  note_ = up.note;
  up_watch_.moved(last_ms_);
  logx::info(up_plain_ ? "converted by the PC" : "upscale: on");
  up_now_ = up;
  load_upscaled(at);
}

void PlayerScreen::move_upscaled(int64_t to_ms) {
  auto& v = svc_.video;
  up_paused_ = up_paused_ || (v.shown() && !v.playing() && !v.failed());
  v.hold(to_ms);
  up_held_ = true;
  ask_upscaled();
}

void PlayerScreen::load_upscaled(int64_t at_ms) {
  using Begin = data::Upscaled::Begin;
  using How = platform::Video::How;
  const Begin begin = up_now_.begin;
  if (begin == Begin::List) at_ms = up_now_.from_ms;
  svc_.video.stop();
  svc_.video.start("http://" + svc_.server.host + ":" + std::to_string(svc_.server.port) + up_now_.path, up_now_.width, up_now_.height, at_ms, true,
                   begin == Begin::Place ? How::Place : begin == Begin::Seek ? How::Seek : How::Both, up_now_.from_ms);
}

void PlayerScreen::leave_upscaled(const std::string& why, int64_t still_ms) {
  auto& v = svc_.video;
  const bool plays_as_it_is = up_ == Up::Asked && !up_held_;
  const int64_t at = std::max<int64_t>(0, v.position_ms() - still_ms);
  const bool paused = up_ == Up::On && v.shown() && !v.playing() && !v.failed();
  logx::info((up_plain_ ? "converted by the PC: off. " : "upscale: off. ") + why);
  up_ = Up::Off;
  up_held_ = false;
  ++up_ask_;
  if (up_plain_) {
    // Plex converts it then.
    item_.prepare.clear();
    note_ = "Plex converts this one now. " + why;
  } else {
    item_.upscale_on = false;
    app::tell(svc_, item_.upscale, "{\"on\":false}");
    if (!why.empty()) note_ = "Upscale is off. " + why;
  }
  if (plays_as_it_is) return;
  v.stop();
  begin(at);
  up_paused_ = paused;
}

void PlayerScreen::follow_upscale(float now) {
  auto& v = svc_.video;
  if (up_paused_ && v.shown()) {
    up_paused_ = false;
    v.pause();
  }
  // Its length is known now.
  if (up_ == Up::Off && item_.upscale_on && v.shown() && length_ms() > 0) {
    up_plain_ = false;
    ask_upscaled();
  }
  if (up_ != Up::On) return;
  // Once it has played, a stop is the TV's: another app may have needed the player. Play goes on from there.
  if (v.failed() && !v.shown()) return leave_upscaled("The TV couldn't play the PC's picture.");
  if (v.failed() || v.ended()) return;
  if (const uint64_t still = v.still_ms(); v.shown() && still > (v.seeking() ? kStillSeekingMs : kStillMs) && length_ms() - v.position_ms() > 5000) {
    if (++up_stills_ > kStills) return leave_upscaled("The picture kept standing still.", static_cast<int64_t>(still));
    logx::info("upscale: the picture stands still, loaded again");
    // The clock went on without it. A seek isn't answered any more, so it is loaded anew.
    pending_ = -1;
    up_watch_.moved(now);
    const int64_t at = std::max<int64_t>(0, v.position_ms() - static_cast<int64_t>(still));
    return own_list() ? move_upscaled(at) : load_upscaled(at);
  }
  using Verdict = data::UpscaleWatch::Verdict;
  switch (up_watch_.look(now, !v.shown() || v.buffering(), v.shown() && !v.playing())) {
    case Verdict::Fine: break;
    case Verdict::NeverCame: return leave_upscaled("The picture didn't come from the PC.");
    case Verdict::TooSlow: return leave_upscaled("The PC is too slow for this one.");
  }
}

int PlayerScreen::usual_subtitles() const {
  if (subtitles_off_) return -1;
  int found = -1;
  for (size_t i = item_.subtitles.size(); i-- > 0;) {
    if (item_.subtitles[i].label == wanted_) return static_cast<int>(i);
    if (item_.subtitles[i].preferred) found = static_cast<int>(i);
  }
  return found;
}

void PlayerScreen::choose_subtitles(int track) {
  track_ = track;
  cues_.clear();
  cues_done_ = true;
  asking_cues_ = false;
  if (track >= 0) ask_cues();
}

void PlayerScreen::search_subtitles() {
  // The PC keeps what the sites said for a day: only searching a second time asks them anew.
  std::string path = item_.subtitle_search + "?only=" + (look_.search == data::SubtitleSearch::Arabic ? "arabic" : look_.search == data::SubtitleSearch::English ? "english" : "");
  if (online_.state == SubtitlePanel::Online::State::Done && online_.languages == look_.search) path += "&again=1";
  online_ = {.state = SubtitlePanel::Online::State::Searching, .list = {}, .getting = -1, .failed = -1, .note = "", .languages = look_.search};
  app::request<data::SubtitleFinds>(svc_, alive_, {.path = path, .timeout_ms = kSearchMs}, data::read_subtitle_finds, [this, ask = ++online_ask_](data::SubtitleFinds found, const std::string& problem) {
    if (ask != online_ask_) return;
    logx::info("subtitles on the internet: " + std::to_string(found.list.size()) + (problem.empty() ? "" : " (" + problem + ")"));
    online_.state = problem.empty() ? SubtitlePanel::Online::State::Done : SubtitlePanel::Online::State::Failed;
    online_.list = std::move(found.list);
    online_.note = problem.empty() ? found.note : problem;
  });
}

void PlayerScreen::get_subtitles(size_t find) {
  if (find >= online_.list.size()) return;
  online_.getting = static_cast<int>(find);
  online_.failed = -1;
  online_.note.clear();
  const std::string body = "{\"pick\":" + json::quote(online_.list[find].id) + "}";
  app::request<data::SubtitleAdded>(svc_, alive_, {.path = item_.subtitle_search, .body = body, .timeout_ms = kSearchMs}, data::read_subtitle_added, [this, find, ask = ++online_ask_](data::SubtitleAdded added, const std::string& problem) {
    // The next episode may have begun.
    if (ask != online_ask_) return;
    online_.getting = -1;
    const auto fresh = std::ranges::find(added.tracks, added.chosen, &data::SubtitleTrack::path);
    if (!problem.empty() || fresh == added.tracks.end()) {
      online_.failed = static_cast<int>(find);
      complain(problem.empty() ? "The PC's answer can't be read." : problem);
      logx::info("subtitles from the internet: " + problem);
      return;
    }
    online_.list.erase(online_.list.begin() + static_cast<std::ptrdiff_t>(find));
    const int track = static_cast<int>(fresh - added.tracks.begin());
    item_.subtitles = std::move(added.tracks);
    subtitles_off_ = false;
    wanted_ = item_.subtitles[static_cast<size_t>(track)].label;
    choose_subtitles(track);
  });
}

void PlayerScreen::complain(const std::string& what) { (panel_ ? online_.note : note_) = what; }

void PlayerScreen::speak(const std::string& language) {
  // Where a video tells how far it got, "/api/movies/1/progress", its language is told too.
  if (language_ask_ || item_.progress.empty()) return;
  const std::string at = item_.progress.substr(0, item_.progress.rfind('/')) + "/language";
  language_ask_ = ++language_asks_;
  online_.note.clear();
  app::request<data::VideoItem>(svc_, alive_, {at, "{\"language\":" + json::quote(language) + "}", true}, data::read_video_item, [this, ask = language_ask_](data::VideoItem now, const std::string& problem) {
    // The next episode may have begun: it is in that language by itself.
    if (ask != language_ask_) return;
    language_ask_ = 0;
    if (!problem.empty() || now.path.empty()) {
      return complain("The language didn't change. " + (problem.empty() ? "The PC's answer can't be read." : problem));
    }
    auto& v = svc_.video;
    const int64_t here = v.position_ms();
    const bool paused = v.shown() && !v.playing() && !v.failed();
    logx::info("language: " + now.languages.now);
    if (!now.note.empty()) complain(now.note);
    item_.path = now.path;
    item_.prepare = std::move(now.prepare);
    item_.languages = std::move(now.languages);
    item_.stats = std::move(now.stats);
    item_.hdr = now.hdr;
    pending_ = -1;
    v.stop();
    begin(here);
    up_paused_ = paused;
  });
}

void PlayerScreen::ask_cues() {
  asking_cues_ = true;
  const std::string path = item_.subtitles[static_cast<size_t>(track_)].path;
  app::request<data::Cues>(svc_, alive_, {path + "?at=" + std::to_string(svc_.video.position_ms())}, data::read_cues, [this, path](data::Cues cues, const std::string& problem) {
    // Not when others were chosen meanwhile, or the next episode began.
    if (track_ < 0 || item_.subtitles[static_cast<size_t>(track_)].path != path) return;
    logx::info("subtitles: " + std::to_string(cues.list.size()) + (cues.done ? "" : " so far") + (problem.empty() ? "" : " (" + problem + ")"));
    if (!problem.empty() && !cues_.empty()) {
      // Those that came stay, and the rest is asked for again.
      asking_cues_ = false;
      cues_again_at_ = last_ms_ + kCuesAfterProblemMs;
      return;
    }
    if (!problem.empty()) {
      complain("The subtitles didn't come. " + problem);
      return choose_subtitles(-1);
    }
    if (!cues.done && cues_done_) note_ = "Finding the subtitles inside the file. They appear in a moment.";
    asking_cues_ = false;
    cues_again_at_ = last_ms_ + kCuesAgainMs;
    cues_done_ = cues.done;
    cues_ = std::move(cues.list);
  });
}

void PlayerScreen::draw_subtitles(ui::Ctx& c, const ui::SubtitlePlace& place) {
  const int64_t at = svc_.video.position_ms();
  const auto text = data::text_at(cues_, at);
  ui::subtitle(c, text, place, look_.font, look_.ink(item_.hdr));
  const auto pictures = data::pictures_at(cues_, at);
  const std::string base = item_.subtitles[static_cast<size_t>(track_)].path + "/";
  if (pictures.now >= 0)
    if (const auto* t = c.images.get(base + std::to_string(pictures.now), 0)) ui::subtitle_picture(c, *t, place, look_.tint(item_.hdr));
  for (const int n : pictures.next)
    if (n >= 0) c.images.get(base + std::to_string(n), 1);
}

void PlayerScreen::draw_beside_panel(ui::Ctx& c) {
  constexpr float left = kScreenW - SubtitlePanel::kW;
  const ui::SubtitlePlace place{kSubtitleBottom, left / 2, left - 140};
  if (track_ < 0) return;
  draw_subtitles(c, place);
  // While nobody speaks, a line to judge the look by.
  const auto& t = item_.subtitles[static_cast<size_t>(track_)];
  if (!t.picture && data::text_at(cues_, svc_.video.position_ms()).empty())
    ui::subtitle(c, t.label.starts_with("Arabic") ? "هكذا تظهر الترجمة" : "This is how subtitles look", place, look_.font, look_.ink(item_.hdr));
}

data::Rows PlayerScreen::stats() const {
  auto rows = data::with_newer(item_.stats, sent_);
  const auto& v = svc_.video;
  if (v.seen_width() > 0) rows.emplace_back("On the TV", std::to_string(v.seen_width()) + " x " + std::to_string(v.seen_height()));
  rows.emplace_back("Subtitles", track_ < 0 ? "Off" : item_.subtitles[static_cast<size_t>(track_)].label);
  rows.emplace_back("Player", v.buffering() ? "Loading" : v.state());
  return rows;
}

void PlayerScreen::follow_sent(float now) {
  const bool made = up_ == Up::On;
  std::string from;
  // Without converting, what came with the video holds. An extra has no place that is kept, and is never converted.
  if (!item_.progress.empty() && (made || item_.path.ends_with(".m3u8"))) from = item_.progress.substr(0, item_.progress.rfind('/')) + (!made ? "/sent" : up_plain_ ? "/sent?plain=1" : "/sent?upscaled=1");
  if (from != sent_from_) {
    sent_from_ = from;
    sent_.clear();
    sent_again_at_ = now;
  }
  if (!stats_ || from.empty() || asking_sent_ || now < sent_again_at_) return;
  asking_sent_ = true;
  app::request<data::Rows>(svc_, alive_, {.path = from}, data::read_rows, [this, from](data::Rows rows, const std::string& problem) {
    asking_sent_ = false;
    sent_again_at_ = last_ms_ + kSentAgainMs;
    if (from == sent_from_ && problem.empty()) sent_ = std::move(rows);
  });
}

void PlayerScreen::save_look() {
  const std::string now = data::to_json(look_);
  if (now == saved_look_) return;
  saved_look_ = now;
  app::tell(svc_, "/api/subtitle-look", now);
}

void PlayerScreen::back_on_top() {
  if (!std::exchange(panel_, false)) return;
  save_look();
  controls_ = true;
  shown_at_ = last_ms_;
}

void PlayerScreen::report(const char* state) {
  if (item_.progress.empty()) return;
  // Not before the picture moved: a video that never started must not lose its place. What the PC made for it stops.
  if (!svc_.video.shown()) {
    if (state == std::string_view("stopped")) app::tell(svc_, item_.progress, "{\"state\":\"left\"}");
    return;
  }
  app::tell(svc_, item_.progress, "{\"state\":" + json::quote(state) + ",\"timeMs\":" + std::to_string(svc_.video.position_ms()) + ",\"lengthMs\":" + std::to_string(length_ms()) + "}");
}

app::Outcome PlayerScreen::poll() {
  app::Outcome out;
  out.close = svc_.video.ended() && item_.next.play.empty();
  out.note = std::exchange(item_.note.empty() ? note_ : item_.note, "");
  return out;
}

void PlayerScreen::update(ui::Ctx& c) {
  auto& v = svc_.video;
  last_ms_ = c.now_ms;
  if (shown_at_ < 0) shown_at_ = c.now_ms;
  if (pending_ >= 0 && c.now_ms - pending_at_ >= kCommitMs) seek_to(pending_);
  // They stay while the video is paused, loading or moving.
  if (!v.playing() || pending_ >= 0) shown_at_ = std::max(shown_at_, controls_ ? c.now_ms : shown_at_);
  // Once by itself, then the message. The upscaled one that never showed goes back to the plain video instead.
  if (v.cut_off() && (v.shown() || up_ == Up::Off) && c.now_ms - again_at_ > kCutOffMs) {
    again_at_ = c.now_ms;
    logx::info("the video was cut off, loaded again");
    const int64_t at = v.position_ms();
    v.stop();
    begin(at);
  }
  if (v.failed()) show(c);
  if (v.playing() != was_playing_ || (v.playing() && c.now_ms - reported_at_ > kReportMs)) {
    was_playing_ = v.playing();
    reported_at_ = c.now_ms;
    report(was_playing_ ? "playing" : "paused");
  }
  if (!cues_done_ && !asking_cues_ && c.now_ms >= cues_again_at_) ask_cues();
  if (controls_ && c.now_ms - shown_at_ > kHideMs) controls_ = false;
  follow_upscale(c.now_ms);
  follow_sent(c.now_ms);
  follow_episode(c);
}

void PlayerScreen::draw(ui::Ctx& c) {
  const auto& v = svc_.video;
  if (next_ == Next::Shown) return draw_next(c);
  const bool intro = intro_shown();
  if (panel_) return draw_beside_panel(c);
  if (controls_)
    c.r.gradient({0, 0, kScreenW, kScreenH}, ui::Dir::Down,
                 {{0, hex(0x060809, 184)}, {0.24f, hex(0x060809, 0)}, {0.48f, hex(0x060809, 0)}, {0.92f, hex(0x060809, 240)}});
  if (stats_) ui::small_print(c, stats(), kStatsRight, controls_ ? kStatsBottomControls : pending_ >= 0 ? kStatsBottomMoving : kStatsBottom);
  if (track_ >= 0 && !v.failed()) draw_subtitles(c, {controls_ ? kSubtitleBottomControls : intro ? kSubtitleBottomIntro : pending_ >= 0 ? kSubtitleBottomMoving : kSubtitleBottom});
  if (controls_) draw_controls(c);
  else if (pending_ >= 0) draw_moving_line(c);
  else if (intro) draw_intro(c);
  if (v.failed()) {
    c.text.draw_centered(c.r, {Font::SemiBold, 34, kWhite}, kScreenW / 2, 440, "The TV stopped the video. Press Play to go on.");
    c.text.draw_centered(c.r, {Font::Regular, 24, kSoft}, kScreenW / 2, 500, v.state());
  } else if (!v.shown() || v.buffering()) {
    c.text.draw_centered(c.r, {Font::Medium, 28, kWhite}, kScreenW / 2, 500, up_held_ ? (up_plain_ ? "The PC is converting this one…" : "The PC is upscaling this one…") : "Loading…");
  }
}

void PlayerScreen::draw_controls(ui::Ctx& c) {
  const auto& v = svc_.video;
  c.text.draw_centered(c.r, {Font::SemiBold, 54, kWhite}, kScreenW / 2, 48, item_.title);
  c.text.draw_centered(c.r, {Font::Regular, 27, kSoft}, kScreenW / 2, 128, item_.line);
  ui::clock(c, kBarX + kBarW, 64, 28);
  if (up_ != Up::Off && !up_plain_) {
    const gfx::TextStyle st{Font::Regular, 24, kWhite, 52};
    const std::string said = up_ == Up::On ? "Upscaled to 4K" : "Upscaling to 4K…";
    const float w = c.text.measure(st, said) + 48;
    c.r.rect({kBarX, 64, w, 52}, kOverVideo, 26);
    c.text.draw(c.r, st, kBarX + 24, 64, said);
  }

  const int64_t length = length_ms(), at = shown_ms();
  const float share = length > 0 ? std::clamp(static_cast<float>(at) / static_cast<float>(length), 0.f, 1.f) : 0;
  c.r.rect({kBarX, kBarY, kBarW, kBarH}, kWhite.with_alpha(71), kBarH / 2);
  c.r.rect({kBarX, kBarY, kBarW * share, kBarH}, kWhite, kBarH / 2);
  const float knob = on_bar_ ? 32.f : 22.f;
  const ui::Rect k{kBarX + kBarW * share - knob / 2, kBarY + kBarH / 2 - knob / 2, knob, knob};
  if (on_bar_) c.r.rect({k.x - 8, k.y - 8, k.w + 16, k.h + 16}, kWhite.with_alpha(64), knob / 2 + 8);
  c.r.rect(k, kWhite, knob / 2);
  c.text.draw(c.r, {Font::SemiBold, 24, kWhite}, kBarX, kBarY + 26, text::position_text(at));
  if (length > 0) {
    const std::time_t ends = std::time(nullptr) + static_cast<std::time_t>((length - at) / 1000);
    std::tm lt{};
    localtime_r(&ends, &lt);
    const std::string left = text::length_text(length - at) + " left, ends at " + text::clock_text(lt.tm_hour, lt.tm_min);
    const gfx::TextStyle st{Font::Regular, 24, kSoft};
    c.text.draw(c.r, st, kBarX + kBarW - c.text.measure(st, left), kBarY + 26, left);
  }

  const auto all = buttons();
  for (size_t i = 0; i < all.size(); ++i) {
    const auto& [id, box] = all[i];
    const bool on = !on_bar_ && i == focus_;
    const char* icon = id == Btn::Subtitles ? "subtitles" : id == Btn::Service ? "wrench" : id == Btn::Upscale ? "expand" : id == Btn::Stats ? "stats" : v.playing() ? "pause" : "play";
    ui::round_button(c, box, icon, id == Btn::Back10 ? "\xE2\x88\x92" "10" : id == Btn::Forward10 ? "+10" : "", on);
    if (on) c.text.draw_centered(c.r, {Font::Medium, 25, kWhite}, box.x + box.w / 2, 880 + 108 + 10, label(id));
  }
}

void PlayerScreen::draw_intro(ui::Ctx& c) {
  intro_ = ui::button(c, kScreenW / 2 - 106, kIntroY, "skip", "Skip intro", true);
}

void PlayerScreen::draw_next(ui::Ctx& c) {
  const bool ended = svc_.video.ended();
  constexpr float mid = kScreenW / 2, w = 720, h = 405, top = 250;
  // The credits go on behind it.
  c.r.rect({0, 0, kScreenW, kScreenH}, kBackground.with_alpha(ended ? 255 : 226));
  ui::clock(c, kBarX + kBarW, 64, 28);
  c.text.draw_centered(c.r, {Font::SemiBold, 44, kWhite}, mid, 60, item_.title);
  const int left = std::max(1, static_cast<int>(std::ceil(next_wait_ / 1000)));
  const std::string when = !next_problem_.empty() ? next_problem_ : next_wanted_ || next_wait_ <= 0 ? "Starting the next episode…" : "Next episode in " + std::to_string(left) + (left == 1 ? " second" : " seconds");
  c.text.draw_centered(c.r, {Font::Medium, 30, kWhite}, mid, 178, when);
  ui::picture(c, data::sized(item_.next.picture, w, h), {mid - w / 2, top, w, h}, 28, 0);
  c.text.draw_centered(c.r, {Font::SemiBold, 40, kWhite}, mid, top + h + 30, item_.next.title);
  const gfx::TextStyle st{Font::Regular, 25, kSoft, 38};
  float y = top + h + 96;
  c.text.draw_centered(c.r, st, mid, y, item_.next.line);
  const auto lines = c.text.wrap(st, 1000, item_.next.about);
  for (size_t i = 0; i < lines.size() && i < 2; ++i) c.text.draw_centered(c.r, st, mid, y += 38, lines[i]);
  // The two buttons, together in the middle.
  const char* other = ended ? "Not now" : "Watch the credits";
  const auto width = [&](const char* label, bool icon, bool on) { return 60 + (icon ? 38.f : 0.f) + c.text.measure({on ? Font::SemiBold : Font::Regular, 25, kWhite}, label); };
  const float all = width("Play now", true, next_answer_ == 0) + 24 + width(other, false, next_answer_ == 1);
  next_answers_[0] = ui::button(c, mid - all / 2, 920, "play", "Play now", next_answer_ == 0);
  next_answers_[1] = ui::button(c, next_answers_[0].x + next_answers_[0].w + 24, 920, "", other, next_answer_ == 1);
}

app::Outcome PlayerScreen::press_next() {
  app::Outcome out;
  if (next_answer_ == 0) {
    next_wanted_ = true;
    if (!next_problem_.empty()) next_asked_ = false;  // once more
    next_problem_.clear();
  } else if (svc_.video.ended()) {
    out.close = true;
  } else {
    next_ = Next::Left;
  }
  return out;
}

app::Outcome PlayerScreen::next_input(const platform::Input& in) {
  if (in.pointer_moved || in.pointer_click) {
    for (int i = 0; i < 2; ++i)
      if (next_answers_[i].contains(in.px, in.py)) {
        next_answer_ = i;
        if (in.pointer_click) return press_next();
      }
    return {};
  }
  if (in.repeat) return {};
  switch (in.action) {
    case Action::Left: next_answer_ = 0; break;
    case Action::Right: next_answer_ = 1; break;
    case Action::Back: next_answer_ = 1; return press_next();
    case Action::Play:
    case Action::Forward: next_answer_ = 0; return press_next();
    case Action::Ok: return press_next();
    case Action::PlayPause:
    case Action::Pause:
    case Action::Stop:
      if (!svc_.video.ended()) toggle_play();
      break;
    default: break;
  }
  return {};
}

void PlayerScreen::draw_moving_line(ui::Ctx& c) {
  const float share = std::clamp(static_cast<float>(pending_) / static_cast<float>(std::max<int64_t>(1, length_ms())), 0.f, 1.f);
  c.r.rect({0, kScreenH - 12, kScreenW, 12}, kWhite.with_alpha(100));
  c.r.rect({0, kScreenH - 12, kScreenW * share, 12}, kWhite);
  const gfx::TextStyle big{Font::SemiBold, 31, kWhite, 62}, small{Font::Regular, 24, kSoft, 62};
  const std::string at = text::position_text(pending_), step = data::step_label(step_) + " steps";
  const float w1 = c.text.measure(big, at), w = w1 + 17 + c.text.measure(small, step) + 56;
  const float x = std::clamp(kScreenW * share - w / 2, 24.f, kScreenW - 24 - w);
  c.r.rect({x, 984, w, 62}, kSheet, 31);
  c.text.draw(c.r, big, x + 28, 984, at);
  c.text.draw(c.r, small, x + 28 + w1 + 17, 984, step);
}

app::Outcome PlayerScreen::press(Btn b, ui::Ctx& c) {
  app::Outcome out;
  switch (b) {
    case Btn::Subtitles: {
      const auto choose = [this](int track) {
        subtitles_off_ = track < 0;
        wanted_ = track < 0 ? "" : item_.subtitles[static_cast<size_t>(track)].label;
        if (track != track_) choose_subtitles(track);
      };
      out.open = std::make_unique<SubtitlePanel>(SubtitlePanel::Subject{
          [this]() -> const std::vector<data::SubtitleTrack>& { return item_.subtitles; }, [this] { return track_; }, choose, [this] { return item_.hdr; }, look_,
          [this] { return !item_.subtitle_search.empty(); }, online_, [this] { search_subtitles(); }, [this](size_t find) { get_subtitles(find); },
          [this]() -> const data::Languages& { return item_.languages; }, [this](const std::string& language) { speak(language); }, [this] { return language_ask_ != 0; }});
      panel_ = true;
      break;
    }
    case Btn::Back10:
    case Btn::Forward10:
      skip(b == Btn::Forward10 ? kSkipMs : -kSkipMs);
      break;
    case Btn::Play: toggle_play(); break;
    case Btn::Stats: stats_ = !stats_; break;
    case Btn::Upscale:
      if (up_plain_ && up_ != Up::Off) {
        // The PC makes one at a time, so what plays now can't go on meanwhile.
        const auto& v = svc_.video;
        const bool paused = up_paused_ || (v.shown() && !v.playing() && !v.failed());
        item_.upscale_on = true;
        begin(v.position_ms());
        up_paused_ = paused;
      } else if (up_ == Up::Off) {
        up_plain_ = false;
        ask_upscaled();
      }
      else leave_upscaled("");
      break;
    case Btn::Service:
      // LG's menu may take the TV's player for itself: the video is paused, and Play starts it again
      // from here if it was lost.
      svc_.video.pause();
      out.open = std::make_unique<ServiceMenuScreen>(svc_, true);
      break;
  }
  show(c);
  return out;
}

app::Outcome PlayerScreen::input(ui::Ctx& c, const platform::Input& in) {
  app::Outcome out;
  if (next_ == Next::Shown) return next_input(in);
  if (intro_shown()) {
    if ((in.action == Action::Ok && !in.repeat) || (in.pointer_click && intro_.contains(in.px, in.py))) {
      seek_to(item_.intro_to_ms);
      intro_left_ = true;
      return out;
    }
    if (in.action == Action::Back) {
      intro_left_ = true;
      return out;
    }
  }
  const ui::Rect bar{kBarX, kBarY - 24, kBarW, kBarH + 48};
  if (in.pointer_moved || in.pointer_click) {
    if (!controls_) {
      if (in.pointer_click) toggle_play();
      return out;
    }
    const auto all = buttons();
    for (size_t i = 0; i < all.size(); ++i)
      if (all[i].box.contains(in.px, in.py)) {
        on_bar_ = false;
        focus_ = i;
        shown_at_ = c.now_ms;
        if (in.pointer_click) return press(all[i].id, c);
        return out;
      }
    if (bar.contains(in.px, in.py)) {
      on_bar_ = true;
      shown_at_ = c.now_ms;
      if (in.pointer_click && length_ms() > 0) seek_to(static_cast<int64_t>(static_cast<float>(length_ms()) * std::clamp((in.px - kBarX) / kBarW, 0.f, 1.f)));
      return out;
    }
    if (in.pointer_click) controls_ = false;
    else shown_at_ = c.now_ms;
    return out;
  }

  switch (in.action) {
    case Action::None: return out;
    case Action::Back:
      if (controls_ && !svc_.video.failed()) controls_ = false;
      else out.close = true;
      return out;
    case Action::PlayPause:
      if (!in.repeat) toggle_play();
      break;
    case Action::Play:
      if (!svc_.video.playing()) toggle_play();
      break;
    case Action::Pause:
    case Action::Stop:
      if (svc_.video.playing()) toggle_play();
      break;
    case Action::Rewind:
    case Action::Forward: nudge(in.action == Action::Forward ? 1 : -1, kKeyMs, in.repeat, c.now_ms); break;
    case Action::Left:
    case Action::Right: {
      const int way = in.action == Action::Right ? 1 : -1;
      if (!controls_ || on_bar_) nudge(way, 0, in.repeat, c.now_ms);
      else if (way < 0 && focus_ > 0) --focus_;
      else if (way > 0 && focus_ + 1 < buttons().size()) ++focus_;
      break;
    }
    case Action::Up:
    case Action::Down:
      if (controls_) {
        on_bar_ = in.action == Action::Up;
      } else {
        on_bar_ = pending_ >= 0;  // in the middle of a move, on the bar
        select(Btn::Play);
        show(c);
      }
      break;
    case Action::Ok:
      if (in.repeat) return out;
      if (!controls_) toggle_play();
      else if (on_bar_) {
        if (pending_ >= 0) seek_to(pending_);
      } else return press(buttons()[focus_].id, c);
      break;
    default: return out;
  }
  if (controls_) shown_at_ = c.now_ms;
  return out;
}

}  // namespace features
