import "@fontsource-variable/inter";

import { invoke } from "@tauri-apps/api/core";
import { artworkFor, fallbackPalette, paletteFrom } from "./artwork";
import { saveCfg } from "./config";
import type { MediaState } from "./media";
import {
  NOTCH_CLOSED_H,
  NOTCH_KEY,
  NOTCH_OPEN_H,
  NOTCH_TABS,
  loadNotch,
  type HomeModule,
  type NotchCfg,
  type NotchTab as Tab,
} from "./notch-config";

let cfg: NotchCfg = loadNotch();
/** Blob sizes in logical px (before the scale setting); they match #notch's sizes in notch.css.
 *  Every tab shares one size, so switching tabs never shrinks the panel out from under the mouse. */
const SIZE = {
  get closed() {
    return [cfg.pillWidth, NOTCH_CLOSED_H] as const;
  },
  get open() {
    return [cfg.openWidth, NOTCH_OPEN_H] as const;
  },
  toast: [440, 62] as const,
};
const TITLES = Object.fromEntries(NOTCH_TABS.map((t) => [t.id, t.name])) as Record<Tab, string>;
/** The tabs you've switched on, in their fixed order. */
const tabs = () => NOTCH_TABS.map((t) => t.id).filter((id) => cfg.tabs[id]);
/** Hold the larger hit area until the close animation is mostly done. */
const closeMs = () => 250 / cfg.speed;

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
let hoverClose = 0;
const firstTab = (): Tab => {
  const list = tabs();
  const want = cfg.startTab === "last" ? (localStorage.getItem("notch-tab") as Tab) : cfg.startTab;
  return list.includes(want) ? want : (list[0] ?? "home");
};
let tab: Tab = firstTab();

const timeFmt = () => new Intl.DateTimeFormat([], { hour: "numeric", minute: "2-digit", hour12: !cfg.clock24 });

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Shows or hides the native window. It never resizes: that's what flickered. */
function place() {
  if (inApp)
    invoke("notch_place", { ...placement(), visible: enabled && (cfg.alwaysShow || !!state || toastShown) }).catch(
      console.error,
    );
}

/** The window is sized for the open panel at the chosen scale. */
const placement = () => ({
  width: cfg.openWidth + 24,
  height: NOTCH_OPEN_H + 20,
  zoom: cfg.scale,
  monitor: cfg.monitor,
});

/** Tells the app which part of the window should catch the mouse. */
function hit(size: readonly [number, number]) {
  if (inApp) invoke("notch_hit", { width: size[0] * cfg.scale, height: size[1] * cfg.scale }).catch(console.error);
}

function setOpen(on: boolean) {
  open = on;
  el.classList.toggle("open", on);
  if (on) {
    hit(SIZE.open);
    replay();
    refreshSystem();
    drawCalendar();
  } else closeTimer = window.setTimeout(() => !open && hit(toastShown ? SIZE.toast : SIZE.closed), closeMs());
  syncSampler();
  wake();
}
el.addEventListener("mouseenter", () => {
  clearTimeout(closeTimer);
  clearTimeout(hoverClose);
  if (!open && cfg.trigger === "hover") openTimer = window.setTimeout(() => setOpen(true), cfg.openDelay);
});
el.addEventListener("mouseleave", () => {
  clearTimeout(openTimer);
  if (open && !dropping) hoverClose = window.setTimeout(() => setOpen(false), cfg.closeDelay);
});
el.addEventListener("click", () => {
  if (!open && cfg.trigger === "click") setOpen(true);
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
  const list = tabs();
  const dir = Math.sign(list.indexOf(t) - list.indexOf(tab));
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
  if (t === "files") renderShelf();
  if (changed && open) replay(dir);
  if (open) refreshSystem();
  syncSampler();
}
$$<HTMLButtonElement>(".tabs button").forEach((b) => (b.onclick = () => setTab(b.dataset.tab as Tab)));

// Swipe left / right (touchpad, touch screen or a mouse drag) to change tab.
const step = (by: number) => {
  const list = tabs();
  setTab(list[Math.min(list.length - 1, Math.max(0, list.indexOf(tab) + by))]);
};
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
  if (open && !(e.target as Element).closest("button, .track, input")) dragX = e.clientX;
});
window.addEventListener("pointerup", (e) => {
  if (dragX !== null && Math.abs(e.clientX - dragX) > 50) step(e.clientX < dragX ? 1 : -1);
  dragX = null;
});

