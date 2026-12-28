// The subtitles of the video that is playing, at the right over it: where the ones on the screen come from, which ones to
// show, more of them on the internet, and their colour, brightness and font. The video stays bright beside it, so every change is seen at once.
#pragma once

#include <functional>
#include <string>
#include <vector>

#include "app/screen.h"
#include "data/subtitle_look.h"
#include "data/video_item.h"
#include "ui/scroll.h"

namespace features {

class SubtitlePanel : public app::Screen {
 public:
  static constexpr float kW = 620;

  // What the internet has for this video.
  struct Online {
    enum class State { Not, Searching, Done, Failed };
    State state = State::Not;
    std::vector<data::SubtitleFind> list;
    int getting = -1;  // the one on its way
    int failed = -1;   // the one that didn't come
    std::string note;  // what went wrong
    data::SubtitleSearch languages = data::SubtitleSearch::Both;  // those that were looked for
  };

  // What it shows and changes. It belongs to the player, whose video may go on to the next episode meanwhile.
  struct Subject {
    std::function<const std::vector<data::SubtitleTrack>&()> tracks;
    std::function<int()> chosen;       // -1 for off
    std::function<void(int)> choose;
    std::function<bool()> hdr;
    data::SubtitleLook& look;
    std::function<bool()> can_search;
    const Online& online;
    std::function<void()> search;
    std::function<void(size_t)> get;  // fetches that one, and shows it on the video
    std::function<const data::Languages&()> languages;
    std::function<void(const std::string&)> speak;  // that language from now on
    std::function<bool()> changing_language;
  };
  explicit SubtitlePanel(Subject subject);
  const char* name() const override { return "subtitles"; }
  bool overlay() const override { return true; }
  void update(ui::Ctx& c) override;
  void draw(ui::Ctx& c) override;
  app::Outcome input(ui::Ctx& c, const platform::Input& in) override;
  void back_on_top() override { picking_ = false; }

 private:
  enum class Part { Language, List, Colors, Brightness, Fonts };
  // The list: the search, the video's own and "Off", then what the internet has.
  struct Row {
    enum Kind { Search, Track, Off, Find } kind;
    size_t index = 0;
  };
  size_t rows() const;
  Row row_at(size_t i) const;
  size_t row_shown() const;  // the one in use
  size_t first_find() const { return rows() - subject_.online.list.size(); }
  void follow_online();
  bool has_language() const { return !subject_.languages().all.empty(); }  // its row stands above the rest, which moves down
  Part first_part() const { return has_language() ? Part::Language : rows() ? Part::List : Part::Colors; }
  float list_top() const;
  ui::Rect row(size_t i) const;  // on the screen
  size_t color_shown() const;    // which swatch is the colour in use
  app::Outcome press();
  void move(int down);
  void sideways(int way);
  void set_brightness(int percent);
  void keep_in_view();
  bool point(float x, float y);  // selects what is there

  std::string none_yet() const;  // what is said while the video has none
  void draw_language(ui::Ctx& c) const;
  void draw_source(ui::Ctx& c) const;
  void draw_list(ui::Ctx& c) const;
  void draw_note(ui::Ctx& c) const;
  void draw_colors(ui::Ctx& c) const;
  void draw_brightness(ui::Ctx& c) const;
  void draw_fonts(ui::Ctx& c) const;

  Subject subject_;
  Part part_ = Part::List;
  size_t row_ = 0, color_ = 0, font_ = 0;
  bool picking_ = false;  // the colour picker or the languages are open in its place
  Online::State seen_ = Online::State::Not;  // at the last frame
  bool was_getting_ = false;
  float shown_ = 0;  // how much of the list there is room for
  ui::Scroll scroll_;
};

}  // namespace features
