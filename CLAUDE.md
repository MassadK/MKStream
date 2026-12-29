# MKStream: notes for whoever works on the code

This repository is public. Never commit tokens, network addresses, Plex details, or anything from the owner's library,
TV or PC. `data/` (settings, logs, test films) stays on the PC and is ignored by git.

## Shape

- `app/src/platform` is the only code that knows SDL, webOS and LG's services. `gfx` draws, `ui` holds shared pieces,
  `theme` every colour and font, `data` talks to the PC and does arithmetic, `features` has one module per screen,
  `app` the main loop and the stack of screens.
- Screens use `theme`, `ui` and `data`, never each other's insides, so another theme (a different layout) can be added
  beside them.
- `server/app.js` lists every route; `server/lib` has one file per subject. No packages.
- `app/sections` lists the menu: a new section is one line there and a module in `features`. Screens ask to move with
  `app::Outcome`; only `app.cpp` changes the stack. What must reach the PC in order (progress) goes through
  `Services::orderly`.
- `features/section` is the start of Movies, TV shows and Anime alike (`data::Kind` says which); `features/title` picks the
  page behind a card, `movie` or `show`. The player goes on to the next episode by itself: same screen, new `VideoItem`.
- `lib/versions.js` picks which file of a title plays: the sharpest, and of two as good the one the TV plays as it is.
  One still being downloaded comes last (`damage.js`: by the room it takes on the disk), and what was known of it stays while it plays.
- Films and shows share `server/lib/shelf.js` (lists, rows, filters), `details.js`, `playback.js` (videos, progress, intro
  and credits) and `matching.js`. `movies.js`/`movie.js` and `shows.js`/`show.js` hold only what differs. Anime is not a
  library: it is the anime shows and films of every chosen one. A library marked anime stays out of TV shows.
- `server/lib/plex.js` is the only line to Plex and holds the sign-in. Every id goes through `movies.find()` or
  `shows.find()`, so a library that wasn't chosen is never served. Plex addresses and tokens never reach
  the TV: pictures are `/pic/…`.
- Sound: the TV has no TrueHD, DTS, FLAC or Opus. `lib/sound.js` picks the track, `lib/stream.js` has Plex convert it (HLS, picture
  passed on, but as HDR10). Plex refuses (400) to convert a video again until a "stopped" timeline says the last play is over: `free()` in `playback.js`.
- Spoken language: chosen for a movie or a whole show (`lib/switches.js`), on its page or beside the subtitles, only when the file has several.
  LG's player takes the soundtrack the file marks as default, so the others are always hidden from it on the way (`onlySound`, the same kind of patch as for Dolby Vision);
  when a file can't be read or is of another kind, Plex converts the right one.
- `lib/switches.js`: the TrueHD and Dolby Vision switches of a movie or show, off unless turned on. With Dolby Vision off the
  file is sent as it is, only with its Dolby Vision marks blanked on the way (`matroska.js`, `mp4.js`).
- LG's player knows Dolby Vision only in an MP4, so with the switch on an `.mkv` goes out as one (`lib/vision.js`): a beginning made here that says where
  every frame lies, then the file as it is. Making it takes one pass over the file, once, ahead of time; kept in `data/dolby-vision`. Not for profile 7 (discs).
- Subtitles: `lib/captions.js` lists them and reads files beside the video, or tracks inside it straight from the `.mkv`
  (`matroska.js`, by its index when it has one) or `.mp4` (`mp4.js`, text only). Disc subtitles are pictures (`pgs.js`), made one by one as they are asked for.
  Each says its `source`: `file` beside the video, `video` inside it, `internet` when Plex downloaded it.
