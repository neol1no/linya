import "@fontsource-variable/inter";

import { invoke } from "@tauri-apps/api/core";
import { artworkFor, fallbackPalette, paletteFrom } from "./artwork";
import type { MediaState } from "./media";

/** Blob sizes in logical px; they match #notch's sizes in notch.css. Every tab shares one size,
 *  so switching tabs never shrinks the panel out from under the mouse. */
const SIZE = { closed: [200, 34], open: [600, 172], toast: [440, 62] } as const;
const TABS = ["home", "music", "calendar", "system"] as const;
type Tab = (typeof TABS)[number];
const TITLES: Record<Tab, string> = { home: "Home", music: "Music", calendar: "Calendar", system: "System" };
/** Hovering this long opens the panel, so passing over the top edge doesn't. */
const OPEN_DELAY_MS = 140;
/** Hold the larger hit area until the close animation is mostly done. */
const CLOSE_MS = 250;

const el = document.getElementById("notch")!;
const $ = <T extends Element = HTMLElement>(sel: string) => el.querySelector<T>(sel)!;
const $$ = <T extends Element = HTMLElement>(sel: string) => [...el.querySelectorAll<T>(sel)];

// Inside the settings preview iframes this page is only a demo.
const inApp = "__TAURI_INTERNALS__" in window && window.top === window;
let state: MediaState | null = null;
let pos = () => 0;
let open = false;
let enabled = localStorage.getItem("notch") !== "off";
let openTimer = 0;
let closeTimer = 0;
const saved = localStorage.getItem("notch-tab") as Tab;
let tab: Tab = TABS.includes(saved) ? saved : "home";

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Shows or hides the native window. It never resizes: that's what flickered. */
function place() {
  if (inApp) invoke("notch_place", { visible: enabled && (!!state || toastShown) }).catch(console.error);
}

/** Tells the app which part of the window should catch the mouse. */
function hit(size: readonly [number, number]) {
  if (inApp) invoke("notch_hit", { width: size[0], height: size[1] }).catch(console.error);
}

function setOpen(on: boolean) {
  open = on;
  el.classList.toggle("open", on);
  if (on) {
    hit(SIZE.open);
    replay();
    refreshSystem();
  } else closeTimer = window.setTimeout(() => !open && hit(toastShown ? SIZE.toast : SIZE.closed), CLOSE_MS);
}
el.addEventListener("mouseenter", () => {
  clearTimeout(closeTimer);
  if (!open) openTimer = window.setTimeout(() => setOpen(true), OPEN_DELAY_MS);
});
el.addEventListener("mouseleave", () => {
  clearTimeout(openTimer);
  if (open) setOpen(false);
});

/** Restarts the cards' staggered entrance on the visible page; `dir` slides them in from that side. */
function replay(dir = 0) {
  const page = $(`.page[data-page="${tab}"]`);
  page.style.setProperty("--dir", String(dir));
  page.classList.remove("enter");
  void page.offsetWidth;
  page.classList.add("enter");
}

function setTab(t: Tab) {
  const dir = Math.sign(TABS.indexOf(t) - TABS.indexOf(tab));
  const changed = t !== tab;
  tab = t;
  localStorage.setItem("notch-tab", t);
  $$(".page").forEach((p) => p.classList.toggle("on", p.dataset.page === t));
  $(".head-title").textContent = TITLES[t];
  for (const b of $$(".tabs button")) {
    b.classList.toggle("sel", b.dataset.tab === t);
    // The highlight pill slides under the chosen tab.
    if (b.dataset.tab === t) $(".tab-pill").style.transform = `translateX(${b.offsetLeft}px)`;
  }
  if (changed && open) replay(dir);
  if (open) refreshSystem();
}
$$<HTMLButtonElement>(".tabs button").forEach((b) => (b.onclick = () => setTab(b.dataset.tab as Tab)));
setTab(tab);

