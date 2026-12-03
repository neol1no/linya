import { invoke } from "@tauri-apps/api/core";

export type Style =
  | "poster"
  | "timeline"
  | "strip"
  | "wall"
  | "lens"
  | "code"
  | "branches"
  | "constellation"
  | "messages"
  | "garden"
  | "album";
export type Mode = "stage" | "overlay";
/** `rect`: where you arranged the overlay, [x, y] from the monitor's top-left and [w, h], physical px. */
export type Settings = {
  style: Style;
  mode: Mode | null;
  monitor: number | null;
  rect?: [number, number, number, number] | null;
};

const KEY = "settings";

export function loadSettings(): Settings {
  try {
    return { style: "poster", mode: null, monitor: null, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return { style: "poster", mode: null, monitor: null };
  }
}

export function saveSettings(s: Settings) {
  localStorage.setItem(KEY, JSON.stringify(s));
}

/**
 * Places the window for these settings. On first run (mode null) it goes
 * full-screen on a second monitor if there is one, otherwise it floats on top.
 */
export async function applyLayout(s: Settings): Promise<{ settings: Settings; monitors: number }> {
  const mode: Mode = s.mode ?? "stage";
  let [monitor, monitors] = await invoke<[number, number]>("apply_layout", {
    layout: { mode, style: s.style, monitor: s.monitor, rect: s.rect ?? null },
  });
  if (s.mode === null && monitors === 1) {
    // One screen: a full-screen stage would hide the desktop, so float instead.
    [monitor, monitors] = await invoke<[number, number]>("apply_layout", {
      layout: { mode: "overlay", style: s.style, monitor: null },
    });
    return { settings: { ...s, mode: "overlay", monitor }, monitors };
  }
  return { settings: { ...s, mode, monitor }, monitors };
}
