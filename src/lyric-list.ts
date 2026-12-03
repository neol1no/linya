import type { Line } from "./lyrics/model";
import { lineAt } from "./render/types";

/**
 * Spotify-style scrolling lyrics: big lines, the sung one bright and gliding to the
 * upper third, each of its words filling in left to right as it's sung (styles in
 * lyric-list.css). Used by the mini player and the album style.
 */
export class LyricList {
  private lines: Line[] = [];
  private rows: HTMLElement[] = [];
  /** The current row's words, with their timing. */
  private words: { el: HTMLElement; start: number; end: number }[] = [];
  private current = -2;
  private scroll = 0;
  private inner: HTMLElement;

  /** `box` clips and scrolls; clicking a line calls `onSeek` with its start. */
  constructor(
    private box: HTMLElement,
    onSeek?: (ms: number) => void,
  ) {
    box.classList.add("ll");
    this.inner = document.createElement("div");
    this.inner.className = "ll-lines";
    box.replaceChildren(this.inner);
    this.inner.addEventListener("click", (e) => {
      const row = (e.target as Element).closest<HTMLElement>(".ll-ln");
      const k = row ? this.rows.indexOf(row) : -1;
      if (k >= 0) onSeek?.(this.lines[k].start);
    });
  }

  get empty() {
    return !this.lines.length;
  }

  set(lines: Line[]) {
    this.lines = lines.filter((l) => !l.instrumental && l.text.trim());
    this.rows = this.lines.map((l) => {
      const d = document.createElement("div");
      d.className = "ll-ln";
      d.textContent = l.text;
      return d;
    });
    this.inner.replaceChildren(...this.rows);
    this.current = -2;
    this.words = [];
  }

  frame(t: number, dt: number) {
    const i = lineAt(this.lines, t);
    if (i !== this.current) {
      const old = this.rows[this.current];
      if (old) old.textContent = this.lines[this.current].text; // back to plain text
      this.rows.forEach((r, k) => {
        r.classList.toggle("past", k < i);
        r.classList.toggle("on", k === i);
      });
      // The sung line gets a span per word so each can fill on its own.
      const row = this.rows[i];
      this.words = [];
      if (row) {
        row.replaceChildren(
          ...this.lines[i].words.map((w) => {
            const el = document.createElement("span");
            el.textContent = w.text;
            this.words.push({ el, start: w.start, end: w.end });
            return el;
          }),
        );
      }
      this.current = i;
    }
    for (const w of this.words) {
      // Never faster than 250 ms, so quick words still visibly fill.
      const p = Math.min(1, Math.max(0, (t - w.start) / Math.max(250, w.end - w.start)));
      // -8%..108%: the soft edge (±8%, lyric-list.css) starts fully before the word and ends fully past it.
      w.el.style.setProperty("--p", `${(p * 116 - 8).toFixed(1)}%`);
    }
    const row = this.rows[Math.max(0, i)];
    if (row) {
      const target = Math.max(0, row.offsetTop - this.box.clientHeight * 0.3);
      this.scroll += (target - this.scroll) * (1 - Math.exp(-dt * 7));
      this.inner.style.transform = `translateY(${-this.scroll.toFixed(1)}px)`;
    }
  }
}
