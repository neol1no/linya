import type { Palette } from "../artwork";
import type { Lyrics } from "../lyrics/model";
import type { Renderer, TrackInfo } from "./types";
import { approach, easeOutBack, flatten, hash, IdleCard, seeded, wordAt, type FlatWord } from "./words";

/** How many sung words stay on the wall behind the newest one. */
const KEEP = 9;

/** Words stack up on a slowly turning 3D wall, older ones sinking back. */
export class WallRenderer implements Renderer {
  private el: HTMLElement;
  private wall: HTMLElement;
  private idle: IdleCard;
  private words: FlatWord[] = [];
  private xs: number[] = [];
  private spans = new Map<number, HTMLElement>();
  private scroll = 0;
  /** The newest word's index, eased, so older words sink back smoothly instead of a step at a time. */
  private depthAt = 0;
  private born = new Map<number, number>();
  private last = performance.now();
  private track: TrackInfo | null = null;

  constructor(root: HTMLElement) {
    this.el = document.createElement("div");
    this.el.className = "wall-stage";
    this.wall = document.createElement("div");
    this.wall.className = "wall";
    this.el.append(this.wall);
    root.append(this.el);
    this.idle = new IdleCard(root);
  }

  setLyrics(lyrics: Lyrics | null) {
    this.words = flatten(lyrics);
    // Sideways offsets: each line starts somewhere new, then its words zig-zag a little.
    let base = 0;
    this.xs = this.words.map((w, i) => {
      const r = seeded(hash(w.text) + i * 7919);
      if (w.first) base = (r() - 0.5) * 0.5;
      return base + (r() - 0.5) * 0.22 + (i % 2 ? 0.06 : -0.06);
    });
    this.spans.forEach((s) => s.remove());
    this.spans.clear();
    this.born.clear();
    this.idle.set(this.track, !this.words.length);
  }

  setTrack(track: TrackInfo | null) {
    this.track = track;
    this.idle.set(track, !this.words.length);
  }

  setPalette(_: Palette) {}

  frame(t: number) {
    if (!this.words.length) return;
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;

    const i = wordAt(this.words, t);
    this.depthAt = Math.abs(i - this.depthAt) > 3 ? i : approach(this.depthAt, i, 9, dt);
    const W = this.el.clientWidth,
      H = this.el.clientHeight;
    const size = Math.max(22, Math.min(H * 0.085, 86));
    const rowH = size * 1.08;

    // Keep the newest word a little below the middle; glide there.
    const target = Math.max(0, i) * rowH;
    this.scroll += (target - this.scroll) * (Math.abs(target - this.scroll) > H ? 1 : 1 - Math.exp(-dt * 7));

    // The whole wall drifts slowly in 3D.
    const s = now / 1000;
    this.wall.style.transform = `translateY(${H * 0.08}px) rotateY(${-16 + 7 * Math.sin(s / 6.5)}deg) rotateX(${7 + 3 * Math.sin(s / 8.3)}deg) rotateZ(${-2 + 1.5 * Math.sin(s / 11)}deg)`;

    const from = Math.max(0, i - KEEP),
      to = i;
    for (const [k, span] of this.spans) {
      if (k < from || k > to) {
        span.remove();
        this.spans.delete(k);
        this.born.delete(k);
      }
    }
    for (let k = from; k <= to; k++) {
      let span = this.spans.get(k);
      if (!span) {
        span = document.createElement("div");
        span.className = "ww";
        span.innerHTML = `<span></span>`;
        span.firstElementChild!.textContent = this.words[k].text;
        this.wall.append(span);
        this.spans.set(k, span);
        this.born.set(k, now);
      }
      const depth = Math.max(0, this.depthAt - k);
      // A new word lands: it comes in from in front of the wall and settles onto it.
      const land = Math.min(1, (now - (this.born.get(k) ?? 0)) / 450);
      const y = k * rowH - this.scroll;
      const x = this.xs[k] * W * 0.5;
      span.style.fontSize = `${size}px`;
      span.style.transform = `translate3d(${x}px, ${y + (1 - easeOutBack(land)) * rowH * 0.4}px, ${-depth * 70 + (1 - easeOutBack(land)) * 220}px)`;
      span.style.opacity = String(Math.max(0.06, 1 - depth * 0.14) * Math.min(1, land * 2.5));
      span.classList.toggle("hi", k === i && t < this.words[k].end + 400);
    }
  }

  destroy() {
    this.el.remove();
    this.idle.destroy();
  }
}
