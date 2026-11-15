import { DEFAULT_PALETTE, type Palette } from "../artwork";
import type { Lyrics } from "../lyrics/model";
import { clamp01, type Renderer, type TrackInfo } from "./types";
import { approach } from "./words";

type Node = { text: string; start: number; end: number; x: number; y: number; w: number; instrumental?: boolean };

/** All words on one long track, each lyric line at its own height. The camera follows the playhead. */
export class TimelineRenderer implements Renderer {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private nodes: Node[] = [];
  private lyrics: Lyrics | null = null;
  private track: TrackInfo | null = null;
  private palette = DEFAULT_PALETTE;
  private camX = 0;
  private camY = 0;
  private lastT = 0;
  private lastFrame = performance.now();
  private builtFor = { w: 0, h: 0 };
  /** Eased highlight per word (0..1), so the active word grows and lights up instead of switching. */
  private heat: number[] = [];

  constructor(root: HTMLElement) {
    this.canvas = document.createElement("canvas");
    this.canvas.className = "timeline";
    root.append(this.canvas);
    this.ctx = this.canvas.getContext("2d")!;
  }

  setLyrics(lyrics: Lyrics | null) {
    this.lyrics = lyrics?.lines.length ? lyrics : null;
    this.builtFor = { w: 0, h: 0 };
  }

  setTrack(track: TrackInfo | null) {
    this.track = track;
  }

  setPalette(p: Palette) {
    this.palette = p;
  }

  destroy() {
    this.canvas.remove();
  }

  private get fontPx() {
    return Math.max(16, Math.min(this.canvas.clientHeight * 0.055, 44));
  }

  /** Lays every word out along the track. Re-run when the size or lyrics change. */
  private layout(W: number, H: number) {
    const ctx = this.ctx;
    ctx.font = `600 ${this.fontPx}px "Inter Variable", "Segoe UI", sans-serif`;
    const minGap = this.fontPx * 1.1;
    const lineGap = this.fontPx * 3;
    const amp = H * 0.12;
    this.nodes = [];
    let x = 0;
    this.lyrics!.lines.forEach((line, li) => {
      const y = Math.sin(li * 1.7) * amp + (li % 2 ? amp * 0.35 : -amp * 0.35);
      const words = line.instrumental
        ? [{ text: "♪", start: line.start, end: line.end }]
        : line.words.filter((w) => w.text.trim());
      words.forEach((w) => {
        const text = w.text.trim();
        const tw = ctx.measureText(text).width;
        // Room for the active word, which is drawn up to 1.45× and in a heavier weight.
        const room = tw * 1.5;
        x += room / 2;
        this.nodes.push({ text, start: w.start, end: w.end, x, y, w: tw, instrumental: line.instrumental });
        x += room / 2 + minGap * 0.6;
      });
      x += lineGap;
    });
    this.builtFor = { w: W, h: H };
    this.heat = this.nodes.map(() => 0);
  }

