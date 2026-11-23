import type { Palette } from "../artwork";
import type { Line, Lyrics } from "../lyrics/model";
import type { Renderer, TrackInfo } from "./types";
import { hash, IdleCard, seeded } from "./words";

/** Bubbles kept on screen (older ones are masked out at the top). */
const KEEP = 8;
/** The typing dots show this long before the next line arrives. */
const TYPING_MS = 900;

/** `text` is the whole line; `at[k]` is when its k-th character gets typed. */
type Bubble = { line: Line; el: HTMLElement; typed: Text; text: string; at: number[]; shown: number };

/** Fastest typing pace: one character every this many ms, slower if the word is long-held. */
const CHAR_MS = 45;

/** When each character of a line is typed: every word types out from its start, at most CHAR_MS a letter. */
export function typingTimes(line: Line): { text: string; at: number[] } {
  let text = "";
  const at: number[] = [];
  const words = line.words.filter((w) => w.text.trim());
  words.forEach((w, j) => {
    const chars = (j ? " " : "") + w.text.trim();
    const step = Math.min(CHAR_MS, Math.max(1, w.end - w.start) / chars.length);
    for (let c = 0; c < chars.length; c++) at.push(w.start + c * step);
    text += chars;
  });
  return { text, at };
}

/**
 * Who "sends" each line: the two sides take turns, sometimes sending two in a
 * row like real texting, and always swap after a long pause or a break.
 */
export function assignSides(lines: Line[]): boolean[] {
  const r = seeded(hash(lines.map((l) => l.text).join("|")));
  const out: boolean[] = [];
  let side = false;
  let run = 0;
  let runMax = 1;
  lines.forEach((l, i) => {
    const gap = i ? l.start - lines[i - 1].end : Infinity;
    if (i === 0) side = false;
    else if (gap > 3000 || run >= runMax) {
      side = !side;
      run = 0;
      runMax = r() < 0.3 ? 2 : 1;
    }
    run++;
    out.push(side);
  });
  return out;
}

/** The song as a chat thread, one bubble per line. */
export class MessagesRenderer implements Renderer {
  private el: HTMLElement;
  private thread: HTMLElement;
  private typing: HTMLElement;
  private idle: IdleCard;
  private lines: Line[] = [];
  private sides: boolean[] = [];
  private index = -2;
  private bubbles: Bubble[] = [];
  private track: TrackInfo | null = null;
  /** Extra downward offset of the thread, eased back to 0 after each new bubble. */
  private offset = 0;
  private last = performance.now();

  constructor(root: HTMLElement) {
    this.el = document.createElement("div");
    this.el.className = "msg-stage";
    const now = new Date();
    this.el.innerHTML = `<div class="msg-thread"><div class="msg-day">Today ${now.getHours()}:${String(now.getMinutes()).padStart(2, "0")}</div></div>`;
    this.thread = this.el.querySelector(".msg-thread")!;
    this.typing = document.createElement("div");
    this.typing.className = "msg typing";
    this.typing.innerHTML = "<i></i><i></i><i></i>";
    root.append(this.el);
    this.idle = new IdleCard(root);
  }

  setLyrics(lyrics: Lyrics | null) {
    this.lines = lyrics?.lines.filter((l) => !l.instrumental && l.text.trim()) ?? [];
    this.sides = assignSides(this.lines);
    this.index = -2;
    this.reset();
    this.idle.set(this.track, !this.lines.length);
  }

  setTrack(track: TrackInfo | null) {
    this.track = track;
    this.idle.set(track, !this.lines.length);
  }

  setPalette(_: Palette) {}

  private reset() {
    this.bubbles.forEach((b) => b.el.remove());
    this.bubbles = [];
    this.typing.remove();
    this.offset = 0;
  }

  /** Runs a DOM change at the bottom of the thread and slides the thread up by the height it added. */
  private grow(change: () => void) {
    const before = this.thread.offsetHeight;
    change();
    this.offset += this.thread.offsetHeight - before;
  }

  frame(t: number) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    const ls = this.lines;
    if (!ls.length) return;

    let i = -1;
    for (let k = 0; k < ls.length && ls[k].start <= t; k++) i = k;
    if (i !== this.index) {
      // Seeking backwards or far ahead: rebuild recent history in place, no animation.
      if (i < this.index || i > this.index + 1) {
        this.reset();
        for (let k = Math.max(0, i - KEEP + 1); k < i; k++) this.add(k, true);
        this.offset = 0;
        if (i >= 0) this.add(i, true, false);
        this.offset = 0;
      } else if (i >= 0) this.grow(() => this.add(i, false));
      this.trim();
      this.index = i;
    }

    // Type the line out as it's sung.
    const b = this.bubbles[this.bubbles.length - 1];
    if (b && b.line === ls[i]) {
      let n = b.shown;
      while (n < b.at.length && b.at[n] <= t) n++;
      while (n > 0 && b.at[n - 1] > t) n--;
      if (n !== b.shown) {
        // A new wrapped row adds height: slide the thread so the bubble grows smoothly upwards.
        this.grow(() => (b.typed.data = b.text.slice(0, n)));
        b.shown = n;
      }
      b.el.classList.toggle("typed", n >= b.at.length);
    }

    // Typing dots before the next line, on its side.
    const next = ls[i + 1];
    const showTyping = !!next && next.start - t < TYPING_MS && (!ls[i] || t > ls[i].end - 150);
    if (showTyping && !this.typing.isConnected) {
      this.typing.classList.toggle("out", this.sides[i + 1]);
      this.grow(() => this.thread.append(this.typing));
    } else if (!showTyping && this.typing.isConnected && (!next || next.start - t > TYPING_MS)) {
      this.grow(() => this.typing.remove());
    }

    // Ease the thread back into place: a soft spring, no overshoot.
    this.offset *= Math.exp(-dt * 9);
    if (Math.abs(this.offset) < 0.3) this.offset = 0;
    this.thread.style.transform = `translateY(${this.offset.toFixed(2)}px)`;
  }

  private add(k: number, done: boolean, animate = !done) {
    const line = this.lines[k];
    const out = this.sides[k];
    const el = document.createElement("div");
    el.className = `msg${out ? " out" : ""}${animate ? " new" : ""}${done ? " typed" : ""}`;
    const { text, at } = typingTimes(line);
    const typed = document.createTextNode(done ? text : "");
    const caret = document.createElement("i");
    caret.className = "caret";
    el.append(typed, caret);
    // Group consecutive bubbles from the same side.
    const prev = this.bubbles[this.bubbles.length - 1];
    if (prev && prev.el.classList.contains("out") === out) prev.el.classList.add("cont");
    // The bubble takes the typing dots' place.
    if (this.typing.isConnected) this.typing.replaceWith(el);
    else this.thread.append(el);
    this.bubbles.push({ line, el, typed, text, at, shown: done ? at.length : 0 });
  }

  /** Old bubbles leave from the top, where they're already masked out. Outside grow(): it doesn't move the bottom. */
  private trim() {
    while (this.bubbles.length > KEEP) this.bubbles.shift()!.el.remove();
  }

  destroy() {
    this.el.remove();
    this.idle.destroy();
  }
}
