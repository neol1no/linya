import "@fontsource-variable/inter";

import { invoke } from "@tauri-apps/api/core";
import { emit, listen } from "@tauri-apps/api/event";
import { artworkFor } from "./artwork";
import { loadSettings, type Style } from "./settings";
import { GLOW_STYLES, loadGlow, type GlowSettings } from "./glow-settings";
import { MODULE_NAMES, NOTCH_KEY, NOTCH_TABS, loadNotch, type HomeModule } from "./notch-config";
import { PLAYER_KEY, loadPlayer } from "./player-config";
import { getVersion } from "@tauri-apps/api/app";
import { checkNow, readState, setUpdatesEnabled, updatesEnabled, type Update } from "./updates";
import { card, colourCard, remarkSegs } from "./settings-forms";

const inApp = "__TAURI_INTERNALS__" in window;
const send = (event: string, payload?: unknown) => (inApp ? emit(event, payload).catch(console.error) : undefined);
const call = <T>(cmd: string, args?: Record<string, unknown>) =>
  inApp ? invoke<T>(cmd, args).catch((e) => (console.error(e), undefined)) : Promise.resolve(undefined);
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;

/** Each style gets a tiny line drawing (24×16 box) for its tile. */
const STYLES: { id: Style; name: string; about: string; icon: string }[] = [
  {
    id: "poster",
    name: "Poster",
    about: "Big kinetic type, a few words at a time",
    icon: `<path d="M3 4h14M3 8h18M3 12h10" stroke-width="2.6"/>`,
  },
  {
    id: "timeline",
    name: "Timeline",
    about: "Words strung along a flowing line",
    icon: `<path d="M2 11l5-4 5 3 5-5 5 3"/><circle cx="7" cy="7" r="1.6"/><circle cx="12" cy="10" r="1.6"/><circle cx="17" cy="5" r="1.6"/>`,
  },
  {
    id: "strip",
    name: "Strip",
    about: "One line, filled in as it's sung",
    icon: `<path d="M3 8h18" stroke-opacity=".35" stroke-width="3"/><path d="M3 8h10" stroke-width="3"/>`,
  },
  {
    id: "wall",
    name: "Drift wall",
    about: "Words land on a slowly turning wall",
    icon: `<path d="M5 3l12 1M4 7l13 1M6 11l9 1" stroke-width="2.2"/>`,
  },
  {
    id: "lens",
    name: "Lens",
    about: "A stack of words under a magnifier",
    icon: `<path d="M9 2h6M5 8h14M9 14h6" stroke-width="1.6"/><path d="M5 8h14" stroke-width="4"/>`,
  },
  {
    id: "code",
    name: "Code",
    about: "Typed out as code, cursor blinking",
    icon: `<path d="M7 4L3 8l4 4M17 4l4 4-4 4M13 3l-2 10"/>`,
  },
  {
    id: "branches",
    name: "Branches",
    about: "One vine grows; every word sprouts",
    icon: `<path d="M2 10c4-4 8 2 12-2s6-2 8-2"/><path d="M6 8V3M11 9v5M16 6V2"/><circle cx="6" cy="3" r="1.3"/><circle cx="11" cy="14" r="1.3"/><circle cx="16" cy="2" r="1.3"/>`,
  },
  {
    id: "constellation",
    name: "Constellation",
    about: "Each line traced in stars",
    icon: `<path d="M3 12l5-6 6 2 4-5 3 3"/><circle cx="3" cy="12" r="1.3"/><circle cx="8" cy="6" r="1.3"/><circle cx="14" cy="8" r="1.6"/><circle cx="18" cy="3" r="1.3"/>`,
  },
  {
    id: "garden",
    name: "Garden",
    about: "Vines and blossoms grow through the words",
    icon: `<path d="M2 11c3-5 6 3 9-2s5-4 7-2 3 2 4 1"/><circle cx="7" cy="5" r="2.2"/><circle cx="17" cy="12" r="2"/><path d="M11 9l1-5"/>`,
  },
  {
    id: "messages",
    name: "Messages",
    about: "The song as a text conversation",
    icon: `<rect x="2" y="2" width="12" height="5" rx="2.5"/><rect x="10" y="9" width="12" height="5" rx="2.5"/>`,
  },
  {
    id: "album",
    name: "Album",
    about: "Cover, controls and lyrics on a card you place",
    icon: `<rect x="2" y="2" width="10" height="12" rx="2"/><path d="M15 4h7M15 8h5M15 12h7"/>`,
  },
];

