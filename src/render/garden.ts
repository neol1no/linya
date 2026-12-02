import { DEFAULT_PALETTE, type Palette } from "../artwork";
import type { Line, Lyrics } from "../lyrics/model";
import { lineAt, type Renderer, type TrackInfo } from "./types";
import { approach, Canvas, easeOut, easeOutBack, hash, IdleCard, seeded, ticker } from "./words";

type Pt = [number, number];
/** A blossom or a leaf at the end of a sprig, or along the vine. */
type Bud = { at: number; x: number; y: number; r: number; rot: number; flower: boolean };
/** A curling sprig off the main vine. `at` is how far along the vine it starts (0..1). */
type Sprig = { at: number; pts: Pt[]; bud: Bud };
type Plant = { start: number; grow: number; vine: Pt[]; sprigs: Sprig[]; leaves: Bud[] };
type WordBox = { text: string; x: number; y: number; w: number; start: number; end: number; plant: Plant };
type Bed = { words: WordBox[]; font: number; born: number; dying: number };

const SERIF = `"Instrument Serif", "Cambria", "Georgia", serif`;
/** A word's vine takes this long to grow, starting as the word is sung. */
const GROW_MS = 1400;
/** A word fills in over its sung length, but never faster than this. */
const FILL_MIN_MS = 350;
/** A finished line wilts away over this long. */
const WILT_S = 0.7;

/** Big serif lines with a vine growing through each word as it's sung. */
export class GardenRenderer implements Renderer {
  private c: Canvas;
  private idle: IdleCard;
  private lyrics: Lyrics | null = null;
  private track: TrackInfo | null = null;
  private palette = DEFAULT_PALETTE;
  private index = -2;
  private beds: Bed[] = [];
  private dt = ticker();
  private time = 0;
  private fly = { x: 0, y: 0, on: 0 };
  private size = "";

  constructor(root: HTMLElement) {
    this.c = new Canvas(root, "garden");
    this.idle = new IdleCard(root);
    // Lay out again once the serif face has loaded, so measurements match what's drawn.
    document.fonts.load(`400 40px "Instrument Serif"`).then(() => (this.size = ""));
  }

  setLyrics(lyrics: Lyrics | null) {
    this.lyrics = lyrics?.lines.length ? lyrics : null;
    this.index = -2;
    this.beds = [];
    this.idle.set(this.track, !this.lyrics);
  }
  setTrack(track: TrackInfo | null) {
    this.track = track;
    this.idle.set(track, !this.lyrics);
  }
  setPalette(p: Palette) {
    this.palette = p;
  }
  destroy() {
    this.c.destroy();
    this.idle.destroy();
  }

  /** Sets the line in rows that fit the screen, then plants a vine for every word. */
  private plant(line: Line, li: number, W: number, H: number, ctx: CanvasRenderingContext2D): Bed {
    const words = line.words.filter((w) => w.text.trim());
    const maxW = W * 0.82;
    let font = Math.min(H * 0.2, W * 0.12);
    let rows: (typeof words)[] = [];
    const measure = (s: string) => ctx.measureText(s).width;
    // Shrink until it fits in at most three rows.
    for (; font > 18; font *= 0.9) {
      ctx.font = `400 ${font}px ${SERIF}`;
      rows = [];
      let row: typeof words = [];
      let w = 0;
      const space = measure(" ");
      for (const word of words) {
        const ww = measure(word.text.trim());
        if (row.length && w + space + ww > maxW) {
          rows.push(row);
          row = [];
          w = 0;
        }
        w += (row.length ? space : 0) + ww;
        row.push(word);
      }
      if (row.length) rows.push(row);
      if (rows.length <= 3 && rows.length * font * 1.45 < H * 0.8) break;
    }
    ctx.font = `400 ${font}px ${SERIF}`;
    const space = measure(" ");
    const lineH = font * 1.45;
    const top = H / 2 - (rows.length * lineH) / 2 + font * 0.95;
    const r = seeded(hash(line.text) + li);
    const boxes: WordBox[] = [];
    rows.forEach((row, ri) => {
      const rowW = row.reduce((s, w, k) => s + measure(w.text.trim()) + (k ? space : 0), 0);
      let x = W / 2 - rowW / 2;
      const y = top + ri * lineH;
      for (const w of row) {
        const text = w.text.trim();
        const ww = measure(text);
        boxes.push({ text, x, y, w: ww, start: w.start, end: w.end, plant: grow(x, y, ww, font, r, w.start) });
        x += ww + space;
      }
    });
    return { words: boxes, font, born: this.time, dying: -1 };
  }

