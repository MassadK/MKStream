# MKStream

A native app for LG webOS TVs that plays movies, TV shows and anime from your own Plex server, with a small server on
a PC beside it. Everything stays on the home network.

**This version is the foundation:** it opens on the TV, finds the PC, plays one test video with Arabic or English
subtitles, and opens LG's service menus. It doesn't show a Plex library yet.

## On the PC (Windows)

Needs Git, Node.js 22 or newer, and a rooted TV that lets this PC in over SSH.

1. `git clone https://github.com/MassadK/mkstream` where you want it
2. Double-click `setup.cmd` once and type the TV's address
3. Double-click `update.cmd`: it gets the newest version and puts it on the TV

`start.cmd` starts it again later. To try your own film, put it (`.mp4` or `.mkv`) in `data\test-video` with its
subtitles (`.srt`) beside it.

## Where things are

| Folder | What |
|---|---|
| `app/` | The TV app: C++20, SDL2, OpenGL ES 2 |
| `server/` | The PC server: Node.js, no packages |
| `tools/` | Building, packing, the Windows scripts |

How to work on it: [CLAUDE.md](CLAUDE.md).

Fonts: Poppins and IBM Plex Sans Arabic (SIL Open Font License, beside the fonts). Text layout: HarfBuzz, SheenBidi.