- More subtitles from the internet, Arabic and English: `lib/subtitle-search.js` asks the sites the owner set up (`subdl.js`, `opensubtitles.js`), whose answers are kept for a day (free searches and downloads are counted) and whose keys
  are typed on the page `/subtitles` and kept in `data` (`subtitle-sites.js`); never log an address of theirs, it can hold a key. What is picked is kept in
  `data/subtitles` (`saved-subtitles.js`) and added to what Plex says of the video; Plex and the film's folder stay as they are. Without any site Plex is asked,
  which asks OpenSubtitles; its downloads have failed for everybody since August 2026. Looking changes nothing; only the
  one the owner picks is fetched (a PUT, answered with 200 before the file is there, and also when Plex's own site then fails) and then stands among the video's own. The panel searches by itself when a video
  has neither language. Plex drops a fetched one when another is chosen in Plex's own apps. Plex writes a language in its own words: go by `languageOf`.
- How subtitles look (colour, font, and a brightness of its own for HDR) is one choice for every video:
  `lib/subtitle-look.js` on the PC, `data/subtitle_look` in the app, changed in `features/subtitle_panel`.
- The player's small print is `lib/stats.js` (what Plex knows of the file, what the TV is sent and what converts it) and what the TV's player says
  (`PlayerScreen::stats`). While something is converted, it asks `…/sent` every few seconds: Plex tells in `/transcode/sessions` whether graphics hardware helps.
- Upscale (anime only): the TV can't touch LG's video layer, so `lib/upscale.js` has ffmpeg enlarge the picture on the PC's graphics card
  (libplacebo running `server/anime4k`, then the card's HEVC encoder). The TV gets a list at once, from the place it should begin to the end; pieces
  are made when asked for. LG's player freezes when sent to a place inside such a list, so every move makes a new list, whose times begin at 0
  (`fromMs` says where that is; `platform/video` adds it, so the app knows only the video's own time). `begin` in `data/upscale.json` tries the older ways. Needs an ffmpeg with libplacebo on the PC's PATH ("full" builds have it). RX 580: about 1.9 times real time.
  A video on another Plex server is read from there while it is made, through an address only this PC can open (`lib/doorway.js`).
  If it fails or is too slow (`data::UpscaleWatch`), the player says why and goes back to the plain video. LG's player can also freeze there
  and still say it plays: `data::Standstill` sees it by `bufferRange`, and the player loads the video again at that place. A piece it moved away from is held, never refused.
- The TV has no H.264 in 10 bit (many anime files), nor of level 6.0; AV1 plays. `needsPc` in `versions.js` sees them, and `lib/upscale.js` makes them as it does upscaled ones, only `plain`: at their own size
  and without libplacebo. In the player that is `up_plain_`. When this PC can't, Plex converts it (slow on a small server).
- Plex takes the way of converting we name only with `replace=true` (`stream.js`). `http://localhost:48190/stream/episode/ID/decision` on the PC tells what it would do.
- `http://localhost:48190/survey` on the PC (`lib/survey.js`) sorts every video of all servers by its kind and how it would be sent. It only looks.
- The only score shown is IMDb's. Plex's lists often name another site's, so `lib/ratings.js` gets it from the full
  details and keeps it. `lib/anime.js` decides what is anime (the owner's library mark, Plex's genre, or animation from
  Japan) and keeps the owner's corrections.
- `server/lib/library.js` is everything done with one Plex server, made once for each (two number their titles alike, so
  nothing kept by a title's id may be shared). `servers.js` finds them and knows the chosen one; a route gets it as `on`.
  Open a video's file with `plex.file(part)`: another server's isn't on this PC (`plex.here(part)`).
- The TV talks only to the PC (port 48190). The main thread never waits for the network: `data::Worker` runs the
  request and hands the answer back, guarded by `data::Alive`.

## Commands

| Do | Command |
|---|---|
| App on a desktop, and its tests | `cmake -S app -B build -G Ninja -DMKS_WERROR=ON && ninja -C build && build/mks_tests` |
| Server tests | `cd server && npm test` |
| Run both on a desktop | `node server/server.js`, then `MKS_SERVER=127.0.0.1 MKS_ASSETS=app/assets build/mkstream` |
| An invented Plex to try it on | `node server/tools/pretend-plex.js` (port 32499); in a spare `DATA_DIR`, `plex.json`: `{"url":"http://127.0.0.1:32499","token":"pretend-token"}` |
| Scripted run with pictures | add `MKS_KEYS="1500:Ok,5000:shot=/tmp/a.png,6000:quit"` (ms since start) and `xvfb-run -a`; also `point=XxY`, `click=XxY`, `wheel=-1@XxY` |
| TV package | `tools/build_tv.sh 0.0.1` |

The desktop build pretends to play video (no picture), so only the TV shows whether real playback works.
Every push to `main` publishes the package to the `tv-app` release, which `update.cmd` installs.

## TV facts (LG C1, webOS 6)

- The app draws 1920x1080; video plays on a separate layer under it, one at a time.
- Use the TV's own SDL2 and never bundle one. It is older than the toolchain's headers: a newer SDL call ends the app at
  once. Check with `nm -D --undefined-only`. The same goes for FreeType, so HarfBuzz is used without it.
- Only libturbojpeg is bundled. HarfBuzz and SheenBidi are built in.
- LG's player reports error 200 for a soundtrack it can't play and goes on with another: not a failure.
- LG's player ignores a seek made while loading (kept until it has loaded), and gives a 4K decoder to one video at a time: `platform/video.cpp`.
- The TV closes apps that use too much memory: keep textures within the budget in `app.cpp`.

## Service menu

The PC opens it over SSH (`server/lib/tv.js` sends `server/tv/service_menu.py` to the TV): that also enters LG's code
and listens for the red button, which closes the menu and brings MKStream back. If the PC can't, the app asks the TV
(`platform/service_menu`) and the code is typed by hand. Only the two menus can be opened, and nothing in them is ever
changed by MKStream: digits go only to a code screen that was just opened, never to an open menu.