  frame(t: number) {
    const dt = this.dt();
    this.time = performance.now() / 1000; // wall clock: a slow frame mustn't leave old lines hanging around
    const ctx = this.c.begin();
    const { w: W, h: H } = this.c;
    const lines = this.lyrics?.lines;
    if (!lines || !W) return;

    // Re-lay the line if the window changed size.
    const size = `${W}x${H}`;
    if (size !== this.size) {
      this.size = size;
      this.index = -2;
      this.beds = [];
    }
    let i = lineAt(lines, t);
    while (i >= 0 && lines[i].instrumental) i--;
    if (i !== this.index) {
      this.beds.forEach((b) => b.dying < 0 && (b.dying = this.time));
      if (i >= 0 && lines[i].text.trim()) this.beds.push(this.plant(lines[i], i, W, H, ctx));
      this.index = i;
    }
    this.beds = this.beds.filter((b) => b.dying < 0 || this.time - b.dying < WILT_S);

    // Blossoms in the album colour; vines in a contrasting hue so the two never blur together.
    const h = hueOf(this.palette.accent);
    // A grey palette (black-and-white cover) grows a silver garden.
    const grey = (this.palette.accent.match(/[\d.]+/g)?.map(Number)[1] ?? 100) < 20;
    const vine = grey ? "hsl(0 0% 62%)" : `hsl(${(h + 190) % 360} 80% 58%)`;
    const bloom = grey ? "hsl(0 0% 92%)" : `hsl(${h} 90% 60%)`;
    for (const bed of this.beds) this.drawBed(ctx, bed, t, vine, bloom);
    this.drawButterfly(ctx, t, dt, bloom);
  }

  private drawBed(ctx: CanvasRenderingContext2D, bed: Bed, t: number, vine: string, bloom: string) {
    // The old line wilts: it sinks a little and fades.
    const wilt = bed.dying < 0 ? 0 : easeOut((this.time - bed.dying) / WILT_S);
    const enter = easeOut((this.time - bed.born) / 0.6);
    ctx.save();
    ctx.globalAlpha = enter * (1 - wilt);
    ctx.translate(0, wilt * bed.font * 0.9 + (1 - enter) * bed.font * 0.15);
    const lw = Math.max(1.5, bed.font * 0.035);
    // Vines and leaves behind the type, blossoms in front of it.
    for (const w of bed.words) drawPlant(ctx, w.plant, t, lw, vine, false, bloom);
    ctx.font = `400 ${bed.font}px ${SERIF}`;
    ctx.textBaseline = "alphabetic";
    // Words appear only as they're sung, filling in left to right over the word's length behind a soft edge.
    const soft = bed.font * 0.6;
    for (const w of bed.words) {
      const p = Math.min(1, (t - w.start) / Math.max(FILL_MIN_MS, w.end - w.start));
      if (p <= 0) continue;
      if (p >= 1) ctx.fillStyle = "#fff";
      else {
        const edge = w.x - soft + (w.w + 2 * soft) * p;
        const g = ctx.createLinearGradient(edge - soft, 0, edge, 0);
        g.addColorStop(0, "#fff");
        g.addColorStop(1, "rgba(255,255,255,0)");
        ctx.fillStyle = g;
      }
      ctx.fillText(w.text, w.x, w.y);
    }
    for (const w of bed.words) drawPlant(ctx, w.plant, t, lw, vine, true, bloom);
    ctx.restore();
  }

