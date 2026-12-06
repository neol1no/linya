import "@fontsource-variable/inter";

import { invoke } from "@tauri-apps/api/core";
import { artworkFor, fallbackPalette, paletteFrom } from "./artwork";
import "./lyric-list.css";
import { LyricList } from "./lyric-list";
import type { Lyrics } from "./lyrics/model";
import type { MediaState } from "./media";
import { PLAYER_KEY, loadPlayer } from "./player-config";

// Floating mini player. Lyrics come from the lyrics window via localStorage ("now-song").
const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const inApp = "__TAURI_INTERNALS__" in window && window.top === window;
const card = $(".card");
// Clicking a lyric line jumps there.
const list = new LyricList($(".lyrics"), (ms) => {
  if (inApp) invoke("media_control", { action: "seek", positionMs: Math.max(0, ms - offset) }).catch(console.error);
});

let cfg = loadPlayer();
let appWin: import("@tauri-apps/api/window").Window | null = null;
let state: MediaState | null = null;
let pos = () => 0;
let offset = 0;
let last = performance.now();

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

function showLyrics(lyrics: Lyrics | null) {
  list.set(lyrics?.lines ?? []);
  card.classList.toggle("no-lyrics", list.empty);
}

function readSong() {
  try {
    const song = JSON.parse(localStorage.getItem("now-song") ?? "null");
    showLyrics(song?.lyrics ?? null);
  } catch {
    showLyrics(null);
  }
}
window.addEventListener("storage", (e) => {
  if (e.key === PLAYER_KEY) {
    cfg = loadPlayer();
    applyCfg();
    appWin?.setAlwaysOnTop(cfg.onTop).catch(console.error);
  }
  if (e.key === "colours-player") recolour();
  if (e.key === "now-song") readSong();
  if (e.key === "offsets" && state) offset = readOffset(state);
});
function readOffset(s: MediaState) {
  try {
    return JSON.parse(localStorage.getItem("offsets") ?? "{}")[`${s.source}|${s.artist}|${s.title}`] ?? 0;
  } catch {
    return 0;
  }
}

let seq = 0;
async function showTrack(s: MediaState | null, art: (isCurrent: () => boolean) => Promise<string | null>) {
  const mine = ++seq;
  $(".title").textContent = s?.title ?? "";
  $(".artist").textContent = s?.artist ?? "";
  for (const img of [$<HTMLImageElement>(".art"), $<HTMLImageElement>(".bg-art")]) img.removeAttribute("src");
  artUrl = null;
  recolour();
  if (!s) return;
  const url = await art(() => mine === seq);
  if (!url || mine !== seq) return;
  $<HTMLImageElement>(".art").src = url;
  $<HTMLImageElement>(".bg-art").src = url;
  artUrl = url;
  recolour();
}

/** The mini player has its own colour choice, apart from the lyrics. */
let artUrl: string | null = null;
let colourSeq = 0;
async function recolour() {
  const mine = ++colourSeq;
  const p = artUrl
    ? await paletteFrom(artUrl, "player").catch(() => fallbackPalette("player"))
    : fallbackPalette("player");
  if (mine === colourSeq) document.documentElement.style.setProperty("--accent", p.accent);
}

/** Applies the mini player settings (Settings → Mini player). */
function applyCfg() {
  const st = card.style;
  st.setProperty("--radius", `${cfg.radius}px`);
  st.setProperty("--op", String(cfg.opacity));
  st.setProperty("--blur", `${cfg.blur}px`);
  st.setProperty("--font", String(cfg.fontScale));
  card.classList.toggle("hide-lyrics", !cfg.lyrics);
  card.classList.toggle("hide-progress", !cfg.progress);
  card.classList.toggle("hide-controls", !cfg.controls);
  card.classList.toggle("no-backdrop", !cfg.coverBackdrop);
}
applyCfg();

