import { listen } from "@tauri-apps/api/event";

/** Mirrors `MediaState` in src-tauri/src/media.rs. */
export type MediaState = {
  title: string;
  artist: string;
  album: string;
  durationMs: number;
  positionMs: number;
  playing: boolean;
  source: string;
  sampledAt: number;
};

/** Reports drift beyond this resync the clock; smaller jitter is ignored so words don't wobble. */
const RESYNC_MS = 120;
let state: MediaState | null = null;
let base = { pos: 0, at: performance.now() };
export const trackId = (s: MediaState) => `${s.source}|${s.artist}|${s.title}`;

/** Smoothly interpolated song position in ms. */
export function positionMs(): number {
  if (!state) return 0;
  const now = performance.now();
  const p = state.playing ? base.pos + (now - base.at) : base.pos;
  return state.durationMs ? Math.min(p, state.durationMs) : p;
}

export const current = () => state;

export function onMedia(cb: (s: MediaState | null, trackChanged: boolean) => void) {
  return listen<MediaState | null>("media", ({ payload: s }) => {
    const prev = state;
    const changed = !!s !== !!prev || (!!s && !!prev && trackId(s) !== trackId(prev));

    if (s) {
      const reported = s.playing ? s.positionMs + Math.max(0, Date.now() - s.sampledAt) : s.positionMs;
      const drift = Math.abs(positionMs() - reported);
      const snap = changed || !prev || prev.playing !== s.playing;
      state = s;
      if (snap || drift > RESYNC_MS) base = { pos: reported, at: performance.now() };
    } else {
      state = null;
    }
    cb(state, changed);
  });
}