// Swipe left / right (touchpad, touch screen or a mouse drag) to change tab.
const step = (by: number) => setTab(TABS[Math.min(TABS.length - 1, Math.max(0, TABS.indexOf(tab) + by))]);
let swipe = 0;
let swipeLock = 0;
el.addEventListener(
  "wheel",
  (e) => {
    if (!open || Math.abs(e.deltaX) <= Math.abs(e.deltaY)) return;
    e.preventDefault();
    if (performance.now() < swipeLock) return;
    swipe += e.deltaX;
    if (Math.abs(swipe) > 60) {
      step(Math.sign(swipe));
      swipe = 0;
      swipeLock = performance.now() + 450; // one swipe gesture = one tab
    }
  },
  { passive: false },
);
let dragX: number | null = null;
el.addEventListener("pointerdown", (e) => {
  if (open && !(e.target as Element).closest("button, .track")) dragX = e.clientX;
});
window.addEventListener("pointerup", (e) => {
  if (dragX !== null && Math.abs(e.clientX - dragX) > 50) step(e.clientX < dragX ? 1 : -1);
  dragX = null;
});

// Windows notifications: the pill stretches to show one for a few seconds
type Toast = { app: string; icon: string | null; title: string; body: string };
const TOAST_MS = 5000;
let toastShown = false;
let toastTimer = 0;
function showToast(t: Toast) {
  const icon = $<HTMLImageElement>(".toast-icon");
  if (t.icon) icon.src = t.icon;
  else icon.removeAttribute("src");
  $(".toast-app").textContent = t.app;
  $(".toast-title").textContent = t.title;
  $(".toast-body").textContent = t.body;
  toastShown = true;
  el.classList.remove("toasting");
  void el.offsetWidth; // restart the entrance if one is already showing
  el.classList.add("toasting");
  if (!open) hit(SIZE.toast);
  if (inApp && !state) invoke("notch_place", { visible: enabled }).catch(console.error);
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastShown = false;
    el.classList.remove("toasting");
    if (!open) window.setTimeout(() => !open && !toastShown && hit(SIZE.closed), CLOSE_MS);
    place();
  }, TOAST_MS);
}

// Home: focus timer
const FOCUS_MS = 25 * 60_000;
let focusLeft = FOCUS_MS;
let focusEnd = 0; // when running: the moment it finishes
function focusTick() {
  const left = focusEnd ? Math.max(0, focusEnd - Date.now()) : focusLeft;
  if (focusEnd && left === 0) {
    focusEnd = 0;
    focusLeft = FOCUS_MS;
    $(".focus").classList.add("done");
  }
  $(".focus-time").textContent = fmt(left);
  $<HTMLElement>(".focus-bar div").style.width = `${(1 - left / FOCUS_MS) * 100}%`;
  $(".focus").classList.toggle("running", !!focusEnd);
  $(".focus-state").textContent = $(".focus").classList.contains("done")
    ? "Done — nice"
    : focusEnd
      ? "Focusing"
      : left < FOCUS_MS
        ? "Paused"
        : "Focus";
}
$("#focus-go").onclick = () => {
  $(".focus").classList.remove("done");
  if (focusEnd) {
    focusLeft = Math.max(0, focusEnd - Date.now());
    focusEnd = 0;
  } else focusEnd = Date.now() + focusLeft;
  focusTick();
};
$("#focus-reset").onclick = () => {
  focusEnd = 0;
  focusLeft = FOCUS_MS;
  $(".focus").classList.remove("done");
  focusTick();
};
focusTick();

// Home: analogue clock
$(".ticks").innerHTML = Array.from({ length: 12 }, (_, i) => {
  const major = i % 3 === 0;
  return `<line x1="50" y1="${major ? 7 : 8}" x2="50" y2="${major ? 14 : 11}" class="${major ? "major" : ""}" transform="rotate(${i * 30} 50 50)"/>`;
}).join("");
function drawHands() {
  const d = new Date();
  const s = d.getSeconds() + d.getMilliseconds() / 1000;
  const m = d.getMinutes() + s / 60;
  const h = (d.getHours() % 12) + m / 60;
  $(".hand.s").setAttribute("transform", `rotate(${s * 6} 50 50)`);
  $(".hand.m").setAttribute("transform", `rotate(${m * 6} 50 50)`);
  $(".hand.h").setAttribute("transform", `rotate(${h * 30} 50 50)`);
}