// Windows notifications: the pill stretches to show one for a few seconds
type Toast = { app: string; icon: string | null; title: string; body: string };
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
  if (inApp && !state) invoke("notch_place", { ...placement(), visible: enabled }).catch(console.error);
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toastShown = false;
    el.classList.remove("toasting");
    if (!open) window.setTimeout(() => !open && !toastShown && hit(SIZE.closed), closeMs());
    place();
  }, cfg.toastSeconds * 1000);
}

// Home: focus timer
let FOCUS_MS = cfg.focusMinutes * 60_000;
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
  if (cfg.secondsHand) $(".hand.s").setAttribute("transform", `rotate(${s * 6} 50 50)`);
  $(".hand.m").setAttribute("transform", `rotate(${m * 6} 50 50)`);
  $(".hand.h").setAttribute("transform", `rotate(${h * 30} 50 50)`);
}

// Calendar
function drawCalendar() {
  const now = new Date();
  $(".today-time").textContent = timeFmt().format(now);
  const key = `${now.toDateString()}|${cfg.weekStart}`;
  const month = $(".month");
  if (month.dataset.day === key) return;
  month.dataset.day = key;
  const first = new Date(now.getFullYear(), now.getMonth(), 1);
  const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const lead = (first.getDay() + (cfg.weekStart ? 6 : 0)) % 7;
  const names = (cfg.weekStart ? ["M", "T", "W", "T", "F", "S", "S"] : ["S", "M", "T", "W", "T", "F", "S"])
    .map((d) => `<b>${d}</b>`)
    .join("");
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

// System: CPU history and memory
type Stats = { cpu: number; memory: number; memoryUsedGb: number; memoryTotalGb: number };
const HISTORY = 60;
const cpuHistory: number[] = [];
let readStats: () => Promise<Stats | undefined> = async () =>
  inApp ? invoke<Stats>("system_stats").catch((e) => (console.error(e), undefined)) : undefined;
/** Sampled once a second, but only while the System page is in front. */
async function sample() {
  const onSystem = tab === "system";
  const onHome = tab === "home" && mods.has("system");
  if (!open || !(onSystem || onHome)) return;
  const s = await readStats();
  if (!s) return;
  cpuHistory.push(s.cpu);
  if (cpuHistory.length > HISTORY) cpuHistory.shift();
  if (onHome) {
    $(".sm-cpu").textContent = `${Math.round(s.cpu * 100)}%`;
    $(".sm-mem").textContent = `${Math.round(s.memory * 100)}%`;
    $<HTMLElement>(".sm-cpu-bar").style.width = `${s.cpu * 100}%`;
    $<HTMLElement>(".sm-mem-bar").style.width = `${s.memory * 100}%`;
  }
  if (!onSystem) return;
  $(".cpu .stat-val").textContent = `${Math.round(s.cpu * 100)}%`;
  $(".mem .stat-val").textContent = `${Math.round(s.memory * 100)}%`;
  $<HTMLElement>(".mem .meter div").style.width = `${s.memory * 100}%`;
  $(".mem .stat-sub").textContent = `${s.memoryUsedGb.toFixed(1)} of ${s.memoryTotalGb.toFixed(0)} GB in use`;
  const pts = cpuHistory.map((v, i) => [(i + HISTORY - cpuHistory.length) * (100 / (HISTORY - 1)), 38 - v * 34]);
  const line = pts.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");
  $(".spark-line").setAttribute("d", line);
  $(".spark-area").setAttribute("d", pts.length ? `${line}L100 40L${pts[0][0].toFixed(1)} 40Z` : "");
}
function refreshSystem() {
  void sample();
}
let sampler = 0;
let homePoll = 0;
const syncSampler = () => {
  clearInterval(sampler);
  sampler = open && (tab === "system" || (tab === "home" && mods.has("system"))) ? window.setInterval(sample, 1000) : 0;
  clearInterval(homePoll);
  homePoll = open && tab === "home" ? window.setInterval(pollHome, 2000) : 0;
  if (homePoll) void pollHome();
};

// Home modules: the three slots hold whichever cards you chose (Settings → Notch & dock).
let mods = new Set<HomeModule>();
function layoutHome() {
  const seen = new Set<HomeModule>();
  const list = [cfg.homeA, cfg.homeB, cfg.homeC].filter((m) => m !== "none" && !seen.has(m) && !!seen.add(m));
  mods = seen;
  const page = $('.page[data-page="home"]');
  $$(".card[data-mod]").forEach((c) => $("#mods").append(c));
  list.forEach((m) => page.append($(`.card[data-mod="${m}"]`)));
  page.style.gridTemplateColumns = ["1fr", "1.65fr 1fr", "1.65fr 1fr 120px"][Math.max(1, list.length) - 1];
}
const DEMO_BATTERY = { percent: 76, charging: false };
async function pollHome() {
  if (!open || tab !== "home") return;
  if (mods.has("battery")) {
    const b = inApp
      ? await invoke<{ percent: number; charging: boolean } | null>("battery").catch(() => null)
      : DEMO_BATTERY;
    $(".bt-val").textContent = b ? `${b.percent}%` : "AC";
    $<HTMLElement>(".bt-bar").style.width = `${b ? b.percent : 100}%`;
    $(".bt-sub").textContent = b ? (b.charging ? "Charging" : "On battery") : "Plugged in, no battery";
  }
  if (mods.has("volume") && performance.now() - volTouched > 1500) {
    const v = inApp
      ? await invoke<{ level: number; muted: boolean } | null>("volume_get").catch(() => null)
      : { level: 0.42, muted: false };
    if (v) paintVolume(v.level, v.muted);
  }
}
let volTouched = 0;
function paintVolume(level: number, muted: boolean) {
  const pct = Math.round(level * 100);
  $(".vol-val").textContent = `${pct}%`;
  const range = $<HTMLInputElement>(".vol-range");
  range.value = String(pct);
  range.style.setProperty("--fill", `${pct}%`);
  $(".volume").classList.toggle("muted", muted);
}
$<HTMLInputElement>(".vol-range").oninput = (e) => {
  volTouched = performance.now();
  const level = Number((e.target as HTMLInputElement).value) / 100;
  paintVolume(level, false);
  if (inApp) invoke("volume_set", { level, muted: false }).catch(console.error);
};
$(".vol-mute").onclick = () => {
  volTouched = performance.now();
  const muted = !$(".volume").classList.contains("muted");
  $(".volume").classList.toggle("muted", muted);
  if (inApp) invoke("volume_set", { muted }).catch(console.error);
};

function drawClocks() {
  const now = new Date();
  if (mods.has("digital")) {
    $(".dg-time").textContent = timeFmt().format(now);
    $(".dg-day").textContent = now.toLocaleDateString([], { weekday: "long" });
    $(".dg-date").textContent = now.toLocaleDateString([], { day: "numeric", month: "long" });
  }
  if (mods.has("date")) {
    $(".dm-weekday").textContent = now.toLocaleDateString([], { weekday: "long" });
    $(".dm-num").textContent = String(now.getDate());
    $(".dm-month").textContent = now.toLocaleDateString([], { month: "long" });
  }
}

/** What the closed pill says between the cover and the level meter. */
function drawPillText() {
  const t = cfg.pillText;
  let text = "";
  if (t === "title" || (t === "focus" && !focusEnd)) text = state?.title ?? "";
  else if (t === "artist") text = state?.artist ?? "";
  else if (t === "clock") text = timeFmt().format(new Date());
  // Time, and every few seconds the date.
  else if (t === "clockdate")
    text =
      Math.floor(Date.now() / 4000) % 2
        ? new Date().toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })
        : timeFmt().format(new Date());
  else if (t === "focus") text = `● ${fmt(Math.max(0, focusEnd - Date.now()))}`;
  $(".pill-text").textContent = text;
  el.classList.toggle("has-pill-text", !!text);
}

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
  artUrl = null;
  recolour();
  if (!s) return;
  getArt(() => mine === seq).then((url) => {
    if (mine !== seq || !url) return;
    arts.forEach((a) => (a.src = url));
    artUrl = url;
    recolour();
    if (inApp && cfg.trackToast && !open) showToast({ app: "Now playing", icon: url, title: s.title, body: s.artist });
  });
}

