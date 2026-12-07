import { listen } from "@tauri-apps/api/event";
import { DEFAULT_PALETTE } from "./artwork";
import { loadGlow, type GlowSettings, type GlowStyle } from "./glow-settings";

/** Mirrors `audio::Frame` in src-tauri/src/audio.rs. */
type AudioFrame = { bands: number[]; bass: number; level: number; beat: boolean };

const BANDS = 32;
/** Light shapes are drawn at half size; the bloom is built from them. */
const SOFT = 2;
/** The wide halo is blurred at this fraction of the screen. */
const WIDE = 8;

const canvas = document.querySelector("canvas")!;
const ctx = canvas.getContext("2d")!;
const softCanvas = document.createElement("canvas");
const soft = softCanvas.getContext("2d")!;
/** Two bloom stages, like a camera lens: a tight halo hugging the light and a wide one reaching inward. */
const tightCanvas = document.createElement("canvas");
const tight = tightCanvas.getContext("2d")!;
const wideCanvas = document.createElement("canvas");
const wide = wideCanvas.getContext("2d")!;
// Inside the settings preview iframes this page is only a demo.
const inApp = "__TAURI_INTERNALS__" in window && window.top === window;
const params = new URLSearchParams(location.search);

let settings: GlowSettings = loadGlow();
/** Light should be saturated even when the album art is muted. */
const vivid = (c: string) => {
  const [h, s] = c.match(/[\d.]+/g)!.map(Number);
  // A grey palette (black-and-white cover) glows white-silver instead of being forced into a colour.
  return s < 20 ? `hsl(${h} ${s}% 88%)` : `hsl(${h} ${Math.max(s, 85)}% 62%)`;
};
let colours = { a: vivid(DEFAULT_PALETTE.accent), b: vivid(DEFAULT_PALETTE.accent2) };
const setColours = (p: { accent: string; accent2: string }) => (colours = { a: vivid(p.accent), b: vivid(p.accent2) });
try {
  const p = JSON.parse(localStorage.getItem("palette") ?? "null");
  if (p) setColours(p);
} catch {}

/** `hsl(h s l)` → `hsl(h s l / a)`. */
const alpha = (hsl: string, a: number) => hsl.replace(")", ` / ${Math.max(0, Math.min(1, a)).toFixed(3)})`);
/** Mixes two `hsl(h s% l%)` colours along the short way round the hue circle. */
function mix(c1: string, c2: string, k: number) {
  const p = (c: string) => c.match(/[\d.]+/g)!.map(Number);
  const [h1, s1, l1] = p(c1),
    [h2, s2, l2] = p(c2);
  let dh = h2 - h1;
  if (dh > 180) dh -= 360;
  if (dh < -180) dh += 360;
  return `hsl(${(h1 + dh * k + 360) % 360} ${s1 + (s2 - s1) * k}% ${l1 + (l2 - l1) * k}%)`;
}
const WHITE = "hsl(0 0% 100%)";

// audio, smoothed per frame so motion never steps
let latest: AudioFrame = { bands: Array(BANDS).fill(0), bass: 0, level: 0, beat: false };
let beatQueued = false;
const sm = { bass: 0, level: 0, beat: 0, energy: 0, bands: Array(BANDS).fill(0) as number[] };
const approach = (cur: number, target: number, rate: number, dt: number) =>
  cur + (target - cur) * (1 - Math.exp(-rate * dt));

function smooth(dt: number) {
  const f = latest;
  sm.bass = approach(sm.bass, f.bass, f.bass > sm.bass ? 30 : 7, dt);
  sm.level = approach(sm.level, f.level, f.level > sm.level ? 20 : 4, dt);
  // Slow "how much is going on" value: drives colour flow speed and idle breathing.
  sm.energy = approach(sm.energy, f.level, 1.2, dt);
  for (let i = 0; i < BANDS; i++) {
    const v = f.bands[i] ?? 0;
    sm.bands[i] = approach(sm.bands[i], v, v > sm.bands[i] ? 28 : 6, dt);
  }
  if (beatQueued) {
    sm.beat = 1;
    beatQueued = false;
    onBeat();
  }
  sm.beat *= Math.exp(-dt * 4.5);
}

