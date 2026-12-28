#include "features/format_switches.h"

#include "app/request.h"

namespace features {

const char* switch_name(Format f) { return f == Format::TrueHd ? "TrueHD" : "Dolby Vision"; }

const char* switch_hint(const data::TitlePage& p, Format f) {
  const auto& s = switch_of(p, f);
  if (f == Format::TrueHd) return s.on ? "On: the PC converts it" : "Off: Dolby Digital plays";
  if (!s.why.empty()) return s.on ? "Always on here" : "Not possible here";
  if (s.on && s.wait) return "On: the PC gets it ready";
  return s.on ? "On" : "Off: plays in HDR10";
}

std::string press_switch(app::Services& svc, data::TitlePage& p, Format f, const std::string& api) {
  const bool sound = f == Format::TrueHd;
  auto& mine = sound ? p.true_hd : p.dolby_vision;
  auto& other = sound ? p.dolby_vision : p.true_hd;
  if (!mine.why.empty()) return mine.why;
  mine.on = !mine.on;
  app::tell(svc, api + "/" + p.card.id + (sound ? "/trueHd" : "/dolbyVision"), mine.on ? "{\"on\":true}" : "{\"on\":false}");
  // The PC turns the other one off too: converted sound leaves no Dolby Vision.
  if (!mine.on || !other.there || !other.on || !other.why.empty()) return "";
  other.on = false;
  return std::string("TrueHD and Dolby Vision can't play together, so ") + switch_name(sound ? Format::DolbyVision : Format::TrueHd) + " is off now.";
}

}  // namespace features