/** The notch has its own colour choice, apart from the lyrics. */
let artUrl: string | null = null;
let colourSeq = 0;
async function recolour() {
  const mine = ++colourSeq;
  const p = artUrl
    ? await paletteFrom(artUrl, "notch").catch(() => fallbackPalette("notch"))
    : fallbackPalette("notch");
  if (mine === colourSeq) document.documentElement.style.setProperty("--accent", p.accent);
}

const fills = $$(".fill-src");
const knob = $(".knob");
let frame = 0;
let slow = 0;
let lastCalendar = 0;
let lastClock = 0;
/** Open: every frame. Closed: only the hairline of progress, a few times a second. */
function wake() {
  cancelAnimationFrame(frame);
  clearTimeout(slow);
  frame = requestAnimationFrame(tick);
}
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
      if (mods.has("analog")) drawHands();
      if (mods.has("focus")) focusTick();
      if (performance.now() - lastClock > 1000) {
        lastClock = performance.now();
        drawClocks();
      }
    }
    if (tab === "calendar" && performance.now() - lastCalendar > 1000) {
      lastCalendar = performance.now();
      drawCalendar();
    }
    frame = requestAnimationFrame(tick);
  } else {
    drawPillText();
    slow = window.setTimeout(wake, state?.playing && cfg.pillProgress ? 250 : 1000);
  }
}
wake();

