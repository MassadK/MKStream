#include "app/sections.h"

#include "features/libraries.h"
#include "features/section.h"
#include "features/settings.h"
#include "features/sign_in.h"
#include "features/welcome.h"

namespace app {

std::unique_ptr<Screen> make_section(Services& svc, Section which) {
  switch (which) {
    case Section::Welcome: return std::make_unique<features::WelcomeScreen>(svc);
    case Section::SignIn: return std::make_unique<features::SignInScreen>(svc);
    case Section::FirstLibraries: return std::make_unique<features::LibrariesScreen>(svc, true);
    case Section::Movies: return std::make_unique<features::SectionScreen>(svc, data::Kind::Movies);
    case Section::Shows: return std::make_unique<features::SectionScreen>(svc, data::Kind::Shows);
    case Section::Anime: return std::make_unique<features::SectionScreen>(svc, data::Kind::Anime);
    case Section::Settings: return std::make_unique<features::SettingsScreen>(svc);
  }
  return nullptr;
}

std::unique_ptr<Screen> make_opening(Services& svc, const data::PlexServer& server, Section then) {
  // Settings are the same for each: its movies then.
  return std::make_unique<features::WelcomeScreen>(svc, server, then == Section::Shows || then == Section::Anime ? then : Section::Movies);
}

}  // namespace app
