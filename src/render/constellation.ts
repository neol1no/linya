import { DEFAULT_PALETTE, type Palette } from "../artwork";
import type { Line, Lyrics } from "../lyrics/model";
import type { Renderer, TrackInfo } from "./types";
import { approach, Canvas, easeInOut, easeOut, easeOutBack, hash, IdleCard, seeded, ticker, wordAt } from "./words";

/** `ring`: when the star's ripple started (sky time), or -1 before its word. */
type Star = { text: string; start: number; end: number; x: number; y: number; heat: number; lit: number; ring: number };
type Place = { cx: number; cy: number; s: number; a: number };
type Scene = {
  text: string;
  stars: Star[];
  /** Where it is drawn now, eased towards `target()`. */
  at: Place;
  /** Corner it retires to once its line is over; -1 while live. */
  slot: number;
  leaving: boolean;
  born: number;
};

/** Retired constellations sit in these corners (fractions of the screen), small and dim. */
const SLOTS: [number, number][] = [
  [0.15, 0.2],
  [0.85, 0.22],
  [0.14, 0.8],
  [0.86, 0.78],
];
const ARCHIVE_SCALE = 0.3;

/**
 * Each line is a constellation whose stars light up as the words are sung.
 * Finished ones shrink into a corner.
 */
export class ConstellationRenderer implements Renderer {
  private c: Canvas;
  private root: HTMLElement;
  private idle: IdleCard;
  private lyrics: Lyrics | null = null;
  private index = -2;
  private scenes: Scene[] = [];
  private nextSlot = 0;
  private palette = DEFAULT_PALETTE;
  private sprite = makeSprite(DEFAULT_PALETTE.rgbAccent);
  private track: TrackInfo | null = null;
  private dt = ticker();
  private time = 0;
  private light = { x: 0.5, y: 0.5, on: 0 };
  /** Start point of the shooting star that marks the newest line (it runs for 0.9 s from the line's start). */
  private shooting: { x: number; y: number } | null = null;
  /** Three layers of background stars; nearer layers are bigger and drift faster. */
  private field = Array.from({ length: 220 }, (_, k) => {
    const r = seeded(k * 2654435761 + 7);
    const z = k % 3;
    return { x: r(), y: r(), z, s: [0.5, 0.9, 1.4][z], ph: r() * 6.28, sp: 0.3 + r() * 1.2 };
  });

  constructor(root: HTMLElement) {
    this.root = root;
    this.c = new Canvas(root, "constellation");
    this.idle = new IdleCard(root);
  }

  setLyrics(lyrics: Lyrics | null) {
    this.lyrics = lyrics?.lines.length ? lyrics : null;
    this.index = -2;
    this.scenes = [];
    this.nextSlot = 0;
    this.idle.set(this.track, !this.lyrics);
  }
  setTrack(track: TrackInfo | null) {
    this.track = track;
    this.idle.set(track, !this.lyrics);
  }
  setPalette(p: Palette) {
    this.palette = p;
    this.sprite = makeSprite(p.rgbAccent);
  }
  destroy() {
    this.c.destroy();
    this.idle.destroy();
  }

  /** Stars in a 0..1 box: a random walk that turns gently and bounces off the edges. */
  private build(line: Line, li: number): Scene {
    const r = seeded(hash(line.text) * 31 + li);
    const words = line.words.filter((w) => w.text.trim());
    let x = 0.1 + r() * 0.15,
      y = 0.3 + r() * 0.4;
    let ang = (r() - 0.5) * 1.0;
    const step = Math.min(0.26, 1.3 / Math.max(3, words.length));
    const stars = words.map((w) => {
      const s: Star = { text: w.text.trim(), start: w.start, end: w.end, x, y, heat: 0, lit: 0, ring: -1 };
      ang += (r() - 0.5) * 1.9;
      x += Math.cos(ang) * step * 1.2;
      y += Math.sin(ang) * step;
      if (x < 0.05 || x > 0.95) {
        ang = Math.PI - ang;
        x = Math.min(0.95, Math.max(0.05, x));
      }
      if (y < 0.08 || y > 0.92) {
        ang = -ang;
        y = Math.min(0.92, Math.max(0.08, y));
      }
      return s;
    });
    return {
      text: line.text.trim(),
      stars,
      at: { cx: 0.5, cy: 0.5, s: 1.08, a: 0 },
      slot: -1,
      leaving: false,
      born: this.time,
    };
  }

