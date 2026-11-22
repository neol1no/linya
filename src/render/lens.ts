import type { Palette } from "../artwork";
import type { Lyrics } from "../lyrics/model";
import type { Renderer, TrackInfo } from "./types";
import { approach, flatten, IdleCard, wordAt, type FlatWord } from "./words";

/** Words shown around the lens: two behind the current one, one ahead. */
const BEFORE = 3,
  AFTER = 1;

/** A vertical stack of words with a magnifier on the one being sung. */
export class LensRenderer implements Renderer {
  private el: HTMLElement;
  private idle: IdleCard;
  private words: FlatWord[] = [];
  private spans = new Map<number, HTMLElement>();
  /** Eased opacity per word, so words fade in and out instead of switching. */
  private ops = new Map<number, number>();
  private lens = 0;
  private last = performance.now();
  private track: TrackInfo | null = null;

  constructor(root: HTMLElement) {
    this.el = document.createElement("div");
    this.el.className = "lens-stage";
    root.append(this.el);
    this.idle = new IdleCard(root);
  }

  setLyrics(lyrics: Lyrics | null) {
    this.words = flatten(lyrics);
    this.spans.forEach((s) => s.remove());
    this.spans.clear();
    this.ops.clear();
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

    const i = Math.max(0, wordAt(this.words, t));
    // The lens rests on the sung word, so it holds still in the middle; it glides only when the next word starts.
    const target = i;
    const jump = Math.abs(target - this.lens) > 3;
    this.lens += (target - this.lens) * (jump ? 1 : 1 - Math.exp(-dt * 9));

    const H = this.el.clientHeight;
    const base = Math.max(18, Math.min(H * 0.07, 64));
    const from = Math.max(0, i - BEFORE),
      to = Math.min(this.words.length - 1, i + AFTER);

    for (const [k, span] of this.spans) {
      if (k < from || k > to) {
        span.remove();
        this.spans.delete(k);
        this.ops.delete(k);
      }
    }

    // Sizes from the lens bulge, then stack them centred on the lens.
    const sizes: number[] = [];
    for (let k = from; k <= to; k++) {
      const d = k - this.lens;
      sizes.push(base * (0.55 + 1.7 * Math.exp(-(d * d) / 0.9)));
    }
    const centre = this.lens - from;
    let y = 0;
    const ys: number[] = [];
    sizes.forEach((s) => {
      ys.push(y);
      y += s * 0.92;
    });
    // The lens sits between the middles of the two rows around it. Blending the middles (not adding to
    // one row's top) keeps it continuous as it crosses a row, where neighbouring sizes differ.
    const ci = Math.floor(centre),
      cf = centre - ci;
    const mid = (j: number) => (ys[j] ?? y) + (sizes[j] ?? 0) * 0.46;
    const lensY = mid(ci) + cf * (mid(Math.min(ci + 1, sizes.length - 1)) - mid(ci));

    for (let k = from; k <= to; k++) {
      const j = k - from;
      let span = this.spans.get(k);
      if (!span) {
        span = document.createElement("div");
        span.className = "lw";
        span.textContent = this.words[k].text.toLowerCase();
        this.el.append(span);
        this.spans.set(k, span);
      }
      const d = k - this.lens;
      const bulge = Math.exp(-(d * d) / 0.9);
      span.style.fontSize = `${sizes[j]}px`;
      span.style.transform = `translate(-50%, ${ys[j] - lensY}px) scale(${1 + 0.18 * bulge}, ${1 - 0.04 * bulge}) skewY(${(-d * 4 * bulge).toFixed(2)}deg)`;
      const future = k > i;
      const target = future ? 0.18 : Math.max(0.25, 0.45 + 0.55 * bulge);
      const op = approach(this.ops.get(k) ?? 0, target, 10, dt);
      this.ops.set(k, op);
      span.style.opacity = op.toFixed(3);
      span.classList.toggle("hi", k === i);
    }
  }

  destroy() {
    this.el.remove();
    this.idle.destroy();
  }
}
