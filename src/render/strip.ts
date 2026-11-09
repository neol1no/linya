import type { Palette } from "../artwork";
import type { Line, Lyrics } from "../lyrics/model";
import { clamp01, lineAt, type Renderer, type TrackInfo } from "./types";

/**
 * One centred line with a word-by-word fill, and the next line faded below it.
 * DOM spans with a gradient clipped to the text: crisp at any DPI and cheap to update.
 */
export class StripRenderer implements Renderer {
  private el: HTMLElement;
  private lyrics: Lyrics | null = null;
  private index = -2;
  private spans: { el: HTMLElement; start: number; end: number }[] = [];
  private cur: HTMLElement;
  private next: HTMLElement;

  constructor(root: HTMLElement) {
    this.el = document.createElement("div");
    this.el.className = "strip";
    this.el.innerHTML = `<div class="line cur"></div><div class="line next"></div>`;
    root.append(this.el);
    this.cur = this.el.querySelector(".cur")!;
    this.next = this.el.querySelector(".next")!;
  }

  setLyrics(lyrics: Lyrics | null) {
    this.lyrics = lyrics?.lines.length ? lyrics : null;
    this.index = -2;
    this.cur.replaceChildren();
    this.next.replaceChildren();
  }

  setTrack(_: TrackInfo | null) {} // the shared status line covers this style
  setPalette(_: Palette) {}

  destroy() {
    this.el.remove();
  }

  frame(t: number) {
    const lines = this.lyrics?.lines;
    if (!lines) return;

    const i = lineAt(lines, t);
    if (i !== this.index) {
      this.index = i;
      this.showLine(i < 0 ? null : lines[i], lines[i + 1] ?? null);
    }

    const fill = this.lyrics!.syncLevel !== "plain";
    for (const s of this.spans) {
      const p = fill ? clamp01((t - s.start) / Math.max(1, s.end - s.start)) : 1;
      s.el.style.setProperty("--p", String(p));
    }
    const line = i >= 0 ? lines[i] : null;
    this.cur.classList.toggle("done", !!line && !line.instrumental && fill && t > line.end + 1200);
  }

  private showLine(line: Line | null, nextLine: Line | null) {
    this.spans = [];
    const el = document.createElement("div");
    el.className = "text";
    if (line?.instrumental) {
      el.classList.add("instrumental");
      el.innerHTML = "<span></span><span></span><span></span>";
    } else if (line) {
      el.classList.toggle("long", line.text.length > 48);
      el.classList.toggle("estimated", this.lyrics!.syncLevel === "line");
      for (const w of line.words) {
        const span = document.createElement("span");
        span.className = "w";
        span.textContent = w.text;
        el.append(span);
        this.spans.push({ el: span, start: w.start, end: w.end });
      }
    }
    this.cur.replaceChildren(el);
    this.cur.classList.remove("enter");
    void this.cur.offsetWidth; // restart the enter animation
    this.cur.classList.add("enter");
    this.next.textContent = nextLine && !nextLine.instrumental ? nextLine.text : "";
  }
}