function onFrame(f: AudioFrame) {
  latest = f;
  if (f.beat) beatQueued = true;
}

// geometry: the screen border with rounded corners
let W = 0,
  H = 0,
  P = 0,
  R = 0,
  /** Pixel sizes below are for a 1080p screen; this scales them (and shrinks them in the small previews). */
  S = 1;

/** Point on the rounded border `s` px clockwise from the top edge's start, plus the inward normal. */
function edge(s: number): [number, number, number, number] {
  s = ((s % P) + P) % P;
  const straightW = W - 2 * R,
    straightH = H - 2 * R,
    arc = (Math.PI / 2) * R;
  const segs: [number, (u: number) => [number, number, number, number]][] = [
    [straightW, (u) => [R + u, 0, 0, 1]],
    [arc, (u) => corner(W - R, R, -Math.PI / 2 + u / R)],
    [straightH, (u) => [W, R + u, -1, 0]],
    [arc, (u) => corner(W - R, H - R, u / R)],
    [straightW, (u) => [W - R - u, H, 0, -1]],
    [arc, (u) => corner(R, H - R, Math.PI / 2 + u / R)],
    [straightH, (u) => [0, H - R - u, 1, 0]],
    [arc, (u) => corner(R, R, Math.PI + u / R)],
  ];
  for (const [len, f] of segs) {
    if (s <= len) return f(s);
    s -= len;
  }
  return [R, 0, 0, 1];
}
function corner(cx: number, cy: number, a: number): [number, number, number, number] {
  const x = Math.cos(a),
    y = Math.sin(a);
  return [cx + x * R, cy + y * R, -x, -y];
}

function roundRect(c: CanvasRenderingContext2D, inset: number) {
  c.beginPath();
  c.roundRect(inset, inset, W - inset * 2, H - inset * 2, Math.max(0, R - inset));
}

/** Two-colour gradient flowing round the screen. */
let flow = 0;
function flowGradient(c: CanvasRenderingContext2D, a: number, whiten = 0) {
  const g = c.createConicGradient(flow, W / 2, H / 2);
  const A = mix(colours.a, WHITE, whiten),
    B = mix(colours.b, WHITE, whiten);
  g.addColorStop(0, alpha(A, a));
  g.addColorStop(0.25, alpha(B, a));
  g.addColorStop(0.5, alpha(A, a));
  g.addColorStop(0.75, alpha(B, a));
  g.addColorStop(1, alpha(A, a));
  return g;
}

// sparks: little embers thrown inward on beats
type Spark = { x: number; y: number; vx: number; vy: number; life: number; c: string };
let sparks: Spark[] = [];
function onBeat() {
  if (settings.style !== "orbit" && settings.style !== "neon") return;
  const n = Math.round(6 * settings.intensity);
  for (let k = 0; k < n; k++) {
    const [x, y, nx, ny] = edge(Math.random() * P);
    const sp = (60 + Math.random() * 120) * S;
    sparks.push({
      x,
      y,
      vx: nx * sp + (Math.random() - 0.5) * 40 * S,
      vy: ny * sp + (Math.random() - 0.5) * 40 * S,
      life: 1,
      c: Math.random() < 0.5 ? colours.a : colours.b,
    });
  }
}
function drawSparks(dt: number) {
  sparks = sparks.filter((p) => (p.life -= dt / 0.9) > 0);
  for (const p of sparks) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vx *= Math.exp(-dt * 2.5);
    p.vy *= Math.exp(-dt * 2.5);
    ctx.fillStyle = alpha(mix(p.c, WHITE, 0.5), p.life * 0.9);
    ctx.beginPath();
    ctx.arc(p.x, p.y, (1 + 1.5 * p.life) * Math.max(0.6, S), 0, Math.PI * 2);
    ctx.fill();
    soft.fillStyle = alpha(p.c, p.life * 0.8);
    soft.beginPath();
    soft.arc(p.x, p.y, 5 * S, 0, Math.PI * 2);
    soft.fill();
  }
}

// styles
let time = 0;
let orbit = 0;
/** A quiet floor so the light breathes gently even between songs. */
const idle = () => 0.12 + 0.06 * Math.sin(time * 1.1);