// Files: drop things on the notch to keep them one hover away.
type Shelved = { path: string; name: string };
const SHELF_KEY = "notch-files";
const SHELF_MAX = 40;
let shelf: Shelved[] = (() => {
  try {
    return JSON.parse(localStorage.getItem(SHELF_KEY) ?? "[]");
  } catch {
    return [];
  }
})();
const fileIcons = new Map<string, string | null>();
let dropping = false;
const X_ICON = '<svg viewBox="0 0 12 12"><path d="M2.5 2.5l7 7M9.5 2.5l-7 7"/></svg>';
const FIND_ICON = '<svg viewBox="0 0 12 12"><circle cx="5" cy="5" r="3"/><path d="M7.5 7.5L10.5 10.5"/></svg>';

function saveShelf() {
  saveCfg(SHELF_KEY, shelf);
  renderShelf();
}
function addFiles(paths: string[]) {
  const fresh = paths.filter((p) => !shelf.some((f) => f.path === p));
  shelf = [...fresh.map((path) => ({ path, name: path.split(/[\\/]/).pop() || path })), ...shelf].slice(0, SHELF_MAX);
  saveShelf();
}
/** A coloured file badge for the browser preview. */
function demoIcon(name: string) {
  const ext = (name.split(".")[1] ?? "").slice(0, 4).toUpperCase();
  const colour = ext ? ["#e5484d", "#3e8bff", "#2bb673", "#f5a524"][ext.length % 4] : "#f5c542";
  const body = ext
    ? `<path d="M7 3h13l7 7v19H7z" fill="${colour}"/><path d="M20 3v7h7z" fill="#fff" opacity=".45"/><text x="17" y="24" font-size="8" font-family="Arial" font-weight="700" fill="#fff" text-anchor="middle">${ext}</text>`
    : `<path d="M3 9a2 2 0 0 1 2-2h8l3 3h11a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" fill="${colour}"/>`;
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">${body}</svg>`)}`;
}
function renderShelf() {
  $(".shelf").classList.toggle("empty", !shelf.length);
  $(".shelf-count").textContent = shelf.length ? `${shelf.length} on the shelf` : "Drop files here";
  $<HTMLElement>("#shelf-clear").hidden = !shelf.length;
  $(".shelf-list").replaceChildren(
    ...shelf.map((f) => {
      const item = document.createElement("div");
      item.className = "file";
      item.title = f.path;
      item.innerHTML = `<img alt="" /><span></span><button class="find" aria-label="Show in folder">${FIND_ICON}</button><button class="x" aria-label="Remove">${X_ICON}</button>`;
      item.querySelector("span")!.textContent = f.name;
      const img = item.querySelector("img")!;
      if (!inApp) img.src = demoIcon(f.name); // the browser preview has no shell icons
      const known = fileIcons.get(f.path);
      if (known) img.src = known;
      else if (known === undefined && inApp)
        invoke<string | null>("file_icon", { path: f.path })
          .then((url) => {
            fileIcons.set(f.path, url);
            if (url) img.src = url;
          })
          .catch(() => fileIcons.set(f.path, null));
      item.onclick = (e) => {
        const btn = (e.target as Element).closest("button");
        if (btn?.classList.contains("x")) {
          shelf = shelf.filter((x) => x.path !== f.path);
          saveShelf();
        } else if (btn?.classList.contains("find")) invoke("reveal_path", { path: f.path }).catch(console.error);
        else invoke("open_path", { path: f.path }).catch(console.error);
      };
      return item;
    }),
  );
}
$("#shelf-clear").onclick = () => {
  shelf = [];
  saveShelf();
};
// A mouse wheel scrolls the shelf sideways.
$(".shelf-list").addEventListener(
  "wheel",
  (e) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    e.preventDefault();
    $(".shelf-list").scrollLeft += e.deltaY;
  },
  { passive: false },
);

