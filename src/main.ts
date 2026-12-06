import "@fontsource/anton";
import "@fontsource/instrument-serif/400-italic.css";
import "@fontsource/instrument-serif/400.css";
import "@fontsource-variable/inter";
import "@fontsource/jetbrains-mono";

import { checkQuietly } from "./updates";
import { loadGlow, type GlowSettings } from "./glow-settings";
import { artworkFor, fallbackPalette, paletteFrom, type Palette } from "./artwork";
import type { Lyrics } from "./lyrics/model";
import { Background } from "./render/background";
import { PosterRenderer } from "./render/poster";
import { StripRenderer } from "./render/strip";
import { TimelineRenderer } from "./render/timeline";
import { BranchesRenderer } from "./render/branches";
import { CodeRenderer } from "./render/code";
import { ConstellationRenderer } from "./render/constellation";
import { LensRenderer } from "./render/lens";
import { MessagesRenderer } from "./render/messages";
import { GardenRenderer } from "./render/garden";
import { WallRenderer } from "./render/wall";
import { AlbumRenderer } from "./render/album";
import type { Media, Renderer, TrackInfo } from "./render/types";
import type { Settings, Style } from "./settings";

const root = document.getElementById("app")!;
const statusEl = document.getElementById("status")!;
const background = new Background(root);

/** Hide after this long paused or idle. */
const HIDE_AFTER_PAUSE_MS = 3000;

let settings: Settings;
let renderer: Renderer;
let lyrics: Lyrics | null = null;
let track: TrackInfo | null = null;
let palette: Palette = fallbackPalette();
let statusTimer = 0;
/** In the app, passes album colours on to the notch, edge light and settings windows. */
let shareColours: ((p: Palette) => void) | null = null;
/** In the app, keeps the current song (lyrics, art) where the settings previews can read it. */
let shareSong: (() => void) | null = null;
let artUrl: string | null = null;
let media: Media | null = null;
/** Settings → Arrange: the window takes the mouse so you can move and resize things. */
let arranging = false;

/** What the settings previews replay: see `startDemo`'s `live` mode. Same origin, so localStorage is shared. */
type NowSong = { track: TrackInfo | null; lyrics: Lyrics | null; art: string | null };
type NowClock = { positionMs: number; at: number; playing: boolean };

const RENDERERS: Partial<Record<Style, new (root: HTMLElement) => Renderer>> = {
  timeline: TimelineRenderer,
  strip: StripRenderer,
  wall: WallRenderer,
  lens: LensRenderer,
  code: CodeRenderer,
  branches: BranchesRenderer,
  constellation: ConstellationRenderer,
  messages: MessagesRenderer,
  garden: GardenRenderer,
  album: AlbumRenderer,
};

function makeRenderer(style: Style): Renderer {
  return new (RENDERERS[style] ?? PosterRenderer)(root);
}

function setStyle(style: Style) {
  renderer?.destroy();
  renderer = makeRenderer(style);
  root.dataset.style = style;
  renderer.setPalette(palette);
  renderer.setLyrics(lyrics);
  renderer.setTrack(track);
  renderer.setArt?.(artUrl);
  renderer.setMedia?.(media);
}

function setMedia(m: Media | null) {
  media = m;
  renderer.setMedia?.(m);
}

function setPalette(p: Palette) {
  palette = p;
  const s = document.documentElement.style;
  s.setProperty("--accent", p.accent);
  s.setProperty("--accent2", p.accent2);
  s.setProperty("--dark", p.dark);
  renderer.setPalette(p);
  shareColours?.(p);
}

/** A short message for a few seconds ("No lyrics found", "Timing +0.25 s"). */
function flash(text: string, ms = 3500) {
  statusEl.textContent = text;
  statusEl.classList.toggle("show", !!text);
  clearTimeout(statusTimer);
  if (text) statusTimer = window.setTimeout(() => statusEl.classList.remove("show"), ms);
}

function showLyrics(found: Lyrics | null) {
  lyrics = found?.instrumental ? null : found;
  renderer.setLyrics(lyrics);
  renderer.setTrack(track);
  shareSong?.();
}

function showTrack(t: TrackInfo | null) {
  track = t;
  renderer.setTrack(t);
}

async function showArtwork(url: string | null) {
  artUrl = url;
  shareSong?.();
  background.setArtwork(url);
  renderer.setArt?.(url);
  setPalette(url ? await paletteFrom(url).catch(() => fallbackPalette()) : fallbackPalette());
}

