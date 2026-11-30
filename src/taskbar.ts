import "@fontsource-variable/inter";

import { invoke } from "@tauri-apps/api/core";
import { artworkFor } from "./artwork";

/** Mirrors `taskbar::Group` in src-tauri/src/taskbar.rs: one app, pinned or not, with its windows. */
type Group = {
  key: string;
  title: string;
  icon: string | null;
  pin: string | null;
  windows: number[];
  front: number | null;
};

const $ = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const inApp = "__TAURI_INTERNALS__" in window && window.top === window;
const apps = $(".apps");
const buttons = new Map<string, { el: HTMLButtonElement; g: Group }>();

/** Like the real taskbar: start it if it isn't running, else bring it forward, else cycle its windows. */
function press(g: Group) {
  if (!inApp) return;
  let call: Promise<unknown>;
  if (!g.windows.length) call = g.pin ? invoke("taskbar_launch", { lnk: g.pin }) : Promise.resolve();
  else {
    const i = g.front === null ? -1 : g.windows.indexOf(g.front);
    // The one in front, alone, minimises (activate does that); with several, go to the next.
    const hwnd = g.windows.length > 1 && i >= 0 ? g.windows[(i + 1) % g.windows.length] : g.windows[Math.max(0, i)];
    call = invoke("taskbar_activate", { hwnd });
  }
  call.then(refresh).catch(console.error);
}

/** Keeps one button per app: new ones pop in, closed ones shrink away, the rest stay put. */
function render(groups: Group[]) {
  const seen = new Set<string>();
  for (const g of groups) {
    seen.add(g.key);
    let entry = buttons.get(g.key);
    if (!entry) {
      const el = document.createElement("button");
      el.className = "app";
      el.innerHTML = `<img alt="" /><i></i>`;
      entry = { el, g };
      const e = entry;
      el.onclick = () => press(e.g);
      apps.append(el);
      buttons.set(g.key, entry);
    }
    entry.g = g;
    const { el } = entry;
    el.title = g.title;
    const img = el.querySelector("img")!;
    if (g.icon && img.getAttribute("src") !== g.icon) img.src = g.icon;
    el.classList.toggle("running", g.windows.length > 0);
    el.classList.toggle("many", g.windows.length > 1);
    el.classList.toggle("active", g.front !== null);
  }
  for (const [key, { el }] of buttons) {
    if (seen.has(key)) continue;
    buttons.delete(key);
    el.classList.add("gone");
    setTimeout(() => el.remove(), 250);
  }
}

async function refresh() {
  if (!inApp) return;
  render(await invoke<Group[]>("taskbar_windows").catch(() => []));
}

function clock() {
  const d = new Date();
  $(".clock b").textContent = d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  $(".clock small").textContent = d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}
clock();
setInterval(clock, 1000);

$(".start").onclick = () => inApp && invoke("taskbar_start").catch(console.error);

async function startApp() {
  const { getCurrentWindow } = await import("@tauri-apps/api/window");
  const { onMedia, trackId } = await import("./media");
  const { listen } = await import("@tauri-apps/api/event");
  // Hidden until the cursor touches the bottom edge (src-tauri/src/taskbar.rs, spawn_reveal); polls only while up.
  listen<boolean>("reveal", ({ payload }) => {
    $(".bar").classList.toggle("up", payload);
    if (payload) refresh();
  });
  setInterval(async () => (await getCurrentWindow().isVisible()) && refresh(), 1000);
  let seq = 0;
  onMedia((s, changed) => {
    if (!changed) return;
    const mine = ++seq;
    const np = $(".np");
    np.classList.toggle("show", !!s);
    np.querySelector("span")!.textContent = s ? `${s.title} · ${s.artist}` : "";
    const img = np.querySelector("img")!;
    img.removeAttribute("src");
    if (s) artworkFor(trackId(s), () => mine === seq).then((u) => u && mine === seq && (img.src = u));
  });
}

/** Browser preview: `/taskbar.html` with made-up windows. */
function startDemo() {
  const dot = (c: string) =>
    `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" rx="2.5" fill="${c}"/></svg>`)}`;
  render([
    { key: "a", title: "Browser", icon: dot("#4c8bf5"), pin: "a.lnk", windows: [1], front: 1 },
    { key: "b", title: "Files", icon: dot("#f5b84c"), pin: "b.lnk", windows: [], front: null },
    { key: "c", title: "Editor", icon: dot("#2bb673"), pin: null, windows: [2, 3], front: null },
    { key: "d", title: "Chat", icon: dot("#7c5cff"), pin: null, windows: [4], front: null },
  ]);
  $(".bar").classList.add("up");
  $(".np").classList.add("show");
  $(".np span").textContent = "Paper Lanterns · Demo Artist";
}

if (inApp) startApp();
else startDemo();
