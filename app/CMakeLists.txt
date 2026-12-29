cmake_minimum_required(VERSION 3.24)
project(mkstream VERSION 0.1.0 LANGUAGES C CXX)

set(CMAKE_CXX_STANDARD 20)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
set(CMAKE_C_STANDARD 11)
if (NOT CMAKE_BUILD_TYPE)
  set(CMAKE_BUILD_TYPE Release)
endif ()

# The TV build uses the webOS homebrew toolchain (arm-webos-linux-gnueabi). Anything else is the desktop build.
if (CMAKE_CXX_COMPILER MATCHES "arm-webos-linux-gnueabi")
  set(MKS_WEBOS ON)
endif ()
option(MKS_WERROR "Warnings are errors" OFF)
set(MKS_BUILD_VERSION "${PROJECT_VERSION}" CACHE STRING "Version shown in the app and the package")

find_package(PkgConfig REQUIRED)
find_package(Threads REQUIRED)
pkg_check_modules(SDL2 REQUIRED IMPORTED_TARGET sdl2)
pkg_check_modules(GLES2 REQUIRED IMPORTED_TARGET glesv2)
pkg_check_modules(FREETYPE REQUIRED IMPORTED_TARGET freetype2)
pkg_check_modules(TURBOJPEG REQUIRED IMPORTED_TARGET libturbojpeg)

# Text shaping and right-to-left order, built into the app (the TV has neither). Pinned by checksum.
include(FetchContent)
FetchContent_Declare(harfbuzz
  URL https://github.com/harfbuzz/harfbuzz/releases/download/10.1.0/harfbuzz-10.1.0.tar.xz
  URL_HASH SHA256=6ce3520f2d089a33cef0fc48321334b8e0b72141f6a763719aaaecd2779ecb82
  SOURCE_SUBDIR none)
FetchContent_Declare(sheenbidi
  URL https://github.com/Tehreer/SheenBidi/archive/refs/tags/v2.9.0.tar.gz
  URL_HASH SHA256=e90ae142c6fc8b94366f3526f84b349a2c10137f87093db402fe51f6eace6d13
  SOURCE_SUBDIR none)
FetchContent_MakeAvailable(harfbuzz sheenbidi)

add_library(mks_third STATIC
  third_party/yyjson/yyjson.c
  third_party/stb/stb_impl.c
  ${harfbuzz_SOURCE_DIR}/src/harfbuzz.cc
  ${sheenbidi_SOURCE_DIR}/Source/SheenBidi.c)
target_include_directories(mks_third SYSTEM PUBLIC
  third_party/yyjson third_party/stb ${harfbuzz_SOURCE_DIR}/src ${sheenbidi_SOURCE_DIR}/Headers)
target_compile_definitions(mks_third PRIVATE SB_CONFIG_UNITY HB_NO_MT)
set_target_properties(mks_third PROPERTIES POSITION_INDEPENDENT_CODE ON)

set(MKS_WARNINGS -Wall -Wextra -Wpedantic -Wshadow -Wconversion -Wsign-conversion -Wno-psabi)
if (MKS_WERROR)
  list(APPEND MKS_WARNINGS -Werror)
endif ()

# Logic with no window or graphics: runs in the tests on any machine.
add_library(mks_core STATIC
  src/app/log.cpp
  src/data/cues.cpp
  src/data/http.cpp
  src/data/json.cpp
  src/data/movies.cpp
  src/data/picture_size.cpp
  src/data/plex_servers.cpp
  src/data/seek.cpp
  src/data/shows.cpp
  src/data/subtitle_look.cpp
  src/data/upscale.cpp
  src/data/video_item.cpp
  src/data/worker.cpp
  src/gfx/path.cpp
  src/theme/text_util.cpp
  src/ui/grid.cpp
  src/ui/nearest.cpp
  src/ui/scroll.cpp
  src/ui/strip.cpp)