// window: our own title bar
if (inApp)
  import("@tauri-apps/api/window").then(({ getCurrentWindow }) => {
    const w = getCurrentWindow();
    $("#win-min").onclick = () => w.minimize();
    $("#win-close").onclick = () => w.close();
  });

/** Option pages are split into groups; a bar of tabs shows one group at a time and remembers the last one. */
function makeGroups(host: HTMLElement, defs: (readonly [string, string])[]) {
  return Object.fromEntries(
    defs.map(([id, name]) => {
      const g = Object.assign(document.createElement("div"), { className: "tabgroup" });
      Object.assign(g.dataset, { g: id, name });
      host.append(g);
      return [id, g];
    }),
  ) as Record<string, HTMLElement>;
}
function groupTabs(bar: HTMLElement, scope: HTMLElement, key: string, onShow?: (id: string) => void) {
  const groups = [...scope.querySelectorAll<HTMLElement>(".tabgroup")];
  const show = (id: string) => {
    for (const e of [...bar.querySelectorAll<HTMLElement>("button"), ...groups])
      e.classList.toggle("sel", e.dataset.g === id);
    remarkSegs(scope); // segmented controls measure themselves only while shown
    onShow?.(id);
    try {
      localStorage.setItem(key, id);
    } catch {}
  };
  for (const g of groups) {
    const b = Object.assign(document.createElement("button"), { textContent: g.dataset.name });
    b.dataset.g = g.dataset.g;
    b.onclick = () => show(g.dataset.g!);
    bar.append(b);
  }
  let saved: string | null = null;
  try {
    saved = localStorage.getItem(key);
  } catch {}
  show(groups.some((g) => g.dataset.g === saved) ? saved! : groups[0].dataset.g!);
  return show;
}

// pages
const navPill = $(".nav-pill");
const moveNavPill = (b: HTMLElement) => (navPill.style.transform = `translateY(${b.offsetTop}px)`);
for (const b of document.querySelectorAll<HTMLButtonElement>("nav button[data-page]")) {
  b.onclick = () => {
    document.querySelectorAll("nav .on, main .on").forEach((e) => e.classList.remove("on"));
    b.classList.add("on");
    moveNavPill(b);
    const page = $(`#${b.dataset.page}`);
    page.classList.add("on");
    remarkSegs(page); // segmented controls can only measure themselves while shown
    syncFrames(page);
    if (b.dataset.page === "lyrics") {
      markColours();
      markMode(); // the pill measures its buttons, which were hidden
      loadScreens(); // so does the screen map; screens may also have changed
    }
  };
}
moveNavPill($("nav button.on"));

/** Previews run whole pages; keep only the ones on the page in front alive. */
function syncFrames(page: HTMLElement) {
  for (const f of document.querySelectorAll<HTMLIFrameElement>("main iframe")) {
    const want = page.contains(f);
    if (f.id === "style-preview") {
      if (want && $("#lyrics .tabgroup.sel").dataset.g === "style") {
        previewing = null;
        showPreview(settings.style);
      } else {
        previewing = null;
        f.src = "about:blank";
      }
      continue;
    }
    const src = f.dataset.src;
    if (!src) continue;
    if (want && f.dataset.on !== "1") {
      f.dataset.on = "1";
      f.src = src;
    } else if (!want && f.dataset.on === "1") {
      f.dataset.on = "0";
      f.src = "about:blank";
    }
  }
}

