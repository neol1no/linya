import { loadCfg } from "./config";

export type NotchTab = "home" | "music" | "calendar" | "system" | "files";

export const NOTCH_TABS: { id: NotchTab; name: string }[] = [
  { id: "home", name: "Home" },
  { id: "music", name: "Music" },
  { id: "calendar", name: "Calendar" },
  { id: "system", name: "System" },
  { id: "files", name: "Files" },
];

/** Cards that can sit on the Home tab. */
export type HomeModule = "none" | "now" | "focus" | "analog" | "digital" | "date" | "system" | "battery" | "volume";
export const MODULE_NAMES: Record<HomeModule, string> = {
  none: "Empty",
  now: "Now playing",
  focus: "Focus timer",
  analog: "Analogue clock",
  digital: "Digital clock",
  date: "Date",
  system: "CPU & memory",
  battery: "Battery",
  volume: "Volume",
};
/** What the closed pill says between the cover and the level meter. */
export type PillText = "none" | "title" | "artist" | "clock" | "clockdate" | "focus";
export type NotchLook = "solid" | "glass" | "tinted" | "graphite";
/** Key that, held, lets you use the notch over a full-screen game. */
export type GameKey = "off" | "alt" | "ctrl" | "shift";

export type NotchCfg = {
  /** The three Home slots, wide to narrow. */
  homeA: HomeModule;
  homeB: HomeModule;
  homeC: HomeModule;
  pillText: PillText;
  look: NotchLook;
  gameKey: GameKey;
  /** A brief "now playing" notice when the song changes. */
  trackToast: boolean;
  /** Which tabs the dock shows. */
  tabs: Record<NotchTab, boolean>;
  startTab: "last" | NotchTab;
  trigger: "hover" | "click";
  /** ms before the panel opens or closes on hover. */
  openDelay: number;
  closeDelay: number;
  /** Whole-dock size multiplier. */
  scale: number;
  /** Logical px. */
  openWidth: number;
  pillWidth: number;
  /** Background opacity, 0.5–1. */
  opacity: number;
  /** Corner radius of the open panel, px. */
  radius: number;
  /** Strength of the colour wash from the top, 0–2 (1 is the default look). */
  wash: number;
  /** Animation speed multiplier. */
  speed: number;
  pillArt: boolean;
  pillEq: boolean;
  pillProgress: boolean;
  /** Keep the pill up when nothing is playing. */
  alwaysShow: boolean;
  toasts: boolean;
  toastSeconds: number;
  clock24: boolean;
  weekStart: 0 | 1;
  secondsHand: boolean;
  focusMinutes: number;
  /** Index in Windows' monitor list; null is the main screen. */
  monitor: number | null;
};

export const NOTCH_DEFAULTS: NotchCfg = {
  homeA: "now",
  homeB: "focus",
  homeC: "analog",
  pillText: "none",
  look: "solid",
  gameKey: "ctrl",
  trackToast: false,
  tabs: { home: true, music: true, calendar: true, system: true, files: true },
  startTab: "last",
  trigger: "hover",
  openDelay: 140,
  closeDelay: 0,
  scale: 1,
  openWidth: 600,
  pillWidth: 200,
  opacity: 1,
  radius: 30,
  wash: 1,
  speed: 1,
  pillArt: true,
  pillEq: true,
  pillProgress: true,
  alwaysShow: false,
  toasts: true,
  toastSeconds: 5,
  clock24: false,
  weekStart: 1,
  secondsHand: true,
  focusMinutes: 25,
  monitor: null,
};

export const NOTCH_KEY = "notch-cfg";

export function loadNotch(): NotchCfg {
  const c = loadCfg(NOTCH_KEY, NOTCH_DEFAULTS);
  c.tabs = { ...NOTCH_DEFAULTS.tabs, ...c.tabs };
  return c;
}

/** Height of the open panel and its closed pill, logical px (see notch.css). */
export const NOTCH_OPEN_H = 172;
export const NOTCH_CLOSED_H = 34;
