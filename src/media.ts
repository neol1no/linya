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
/** Drift up to this is eased out over SLEW_MS instead of jumping; beyond it (a seek) snaps. */
const SLEW_LIMIT_MS = 2000;
const SLEW_MS = 400;

let state: MediaState | null = null;
let base = { pos: 0, at: performance.now() };
/** Leftover error from the last resync, faded to zero so the clock never visibly jumps. */
let slew = { ms: 0, at: 0 };

export const trackId = (s: MediaState) => `${s.source}|${s.artist}|${s.title}`;

/** Smoothly interpolated song position in ms. */
export function positionMs(): number {
  if (!state) return 0;
  const now = performance.now();
  const k = Math.min(1, (now - slew.at) / SLEW_MS);
  const carry = slew.ms * (1 - k * k * (3 - 2 * k));
  const p = (state.playing ? base.pos + (now - base.at) : base.pos) + carry;
  return state.durationMs ? Math.min(p, state.durationMs) : p;
}

export const current = () => state;

export function onMedia(cb: (s: MediaState | null, trackChanged: boolean) => void) {
  return listen<MediaState | null>("media", ({ payload: s }) => {
    const prev = state;
    const changed = !!s !== !!prev || (!!s && !!prev && trackId(s) !== trackId(prev));

    if (s) {
      const reported = s.playing ? s.positionMs + Math.max(0, Date.now() - s.sampledAt) : s.positionMs;
      const shown = positionMs();
      const drift = Math.abs(shown - reported);
      const snap = changed || !prev || prev.playing !== s.playing || drift > SLEW_LIMIT_MS;
      state = s;
      if (snap || drift > RESYNC_MS) {
        const now = performance.now();
        base = { pos: reported, at: now };
        // Small corrections glide: start from where the words already are.
        slew = snap ? { ms: 0, at: 0 } : { ms: shown - reported, at: now };
      }
    } else {
      state = null;
    }
    cb(state, changed);
  });
}