  frame(t: number) {
    const dpr = window.devicePixelRatio || 1;
    const W = this.canvas.clientWidth,
      H = this.canvas.clientHeight;
    if (this.canvas.width !== Math.round(W * dpr) || this.canvas.height !== Math.round(H * dpr)) {
      this.canvas.width = Math.round(W * dpr);
      this.canvas.height = Math.round(H * dpr);
    }
    const ctx = this.ctx;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    if (!W || !H) return;

    if (!this.lyrics) return this.drawIdle(W, H);
    if (this.builtFor.w !== W || this.builtFor.h !== H) this.layout(W, H);
    const nodes = this.nodes;
    if (!nodes.length) return;

    // Playhead: between the current word and the next, by time.
    let i = nodes.findIndex((n) => n.start > t) - 1;
    if (i === -2) i = nodes.length - 1;
    const a = nodes[Math.max(0, i)];
    const b = nodes[Math.min(nodes.length - 1, i + 1)];
    const k = i < 0 ? 0 : b === a ? 1 : clamp01((t - a.start) / Math.max(1, b.start - a.start));
    const ease = k * k * (3 - 2 * k);
    const px = a.x + (b.x - a.x) * ease;
    const py = a.y + (b.y - a.y) * ease;

    // Smooth camera; snap on seeks.
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.lastFrame) / 1000);
    this.lastFrame = now;
    const jump = Math.abs(t - this.lastT) > 2000;
    this.lastT = t;
    const follow = jump ? 1 : 1 - Math.exp(-dt * 5);
    this.camX += (px - this.camX) * follow;
    this.camY += (py - this.camY) * follow;

    const ox = W * 0.42 - this.camX;
    const oy = H * 0.58 - this.camY * 0.6;
    const vis = (n: Node) => n.x + ox > -200 && n.x + ox < W + 200;
    const [r, g, bl] = this.palette.rgbAccent;
    const accent = this.palette.accent;

    // Track: dim ahead, lit behind the playhead.
    ctx.lineWidth = 2.5;
    ctx.lineJoin = "round";
    const path = (from: number, to: number, endAt?: [number, number]) => {
      ctx.beginPath();
      let started = false;
      for (let j = from; j <= to && j < nodes.length; j++) {
        if (j < 0 || (!vis(nodes[j]) && !(j + 1 < nodes.length && vis(nodes[j + 1])) && !(j > 0 && vis(nodes[j - 1]))))
          continue;
        const n = nodes[j];
        if (!started) {
          ctx.moveTo(n.x + ox, n.y + oy);
          started = true;
        } else ctx.lineTo(n.x + ox, n.y + oy);
      }
      if (endAt) ctx.lineTo(endAt[0] + ox, endAt[1] + oy);
      ctx.stroke();
    };
    ctx.strokeStyle = "rgba(255,255,255,0.22)";
    path(Math.max(0, i), nodes.length - 1);
    ctx.save();
    ctx.shadowColor = `rgba(${r},${g},${bl},0.9)`;
    ctx.shadowBlur = 14;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 3.5;
    if (i >= 0) path(0, i, [px, py]);
    ctx.restore();

    // Dots and words.
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    const fp = this.fontPx;
    nodes.forEach((n, j) => {
      const on = j === i && t < n.end + 250;
      const h = (this.heat[j] = approach(this.heat[j] ?? 0, on ? 1 : 0, on ? 16 : 4, jump ? 1e3 : dt));
      if (!vis(n)) return;
      const x = n.x + ox,
        y = n.y + oy;
      const past = j <= i;
      // Settles at 1.28× while sung, with a slight overshoot on the way up.
      const pop = 1 + 0.28 * h + 0.12 * Math.sin(Math.PI * Math.min(1, h * 1.15)) * (on ? 1 : 0);

      ctx.beginPath();
      ctx.arc(x, y, (past ? 4.5 : 4) + 2.5 * h, 0, Math.PI * 2);
      if (past) {
        ctx.fillStyle = h > 0.5 ? "#fff" : accent;
        ctx.fill();
      } else {
        ctx.fillStyle = "rgba(0,0,0,0.35)";
        ctx.fill();
        ctx.strokeStyle = "rgba(255,255,255,0.55)";
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
      if (h > 0.02) {
        const pulse = 0.5 + 0.5 * Math.sin(now / 220);
        ctx.beginPath();
        ctx.arc(x, y, 10 + 4 * h + pulse * 4, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(${r},${g},${bl},${((0.5 - pulse * 0.3) * h).toFixed(3)})`;
        ctx.lineWidth = 2;
        ctx.stroke();
      }

      ctx.save();
      ctx.translate(x, y - fp * 0.75);
      ctx.scale(pop, pop);
      ctx.font = `${h > 0.5 ? 800 : 600} ${fp}px "Inter Variable", "Segoe UI", sans-serif`;
      ctx.shadowColor = "rgba(0,0,0,0.55)";
      ctx.shadowBlur = 8;
      // Past words in the accent, the sung one blending to white, future ones dim.
      if (past) {
        ctx.fillStyle = `rgba(${Math.round(r + (255 - r) * h)},${Math.round(g + (255 - g) * h)},${Math.round(bl + (255 - bl) * h)},${(0.85 + 0.15 * h).toFixed(3)})`;
      } else ctx.fillStyle = "rgba(255,255,255,0.5)";
      ctx.fillText(n.text, 0, 0);
      ctx.restore();
    });

    // Playhead glow.
    ctx.save();
    const grd = ctx.createRadialGradient(px + ox, py + oy, 0, px + ox, py + oy, 26);
    grd.addColorStop(0, "rgba(255,255,255,0.95)");
    grd.addColorStop(0.3, `rgba(${r},${g},${bl},0.6)`);
    grd.addColorStop(1, `rgba(${r},${g},${bl},0)`);
    ctx.fillStyle = grd;
    ctx.beginPath();
    ctx.arc(px + ox, py + oy, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawIdle(W: number, H: number) {
    if (!this.track) return;
    const ctx = this.ctx;
    ctx.textAlign = "center";
    ctx.fillStyle = "rgba(255,255,255,0.9)";
    ctx.font = `800 ${Math.min(H * 0.09, 64)}px "Inter Variable", "Segoe UI", sans-serif`;
    ctx.fillText(this.track.title, W / 2, H / 2);
    ctx.fillStyle = "rgba(255,255,255,0.55)";
    ctx.font = `500 ${Math.min(H * 0.05, 30)}px "Inter Variable", "Segoe UI", sans-serif`;
    ctx.fillText(this.track.artist, W / 2, H / 2 + Math.min(H * 0.08, 52));
  }
}