  private target(s: Scene): Place {
    if (s.leaving) return { ...s.at, a: 0 };
    if (s.slot < 0) return { cx: 0.5, cy: 0.47, s: 1, a: 1 };
    const [cx, cy] = SLOTS[s.slot];
    return { cx, cy, s: ARCHIVE_SCALE, a: 0.55 };
  }

  frame(t: number) {
    const dt = this.dt();
    this.time += dt;
    const ctx = this.c.begin();
    const { w: W, h: H } = this.c;
    this.drawSky(ctx, W, H);

    const lines = this.lyrics?.lines;
    if (!lines) return;
    let i = -1;
    for (let k = 0; k < lines.length && lines[k].start <= t; k++) if (!lines[k].instrumental) i = k;
    if (i !== this.index) {
      // The live constellation retires to the next corner; whatever was there fades out.
      const live = this.scenes.find((s) => s.slot < 0 && !s.leaving);
      if (live && i > this.index) {
        const slot = this.nextSlot++ % SLOTS.length;
        this.scenes.forEach((s) => s.slot === slot && (s.leaving = true));
        live.slot = slot;
      } else if (live) live.leaving = true;
      if (i >= 0) {
        this.scenes.push(this.build(lines[i], i));
        this.shooting = { x: 0.2 + Math.random() * 0.6, y: 0.05 + Math.random() * 0.15 };
      }
      this.index = i;
    }

    for (const s of this.scenes) {
      const g = this.target(s);
      const rate = s.slot >= 0 ? 2.4 : 4;
      s.at.cx = approach(s.at.cx, g.cx, rate, dt);
      s.at.cy = approach(s.at.cy, g.cy, rate, dt);
      s.at.s = approach(s.at.s, g.s, rate, dt);
      s.at.a = approach(s.at.a, g.a, s.leaving ? 3 : rate, dt);
    }
    this.scenes = this.scenes.filter((s) => !s.leaving || s.at.a > 0.01);
    for (const s of this.scenes) this.draw(ctx, s, s.slot < 0 && !s.leaving ? t : Infinity, dt);
  }