// lyrics style
let settings = loadSettings();
/** Arranging the lyrics right now (Settings → Arrange); declared early, markStyle reads it. */
let arranging = false;
const preview = $<HTMLIFrameElement>("#style-preview");
let previewing: Style | null = null;
const showPreview = (id: Style) => {
  const s = STYLES.find((x) => x.id === id) ?? STYLES[0];
  $("#preview-name").textContent = s.name;
  $("#preview-about").textContent = s.about;
  $("#preview-badge").hidden = id !== settings.style;
  if (previewing === id) return;
  previewing = id;
  preview.classList.add("swap");
  // Swap the page once the fade-out has happened, then fade back in when it's drawn.
  setTimeout(() => (preview.src = `index.html?demo&live&style=${id}`), 160);
};
preview.onload = () => setTimeout(() => preview.classList.remove("swap"), 350);
const styleGrid = $("#styles");
for (const s of STYLES) {
  const b = document.createElement("button");
  b.className = "tile";
  b.dataset.v = s.id;
  b.innerHTML = `<span class="glyph"><svg viewBox="0 0 24 16">${s.icon}</svg></span><b></b><small></small>`;
  b.querySelector("b")!.textContent = s.name;
  b.querySelector("small")!.textContent = s.about;
  b.onmouseenter = () => showPreview(s.id);
  b.onfocus = () => showPreview(s.id);
  b.onclick = () => {
    settings.style = s.id;
    markStyle();
    showPreview(s.id);
    send("set-style", s.id);
  };
  styleGrid.append(b);
}
styleGrid.onmouseleave = () => showPreview(settings.style);
const markStyle = () => {
  styleGrid
    .querySelectorAll<HTMLElement>(".tile")
    .forEach((t) => t.classList.toggle("sel", t.dataset.v === settings.style));
  markArrange();
};
// Carousel: arrows page through the styles and the mouse wheel scrolls sideways, both easing toward a target.
let glideTo = 0;
let glideFrame = 0;
const maxScroll = () => styleGrid.scrollWidth - styleGrid.clientWidth;
function glide(to: number) {
  glideTo = Math.max(0, Math.min(maxScroll(), to));
  if (glideFrame) return;
  let last = performance.now();
  const step = (now: number) => {
    const dt = Math.min(48, now - last);
    last = now;
    const d = glideTo - styleGrid.scrollLeft;
    if (Math.abs(d) < 0.5) {
      styleGrid.scrollLeft = glideTo;
      glideFrame = 0;
      return;
    }
    // Frame-rate independent exponential ease: covers ~90% of the distance in 250 ms.
    styleGrid.scrollLeft += d * (1 - Math.exp(-dt / 110));
    glideFrame = requestAnimationFrame(step);
  };
  glideFrame = requestAnimationFrame(step);
}
/** Where a nudge should start from: the end of a glide in progress, else where it rests. */
const glideFrom = () => (glideFrame ? glideTo : styleGrid.scrollLeft);
for (const b of document.querySelectorAll<HTMLButtonElement>(".car-btn"))
  b.onclick = () => glide(glideFrom() + Number(b.dataset.dir) * styleGrid.clientWidth * 0.75);
styleGrid.addEventListener(
  "wheel",
  (e) => {
    if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
    e.preventDefault();
    glide(glideFrom() + e.deltaY * (e.deltaMode === 1 ? 40 : 1.2));
  },
  { passive: false },
);
const markEnds = () => {
  const [prev, next] = document.querySelectorAll<HTMLButtonElement>(".car-btn");
  prev.disabled = styleGrid.scrollLeft < 4;
  next.disabled = styleGrid.scrollLeft + styleGrid.clientWidth > styleGrid.scrollWidth - 4;
};
styleGrid.addEventListener("scroll", markEnds);
requestAnimationFrame(() => {
  markEnds();
  styleGrid.querySelector<HTMLElement>(".tile.sel")?.scrollIntoView({ inline: "nearest", block: "nearest" });
});
markStyle();
showPreview(settings.style);

// colours
type Colours = { mode: "cover" | "fixed"; a: string; b: string };
const colours: Colours = {
  mode: "cover",
  a: "#ff4fa3",
  b: "#8b5cf6",
  ...JSON.parse(localStorage.getItem("colours") ?? "{}"),
};
const colourSeg = $("#colour-mode");
const pickA = $<HTMLInputElement>("#colour-a");
const pickB = $<HTMLInputElement>("#colour-b");
pickA.value = colours.a;
pickB.value = colours.b;
function markColours() {
  colourSeg.querySelectorAll<HTMLElement>("button").forEach((b) => {
    const on = b.dataset.v === colours.mode;
    b.classList.toggle("sel", on);
    if (on && b.offsetWidth) {
      const pill = colourSeg.querySelector<HTMLElement>(".seg-pill")!;
      pill.style.width = `${b.offsetWidth}px`;
      pill.style.transform = `translateX(${b.offsetLeft}px)`;
    }
  });
  $("#fixed-row").classList.toggle("off", colours.mode !== "fixed");
}
let colourTimer = 0;
function saveColours() {
  localStorage.setItem("colours", JSON.stringify(colours));
  markColours();
  // Colour pickers fire on every drag step; tell the windows once it settles.
  clearTimeout(colourTimer);
  colourTimer = window.setTimeout(() => {
    send("colours-changed");
    $<HTMLIFrameElement>("#style-preview").contentWindow?.location.reload();
  }, 150);
}
colourSeg.querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
  b.onclick = () => {
    colours.mode = b.dataset.v as Colours["mode"];
    saveColours();
  };
});
pickA.oninput = () => ((colours.a = pickA.value), saveColours());
pickB.oninput = () => ((colours.b = pickB.value), saveColours());
markColours();

