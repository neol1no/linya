import type { Lyrics } from "../lyrics/model";

/** Every sung word of the song in order, with the line it belongs to. */
export type FlatWord = { text: string; start: number; end: number; line: number; first: boolean; last: boolean };

export function flatten(lyrics: Lyrics | null): FlatWord[] {
  const out: FlatWord[] = [];
  lyrics?.lines.forEach((l, li) => {
    if (l.instrumental) return;
    const ws = l.words.filter((w) => w.text.trim());
    ws.forEach((w, j) =>
      out.push({
        text: w.text.trim(),
        start: w.start,
        end: w.end,
        line: li,
        first: j === 0,
        last: j === ws.length - 1,
      }),
    );
  });
  return out;
}

/** Index of the last word that has started, or -1. */
export function wordAt(words: { start: number }[], t: number): number {
  let lo = 0,
    hi = words.length - 1,
    ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].start <= t) {
      ans = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return ans;
}

/** Deterministic pseudo-random numbers, so a line always gets the same layout. */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

export const easeOut = (x: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, x)), 3);
export const easeInOut = (x: number) => {
  x = Math.min(1, Math.max(0, x));
  return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2;
};
/** Overshoots a little, then settles: for things arriving. */
export const easeOutBack = (x: number) => {
  x = Math.min(1, Math.max(0, x));
  const c = 1.6;
  return 1 + (c + 1) * Math.pow(x - 1, 3) + c * Math.pow(x - 1, 2);
};
/**
 * Frame-rate independent smoothing: moves `cur` towards `target`, covering
 * ~63% of the gap every 1/rate seconds. Use it for anything that would
 * otherwise switch state in a single frame.
 */
export const approach = (cur: number, target: number, rate: number, dt: number) =>
  cur + (target - cur) * (1 - Math.exp(-rate * dt));

/** Seconds since the previous call, capped so a stalled tab doesn't fling things. */
export function ticker() {
  let last = performance.now();
  return () => {
    const now = performance.now();
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    return dt;
  };
}

/**
 * A full-size canvas that keeps its backing store matched to the element size
 * and device pixel ratio. `begin()` returns a context in CSS pixels, cleared.
 */
export class Canvas {
  readonly el: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  w = 0;
  h = 0;

  constructor(root: HTMLElement, className: string) {
    this.el = document.createElement("canvas");
    this.el.className = `scene ${className}`;
    root.append(this.el);
    this.ctx = this.el.getContext("2d")!;
  }

  begin(): CanvasRenderingContext2D {
    const dpr = window.devicePixelRatio || 1;
    this.w = this.el.clientWidth;
    this.h = this.el.clientHeight;
    const bw = Math.round(this.w * dpr),
      bh = Math.round(this.h * dpr);
    if (this.el.width !== bw || this.el.height !== bh) {
      this.el.width = bw;
      this.el.height = bh;
    }
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.ctx.clearRect(0, 0, this.w, this.h);
    return this.ctx;
  }

  destroy() {
    this.el.remove();
  }
}

/** Title and artist, shown by the newer styles while there are no lyrics. */
export class IdleCard {
  private el: HTMLElement;
  constructor(root: HTMLElement) {
    this.el = document.createElement("div");
    this.el.className = "idle-card";
    root.append(this.el);
  }
  set(track: { title: string; artist: string } | null, visible: boolean) {
    this.el.innerHTML = track ? `<div class="idle-title"></div><div class="idle-artist"></div>` : "";
    if (track) {
      this.el.querySelector(".idle-title")!.textContent = track.title;
      this.el.querySelector(".idle-artist")!.textContent = track.artist;
    }
    this.el.classList.toggle("show", visible && !!track);
  }
  destroy() {
    this.el.remove();
  }
}