  /** A little butterfly that flutters after the word being sung. */
  private drawButterfly(ctx: CanvasRenderingContext2D, t: number, dt: number, colour: string) {
    const bed = this.beds.find((b) => b.dying < 0);
    const w = bed?.words.filter((x) => t >= x.start).pop();
    const target = w ? { x: w.x + w.w + bed!.font * 0.25, y: w.y - bed!.font * 0.75 } : null;
    this.fly.on = approach(this.fly.on, target ? 1 : 0, 3, dt);
    if (target) {
      const snap = this.fly.on < 0.05;
      this.fly.x = snap ? target.x : approach(this.fly.x, target.x, 2.5, dt);
      this.fly.y = snap ? target.y : approach(this.fly.y, target.y, 2.5, dt);
    }
    if (this.fly.on < 0.02 || !bed) return;
    const s = bed.font * 0.17;
    const x = this.fly.x + Math.sin(this.time * 1.7) * s * 2,
      y = this.fly.y + Math.sin(this.time * 2.3) * s * 1.5;
    const flap = 0.25 + 0.75 * Math.abs(Math.sin(this.time * 11));
    ctx.save();
    ctx.globalAlpha = this.fly.on;
    ctx.translate(x, y);
    ctx.rotate(Math.sin(this.time * 1.3) * 0.25);
    for (const side of [-1, 1]) {
      ctx.save();
      ctx.scale(side * flap, 1);
      ctx.fillStyle = "#fff";
      ctx.beginPath();
      ctx.ellipse(s * 0.9, -s * 0.5, s * 1.0, s * 0.75, -0.5, 0, Math.PI * 2);
      ctx.ellipse(s * 0.7, s * 0.55, s * 0.65, s * 0.5, 0.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = colour;
      ctx.beginPath();
      ctx.arc(s * 1.05, -s * 0.55, s * 0.32, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = "#222";
    ctx.fillRect(-s * 0.12, -s * 0.8, s * 0.24, s * 1.6);
    ctx.restore();
  }
}

/** Hue of an `hsl(h …)` colour. */
const hueOf = (hsl: string) => Number(hsl.match(/[\d.]+/)?.[0] ?? 330);

/** A vine for one word: a wave through the letters with a loop or two, sprigs ending in blossoms, leaves along it. */
function grow(x: number, y: number, w: number, font: number, r: () => number, start: number): Plant {
  const mid = y - font * 0.32;
  const amp = font * (0.28 + r() * 0.15);
  const waves = Math.max(1, w / (font * 1.1)) * (0.8 + r() * 0.4);
  const phase = r() * Math.PI * 2;
  const loopAt = 0.3 + r() * 0.4;
  const vine: Pt[] = [];
  const N = Math.ceil(30 + w / 6);
  const x0 = x - font * 0.15,
    x1 = x + w + font * 0.15;
  for (let k = 0; k <= N; k++) {
    const u = k / N;
    let px = x0 + (x1 - x0) * u;
    let py = mid + Math.sin(phase + u * waves * Math.PI * 2) * amp;
    // One curl: a small circle the vine makes partway along.
    const d = (u - loopAt) / 0.12;
    if (Math.abs(d) < 1) {
      const a = (d + 1) * Math.PI;
      const lr = font * 0.16 * Math.sin(((d + 1) / 2) * Math.PI);
      px += Math.sin(a) * lr;
      py -= (1 - Math.cos(a)) * lr;
    }
    vine.push([px, py]);
  }
  const at = (u: number): Pt => vine[Math.min(N, Math.max(0, Math.round(u * N)))];
  const sprigs: Sprig[] = [];
  const count = 1 + Math.round(r() * 2 + w / (font * 2));
  for (let k = 0; k < count; k++) {
    const u = (k + 0.3 + r() * 0.5) / count;
    const [sx, sy] = at(u);
    const up = r() < 0.5 ? -1 : 1;
    const len = font * (0.4 + r() * 0.45);
    const ex = sx + (r() - 0.5) * font * 0.6,
      ey = sy + up * len;
    const cx = sx + (r() - 0.5) * font * 0.9,
      cy = sy + up * len * 0.4;
    const pts: Pt[] = [];
    for (let j = 0; j <= 12; j++) {
      const q = j / 12;
      pts.push([
        (1 - q) ** 2 * sx + 2 * (1 - q) * q * cx + q * q * ex,
        (1 - q) ** 2 * sy + 2 * (1 - q) * q * cy + q * q * ey,
      ]);
    }
    const flower = r() < 0.72;
    sprigs.push({
      at: u,
      pts,
      bud: {
        at: u,
        x: ex,
        y: ey,
        r: font * (flower ? 0.17 + r() * 0.08 : 0.16),
        rot: Math.atan2(ey - cy, ex - cx),
        flower,
      },
    });
  }
  const leaves: Bud[] = [];
  for (let k = 0; k < 2 + Math.round(w / font); k++) {
    const u = r();
    const [lx, ly] = at(u);
    const [nx, ny] = at(Math.min(1, u + 0.02));
    leaves.push({
      at: u,
      x: lx,
      y: ly,
      r: font * (0.11 + r() * 0.06),
      rot: Math.atan2(ny - ly, nx - lx) + (r() < 0.5 ? -1 : 1) * (0.7 + r() * 0.4),
      flower: false,
    });
  }
  return { start, grow: GROW_MS, vine, sprigs, leaves };
}

function drawPlant(
  ctx: CanvasRenderingContext2D,
  p: Plant,
  t: number,
  lw: number,
  vine: string,
  front: boolean,
  bloom: string,
) {
  const g = easeOut((t - p.start) / p.grow);
  if (g <= 0) return;
  if (!front) {
    ctx.strokeStyle = vine;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = lw;
    stroke(ctx, p.vine, g);
    for (const s of p.sprigs) {
      const sg = (g - s.at) / Math.max(0.05, 1 - s.at);
      if (sg <= 0) continue;
      ctx.lineWidth = lw * 0.75;
      stroke(ctx, s.pts, Math.min(1, sg * 1.3));
      if (!s.bud.flower) leaf(ctx, s.bud, easeOutBack((sg - 0.6) / 0.4), vine);
    }
    for (const l of p.leaves) leaf(ctx, l, easeOutBack((g - l.at) / 0.25), vine);
  } else {
    for (const s of p.sprigs) {
      if (!s.bud.flower) continue;
      const k = easeOutBack(((g - s.at) / Math.max(0.05, 1 - s.at) - 0.55) / 0.45);
      if (k > 0) blossom(ctx, s.bud, k, bloom, t);
    }
  }
}

/** Strokes the first `frac` of a polyline. */
function stroke(ctx: CanvasRenderingContext2D, pts: Pt[], frac: number) {
  const n = Math.max(1, Math.floor((pts.length - 1) * Math.min(1, frac)));
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let k = 1; k <= n; k++) ctx.lineTo(pts[k][0], pts[k][1]);
  ctx.stroke();
}

function leaf(ctx: CanvasRenderingContext2D, b: Bud, k: number, colour: string) {
  if (k <= 0) return;
  const r = b.r * k;
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.rotate(b.rot);
  ctx.fillStyle = colour;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.quadraticCurveTo(r * 0.9, -r * 0.7, r * 2, 0);
  ctx.quadraticCurveTo(r * 0.9, r * 0.7, 0, 0);
  ctx.fill();
  ctx.restore();
}

/** A round, ruffled blossom with a spiral at its heart; it turns very slowly. */
function blossom(ctx: CanvasRenderingContext2D, b: Bud, k: number, colour: string, t: number) {
  const r = b.r * k;
  ctx.save();
  ctx.translate(b.x, b.y);
  ctx.rotate(b.rot + t / 9000);
  ctx.fillStyle = colour;
  ctx.beginPath();
  const P = 7;
  for (let a = 0; a <= 64; a++) {
    const ang = (a / 64) * Math.PI * 2;
    const rr = r * (1 + 0.12 * Math.sin(ang * P));
    a ? ctx.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr) : ctx.moveTo(rr, 0);
  }
  ctx.fill();
  ctx.strokeStyle = "rgba(255,240,240,0.85)";
  ctx.lineWidth = Math.max(1, r * 0.09);
  ctx.lineCap = "round";
  ctx.beginPath();
  for (let a = 0; a <= 40; a++) {
    const q = a / 40;
    const ang = q * Math.PI * 4.2;
    const rr = r * 0.78 * q;
    a ? ctx.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr) : ctx.moveTo(0, 0);
  }
  ctx.stroke();
  ctx.restore();
}