// display
const visible = $<HTMLInputElement>("#lyrics-visible");
call<boolean>("lyrics_visible", { visible: null }).then((v) => (visible.checked = v ?? true));
visible.onchange = () => call("lyrics_visible", { visible: visible.checked });

const modeSeg = $("#mode");
const markMode = () =>
  modeSeg.querySelectorAll<HTMLElement>("button").forEach((b) => {
    const on = b.dataset.v === (settings.mode ?? "overlay");
    b.classList.toggle("sel", on);
    if (on && b.offsetWidth) {
      const pill = modeSeg.querySelector<HTMLElement>(".seg-pill")!;
      pill.style.width = `${b.offsetWidth}px`;
      pill.style.transform = `translateX(${b.offsetLeft}px)`;
    }
  });
modeSeg.querySelectorAll<HTMLButtonElement>("button").forEach((b) => {
  b.onclick = () => {
    settings.mode = b.dataset.v as "stage" | "overlay";
    markMode();
    markArrange();
    send("set-mode", settings.mode);
  };
});
markMode();
// arrange (overlay window, or the album card on the full-screen stage)
function markArrange() {
  const overlay = (settings.mode ?? "overlay") === "overlay";
  const can = overlay || settings.style === "album";
  // Lives on the preview: shown when there's something to arrange (the overlay window, or the album card).
  const btn = $("#arrange");
  btn.hidden = !can;
  btn.title = overlay
    ? "Drag the lyrics anywhere on screen and resize them"
    : "Move and resize the album card on your lyrics screen";
  btn.classList.toggle("on", arranging);
  btn.querySelector("span")!.textContent = arranging ? "Done" : "Arrange";
}
$("#arrange").onclick = () => {
  arranging = !arranging;
  send("arrange", arranging);
  markArrange();
};
if (inApp)
  listen("arrange-done", () => {
    arranging = false;
    markArrange();
  });

// monitors: a map like Windows' display settings
type Screen = { x: number; y: number; w: number; h: number; primary: boolean };
const screensEl = $("#screens");
function drawScreens(list: Screen[]) {
  const minX = Math.min(...list.map((m) => m.x)),
    minY = Math.min(...list.map((m) => m.y));
  const W = Math.max(...list.map((m) => m.x + m.w)) - minX,
    H = Math.max(...list.map((m) => m.y + m.h)) - minY;
  const boxW = screensEl.clientWidth - 48,
    boxH = screensEl.clientHeight - 48;
  const k = Math.min(boxW / W, boxH / H);
  const ox = (screensEl.clientWidth - W * k) / 2,
    oy = (screensEl.clientHeight - H * k) / 2;
  screensEl.replaceChildren(
    ...list.map((m, i) => {
      const b = document.createElement("button");
      b.className = "screen";
      b.dataset.i = String(i);
      b.style.cssText = `left:${ox + (m.x - minX) * k + 2}px;top:${oy + (m.y - minY) * k + 2}px;width:${m.w * k - 4}px;height:${m.h * k - 4}px`;
      b.innerHTML = `<b>${i + 1}</b><small>${m.w} × ${m.h}${m.primary ? " · Main" : ""}</small>`;
      b.onclick = () => {
        settings.monitor = i;
        markScreens();
        send("set-monitor", i);
      };
      return b;
    }),
  );
  markScreens();
}
function markScreens() {
  screensEl
    .querySelectorAll<HTMLElement>(".screen")
    .forEach((b) => b.classList.toggle("sel", Number(b.dataset.i) === (settings.monitor ?? 0)));
}
const demoScreens: Screen[] = [
  { x: 0, y: 0, w: 2560, h: 1440, primary: true },
  { x: 2560, y: 180, w: 1920, h: 1080, primary: false },
];
let screens: Screen[] = [];
const loadScreens = async () => {
  screens = (await call<Screen[]>("monitors_info")) ?? (inApp ? [] : demoScreens);
  if (screens.length && screensEl.clientWidth) drawScreens(screens);
};
loadScreens();
$("#earlier").onclick = () => send("offset", -250);
$("#later").onclick = () => send("offset", 250);
$("#reset").onclick = () => send("offset", 0);
$("#refetch").onclick = () => send("refetch");
$("#folder").onclick = () => call("open_lyrics_folder");

