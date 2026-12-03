import type { Palette } from "../artwork";
import type { Lyrics } from "../lyrics/model";

export type TrackInfo = { title: string; artist: string };

/** Playback facts some renderers show (the album card's progress and play button). */
export type Media = { durationMs: number; playing: boolean };

export interface Renderer {
  setLyrics(lyrics: Lyrics | null): void;
  /** Shown while there are no lyrics (searching, not found, instrumental). */
  setTrack(track: TrackInfo | null): void;
  setPalette(p: Palette): void;
  /** Optional: the cover (data URL) and playback facts, for renderers that show them. */
  setArt?(url: string | null): void;
  setMedia?(m: Media | null): void;
  /** Called every animation frame with the song position in ms. */
  frame(t: number): void;
  destroy(): void;
}

/** Index of the last line that has started, or -1 before the first. */
export function lineAt(lines: { start: number }[], t: number): number {
  let lo = 0,
    hi = lines.length - 1,
    ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lines[mid].start <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