function pulse(I: number) {
  const k = Math.max(idle(), sm.bass);
  // Light: a band at the very edge (half off-screen); the bloom spreads it inward.
  roundRect(soft, 0);
  soft.lineWidth = (14 + k * 34 * I + sm.beat * 26 * I) * S;
  soft.strokeStyle = flowGradient(soft, Math.min(1, (0.55 + 0.45 * k + 0.3 * sm.beat) * I));
  soft.stroke();
  // Core: a bright tube right on the edge, hotter (whiter) on beats.
  roundRect(ctx, 0);
  ctx.lineWidth = (5 + 4 * k + 5 * sm.beat) * Math.max(0.6, S);
  ctx.strokeStyle = flowGradient(ctx, Math.min(1, (0.55 + 0.4 * k + 0.4 * sm.beat) * I), 0.25 + 0.4 * sm.beat);
  ctx.stroke();
}

function trail(
  c: CanvasRenderingContext2D,
  head: number,
  len: number,
  width: number,
  col: string,
  a: number,
  inset: number,
) {
  const SEG = 32;
  c.lineCap = "butt"; // round caps overlap and bead under additive blending
  for (let k = SEG - 1; k >= 0; k--) {
    const s0 = head - (len * (k + 1)) / SEG,
      s1 = head - (len * k) / SEG;
    const fade = Math.pow(1 - k / SEG, 1.8);
    c.beginPath();
    for (let j = 0; j <= 4; j++) {
      const [x, y, nx, ny] = edge(s0 + ((s1 - s0) * j) / 4);
      j ? c.lineTo(x + nx * inset, y + ny * inset) : c.moveTo(x + nx * inset, y + ny * inset);
    }
    c.strokeStyle = alpha(col, fade * a);
    c.lineWidth = width * (0.4 + 0.6 * fade);
    c.stroke();
  }
}

function orbitStyle(I: number, dt: number) {
  orbit += (0.03 + 0.14 * sm.level + 0.45 * sm.beat) * dt;
  const len = P * (0.08 + 0.14 * sm.bass);
  roundRect(soft, 0);
  soft.lineWidth = 12 * S;
  soft.strokeStyle = flowGradient(soft, (0.18 + 0.3 * sm.bass) * I);
  soft.stroke();
  for (const [off, col] of [
    [0, colours.a],
    [0.5, colours.b],
  ] as const) {
    const head = (orbit + off) * P;
    trail(soft, head, len * 1.15, (30 + 26 * sm.bass) * I * S, col, Math.min(1, 1.1 * I), 0);
    trail(ctx, head, len, (4 + 3 * sm.bass) * Math.max(0.6, S), mix(col, WHITE, 0.45), 1, 1.5);
    const [hx, hy] = edge(head);
    soft.fillStyle = alpha(mix(col, WHITE, 0.3), 0.9);
    soft.beginPath();
    soft.arc(hx, hy, (22 + 20 * sm.beat) * I * S, 0, Math.PI * 2);
    soft.fill();
  }
}

function spectrum(I: number) {
  const maxH = Math.min(W, H) * 0.12 * I;
  const step = 24 * Math.max(0.5, S);
  const n = Math.floor(P / step);
  for (let i = 0; i < n; i++) {
    const s = (i + 0.5) * step;
    const [x, y, nx, ny] = edge(s);
    // Each edge mirrors the spectrum: bass in the middle, treble towards the corners.
    const along = (s % (P / 4)) / (P / 4);
    const band = Math.min(BANDS - 1, Math.floor(Math.abs(along - 0.5) * 2 * BANDS * 0.9));
    const v = sm.bands[band];
    const h = 3 * S + v * maxH * (1 + sm.beat * 0.3);
    const col = mix(colours.a, colours.b, band / BANDS);
    const bw = step * 0.5;
    // Bar: from the edge inward along the normal.
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(Math.atan2(ny, nx) - Math.PI / 2);
    const g = ctx.createLinearGradient(0, 0, 0, h);
    g.addColorStop(0, alpha(mix(col, WHITE, 0.3), 0.95));
    g.addColorStop(1, alpha(col, 0.15));
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.roundRect(-bw / 2, 0, bw, h, bw / 2);
    ctx.fill();
    ctx.restore();
    soft.fillStyle = alpha(col, 0.6 * v * I);
    soft.beginPath();
    soft.arc(x, y, h * 0.45 + 4 * S, 0, Math.PI * 2);
    soft.fill();
  }
}