// The lyrics window keeps per-song offsets in localStorage; show the current song's.
let songId: string | null = null;
function showOffset() {
  const offsets: Record<string, number> = JSON.parse(localStorage.getItem("offsets") ?? "{}");
  const ms = songId ? (offsets[songId] ?? 0) : 0;
  $("#offset").textContent = `${ms > 0 ? "+" : ms < 0 ? "−" : ""}${Math.abs(ms / 1000).toFixed(2)} s`;
}
showOffset();

// edge light
let glow: GlowSettings = loadGlow();
const saveGlow = () => {
  localStorage.setItem("glow", JSON.stringify(glow));
  send("glow-settings", glow);
  document.body.classList.toggle("glow-off", !glow.enabled);
};
const glowOn = $<HTMLInputElement>("#glow-on");
const glowIntensity = $<HTMLInputElement>("#glow-intensity");
glowOn.checked = glow.enabled;
document.body.classList.toggle("glow-off", !glow.enabled);
glowIntensity.value = String(glow.intensity);
const paintRange = () => glowIntensity.style.setProperty("--fill", `${((glow.intensity - 0.2) / 1.3) * 100}%`);
paintRange();
glowOn.onchange = () => ((glow.enabled = glowOn.checked), saveGlow());
glowIntensity.oninput = () => {
  glow.intensity = Number(glowIntensity.value);
  paintRange();
  saveGlow();
  glowGrid.querySelectorAll("iframe").forEach((f) => f.contentWindow?.postMessage({ intensity: glow.intensity }, "*"));
};
const glowGrid = $("#glow-styles");
for (const s of GLOW_STYLES) {
  const b = document.createElement("button");
  b.className = "tile glow-tile";
  b.dataset.v = s.id;
  b.innerHTML = `<div class="frame"><iframe tabindex="-1"></iframe></div><b></b><small></small>`;
  b.querySelector("iframe")!.dataset.src = `glow.html?demo&style=${s.id}&intensity=${glow.intensity}`;
  b.querySelector("b")!.textContent = s.name;
  b.querySelector("small")!.textContent = s.about;
  b.onclick = () => {
    glow.style = s.id;
    glow.enabled = glowOn.checked = true;
    markGlow();
    saveGlow();
  };
  glowGrid.append(b);
}
const markGlow = () =>
  glowGrid.querySelectorAll<HTMLElement>(".tile").forEach((t) => t.classList.toggle("sel", t.dataset.v === glow.style));
markGlow();

// updates: one line in the sidebar; click it to check, or to open the release when there's a new one
const updStatus = $("#update-status");
const updOn = $<HTMLInputElement>("#updates-on");
let updUrl = "";
let updCurrent = "";
const showUpdate = (u: Update | null | undefined) => {
  updUrl = u?.url ?? "";
  updStatus.classList.toggle("new", !!u);
  updStatus.textContent = u ? `${u.version} available · get it` : `Linya ${updCurrent} · up to date`;
};
updOn.checked = updatesEnabled();
updOn.onchange = () => setUpdatesEnabled(updOn.checked);
if (inApp)
  void getVersion().then((v) => {
    updCurrent = v;
    showUpdate(readState()?.found);
  });
else updStatus.textContent = "Linya · up to date";
updStatus.onclick = async () => {
  if (updUrl) return void call("open_url", { url: updUrl });
  updStatus.textContent = "Checking…";
  try {
    const { current, update } = await checkNow();
    updCurrent = current;
    showUpdate(update);
  } catch {
    updStatus.textContent = "Couldn't reach GitHub";
  }
};

// stand-in taskbar (full-screen mode)
const taskbarOn = $<HTMLInputElement>("#taskbar-on");
taskbarOn.checked = localStorage.getItem("taskbar") !== "off";
taskbarOn.onchange = async () => {
  localStorage.setItem("taskbar", taskbarOn.checked ? "on" : "off");
  await call("taskbar_enabled", { on: taskbarOn.checked });
  send("taskbar-enabled");
};

