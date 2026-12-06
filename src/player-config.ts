import { loadCfg } from "./config";

export type PlayerCfg = {
  lyrics: boolean;
  progress: boolean;
  controls: boolean;
  /** Blurred cover behind the card. */
  coverBackdrop: boolean;
  /** Card opacity, 0.4–1. */
  opacity: number;
  /** Corner radius, px. */
  radius: number;
  /** Lyric text size multiplier. */
  fontScale: number;
  /** Blur strength of the cover backdrop, px. */
  blur: number;
  onTop: boolean;
};

export const PLAYER_DEFAULTS: PlayerCfg = {
  lyrics: true,
  progress: true,
  controls: true,
  coverBackdrop: true,
  opacity: 1,
  radius: 22,
  fontScale: 1,
  blur: 40,
  onTop: true,
};

export const PLAYER_KEY = "player-cfg";
export const loadPlayer = () => loadCfg(PLAYER_KEY, PLAYER_DEFAULTS);