  private drawSky(ctx: CanvasRenderingContext2D, W: number, H: number) {
    const [r, g, b] = this.palette.rgbAccent;
    // Over the desktop the sky must not show its edges: no nebula, and the far stars fade out towards the border.
    const overlay = this.root.dataset.mode === "overlay";
    // Nebula: a few huge, faint clouds of the album colour drifting very slowly.
    for (let k = 0; k < 3 && !overlay; k++) {
      const x = W * (0.3 + 0.4 * Math.sin(this.time * 0.03 + k * 2.1)),
        y = H * (0.45 + 0.3 * Math.cos(this.time * 0.025 + k * 1.7));
      const rad = Math.max(W, H) * (0.45 + 0.1 * k);
      const neb = ctx.createRadialGradient(x, y, 0, x, y, rad);
      neb.addColorStop(0, `rgba(${r},${g},${b},${k === 1 ? 0.06 : 0.09})`);
      neb.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = neb;
      ctx.fillRect(0, 0, W, H);
    }
    for (const f of this.field) {
      const tw = 0.5 + 0.5 * Math.sin(this.time * f.sp + f.ph);
      const a = (0.15 + 0.25 * f.z) * (0.4 + 0.6 * tw);
      const u = (((f.x + this.time * 0.002 * (f.z + 1)) % 1) + 1) % 1;
      const x = u * W;
      const edge = overlay ? Math.min(1, Math.min(u, 1 - u, f.y, 1 - f.y) / 0.2) : 1;
      if (edge <= 0) continue;
      ctx.fillStyle = `rgba(255,255,255,${(a * edge * edge).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(x, f.y * H, f.s, 0, Math.PI * 2);
      ctx.fill();
    }
    // A shooting star marks each new line.
    const sh = this.shooting;
    if (sh) {
      const k = (this.time - (this.scenes[this.scenes.length - 1]?.born ?? this.time)) / 0.9;
      if (k >= 1) this.shooting = null;
      else if (k >= 0) {
        const x0 = sh.x * W,
          y0 = sh.y * H;
        const len = Math.min(W, H) * 0.22;
        const hx = x0 - len * 1.6 * easeOut(k),
          hy = y0 + len * 0.7 * easeOut(k);
        const tail = ctx.createLinearGradient(hx, hy, hx + len * 0.5, hy - len * 0.22);
        tail.addColorStop(0, `rgba(255,255,255,${(0.8 * (1 - k)).toFixed(3)})`);
        tail.addColorStop(1, "rgba(255,255,255,0)");
        ctx.strokeStyle = tail;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(hx, hy);
        ctx.lineTo(hx + len * 0.5, hy - len * 0.22);
        ctx.stroke();
      }
    }
  }

  private draw(ctx: CanvasRenderingContext2D, s: Scene, t: number, dt: number) {
    const { w: W, h: H } = this.c;
    const { cx, cy, s: sc, a } = s.at;
    if (a < 0.005) return;
    const bw = Math.min(W * 0.66, H * 1.25),
      bh = H * 0.6;
    // A gentle bob so the sky never looks frozen.
    const bob = Math.sin(this.time * 0.5 + s.born) * 4 * sc;
    const P = (p: { x: number; y: number }): [number, number] => [
      cx * W + (p.x - 0.5) * bw * sc,
      cy * H + (p.y - 0.5) * bh * sc + bob,
    ];
    const [r, g, b] = this.palette.rgbAccent;
    const live = t !== Infinity;
    // Word labels belong to the big, live constellation; they fade as it shrinks.
    const labelA = Math.max(0, Math.min(1, (sc - 0.45) / 0.45));
    const font = Math.max(13, Math.min(H * 0.026, 22));
    const st = s.stars;
    const cur = wordAt(st, t);

    st.forEach((x, k) => {
      const target = live && k === cur && t < x.end + 500 ? 1 : t >= x.start ? 0.2 : 0;
      x.heat = approach(x.heat, target, target > x.heat ? 14 : 3, dt);
      if (t >= x.start) x.lit = Math.min(1, x.lit + dt / 0.5);
    });

    ctx.save();
    ctx.globalAlpha = a;

    // Edges: a soft glow under a fine line, each drawn across the time between its two words.
    ctx.lineCap = "round";
    for (let k = 0; k + 1 < st.length; k++) {
      if (t < st[k].start) break;
      const q = !live ? 1 : easeInOut((t - st[k].start) / Math.max(1, st[k + 1].start - st[k].start));
      const [ax, ay] = P(st[k]);
      const [bx2, by2] = P(st[k + 1]);
      const ex = ax + (bx2 - ax) * q,
        ey = ay + (by2 - ay) * q;
      ctx.beginPath();
      ctx.moveTo(ax, ay);
      ctx.lineTo(ex, ey);
      ctx.strokeStyle = `rgba(${r},${g},${b},0.16)`;
      ctx.lineWidth = 6 * Math.max(0.5, sc);
      ctx.stroke();
      ctx.strokeStyle = "rgba(235,238,255,0.6)";
      ctx.lineWidth = 1.1;
      ctx.stroke();
    }

    // The travelling light rides the edge being drawn.
    if (live && cur >= 0) {
      const p = st[cur],
        n = st[cur + 1];
      const q = n ? easeInOut((t - p.start) / Math.max(1, n.start - p.start)) : 0;
      const tx = n ? p.x + (n.x - p.x) * q : p.x,
        ty = n ? p.y + (n.y - p.y) * q : p.y;
      const snap = this.light.on < 0.05;
      this.light.x = snap ? tx : approach(this.light.x, tx, 16, dt);
      this.light.y = snap ? ty : approach(this.light.y, ty, 16, dt);
      this.light.on = approach(this.light.on, 1, 6, dt);
      const [lx, ly] = P(this.light);
      const R = 70;
      ctx.globalAlpha = a * 0.55 * this.light.on;
      ctx.drawImage(this.sprite, lx - R, ly - R, R * 2, R * 2);
      ctx.globalAlpha = a;
    }

    for (const star of st) {
      const [x, y] = P(star);
      const h = star.heat;
      // Stars wait faintly before their word, then light up.
      const waiting = 1 - star.lit;
      const arrive = easeOutBack(star.lit);
      const core = Math.max(1.2, (3 + 3 * h) * (0.4 + 0.6 * arrive)) * Math.max(0.55, sc);
      if (star.lit > 0) {
        const R = (18 + 46 * h) * Math.max(0.5, sc);
        ctx.globalAlpha = a * (0.35 + 0.65 * h) * Math.min(1, star.lit * 2);
        ctx.drawImage(this.sprite, x - R, y - R, R * 2, R * 2);
        ctx.globalAlpha = a;
      }
      // One ripple as the word is sung.
      if (live && t >= star.start && star.ring < 0) star.ring = this.time;
      const rk = star.ring < 0 ? 1 : (this.time - star.ring) / 1.3;
      if (rk < 1) {
        const e = easeOut(rk);
        ctx.strokeStyle = `rgba(${Math.round((r + 510) / 3)},${Math.round((g + 510) / 3)},${Math.round((b + 510) / 3)},${(0.55 * (1 - rk) * (1 - rk)).toFixed(3)})`;
        ctx.lineWidth = 0.6 + 1.6 * (1 - rk);
        ctx.beginPath();
        ctx.arc(x, y, core + (6 + 58 * e) * Math.max(0.5, sc), 0, Math.PI * 2);
        ctx.stroke();
      }
      // The star: white centre, album colour at the rim.
      const alphaCore = 0.18 * waiting + (0.85 + 0.15 * h) * star.lit;
      const sphere = ctx.createRadialGradient(x, y, 0, x, y, core * 1.6);
      sphere.addColorStop(0, `rgba(255,255,255,${alphaCore.toFixed(3)})`);
      sphere.addColorStop(0.55, `rgba(255,255,255,${(alphaCore * 0.9).toFixed(3)})`);
      sphere.addColorStop(1, `rgba(${r},${g},${b},0)`);
      ctx.fillStyle = sphere;
      ctx.beginPath();
      ctx.arc(x, y, core * 1.6, 0, Math.PI * 2);
      ctx.fill();

      // Label: rises above the star, big and bold, while sung; settles small beneath it after.
      if (star.lit > 0 && labelA > 0) {
        const fs = font * (0.9 + 0.8 * h);
        const dy = -(core + 12 + fs * 0.5) * h + (core + 8 + fs * 0.5) * (1 - h);
        ctx.font = `${h > 0.5 ? 700 : 500} ${fs.toFixed(1)}px "Inter Variable", "Segoe UI", sans-serif`;
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillStyle = `rgba(255,255,255,${((0.5 + 0.5 * h) * easeOut(star.lit) * labelA).toFixed(3)})`;
        ctx.fillText(star.text, x, y + dy);
      }
    }

    // Retired constellations get a star-chart caption: the whole line, small and spaced.
    const capA = Math.max(0, Math.min(1, (0.6 - sc) / 0.25));
    if (capA > 0) {
      let lowest = -Infinity;
      for (const star of st) lowest = Math.max(lowest, P(star)[1]);
      const text = s.text.length > 34 ? s.text.slice(0, 33).trimEnd() + "…" : s.text;
      ctx.font = `600 ${Math.max(9, Math.min(H * 0.014, 12)).toFixed(1)}px "Inter Variable", "Segoe UI", sans-serif`;
      ctx.letterSpacing = "0.18em";
      ctx.textAlign = "center";
      ctx.textBaseline = "top";
      ctx.fillStyle = `rgba(235,238,255,${(0.55 * capA).toFixed(3)})`;
      const caption = text.toUpperCase();
      const half = ctx.measureText(caption).width / 2 + 16;
      ctx.fillText(caption, Math.min(W - half, Math.max(half, cx * W)), Math.min(H - 24, lowest + 14));
      ctx.letterSpacing = "0px";
    }
    ctx.restore();
  }
}

/** A soft round glow, white at the heart and tinted towards the edge. */
function makeSprite([r, g, b]: [number, number, number]) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const x = c.getContext("2d")!;
  const grad = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,0.95)");
  grad.addColorStop(
    0.12,
    `rgba(${Math.round((r + 255 * 2) / 3)},${Math.round((g + 255 * 2) / 3)},${Math.round((b + 255 * 2) / 3)},0.6)`,
  );
  grad.addColorStop(0.4, `rgba(${r},${g},${b},0.18)`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  x.fillStyle = grad;
  x.fillRect(0, 0, 128, 128);
  return c;
}