// mini player
const playerOn = $<HTMLInputElement>("#player-on");
playerOn.checked = localStorage.getItem("player") === "on";
playerOn.onchange = () => {
  localStorage.setItem("player", playerOn.checked ? "on" : "off");
  call("player_enable", { on: playerOn.checked });
};
const playerForms = $("#player-forms");
const playerCfg = loadPlayer();
const playerGroups = makeGroups(playerForms, [
  ["card", "On the card"],
  ["look", "Look"],
]);
colourCard(
  playerGroups.look,
  "player",
  "Colours",
  "Take them from each song's cover, or keep your own. Separate from the lyrics.",
);
card(playerGroups.card, PLAYER_KEY, playerCfg, [
  { type: "toggle", key: "lyrics", label: "Lyrics", hint: "Show the scrolling lyrics on the card.", icon: "text" },
  { type: "toggle", key: "controls", label: "Controls", hint: "Previous, play and next.", icon: "hand" },
  { type: "toggle", key: "progress", label: "Progress bar", hint: "Elapsed time and the seek bar.", icon: "clock" },
  {
    type: "toggle",
    key: "coverBackdrop",
    label: "Cover backdrop",
    hint: "A blurred copy of the cover behind the card.",
    icon: "drop",
  },
  { type: "toggle", key: "onTop", label: "Always on top", hint: "Stay above your other windows.", icon: "pin" },
]);
card(playerGroups.look, PLAYER_KEY, playerCfg, [
  {
    type: "range",
    key: "opacity",
    label: "Opacity",
    hint: "See-through card.",
    icon: "eye",
    min: 0.4,
    max: 1,
    step: 0.05,
    show: (v) => `${Math.round(v * 100)}%`,
  },
  {
    type: "range",
    key: "radius",
    label: "Corners",
    hint: "How round the card is.",
    icon: "round",
    min: 0,
    max: 40,
    step: 1,
    show: (v) => `${v} px`,
  },
  {
    type: "range",
    key: "fontScale",
    label: "Lyric size",
    icon: "text",
    min: 0.7,
    max: 1.6,
    step: 0.05,
    show: (v) => `${Math.round(v * 100)}%`,
  },
  {
    type: "range",
    key: "blur",
    label: "Backdrop blur",
    icon: "drop",
    min: 0,
    max: 80,
    step: 5,
    show: (v) => `${v} px`,
  },
]);
groupTabs($("#player-tabs"), playerForms, "player-group");

// notch & dock
const notchOn = $<HTMLInputElement>("#notch-on");
notchOn.checked = localStorage.getItem("notch") !== "off";
notchOn.onchange = () => {
  localStorage.setItem("notch", notchOn.checked ? "on" : "off");
  send("notch-enabled", notchOn.checked);
};
const notchForms = $("#notch-forms");
// The options are split into a few groups; the bar above the list switches between them.
const notchGroups = makeGroups(notchForms, [
  ["look", "Look"],
  ["behave", "Behaviour"],
  ["home", "Home"],
  ["pill", "Pill"],
  ["alerts", "Alerts & files"],
]);
/** A small heading above a card. */
const heading = (host: HTMLElement, text: string) =>
  host.append(Object.assign(document.createElement("h3"), { textContent: text }));