// Calendar
function drawCalendar() {
  const now = new Date();
  $(".today-time").textContent = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const key = now.toDateString();
  const month = $(".month");
  if (month.dataset.day === key) return;
  month.dataset.day = key;
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const lead = (first.getDay() + 6) % 7; // weeks start on Monday
  const names = ["M", "T", "W", "T", "F", "S", "S"].map((d) => `<b>${d}</b>`).join("");
  const cells =
    Array.from({ length: lead }, () => "<i></i>").join("") +
    Array.from({ length: days }, (_, d) => {
      const cls = d + 1 === now.getDate() ? "today" : d + 1 < now.getDate() ? "past" : "";
      return `<i class="${cls}">${d + 1}</i>`;
    }).join("");
  month.innerHTML = `<div class="month-name">${now.toLocaleDateString([], { month: "long", year: "numeric" })}</div><div class="grid">${names}${cells}</div>`;
  $(".today-weekday").textContent = now.toLocaleDateString([], { weekday: "long" });
  $(".today-num").textContent = String(now.getDate());
  $(".today-month").textContent = now.toLocaleDateString([], { month: "long" });
  $(".today-week").textContent = `Week ${isoWeek(now)}`;
}
function isoWeek(d: Date) {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  t.setUTCDate(t.getUTCDate() + 4 - (t.getUTCDay() || 7));
  return Math.ceil(((+t - Date.UTC(t.getUTCFullYear(), 0, 1)) / 86400000 + 1) / 7);
}
drawCalendar();
setInterval(drawCalendar, 1000);

// System: CPU history and memory
type Stats = { cpu: number; memory: number; memoryUsedGb: number; memoryTotalGb: number };
const HISTORY = 60;
const cpuHistory: number[] = [];
let readStats: () => Promise<Stats | undefined> = async () =>
  inApp ? invoke<Stats>("system_stats").catch((e) => (console.error(e), undefined)) : undefined;
/** Sampled every second whether open or not, so the CPU line has history the moment you look. */
async function sample() {
  const s = await readStats();
  if (!s) return;
  cpuHistory.push(s.cpu);
  if (cpuHistory.length > HISTORY) cpuHistory.shift();
  if (!open || tab !== "system") return;
  $(".cpu .stat-val").textContent = `${Math.round(s.cpu * 100)}%`;
  $(".mem .stat-val").textContent = `${Math.round(s.memory * 100)}%`;
  $<HTMLElement>(".meter div").style.width = `${s.memory * 100}%`;
  $(".mem .stat-sub").textContent = `${s.memoryUsedGb.toFixed(1)} of ${s.memoryTotalGb.toFixed(0)} GB in use`;
  const pts = cpuHistory.map((v, i) => [(i + HISTORY - cpuHistory.length) * (100 / (HISTORY - 1)), 38 - v * 34]);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
  $(".spark-line").setAttribute("d", line);
  $(".spark-area").setAttribute("d", pts.length ? `${line}L100 40L${pts[0][0].toFixed(1)} 40Z` : "");
}
function refreshSystem() {
  void sample();
}
setInterval(sample, 1000);

$(".gear").addEventListener("click", () => {
  if (inApp) invoke("open_settings").catch(console.error);
});

// media
for (const b of $$<HTMLButtonElement>("button[data-act]")) {
  b.addEventListener("click", () => {
    const action = b.dataset.act!;
    if (action === "toggle") el.classList.toggle("playing"); // feels instant; the next poll confirms
    if (inApp) invoke("media_control", { action }).catch(console.error);
  });
}
$(".track").addEventListener("click", (e) => {
  if (!state?.durationMs) return;
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
  const positionMs = ((e.clientX - r.left) / r.width) * state.durationMs;
  if (inApp) invoke("media_control", { action: "seek", positionMs }).catch(console.error);
});

/** "Spotify.exe" / "SpotifyAB.SpotifyMusic_zpdnekdrzrea0!Spotify" → "Spotify". */
function appName(source: string) {
  const s = source
    .split("!")
    .pop()!
    .replace(/\.exe$/i, "")
    .split(/[._]/)[0];
  return s ? s[0].toUpperCase() + s.slice(1) : "";
}

$(".viz").innerHTML = "<i></i>".repeat(14);

let seq = 0;
function showTrack(s: MediaState | null, getArt: (isCurrent: () => boolean) => Promise<string | null>) {
  const mine = ++seq;
  $$(".title-src").forEach((e) => (e.textContent = s?.title ?? ""));
  $$(".artist-src").forEach((e) => (e.textContent = s?.artist ?? ""));
  $(".source-name").textContent = s ? appName(s.source) : "";
  const arts = $$<HTMLImageElement>(".art-src");
  arts.forEach((a) => a.removeAttribute("src"));
  document.documentElement.style.setProperty("--accent", fallbackPalette().accent);
  if (!s) return;
  getArt(() => mine === seq).then(async (url) => {
    if (mine !== seq || !url) return;
    arts.forEach((a) => (a.src = url));
    const p = await paletteFrom(url).catch(fallbackPalette);
    if (mine === seq) document.documentElement.style.setProperty("--accent", p.accent);
  });
}