/** False while the window is hidden (nothing playing): then there's nothing to draw. */
let shown = !inApp;
let flip = false;
function tick() {
  if (!shown) return void setTimeout(() => requestAnimationFrame(tick), 500);
  // Paused: every other frame is plenty.
  if (state && !state.playing && (flip = !flip)) return void requestAnimationFrame(tick);
  const now = performance.now();
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (state) {
    const p = pos();
    const d = state.durationMs;
    $<HTMLElement>(".fill").style.width = d ? `${Math.min(100, (p / d) * 100)}%` : "0";
    $(".elapsed").textContent = fmt(p);
    $(".left").textContent = d ? `−${fmt(d - p)}` : "";
    list.frame(p + offset, dt);
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

for (const b of document.querySelectorAll<HTMLButtonElement>("button[data-act]")) {
  b.onclick = () => {
    if (b.dataset.act === "toggle") card.classList.toggle("playing");
    if (inApp) invoke("media_control", { action: b.dataset.act }).catch(console.error);
  };
}
$(".track").addEventListener("click", (e) => {
  if (!state?.durationMs || !inApp) return;
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  invoke("media_control", { action: "seek", positionMs: ((e.clientX - r.left) / r.width) * state.durationMs }).catch(
    console.error,
  );
});

async function startApp() {
  const { getCurrentWindow, PhysicalPosition, PhysicalSize } = await import("@tauri-apps/api/window");
  const { onMedia, positionMs, trackId } = await import("./media");
  const win = getCurrentWindow();
  appWin = win;
  win.setAlwaysOnTop(cfg.onTop).catch(console.error);
  pos = positionMs;

  // Comes back where you left it, at the size you left it.
  try {
    const g = JSON.parse(localStorage.getItem("player-geometry") ?? "null");
    if (g) {
      await win.setSize(new PhysicalSize(g.w, g.h));
      await win.setPosition(new PhysicalPosition(g.x, g.y));
    }
  } catch {}
  let saveTimer = 0;
  const saveGeometry = () => {
    clearTimeout(saveTimer);
    saveTimer = window.setTimeout(async () => {
      const [p, s] = await Promise.all([win.outerPosition(), win.outerSize()]);
      localStorage.setItem("player-geometry", JSON.stringify({ x: p.x, y: p.y, w: s.width, h: s.height }));
    }, 300);
  };
  win.onMoved(saveGeometry);
  win.onResized(saveGeometry);
  // Locked: the drag regions go quiet and the edges stop resizing.
  const dragEls = [...document.querySelectorAll("[data-tauri-drag-region]")];
  const setLocked = (locked: boolean) => {
    card.classList.toggle("locked", locked);
    dragEls.forEach((el) =>
      locked ? el.removeAttribute("data-tauri-drag-region") : el.setAttribute("data-tauri-drag-region", ""),
    );
    $(".lock").title = locked ? "Unlock" : "Lock in place";
    win.setResizable(!locked).catch(console.error);
    localStorage.setItem("player-locked", locked ? "on" : "off");
  };
  setLocked(localStorage.getItem("player-locked") === "on");
  $(".lock").onclick = () => setLocked(!card.classList.contains("locked"));
  $(".grip").addEventListener("pointerdown", (e) => {
    e.preventDefault();
    win.startResizeDragging("SouthEast").catch(console.error);
  });

  const place = () => {
    shown = !!state;
    return (shown ? win.show() : win.hide()).catch(console.error);
  };
  readSong();
  onMedia((s, changed) => {
    const was = !!state;
    state = s;
    card.classList.toggle("playing", !!s?.playing);
    if (changed) {
      if (s) offset = readOffset(s);
      showTrack(s, (isCurrent) => artworkFor(trackId(s!), isCurrent));
    }
    if (was !== !!s) place();
  });
}

/** Browser preview: `/player.html` plays the demo song. */
async function startDemo() {
  const { DEMO } = await import("./demo");
  const t0 = performance.now();
  state = {
    title: "Paper Lanterns",
    artist: "Demo Artist",
    album: "",
    durationMs: DEMO.duration,
    positionMs: 0,
    playing: true,
    source: "demo",
    sampledAt: 0,
  };
  pos = () => (performance.now() - t0) % DEMO.duration;
  card.classList.add("playing");
  showLyrics(DEMO.lyrics);
  showTrack(state, async () => DEMO.art);
  if (window.top === window) document.body.style.background = "#3a3f4a";
}

if (inApp) startApp();
else startDemo();