function neon(I: number) {
  const flicker = sm.beat > 0.6 ? 0.8 + Math.random() * 0.2 : 1;
  const k = Math.max(idle(), sm.bass);
  roundRect(soft, 4 * S);
  soft.lineWidth = (18 + 26 * k + 22 * sm.beat) * I * S;
  soft.strokeStyle = flowGradient(soft, (0.35 + 0.45 * k + 0.3 * sm.beat) * I * flicker);
  soft.stroke();
  roundRect(ctx, 4 * S);
  ctx.lineWidth = (2.2 + 1.5 * sm.beat) * Math.max(0.6, S);
  ctx.strokeStyle = flowGradient(ctx, Math.min(1, (0.75 + 0.25 * sm.level) * flicker), 0.45 + 0.4 * sm.beat);
  ctx.stroke();
}

/** Soft curtains along the top and bottom, shaped by the spectrum. */
function aurora(I: number) {
  const amp = H * 0.16 * I;
  for (const top of [false, true]) {
    const pts: [number, number][] = [];
    const N = 48;
    for (let i = 0; i <= N; i++) {
      const u = i / N;
      const band = Math.min(BANDS - 1, Math.floor(Math.abs(u - 0.5) * 2 * BANDS * 0.85));
      const wave = 0.5 + 0.5 * Math.sin(u * 9 + time * (0.6 + sm.energy) + (top ? 2 : 0));
      const h = amp * (0.12 + 0.65 * sm.bands[band] + 0.18 * wave + 0.25 * sm.beat) * (top ? 0.6 : 1);
      pts.push([u * W, top ? h : H - h]);
    }
    for (const c of [soft, ctx]) {
      c.beginPath();
      c.moveTo(0, top ? 0 : H);
      // Smooth curve through the points (midpoint quadratic).
      c.lineTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length - 1; i++) {
        const mx = (pts[i][0] + pts[i + 1][0]) / 2,
          my = (pts[i][1] + pts[i + 1][1]) / 2;
        c.quadraticCurveTo(pts[i][0], pts[i][1], mx, my);
      }
      c.lineTo(W, pts[pts.length - 1][1]);
      c.lineTo(W, top ? 0 : H);
      c.closePath();
      if (c === soft) {
        const g = c.createLinearGradient(0, top ? 0 : H, 0, top ? amp : H - amp);
        // Fades out before the curtain's edge, so it reads as light rather than a shape.
        g.addColorStop(0, alpha(colours.a, 0.7 * I));
        g.addColorStop(0.3, alpha(colours.b, 0.3 * I));
        g.addColorStop(0.75, alpha(colours.b, 0));
        c.fillStyle = g;
        c.fill();
      } else {
        c.strokeStyle = alpha(mix(colours.b, WHITE, 0.5), 0.12 + 0.25 * sm.beat);
        c.lineWidth = Math.max(0.6, S);
        c.stroke();
      }
    }
  }
}

// loop
const quiet = () => latest.level < 0.01 && sm.level < 0.01 && sparks.length === 0;
let lastDraw = 0;
let last = performance.now();
let running = false;

