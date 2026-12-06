# Linya

A music companion for the Windows desktop. Synced lyrics in eleven styles, a notch-style dock with media controls, a file shelf and handy widgets, a floating mini player, an audio-reactive edge light and a stand-in taskbar for full-screen setups. If it shows up in the Windows media controls (Spotify, a browser tab, foobar2000), Linya can follow it.

![All eleven lyric styles](docs/showcase.gif)

<sub>Every lyric style, playing “Auld Lang Syne” (public domain).</sub>

## What's in it

**Lyrics**

- Word by word highlighting when the source has it, estimated from line timing when it doesn't
- 11 styles: poster, timeline, strip, drift wall, lens, code, branches, constellation, messages, garden and album
- A click-through overlay, or full screen on a second monitor
- Colours picked from the album art, or your own
- Per-song timing offset, a lyrics cache, and your own `.lrc` files that always win

**Notch & dock**

A small pill at the top of a screen that grows into a panel when you hover it (or click it, your choice).

- **Home**: three slots you fill with cards: now playing, focus timer, analogue or digital clock, date, CPU and memory, battery, volume
- **Music**: cover, seek bar and transport controls
- **Calendar** and **System** (live CPU graph and memory)
- **Files**: drag files or folders onto the notch to keep them on a shelf. Click to open, or show them in Explorer
- Windows notifications stretch the pill for a few seconds, and it can announce each new song
- The closed pill can show the cover, a level meter, a progress line and a line of text (title, artist, clock or the focus countdown)
- Choose which tabs exist and which one opens first, pick the screen, size, width, corners, opacity, colour wash and animation speed
- Its own colours, separate from the lyrics

| Home                               | Your own cards                                    | File shelf                          |
| ---------------------------------- | ------------------------------------------------- | ----------------------------------- |
| ![Notch home](docs/notch-home.jpg) | ![Notch with other cards](docs/notch-modules.jpg) | ![File shelf](docs/notch-files.jpg) |

**Mini player**: a floating card with the cover, controls and scrolling lyrics. Drag it anywhere, resize it from its edges, lock it in place. Its own colours, opacity, corners, text size and backdrop blur.

**Edge light**: the edges of the screen glow in time with whatever is playing (five styles). It listens to your speakers; nothing is recorded or saved.

**Stand-in taskbar**: full-screen lyrics cover Windows' taskbar, so Linya hides it on that screen and slides up its own when the cursor touches the bottom edge. Your pinned apps in their order, open apps grouped by program, and live window previews when you hover an app.

**Light on resources**: the edge light, mini player and stand-in taskbar each live in their own window, and that window only exists while the feature is switched on.

| Timeline                       | Garden                         |
| ------------------------------ | ------------------------------ |
| ![Timeline](docs/timeline.jpg) | ![Garden](docs/garden.jpg)     |
| ![Album](docs/album.jpg)       | ![Settings](docs/settings.jpg) |

## Install

Download the installer from [Releases](https://github.com/neol1no/linya/releases). It is not code-signed, so Windows SmartScreen may warn you the first time.

Linya lives in the tray. Click the icon to open the settings, then play something. It checks GitHub once a day for a newer release and tells you; it never downloads or installs anything by itself (switch this off at the bottom of the settings sidebar).

## Building

You need Windows 10 or 11, [Node](https://nodejs.org) 20.19 or newer, [Rust](https://rustup.rs) (stable, MSVC toolchain) and WebView2, which most systems already have.

```sh
npm install
npm run tauri dev     # run it
npm run tauri build   # build the installers
```

To work on the lyric styles or the notch without the native side, run `npm run dev` and open `http://localhost:1420/?demo&style=poster` or `http://localhost:1420/notch.html?open`.

### Your own lyrics

Put `Artist - Title.lrc` (or `.elrc`, `.ttml`) in `%APPDATA%\io.github.neol1no.linya\lyrics`. Local files are always used first.

## Where lyrics come from

[LRCLIB](https://lrclib.net), NetEase Cloud Music, Kugou and QQ Music are queried at the same time. A result has to match the title and be within 3 seconds of the song's length. Word timing beats line timing, otherwise the order above decides.

Only LRCLIB is a public API. The other three are unofficial and can stop working at any time. Linya is not affiliated with any of them, and the lyrics belong to their respective owners.

## Privacy

The title, artist, album and length of the current song are sent to the lyric sources above. Notifications shown in the notch are read locally and never stored or sent anywhere. The edge light analyses your audio output in memory only. Files on the shelf are only remembered as paths, on your machine. Once a day Linya asks the GitHub API for the latest release; this can be switched off.

## Project layout

```
src/              frontend (TypeScript)
  lyrics/         providers, parsing, matching
  render/         one file per lyric style
src-tauri/src/    Windows side (Rust): media session, audio, taskbar, notifications, volume and battery
```

## Credits

- [@braccato/parsers](https://www.npmjs.com/package/@braccato/parsers) for LRC, QRC and TTML parsing
- [QQMusicDecoder](https://github.com/WXRIW/QQMusicDecoder) and [LDDC](https://github.com/chenmozhijin/LDDC) for working out the QRC and KRC formats
- Inter, Anton, Instrument Serif and JetBrains Mono, via [Fontsource](https://fontsource.org)

## License

[GPL-3.0-or-later](LICENSE)
