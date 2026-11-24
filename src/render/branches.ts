import { DEFAULT_PALETTE, type Palette } from "../artwork";
import type { Lyrics } from "../lyrics/model";
import type { Renderer, TrackInfo } from "./types";
import {
  approach,
  Canvas,
  easeOut,
  easeOutBack,
  flatten,
  hash,
  IdleCard,
  seeded,
  ticker,
  wordAt,
  type FlatWord,
} from "./words";

/** One word on the vine. Positions are in em (multiples of the label font size), so it scales with the window. */
type Node = FlatWord & {
  x: number;
  w: number;
  up: boolean;
  len: number;
  lean: number;
  twig: number;
  heat: number;
  grow: number;
};
type Spark = { x: number; y: number; vx: number; vy: number; life: number };

/** The song as one vine growing left to right, with a stem for every word. */
export class BranchesRenderer implements Renderer {
  private c: Canvas;
  private idle: IdleCard;
  private nodes: Node[] = [];
  private palette = DEFAULT_PALETTE;
  private sprite = glowSprite(DEFAULT_PALETTE.rgbAccent);
  private track: TrackInfo | null = null;
  private dt = ticker();
  private time = 0;
  private head = -4;
  private cam = -8;
  private lastT = 0;
  private sparks: Spark[] = [];
  private phase = 0;

  constructor(root: HTMLElement) {
    this.c = new Canvas(root, "branches");
    this.idle = new IdleCard(root);
  }

  setLyrics(lyrics: Lyrics | null) {
    const words = flatten(lyrics);
    const ctx = this.c.ctx;
    ctx.font = `500 100px "Inter Variable", "Segoe UI", sans-serif`;
    this.phase = hash(words.map((w) => w.text).join(" ")) % 100;
    // Lay words out along the vine: alternate sides, and leave room so a label
    // never runs into the next one on its side (allowing for the bigger active label).
    const nodes: Node[] = [];
    words.forEach((w, g) => {
      const r = seeded(hash(w.text) + g * 7919);
      const width = ctx.measureText(w.text).width / 100;
      const up = g % 2 === 0;
      let x = g === 0 ? 0 : nodes[g - 1].x + 1.4;
      const same = nodes[g - 2];
      if (same) x = Math.max(x, same.x + same.lean + 0.6 + same.w * 1.45 + 0.9);
      if (w.first && g > 0) x += 2.6; // breathing room before each new line
      nodes.push({ ...w, x, w: width, up, len: 2.1 + r() * 1.7, lean: 0.2 + r() * 0.9, twig: r(), heat: 0, grow: 0 });
    });
    this.nodes = nodes;
    this.head = nodes.length ? nodes[0].x - 4 : -4;
    this.cam = this.head - 6;
    this.sparks = [];
    this.idle.set(this.track, !nodes.length);
  }
  setTrack(track: TrackInfo | null) {
    this.track = track;
    this.idle.set(track, !this.nodes.length);
  }
  setPalette(p: Palette) {
    this.palette = p;
    this.sprite = glowSprite(p.rgbAccent);
  }
  destroy() {
    this.c.destroy();
    this.idle.destroy();
  }

  /** The vine's height (in em, relative to the centre line) at position x. */
  private vy(x: number) {
    const p = this.phase;
    return 0.95 * Math.sin(x / 7.3 + p) + 0.45 * Math.sin(x / 3.1 + p * 1.7) + 0.15 * Math.sin(this.time * 0.6 + x / 5);
  }