function frame(now: number) {
  // Schedule first, so one bad frame can never stop the loop.
  if (running) requestAnimationFrame(frame);
  // Silence: the glow has faded, so draw only a few frames a second until sound returns.
  if (quiet() && now - lastDraw < 100) return;
  lastDraw = now;
  const dt = Math.min(0.05, (now - last) / 1000);
  last = now;
  time += dt;
  W = canvas.clientWidth;
  H = canvas.clientHeight;
  if (!W || !H) return; // hidden (e.g. a settings preview on another page)
  S = Math.min(2, Math.max(0.25, Math.min(W, H) / 1080));
  R = 10 * S; // follows Windows 11's rounded screen-corner feel
  P = 2 * (W + H) - 8 * R + 2 * Math.PI * R;
  // The core is drawn at full device resolution so it stays razor sharp on scaled displays.
  const dpr = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) {
    canvas.width = Math.round(W * dpr);
    canvas.height = Math.round(H * dpr);
    tightCanvas.width = softCanvas.width = Math.ceil(W / SOFT);
    tightCanvas.height = softCanvas.height = Math.ceil(H / SOFT);
    wideCanvas.width = Math.ceil(W / WIDE);
    wideCanvas.height = Math.ceil(H / WIDE);
  }
  smooth(dt);
  flow += dt * (0.08 + 0.5 * sm.energy);

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, W, H);
  soft.setTransform(1, 0, 0, 1, 0, 0);
  soft.clearRect(0, 0, softCanvas.width, softCanvas.height);
  soft.setTransform(1 / SOFT, 0, 0, 1 / SOFT, 0, 0);
  soft.globalCompositeOperation = "lighter";
  ctx.globalCompositeOperation = "lighter";

  const I = settings.intensity;
  const style: GlowStyle = settings.style;
  // Crisp parts go straight to the screen; soft parts into the small layer.
  if (style === "orbit") orbitStyle(I, dt);
  else if (style === "spectrum") spectrum(I);
  else if (style === "neon") neon(I);
  else if (style === "aurora") aurora(I);
  else pulse(I);
  drawSparks(dt);

  // Bloom: a tight halo (small blur at half size) and a wide one (blur at 1/8 size), added under the core.
  const bs = Math.max(0.5, S);
  tight.clearRect(0, 0, tightCanvas.width, tightCanvas.height);
  tight.filter = `blur(${5 * bs}px)`;
  tight.drawImage(softCanvas, 0, 0);
  tight.filter = "none";
  wide.clearRect(0, 0, wideCanvas.width, wideCanvas.height);
  wide.filter = `blur(${4 * bs}px)`;
  wide.drawImage(softCanvas, 0, 0, wideCanvas.width, wideCanvas.height);
  wide.filter = "none";
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = "high";
  ctx.globalAlpha = 1;
  ctx.drawImage(tightCanvas, 0, 0, W, H);
  // The wide halo swells with the bass, so beats push light further into the screen.
  ctx.globalAlpha = Math.min(1, 0.55 + 0.6 * sm.bass + 0.3 * sm.beat);
  ctx.drawImage(wideCanvas, 0, 0, W, H);
  ctx.drawImage(wideCanvas, 0, 0, W, H);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
}

function setRunning(on: boolean) {
  if (on === running) return;
  running = on;
  if (on) {
    last = performance.now();
    requestAnimationFrame(frame);
  } else ctx.clearRect(0, 0, canvas.width, canvas.height);
}

async function startApp() {
  setRunning(settings.enabled);
  listen<AudioFrame>("audio", ({ payload }) => onFrame(payload));
  listen<{ accent: string; accent2: string }>("palette", ({ payload }) => setColours(payload));
  listen<GlowSettings>("glow-settings", ({ payload }) => {
    const toggled = payload.enabled !== settings.enabled;
    settings = payload;
    if (toggled) setRunning(settings.enabled);
  });
}

/** Browser / settings preview: a made-up 120 BPM beat. `?demo&style=orbit&intensity=1` */
function startDemo() {
  settings = {
    enabled: true,
    style: (params.get("style") as GlowStyle) ?? settings.style,
    intensity: Number(params.get("intensity") ?? settings.intensity),
  };
  window.addEventListener("message", (e) => {
    if (typeof e.data?.intensity === "number") settings.intensity = e.data.intensity;
  });
  document.body.style.background = "#08080b";
  let lastKick = -1;
  setInterval(() => {
    const t = performance.now() / 1000;
    const beatT = (t * 2) % 1; // 120 BPM
    const kick = Math.exp(-beatT * 7);
    const n = Math.floor(t * 2);
    const bands = Array.from({ length: BANDS }, (_, i) => {
      const low = Math.max(0, 1 - i / 6) * kick;
      const mid = 0.35 + 0.25 * Math.sin(t * 3 + i * 0.7) * Math.sin(t * 1.3 + i);
      return Math.min(1, low + mid * (0.4 + 0.6 * Math.exp(-i / 20)) * 0.8);
    });
    onFrame({ bands, bass: kick, level: 0.55 + 0.3 * kick, beat: n !== lastKick && beatT < 0.1 });
    lastKick = beatT < 0.1 ? n : lastKick;
  }, 16);
  setRunning(true);
}

if (inApp) startApp();
else startDemo();
