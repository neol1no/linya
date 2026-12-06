import { getVersion } from "@tauri-apps/api/app";
import { http } from "./lyrics/providers/util";

const REPO = "neol1no/linya";
const STATE_KEY = "update";
const ENABLED_KEY = "updates";
const STALE_MS = 20 * 3600 * 1000;

export type Update = { version: string; url: string };
type State = { checkedAt: number; found?: Update; notified?: string };

export const updatesEnabled = () => localStorage.getItem(ENABLED_KEY) !== "off";
export const setUpdatesEnabled = (on: boolean) => localStorage.setItem(ENABLED_KEY, on ? "on" : "off");

export function readState(): State | null {
  try {
    return JSON.parse(localStorage.getItem(STATE_KEY) ?? "null");
  } catch {
    return null;
  }
}
const writeState = (s: State) => localStorage.setItem(STATE_KEY, JSON.stringify(s));

/** True if `a` is a later release than `b` ("1.10.0" > "1.9.2"). */
export function newer(a: string, b: string): boolean {
  const n = (v: string) => v.split(".").map((x) => parseInt(x, 10) || 0);
  const [x, y] = [n(a), n(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) > (y[i] ?? 0);
  }
  return false;
}

/** Asks GitHub for the latest release. Only tells; nothing is downloaded or installed. Throws if offline. */
export async function checkNow(): Promise<{ current: string; update: Update | null }> {
  const current = await getVersion();
  const res = await http(`https://api.github.com/repos/${REPO}/releases/latest`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": `Linya/${current}` },
  });
  if (!res.ok) throw new Error(`GitHub ${res.status}`);
  const rel = (await res.json()) as { tag_name?: string; html_url?: string };
  const version = (rel.tag_name ?? "").replace(/^v/, "");
  const url = rel.html_url ?? "";
  const update =
    version && url.startsWith(`https://github.com/${REPO}/`) && newer(version, current) ? { version, url } : null;
  writeState({ ...readState(), checkedAt: Date.now(), found: update ?? undefined });
  return { current, update };
}

/** Checks at most once a day. Returns an update the user hasn't been told about yet. */
export async function checkQuietly(): Promise<Update | null> {
  const s = readState();
  if (!updatesEnabled() || (s && Date.now() - s.checkedAt < STALE_MS)) return null;
  try {
    const { update } = await checkNow();
    if (!update || readState()?.notified === update.version) return null;
    writeState({ ...readState()!, notified: update.version });
    return update;
  } catch {
    return null; // offline or rate limited: try again later
  }
}