/** Applies the notch settings (Settings → Notch & dock) to this page. */
function applyCfg() {
  const st = el.style;
  st.setProperty("--pill-w", `${cfg.pillWidth}px`);
  st.setProperty("--open-w", `${cfg.openWidth}px`);
  st.setProperty("--radius", `${cfg.radius}px`);
  st.setProperty("--alpha", String(cfg.opacity));
  st.setProperty("--wash", String(cfg.wash));
  st.setProperty("--speed", String(cfg.speed));
  st.setProperty("--scale", String(cfg.scale));
  el.classList.toggle("no-art", !cfg.pillArt);
  el.classList.toggle("no-pill-eq", !cfg.pillEq);
  el.classList.toggle("no-progress", !cfg.pillProgress);
  for (const l of ["solid", "glass", "tinted", "graphite"]) el.classList.toggle(`look-${l}`, cfg.look === l);
  if (inApp) invoke("notch_game_key", { key: cfg.gameKey }).catch(console.error);
  layoutHome();
  drawClocks();
  drawPillText();
  $$<HTMLButtonElement>(".tabs button").forEach((b) => (b.hidden = !cfg.tabs[b.dataset.tab as Tab]));
  $(".hand.s").style.display = cfg.secondsHand ? "" : "none";
  FOCUS_MS = cfg.focusMinutes * 60_000;
  if (!focusEnd) focusLeft = FOCUS_MS;
  $(".month").dataset.day = "";
  drawCalendar();
  focusTick();
  setTab(tabs().includes(tab) ? tab : firstTab());
  hit(open ? SIZE.open : toastShown ? SIZE.toast : SIZE.closed);
  place();
}
window.addEventListener("storage", (e) => {
  if (e.key === NOTCH_KEY) {
    cfg = loadNotch();
    applyCfg();
  } else if (e.key === "colours-notch") recolour();
  else if (e.key === SHELF_KEY) {
    try {
      shelf = JSON.parse(e.newValue ?? "[]");
    } catch {
      shelf = [];
    }
    renderShelf();
  }
});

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
  listen<Toast>("toast", ({ payload }) => enabled && cfg.toasts && showToast(payload));
  // Files dragged over the notch open the shelf; letting go drops them on it.
  const { getCurrentWebview } = await import("@tauri-apps/api/webview");
  const endDrop = () => {
    dropping = false;
    el.classList.remove("dragging");
    if (open && !el.matches(":hover")) setOpen(false);
  };
  // Windows sends a "leave" whenever the pointer crosses the pill's edge mid-drag, so wait to see if it comes back.
  let leaveTimer = 0;
  getCurrentWebview().onDragDropEvent(({ payload }) => {
    if (!cfg.tabs.files) return;
    if (payload.type === "enter" || payload.type === "over") {
      clearTimeout(leaveTimer);
      if (dropping) return;
      dropping = true;
      clearTimeout(hoverClose);
      el.classList.add("dragging");
      setTab("files");
      setOpen(true);
    } else if (payload.type === "drop") {
      addFiles(payload.paths);
      clearTimeout(leaveTimer);
      endDrop();
    } else leaveTimer = window.setTimeout(endDrop, 1500);
  });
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
  if (tabs().includes(t)) setTab(t);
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

applyCfg();
if (inApp) startApp();
else startDemo();