const fills = $$(".fill-src");
const knob = $(".knob");
function tick() {
  if (state) {
    const p = pos();
    const d = state.durationMs;
    const pct = d ? `${Math.min(100, (p / d) * 100)}%` : "0";
    fills.forEach((f) => (f.style.width = pct));
    knob.style.left = pct;
    $(".elapsed").textContent = fmt(p);
    $(".left").textContent = d ? `−${fmt(d - p)}` : "";
    $(".state-text").textContent = state.playing ? "Playing" : "Paused";
  }
  if (open) {
    if (tab === "home") {
      drawHands();
      focusTick();
    }
  }
  requestAnimationFrame(tick);
}
requestAnimationFrame(tick);

async function startApp() {
  const { listen } = await import("@tauri-apps/api/event");
  const { onMedia, positionMs, trackId } = await import("./media");
  pos = positionMs;
  onMedia((s, changed) => {
    const wasShown = !!state;
    state = s;
    el.classList.toggle("playing", !!s?.playing);
    if (changed) showTrack(s, (isCurrent) => artworkFor(trackId(s!), isCurrent));
    if (wasShown !== !!s) place();
  });
  // The lyrics window re-shares its colours when the fixed-colour setting changes.
  listen<{ accent: string }>("palette", ({ payload }) =>
    document.documentElement.style.setProperty("--accent", payload.accent),
  );
  listen<Toast>("toast", ({ payload }) => enabled && showToast(payload));
  listen<boolean>("notch-enabled", ({ payload }) => {
    enabled = payload;
    place();
  });
}

/** Browser preview: `/notch.html` (`?open` starts expanded, `&tab=music` picks a tab). */
function startDemo() {
  const t0 = performance.now() - 64_000;
  state = {
    title: "Paper Lanterns",
    artist: "Demo Artist",
    album: "",
    durationMs: 214_000,
    positionMs: 0,
    playing: true,
    source: "Spotify.exe",
    sampledAt: 0,
  };
  pos = () => (performance.now() - t0) % state!.durationMs;
  el.classList.add("playing");
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff5fa2"/><stop offset="1" stop-color="#5b2bd9"/></linearGradient></defs><rect width="10" height="10" fill="url(#g)"/></svg>`;
  // In the settings preview, show what the app is actually playing when there is something.
  try {
    const song = JSON.parse(localStorage.getItem("now-song") ?? "null");
    const clock = JSON.parse(localStorage.getItem("now-clock") ?? "null");
    if (song?.track && clock) {
      state = { ...state, title: song.track.title, artist: song.track.artist, playing: clock.playing };
      el.classList.toggle("playing", clock.playing);
      pos = () => {
        const c = JSON.parse(localStorage.getItem("now-clock") ?? "null") ?? clock;
        return c.playing ? c.positionMs + (Date.now() - c.at) : c.positionMs;
      };
      if (song.art) {
        showTrack(state, async () => song.art);
        return finishDemo();
      }
    }
  } catch {}
  showTrack(state, async () => `data:image/svg+xml,${encodeURIComponent(svg)}`);
  finishDemo();
}

function finishDemo() {
  readStats = async () => {
    const t = performance.now() / 1000;
    const cpu = 0.25 + 0.15 * Math.sin(t / 2) + 0.08 * Math.sin(t * 3);
    return { cpu, memory: 0.58, memoryUsedGb: 18.6, memoryTotalGb: 32 };
  };
  for (let i = 0; i < HISTORY; i++) cpuHistory.push(0.25 + 0.15 * Math.sin(i / 4) + 0.08 * Math.sin(i * 1.7));
  const q = new URLSearchParams(location.search);
  const t = q.get("tab") as Tab;
  if (TABS.includes(t)) setTab(t);
  if (q.has("open")) setOpen(true);
  if (q.has("toast"))
    setTimeout(
      () =>
        showToast({
          app: "Messages",
          icon: null,
          title: "Sam",
          body: "are we still on for tonight? I booked the table for eight",
        }),
      600,
    );
  // A grey page so the black blob shows in a browser tab; inside the settings preview, the preview's own surface.
  document.body.style.background = window.top === window ? "#556" : "#232325";
}

if (inApp) startApp();
else startDemo();
