# MKStream

A native app for LG webOS TVs that plays movies, TV shows and anime from your own Plex server. The TV and a Plex server are
all it needs. A Windows PC puts it on the TV and, while it is on, adds upscaling and Dolby Vision out of .mkv files, for the
videos on that PC. Everything stays on the home network.

**This version has movies, TV shows and anime:** choosing which Plex libraries show, rows of what was added and what you
were watching, the full lists with filters, a page for each movie and show, seasons and episodes, playing from where you
stopped, skipping an intro, going on to the next episode, and correcting a wrong match. What you watch is kept in Plex.
With more than one Plex server in the account, the menu switches between them; each keeps its own libraries and choices.
Search and a home screen are not built yet. Nor is conversion: the TV has to be able to play the file as it is.

## On the PC (Windows)

Needs Git, Node.js 22 or newer, and a rooted TV that lets this PC in over SSH.

1. `git clone https://github.com/MassadK/mkstream` where you want it
2. Double-click `setup.cmd` once and type the TV's address
3. Double-click `update.cmd`: it gets the newest version and puts it on the TV

After that MKStream starts on the PC by itself with Windows (to stop that: Settings, Apps, Startup), and `start.cmd` opens
it on both. The first time, the TV shows a code to type at plex.tv/link, then asks which
libraries to show. The Plex sign-in is kept on the PC, in `data`, and copied to the TV, so it works
with the PC off too.

For subtitles from the internet, open `http://localhost:48190/subtitles` on the PC and paste a free key for SubDL, OpenSubtitles
or both. The page says where to get them, and the keys stay on the PC.

Anime can be enlarged to 4K while it plays (the button with two arrows in the player). The PC's graphics card does that, and
needs a "full" build of ffmpeg: `winget install Gyan.FFmpeg`.

To try your own film, put it (`.mp4` or `.mkv`) in `data\test-video` with its
subtitles (`.srt`) beside it, and choose Test video in Settings.

## Where things are

| Folder | What |
|---|---|
| `app/` | The TV app: C++20, SDL2, OpenGL ES 2 |
| `server/` | What talks to Plex, on the TV and on the PC: Node.js, no packages |
| `tools/` | Building, packing, the Windows scripts |

How to work on it: [CLAUDE.md](CLAUDE.md).

Fonts: Poppins and IBM Plex Sans Arabic (SIL Open Font License, beside the fonts). The icon's letters come from
Albert Sans (same licence). Text layout: HarfBuzz, SheenBidi. Upscaling: Anime4K (MIT, beside its files). The TV package
contains Node.js and the GNU C and C++ libraries it needs, unchanged but for the path to its loader; their licences are beside
them in `node/`.
