// The TrueHD and Dolby Vision switches in the row of buttons on a movie's and a show's page.
#pragma once

#include <string>

#include "app/services.h"
#include "data/movies.h"

namespace features {

enum class Format { TrueHd, DolbyVision };

inline const data::Switch& switch_of(const data::TitlePage& p, Format f) { return f == Format::TrueHd ? p.true_hd : p.dolby_vision; }
const char* switch_name(Format f);
// What it does now, in a few words beside the row.
const char* switch_hint(const data::TitlePage& p, Format f);
// Changes it, here and on the PC. api: "/api/movies". Returns what the owner should know ("" for nothing).
std::string press_switch(app::Services& svc, data::TitlePage& p, Format f, const std::string& api);

}  // namespace features
