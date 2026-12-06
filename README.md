# Linya

Synced lyrics on your Windows desktop for whatever is playing. Spotify, a browser tab, foobar2000: if it shows up in the Windows media controls, Linya can follow it.

![All eleven styles](docs/showcase.gif)

<sub>Every style, playing “Auld Lang Syne” (public domain).</sub>

## Features

- Word by word highlighting when the source has it, estimated from line timing when it doesn't
- 11 lyric styles: poster, timeline, strip, drift wall, lens, code, branches, constellation, messages, garden and album
- Runs as a click-through overlay, or full screen on a second monitor (with a stand-in taskbar)
- Colours picked from the album art, or your own. The lyrics, the notch and the mini player each keep their own choice
- Notch & dock at the top of a screen: media controls, notifications, calendar, system stats and a file shelf you drop files onto. Tabs, size, shape, colours and open behaviour are all adjustable
- Edge light that reacts to the audio
- Floating mini player with its own layout and colour options
- Light on resources: the edge light, mini player and stand-in taskbar only exist while they are switched on
- Per-song timing offset and lyrics cache

|                                |                                |
| ------------------------------ | ------------------------------ |
| ![Timeline](docs/timeline.jpg) | ![Garden](docs/garden.jpg)     |
| ![Album](docs/album.jpg)       | ![Settings](docs/settings.jpg) |

## Building

There are no prebuilt releases yet. You need Windows 10 or 11, [Node](https://nodejs.org) 20.19 or newer, [Rust](https://rustup.rs) (stable, MSVC toolchain) and WebView2, which most systems already have.

```sh
npm install
npm run tauri dev     # run it
npm run tauri build   # build the installer
```

To work on the styles without the native side, run `npm run dev` and open `http://localhost:1420/?demo&style=poster`.

## Using it

Linya lives in the tray. Click the icon to open the settings, then play something.

### Your own lyrics

Put `Artist - Title.lrc` (or `.elrc`, `.ttml`) in `%APPDATA%\io.github.neol1no.linya\lyrics`. Local files are always used first.

## Where lyrics come from

[LRCLIB](https://lrclib.net), NetEase Cloud Music, Kugou and QQ Music are queried at the same time. A result has to match the title and be within 3 seconds of the song's length. Word timing beats line timing, otherwise the order above decides.

Only LRCLIB is a public API. The other three are unofficial and can stop working at any time. Linya is not affiliated with any of them, and the lyrics belong to their respective owners.

## Privacy

The title, artist, album and length of the current song are sent to the sources above. Notifications shown in the notch are read locally and never stored or sent anywhere. The edge light analyses your audio output in memory only.

## Project layout

```
src/              frontend (TypeScript)
  lyrics/         providers, parsing, matching
  render/         one file per style
src-tauri/src/    Windows side (Rust): media session, audio, taskbar, notifications
```

## Credits

- [@braccato/parsers](https://www.npmjs.com/package/@braccato/parsers) for LRC, QRC and TTML parsing
- [QQMusicDecoder](https://github.com/WXRIW/QQMusicDecoder) and [LDDC](https://github.com/chenmozhijin/LDDC) for working out the QRC and KRC formats
- Inter, Anton, Instrument Serif and JetBrains Mono, via [Fontsource](https://fontsource.org)

## License

[GPL-3.0-or-later](LICENSE)