const notchCfg = loadNotch();
const sec = (v: number) => `${v.toFixed(v < 10 && v % 1 ? 1 : 0)} s`;
const screenOptions = async () => {
  const list = (await call<Screen[]>("monitors_info")) ?? [];
  return [
    { v: null, label: "Main screen" },
    ...list.map((m, i) => ({ v: i, label: `Screen ${i + 1} · ${m.w} × ${m.h}${m.primary ? " · Main" : ""}` })),
  ];
};
heading(notchGroups.look, "Colours");
colourCard(
  notchGroups.look,
  "notch",
  "Colours",
  "Take them from each song's cover, or keep your own. Separate from the lyrics.",
);
heading(notchGroups.behave, "Tabs & screen");
card(notchGroups.behave, NOTCH_KEY, notchCfg, [
  {
    type: "chips",
    key: "tabs",
    label: "Tabs",
    hint: "Pick what the dock shows.",
    icon: "tabs",
    options: NOTCH_TABS.map((t) => ({ id: t.id, label: t.name })),
  },
  {
    type: "select",
    key: "startTab",
    label: "Opens on",
    hint: "The tab you see first.",
    icon: "tabs",
    options: [{ v: "last", label: "Where I left off" }, ...NOTCH_TABS.map((t) => ({ v: t.id, label: t.name }))],
  },
  {
    type: "select",
    key: "monitor",
    label: "Screen",
    hint: "Where the dock hangs.",
    icon: "screen",
    options: screenOptions,
  },
  {
    type: "toggle",
    key: "alwaysShow",
    label: "Always visible",
    hint: "Keep the pill up when nothing is playing.",
    icon: "eye",
  },
]);
heading(notchGroups.behave, "Opening");
card(notchGroups.behave, NOTCH_KEY, notchCfg, [
  {
    type: "seg",
    key: "trigger",
    label: "Open with",
    hint: "Hover it, or click it.",
    icon: "hand",
    options: [
      { v: "hover", label: "Hover" },
      { v: "click", label: "Click" },
    ],
  },
  {
    type: "range",
    key: "openDelay",
    label: "Open delay",
    hint: "How long to hover before it opens.",
    icon: "clock",
    min: 0,
    max: 800,
    step: 20,
    show: (v) => `${v} ms`,
  },
  {
    type: "range",
    key: "closeDelay",
    label: "Close delay",
    hint: "How long it waits after you leave.",
    icon: "clock",
    min: 0,
    max: 1500,
    step: 50,
    show: (v) => `${v} ms`,
  },
  {
    type: "select",
    key: "gameKey",
    label: "In full-screen games",
    hint: "A game that has the cursor blocks the notch. Hold this key and it works anyway (it stays usable until you move off it).",
    icon: "hand",
    options: [
      { v: "ctrl", label: "Hold Ctrl" },
      { v: "alt", label: "Hold Alt" },
      { v: "shift", label: "Hold Shift" },
      { v: "off", label: "Never" },
    ],
  },
]);
heading(notchGroups.look, "Shape & size");
card(notchGroups.look, NOTCH_KEY, notchCfg, [
  {
    type: "select",
    key: "look",
    label: "Style",
    hint: "What the dock is made of.",
    icon: "drop",
    options: [
      { v: "solid", label: "Solid black" },
      { v: "glass", label: "Liquid glass" },
      { v: "tinted", label: "Tinted" },
      { v: "graphite", label: "Graphite" },
    ],
  },
  {
    type: "range",
    key: "opacity",
    label: "Opacity",
    hint: "Let the desktop show through. Works with every style.",
    icon: "eye",
    min: 0.2,
    max: 1,
    step: 0.05,
    show: (v) => `${Math.round(v * 100)}%`,
  },
  {
    type: "range",
    key: "scale",
    label: "Size",
    hint: "Scales the whole dock.",
    icon: "size",
    min: 0.8,
    max: 1.5,
    step: 0.05,
    show: (v) => `${Math.round(v * 100)}%`,
  },
  {
    type: "range",
    key: "openWidth",
    label: "Open width",
    icon: "size",
    min: 480,
    max: 760,
    step: 10,
    show: (v) => `${v} px`,
  },
  {
    type: "range",
    key: "pillWidth",
    label: "Pill width",
    hint: "The closed pill.",
    icon: "size",
    min: 140,
    max: 320,
    step: 10,
    show: (v) => `${v} px`,
  },
  {
    type: "range",
    key: "radius",
    label: "Corners",
    hint: "How round the open panel is.",
    icon: "round",
    min: 12,
    max: 44,
    step: 1,
    show: (v) => `${v} px`,
  },
  {
    type: "range",
    key: "wash",
    label: "Colour wash",
    hint: "How strongly the cover tints it.",
    icon: "drop",
    min: 0,
    max: 2,
    step: 0.1,
    show: (v) => `${Math.round(v * 100)}%`,
  },
  {
    type: "range",
    key: "speed",
    label: "Animation speed",
    icon: "speed",
    min: 0.5,
    max: 2,
    step: 0.1,
    show: (v) => `${v.toFixed(1)}×`,
  },
]);
const modOpts = (ids: HomeModule[]) => ids.map((v) => ({ v, label: MODULE_NAMES[v] }));
heading(notchGroups.home, "Home cards");
card(notchGroups.home, NOTCH_KEY, notchCfg, [
  {
    type: "select",
    key: "homeA",
    label: "Wide card",
    hint: "The Home tab is three slots. Pick what goes in each; a card can only be used once.",
    icon: "tabs",
    options: modOpts(["now", "system", "volume", "digital", "focus", "battery", "date"]),
  },
  {
    type: "select",
    key: "homeB",
    label: "Middle card",
    icon: "tabs",
    options: modOpts(["focus", "system", "battery", "volume", "digital", "date", "analog", "none"]),
  },
  {
    type: "select",
    key: "homeC",
    label: "Small card",
    icon: "tabs",
    options: modOpts(["analog", "date", "battery", "digital", "none"]),
  },
]);
heading(notchGroups.pill, "The closed pill");
card(notchGroups.pill, NOTCH_KEY, notchCfg, [
  {
    type: "select",
    key: "pillText",
    label: "Text in the pill",
    hint: "Shown between the cover and the level meter.",
    icon: "text",
    options: [
      { v: "none", label: "Nothing" },
      { v: "title", label: "Song title" },
      { v: "artist", label: "Artist" },
      { v: "clock", label: "Clock" },
      { v: "clockdate", label: "Clock and date, alternating" },
      { v: "focus", label: "Focus countdown" },
    ],
  },
  { type: "toggle", key: "pillArt", label: "Cover in the pill", icon: "dot" },
  { type: "toggle", key: "pillEq", label: "Level meter in the pill", icon: "dot" },
  { type: "toggle", key: "pillProgress", label: "Progress line in the pill", icon: "dot" },
]);
heading(notchGroups.home, "Clock & timer");
card(notchGroups.home, NOTCH_KEY, notchCfg, [
  { type: "toggle", key: "clock24", label: "24-hour clock", icon: "clock" },
  {
    type: "seg",
    key: "weekStart",
    label: "Week starts on",
    icon: "clock",
    options: [
      { v: 1, label: "Monday" },
      { v: 0, label: "Sunday" },
    ],
  },
  { type: "toggle", key: "secondsHand", label: "Seconds hand", hint: "On the analogue clock.", icon: "clock" },
  {
    type: "range",
    key: "focusMinutes",
    label: "Focus timer",
    hint: "Length of one session.",
    icon: "clock",
    min: 5,
    max: 90,
    step: 5,
    show: (v) => `${v} min`,
  },
]);
heading(notchGroups.alerts, "Notifications & shelf");
card(notchGroups.alerts, NOTCH_KEY, notchCfg, [
  {
    type: "toggle",
    key: "toasts",
    label: "Show notifications",
    hint: "Windows notifications stretch the pill for a moment.",
    icon: "bell",
  },
  {
    type: "toggle",
    key: "trackToast",
    label: "Announce new songs",
    hint: "A short “now playing” notice when the song changes.",
    icon: "bell",
  },
  { type: "range", key: "toastSeconds", label: "Notification time", icon: "bell", min: 2, max: 12, step: 1, show: sec },
  {
    type: "button",
    label: "File shelf",
    hint: "Drop files on the notch to keep them one hover away.",
    icon: "folder",
    text: "Clear shelf",
    run: () => localStorage.setItem("notch-files", "[]"),
  },
]);