  frame(t: number) {
    const dt = this.dt();
    this.time += dt;
    const ctx = this.c.begin();
    const { w: W, h: H } = this.c;
    const ns = this.nodes;
    if (!ns.length) return;
    const em = Math.max(13, Math.min(H * 0.03, 26));
    const jump = Math.abs(t - this.lastT) > 2500;
    this.lastT = t;

    // Where the tip should be: linear in time between word starts, so it never stops and starts.
    const j = wordAt(ns, t);
    let target: number;
    if (j < 0) target = ns[0].x - 4 + 3 * Math.min(1, Math.max(0, 1 - (ns[0].start - t) / 3000));
    else {
      const a = ns[j],
        b = ns[j + 1];
      const span = b ? b.start - a.start : 1200;
      const k = Math.min(1, Math.max(0, (t - a.start) / Math.max(1, span)));
      target = a.x + ((b ? b.x : a.x + 4) - a.x) * k;
    }
    this.head = jump ? target : approach(this.head, target, 12, dt);
    const camTarget = this.head - (W * 0.6) / em;
    this.cam = jump ? camTarget : approach(this.cam, camTarget, 3.2, dt);

    const sx = (x: number) => (x - this.cam) * em;
    const sy = (y: number) => H * 0.52 + y * em;
    const leftFade = (px: number) => Math.min(1, Math.max(0, px / (W * 0.28)));
    const [r, g, b] = this.palette.rgbAccent;

    // ---- the vine, from the left edge of the screen to the tip ----
    const from = Math.max(ns[0].x - 4, this.cam - 1);
    if (this.head > from) {
      ctx.beginPath();
      for (let x = from; x <= this.head; x += 0.2) {
        const px = sx(x),
          py = sy(this.vy(x));
        x === from ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      }
      ctx.lineTo(sx(this.head), sy(this.vy(this.head)));
      const grad = ctx.createLinearGradient(0, 0, sx(this.head), 0);
      grad.addColorStop(0, `rgba(${r},${g},${b},0)`);
      grad.addColorStop(0.35, `rgba(${r},${g},${b},0.35)`);
      grad.addColorStop(1, `rgba(${r},${g},${b},0.6)`);
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.strokeStyle = grad;
      ctx.lineWidth = 7;
      ctx.stroke();
      const core = ctx.createLinearGradient(0, 0, sx(this.head), 0);
      core.addColorStop(0, "rgba(255,255,255,0)");
      core.addColorStop(0.3, "rgba(255,255,255,0.55)");
      core.addColorStop(1, "rgba(255,255,255,0.95)");
      ctx.strokeStyle = core;
      ctx.lineWidth = 2;
      ctx.stroke();
    }

    // ---- stems, nodes and labels ----
    const cur = j;
    for (let k = 0; k < ns.length; k++) {
      const n = ns[k];
      const on = k === cur && t < n.end + 400;
      n.heat = approach(n.heat, on ? 1 : 0, on ? 12 : 2.5, jump ? 1e3 : dt);
      if (this.head >= n.x) n.grow = jump ? 1 : Math.min(1, n.grow + dt / 0.5);
      else n.grow = 0;
      if (n.grow <= 0) continue;
      const bx = sx(n.x);
      if (bx < -W * 0.2 || bx > W * 1.2) continue;
      const by = sy(this.vy(n.x));
      const fade = leftFade(bx);
      if (fade <= 0) continue;
      const h = n.heat;
      const dir = n.up ? -1 : 1;
      const tipX = bx + n.lean * em,
        tipY = by + dir * n.len * em;
      const cX = bx + n.lean * em * 0.05,
        cY = by + dir * n.len * em * 0.7;
      const grow = easeOut(n.grow);
      const at = (q: number): [number, number] => [
        (1 - q) * (1 - q) * bx + 2 * (1 - q) * q * cX + q * q * tipX,
        (1 - q) * (1 - q) * by + 2 * (1 - q) * q * cY + q * q * tipY,
      ];

      ctx.globalAlpha = fade;
      // A knot where each line begins.
      if (n.first) {
        ctx.beginPath();
        ctx.arc(bx - 1.3 * em, sy(this.vy(n.x - 1.3)), 3.5, 0, Math.PI * 2);
        ctx.strokeStyle = "rgba(255,255,255,0.6)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      // Stem.
      ctx.beginPath();
      ctx.moveTo(bx, by);
      for (let s = 1; s <= 20; s++) ctx.lineTo(...at((s / 20) * grow));
      ctx.strokeStyle = `rgba(255,255,255,${(0.38 + 0.5 * h).toFixed(3)})`;
      ctx.lineWidth = 1.3 + 0.7 * h;
      ctx.stroke();
      // A small twig off the stem, for an organic look.
      if (grow > 0.5) {
        const q = 0.45 + n.twig * 0.2;
        const [tx, ty] = at(q);
        const tl = (0.5 + n.twig * 0.5) * em * Math.min(1, (grow - 0.5) * 2);
        const side = n.twig > 0.5 ? 1 : -1;
        ctx.beginPath();
        ctx.moveTo(tx, ty);
        ctx.quadraticCurveTo(tx + side * tl * 0.6, ty + dir * tl * 0.2, tx + side * tl, ty + dir * tl * 0.6);
        ctx.strokeStyle = "rgba(255,255,255,0.22)";
        ctx.lineWidth = 1;
        ctx.stroke();
      }

      // Node and label arrive as the stem finishes.
      const arrive = Math.max(0, (n.grow - 0.6) / 0.4);
      if (arrive > 0) {
        const pop = easeOutBack(arrive);
        if (h > 0.02) {
          const R = (20 + 30 * h) * pop;
          ctx.globalAlpha = fade * h;
          ctx.drawImage(this.sprite, tipX - R, tipY - R, R * 2, R * 2);
          ctx.globalAlpha = fade;
          ctx.beginPath();
          ctx.arc(tipX, tipY, 7 + 3 * h, 0, Math.PI * 2);
          ctx.strokeStyle = `rgba(255,255,255,${(0.85 * h).toFixed(3)})`;
          ctx.lineWidth = 1.5;
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(tipX, tipY, (2.8 + 2 * h) * pop, 0, Math.PI * 2);
        ctx.fillStyle = `rgba(255,255,255,${(0.6 + 0.4 * h).toFixed(3)})`;
        ctx.fill();

        const fs = em * (1 + 0.45 * h);
        ctx.font = `${h > 0.5 ? 700 : 500} ${fs.toFixed(1)}px "Inter Variable", "Segoe UI", sans-serif`;
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillStyle = `rgba(255,255,255,${((0.55 + 0.45 * h) * Math.min(1, arrive * 1.5)).toFixed(3)})`;
        ctx.fillText(n.text, tipX + 0.55 * em + 6 * h + (1 - Math.min(1, arrive)) * 10, tipY);
      }
      ctx.globalAlpha = 1;
    }

    // ---- the growing tip: a glow, a ring, and a trail of sparks ----
    const hx = sx(this.head),
      hy = sy(this.vy(this.head));
    const moving = j >= 0 && j < ns.length - 1 ? 1 : 0.3;
    if (Math.random() < dt * 40 * moving) {
      const a = Math.random() * Math.PI * 2;
      this.sparks.push({
        x: hx,
        y: hy,
        vx: -20 - Math.random() * 40 + Math.cos(a) * 15,
        vy: Math.sin(a) * 25,
        life: 1,
      });
    }
    this.sparks = this.sparks.filter((p) => (p.life -= dt / 0.8) > 0);
    for (const p of this.sparks) {
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      ctx.fillStyle = `rgba(${Math.round((r + 510) / 3)},${Math.round((g + 510) / 3)},${Math.round((b + 510) / 3)},${(p.life * 0.8).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 0.6 + 1.2 * p.life, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 0.9;
    ctx.drawImage(this.sprite, hx - 36, hy - 36, 72, 72);
    ctx.globalAlpha = 1;
    const pulse = 0.5 + 0.5 * Math.sin(this.time * 5);
    ctx.beginPath();
    ctx.arc(hx, hy, 6.5 + pulse * 1.5, 0, Math.PI * 2);
    ctx.strokeStyle = "#fff";
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(hx, hy, 2.6, 0, Math.PI * 2);
    ctx.fillStyle = "#fff";
    ctx.fill();
  }
}

function glowSprite([r, g, b]: [number, number, number]) {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const x = c.getContext("2d")!;
  const grad = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  grad.addColorStop(0, "rgba(255,255,255,0.9)");
  grad.addColorStop(0.15, `rgba(${r},${g},${b},0.55)`);
  grad.addColorStop(0.5, `rgba(${r},${g},${b},0.14)`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  x.fillStyle = grad;
  x.fillRect(0, 0, 128, 128);
  return c;
}