target_include_directories(mks_core PUBLIC src)
target_compile_options(mks_core PRIVATE ${MKS_WARNINGS})
target_link_libraries(mks_core PUBLIC mks_third Threads::Threads)

add_executable(mkstream
  src/main.cpp
  src/app/app.cpp
  src/app/menu.cpp
  src/app/sections.cpp
  src/app/server.cpp
  src/data/images.cpp
  src/data/reporter.cpp
  src/features/color_picker.cpp
  src/features/filter_panel.cpp
  src/features/format_switches.cpp
  src/features/keyboard.cpp
  src/features/language_panel.cpp
  src/features/libraries.cpp
  src/features/library.cpp
  src/features/match.cpp
  src/features/movie.cpp
  src/features/player.cpp
  src/features/section.cpp
  src/features/service_menu.cpp
  src/features/settings.cpp
  src/features/show.cpp
  src/features/sign_in.cpp
  src/features/subtitle_panel.cpp
  src/features/title.cpp
  src/features/title_details.cpp
  src/features/welcome.cpp
  src/gfx/icons.cpp
  src/gfx/renderer.cpp
  src/gfx/text.cpp
  src/gfx/texture.cpp
  src/platform/input.cpp
  src/platform/luna.cpp
  src/platform/service_menu.cpp
  src/platform/video.cpp
  src/platform/window.cpp
  src/ui/draw.cpp
  src/ui/movies.cpp
  src/ui/people.cpp)
target_compile_options(mkstream PRIVATE ${MKS_WARNINGS})
target_compile_definitions(mkstream PRIVATE MKS_APP_ID="com.massadk.mkstream")
# Every build has a new version: only the files that show it are compiled again for it.
set_property(SOURCE src/app/app.cpp src/features/section.cpp APPEND PROPERTY COMPILE_DEFINITIONS MKS_VERSION="${MKS_BUILD_VERSION}")
target_link_libraries(mkstream PRIVATE mks_core PkgConfig::SDL2 PkgConfig::GLES2 PkgConfig::FREETYPE PkgConfig::TURBOJPEG ${CMAKE_DL_LIBS})

if (MKS_WEBOS)
  target_compile_definitions(mkstream PRIVATE MKS_WEBOS=1)
  # Unwind tables on ARM, so a crash's backtrace walks past the first frame.
  target_compile_options(mkstream PRIVATE -funwind-tables -g)
  target_compile_options(mks_core PRIVATE -funwind-tables -g)
  # Only the header of LG's helper library: the TV's own copy is opened at run time.
  pkg_check_modules(HELPERS REQUIRED helpers)
  target_include_directories(mkstream PRIVATE ${HELPERS_INCLUDE_DIRS})
  # The TV's C++ library is older than the compiler's: ours is built in. Bundled libraries sit in lib/ beside the app.
  target_link_options(mkstream PRIVATE -static-libstdc++ -static-libgcc -Wl,--as-needed)
  set_target_properties(mkstream PROPERTIES INSTALL_RPATH "\$ORIGIN/lib" BUILD_WITH_INSTALL_RPATH ON)
else ()
  enable_testing()
  add_executable(mks_tests
    tests/main.cpp
    tests/test_cues.cpp
    tests/test_standstill.cpp
    tests/test_cursor.cpp
    tests/test_http.cpp
    tests/test_json.cpp
    tests/test_movies.cpp
    tests/test_picture_size.cpp
    tests/test_plex_servers.cpp
    tests/test_seek.cpp
    tests/test_service_menu.cpp
    tests/test_shows.cpp
    tests/test_upscale.cpp
    tests/test_strip.cpp
    tests/test_subtitle_look.cpp
    tests/test_text.cpp
    tests/test_worker.cpp
    src/platform/luna.cpp
    src/platform/service_menu.cpp)
  target_compile_options(mks_tests PRIVATE ${MKS_WARNINGS})
  target_link_libraries(mks_tests PRIVATE mks_core)
  add_test(NAME mks_tests COMMAND mks_tests)
endif ()