/** The render loop. `clock` returns the song position, or null when nothing should show. */
function run(clock: () => number | null) {
  let skip = false;
  const tick = () => {
    const t = clock();
    const hidden = t === null && !arranging && !statusEl.classList.contains("show");
    root.classList.toggle("hidden", hidden);
    // Nothing showing: check back a few times a second. Paused: draw every other frame.
    if (hidden) return void setTimeout(() => requestAnimationFrame(tick), 300);
    skip = !media?.playing && !skip;
    if (t !== null && !skip) renderer.frame(t);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

async function startApp() {
  const { emit, listen } = await import("@tauri-apps/api/event");
  shareColours = (p) => {
    localStorage.setItem("palette", JSON.stringify(p));
    emit("palette", p).catch(console.error);
  };
  shareSong = () => {
    const now: NowSong = { track, lyrics, art: artUrl };
    try {
      localStorage.setItem("now-song", JSON.stringify(now));
    } catch {} // full storage just means the previews fall back to the demo
  };
  const { findLyrics } = await import("./lyrics");
  const { current, onMedia, positionMs, trackId } = await import("./media");
  const { loadSettings, saveSettings, applyLayout } = await import("./settings");

  let monitors = 1;
  const relayout = async (next: Settings) => {
    const r = await applyLayout(next);
    settings = r.settings;
    monitors = r.monitors;
    saveSettings(settings);
    root.dataset.mode = settings.mode!;
  };
  settings = loadSettings();
  setStyle(settings.style);
  const { invoke } = await import("@tauri-apps/api/core");
  await invoke("taskbar_enabled", { on: localStorage.getItem("taskbar") !== "off" }).catch(console.error);
  await relayout(settings);
  // The edge light and mini player are separate windows, created only while switched on.
  let glowOn = loadGlow().enabled;
  if (glowOn) invoke("glow_place", { visible: true }).catch(console.error);
  if (localStorage.getItem("player") === "on") invoke("player_enable", { on: true }).catch(console.error);
  listen<GlowSettings>("glow-settings", ({ payload }) => {
    if (payload.enabled === glowOn) return;
    glowOn = payload.enabled;
    invoke("glow_place", { visible: glowOn }).catch(console.error);
  });
  // Update check: once a day, a notice on the notch and a banner in the settings. Nothing is installed.
  const checkUpdates = async () => {
    const u = await checkQuietly();
    if (u)
      emit("toast", {
        app: "Linya",
        icon: null,
        title: "Update available",
        body: `Linya ${u.version} is out. Open the settings to get it.`,
      }).catch(console.error);
  };
  setTimeout(checkUpdates, 15_000);
  setInterval(checkUpdates, 6 * 3600 * 1000);
  // The settings page flips the stand-in taskbar; placing it again shows or hides it.
  listen("taskbar-enabled", () => relayout(settings));
  // Fixed colours switched on or off, or changed: work the colours out again (this re-shares them).
  listen("colours-changed", async () =>
    setPalette(artUrl ? await paletteFrom(artUrl).catch(() => fallbackPalette()) : fallbackPalette()),
  );

  listen<Style>("set-style", ({ payload }) => {
    setStyle(payload);
    relayout({ ...settings, style: payload });
  });
  listen<"stage" | "overlay">("set-mode", ({ payload }) => relayout({ ...settings, mode: payload, monitor: null }));
  listen("next-monitor", () => relayout({ ...settings, monitor: ((settings.monitor ?? 0) + 1) % monitors }));
  listen<number>("set-monitor", ({ payload }) => relayout({ ...settings, monitor: payload }));

  // Settings → Arrange. Overlay: drag the window, resize from its corners. Stage: the album card moves instead.
  const { getCurrentWindow, currentMonitor } = await import("@tauri-apps/api/window");
  const win = getCurrentWindow();
  let arrangeEl: HTMLElement | null = null;
  const arrange = async (on: boolean) => {
    if (on === arranging) return;
    arranging = on;
    await invoke("overlay_arrange", { on }).catch(console.error);
    root.classList.toggle("arranging", on);
    arrangeEl?.remove();
    arrangeEl = null;
    const overlay = settings.mode === "overlay";
    if (on) {
      const el = document.createElement("div");
      el.className = `arrange${overlay ? " window" : ""}`;
      el.innerHTML =
        `<div class="arrange-bar"><span>${overlay ? "Drag to move, drag a corner to resize" : "Drag the card to move it, its corner to resize"}</span><button>Done</button></div>` +
        (overlay
          ? ["NorthWest", "NorthEast", "SouthWest", "SouthEast"]
              .map((d) => `<i class="corner" data-dir="${d}"></i>`)
              .join("")
          : "");
      el.querySelector("button")!.onclick = () => arrange(false);
      el.addEventListener("pointerdown", (e) => {
        const t = e.target as HTMLElement;
        if (t.dataset.dir) win.startResizeDragging(t.dataset.dir as "SouthEast").catch(console.error);
        else if (t === el) win.startDragging().catch(console.error);
      });
      document.body.append(el);
      arrangeEl = el;
    } else {
      if (overlay) {
        const [pos, size, mon] = await Promise.all([win.outerPosition(), win.outerSize(), currentMonitor()]);
        if (mon) {
          settings = {
            ...settings,
            monitor: settings.monitor,
            rect: [pos.x - mon.position.x, pos.y - mon.position.y, size.width, size.height],
          };
          saveSettings(settings);
        }
      }
      emit("arrange-done").catch(console.error);
    }
  };
  listen<boolean>("arrange", ({ payload }) => arrange(payload));

  // Per-track timing offsets, nudged from the tray.
  const offsets: Record<string, number> = JSON.parse(localStorage.getItem("offsets") ?? "{}");
  listen<number>("offset", ({ payload: delta }) => {
    const s = current();
    if (!s) return;
    const id = trackId(s);
    offsets[id] = delta === 0 ? 0 : (offsets[id] ?? 0) + delta;
    if (!offsets[id]) delete offsets[id];
    localStorage.setItem("offsets", JSON.stringify(offsets));
    const ms = offsets[id] ?? 0;
    flash(ms === 0 ? "Timing reset" : `Timing ${ms > 0 ? "+" : "−"}${Math.abs(ms / 1000).toFixed(2)} s`);
  });

  let seq = 0;
  const load = async (skipCache: boolean) => {
    const s = current();
    if (!s?.title) return;
    const mine = ++seq;
    const id = trackId(s);
    showLyrics(null);
    showTrack({ title: s.title, artist: s.artist });
    artworkFor(id, () => mine === seq).then((url) => {
      if (mine === seq) showArtwork(url);
    });

    const found = await findLyrics(
      { title: s.title, artist: s.artist, album: s.album, durationMs: s.durationMs },
      { skipCache },
    ).catch((e) => (console.error(e), null));
    if (mine !== seq) return; // the track changed while searching
    showLyrics(found);
    if (!found) flash("No lyrics found");
    else if (found.instrumental) flash("Instrumental");
    else console.info(`[lyrics] ${found.source}, ${found.syncLevel} timing, ${found.lines.length} lines`);
  };
  listen("refetch", () => load(true));

  let pausedSince = 0;
  onMedia((s, changed) => {
    setMedia(s ? { durationMs: s.durationMs, playing: s.playing } : null);
    const clock: NowClock | null = s
      ? { positionMs: positionMs() + (offsets[trackId(s)] ?? 0), at: Date.now(), playing: s.playing }
      : null;
    localStorage.setItem("now-clock", JSON.stringify(clock));
    if (s?.playing) pausedSince = 0;
    else if (!pausedSince) pausedSince = performance.now();
    if (changed) {
      if (s?.title) load(false);
      else {
        seq++;
        showLyrics(null);
        showTrack(null);
      }
    }
  });

  run(() => {
    const s = current();
    if (!s) return null;
    // A full-screen stage stays up while paused; the overlay gets out of the way.
    if (settings.mode !== "stage" && pausedSince && performance.now() - pausedSince > HIDE_AFTER_PAUSE_MS) return null;
    return positionMs() + (offsets[trackId(s)] ?? 0);
  });
}

/**
 * Browser-only preview (`npm run dev`, then open /?demo&style=poster): made-up
 * lines with word timing, looping, so the styles can be checked without Tauri.
 */
async function startDemo(params: URLSearchParams) {
  const { DEMO: PLACEHOLDER, DEMO_SONGS } = await import("./demo");
  const DEMO = DEMO_SONGS[params.get("song") ?? ""] ?? PLACEHOLDER;
  const style = (params.get("style") as Style) ?? "poster";
  root.dataset.mode = params.get("mode") ?? "stage";
  setStyle(style);
  settings = { style, mode: "stage", monitor: null };
  // `live`: replay whatever the app is playing right now, when there is something with lyrics.
  if (params.has("live") && (await startLive())) return;
  showTrack({ title: DEMO.title, artist: DEMO.artist });
  await showArtwork(params.get("art") ?? DEMO.art);
  showLyrics(DEMO.lyrics);
  setMedia({ durationMs: DEMO.duration, playing: true });
  const t0 = performance.now() - Number(params.get("t") ?? 0);
  const freeze = params.has("freeze");
  run(() => (freeze ? Number(params.get("t") ?? 0) : (performance.now() - t0) % DEMO.duration));
}

/** Follows the song the app is playing, from what it shares in localStorage. False if there's nothing to show. */
async function startLive(): Promise<boolean> {
  const read = <T>(key: string): T | null => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "null");
    } catch {
      return null;
    }
  };
  let song = read<NowSong>("now-song");
  if (!song?.lyrics?.lines.length || !read<NowClock>("now-clock")) return false;
  const apply = async (s: NowSong) => {
    showTrack(s.track);
    showLyrics(s.lyrics);
    await showArtwork(s.art);
  };
  await apply(song);
  window.addEventListener("storage", (e) => {
    if (e.key !== "now-song") return;
    const next = read<NowSong>("now-song");
    if (next?.lyrics?.lines.length) apply((song = next));
  });
  run(() => {
    const c = read<NowClock>("now-clock");
    if (!c) return 0;
    return c.playing ? c.positionMs + (Date.now() - c.at) : c.positionMs;
  });
  return true;
}

const params = new URLSearchParams(location.search);
if (params.has("demo") || !("__TAURI_INTERNALS__" in window)) startDemo(params);
else startApp();