groupTabs($("#notch-tabs"), notchForms, "notch-group");
groupTabs($("#lyrics-tabs"), $("#lyrics"), "lyrics-group", (id) => {
  if (id === "screen") loadScreens(); // the screen map can only size itself while shown
  if (id === "style") return showPreview(settings.style);
  previewing = null; // the live preview only runs while it's on screen
  preview.src = "about:blank";
});

// follow the album colour and what's playing
const applyAccent = (accent: string) => document.documentElement.style.setProperty("--accent", accent);
const saved = localStorage.getItem("palette");
if (saved) applyAccent(JSON.parse(saved).accent);

if (inApp) {
  listen<{ accent: string }>("palette", ({ payload }) => applyAccent(payload.accent));
  for (const b of document.querySelectorAll<HTMLButtonElement>(".now-ctl button")) {
    b.onclick = () => {
      if (b.dataset.act === "toggle") $("#now").classList.toggle("playing");
      call("media_control", { action: b.dataset.act });
    };
  }
  import("./media").then(({ onMedia, trackId, positionMs }) => {
    let seq = 0;
    let duration = 0;
    const bar = $<HTMLElement>(".now-bar div");
    const tick = () => {
      if (duration) bar.style.width = `${Math.min(100, (positionMs() / duration) * 100)}%`;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    onMedia((s, changed) => {
      duration = s?.durationMs ?? 0;
      $("#now").classList.toggle("playing", !!s?.playing);
      if (!changed) return;
      const mine = ++seq;
      songId = s ? trackId(s) : null;
      showOffset();
      $("#timing-for").textContent = s
        ? `For “${s.title}”. Saved per song.`
        : "If the words run ahead or behind. Saved per song.";
      const now = $("#now");
      now.classList.toggle("show", !!s);
      now.querySelector("b")!.textContent = s?.title ?? "";
      now.querySelector("small")!.textContent = s?.artist ?? "";
      const img = now.querySelector("img")!;
      img.removeAttribute("src");
      if (s)
        artworkFor(trackId(s), () => mine === seq).then((url) => {
          if (!url || mine !== seq) return;
          img.src = url;
        });
    });
  });
}
// Other windows change settings and offsets too.
window.addEventListener("storage", (e) => {
  if (e.key === "settings") {
    settings = loadSettings();
    markStyle();
    markMode();
    markArrange();
    markScreens();
  }
  if (e.key === "offsets") showOffset();
});
