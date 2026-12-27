#include "app/sections.h"

#include "features/libraries.h"
#include "features/movies.h"
#include "features/settings.h"
#include "features/sign_in.h"
#include "features/welcome.h"

namespace app {

std::unique_ptr<Screen> make_section(Services& svc, Section which) {
  switch (which) {
    case Section::Welcome: return std::make_unique<features::WelcomeScreen>(svc);
    case Section::SignIn: return std::make_unique<features::SignInScreen>(svc);
    case Section::FirstLibraries: return std::make_unique<features::LibrariesScreen>(svc, true);
    case Section::Movies: return std::make_unique<features::MoviesScreen>(svc);
    case Section::Settings: return std::make_unique<features::SettingsScreen>(svc);
  }
  return nullptr;
}

}  // namespace app
