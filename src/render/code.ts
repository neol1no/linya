import type { Palette } from "../artwork";
import type { Line, Lyrics } from "../lyrics/model";
import type { Renderer, TrackInfo } from "./types";
import { IdleCard, ticker } from "./words";

/** Older lines kept above the one being typed. */
const HISTORY = 4;

type Tok = { text: string; kind: "id" | "fn" | "punct"; word: number };

/**
 * Turns a lyric line into a line of code: words become identifiers chained
 * with dots, every third becomes a call, and the line ends with a semicolon.
 * Each token remembers which word it came from, so it can be typed in time.
 */
export function toCode(line: Line): { toks: Tok[]; words: { start: number; end: number }[] } {
  const words = line.words.filter((w) => w.text.trim());
  const names = words.map((w) => w.text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "") || "_");
  const toks: Tok[] = [];
  for (let i = 0; i < names.length; i++) {
    const pos = i % 3;
    if (i > 0 && pos !== 2) toks.push({ text: ".", kind: "punct", word: i });
    if (pos === 2) toks.push({ text: "(", kind: "punct", word: i });
    toks.push({ text: names[i], kind: pos === 1 && i + 1 < names.length ? "fn" : "id", word: i });
    if (pos === 2) toks.push({ text: ")", kind: "punct", word: i });
  }
  toks.push({ text: ";", kind: "punct", word: names.length - 1 });
  return { toks, words };
}

/**
 * Each lyric is typed out as a line of code under a blinking cursor, one
 * word's characters spread over the time it's sung. Earlier lines scroll up
 * and fade.
 */
export class CodeRenderer implements Renderer {
  private el: HTMLElement;
  private idle: IdleCard;
  private lyrics: Lyrics | null = null;
  private index = -2;
  private rows: HTMLElement[] = [];
  private cur: { toks: Tok[]; words: { start: number; end: number }[]; el: HTMLElement } | null = null;
  private track: TrackInfo | null = null;
  /** Rows slide up by the new row's height, easing back from this offset. */
  private offset = 0;
  private dt = ticker();

  constructor(root: HTMLElement) {
    this.el = document.createElement("div");
    this.el.className = "code-stage";
    root.append(this.el);
    this.idle = new IdleCard(root);
  }

  setLyrics(lyrics: Lyrics | null) {
    this.lyrics = lyrics?.lines.length ? lyrics : null;
    this.index = -2;
    this.el.replaceChildren();
    this.rows = [];
    this.cur = null;
    this.idle.set(this.track, !this.lyrics);
  }

  setTrack(track: TrackInfo | null) {
    this.track = track;
    this.idle.set(track, !this.lyrics);
  }

  setPalette(_: Palette) {}

  frame(t: number) {
    const dt = this.dt();
    this.offset *= Math.exp(-dt * 10);
    if (Math.abs(this.offset) < 0.3) this.offset = 0;
    this.el.style.transform = `translateY(${this.offset.toFixed(2)}px)`;
    const lines = this.lyrics?.lines;
    if (!lines) return;
    let i = -1;
    for (let k = 0; k < lines.length && lines[k].start <= t; k++) if (!lines[k].instrumental) i = k;
    if (i !== this.index) {
      this.index = i;
      if (i >= 0) this.newRow(lines[i]);
    }
    if (!this.cur) return;

    // Type each word's characters across its sung time. The untyped rest is
    // laid out invisibly, so a centred row keeps its final width and never shifts.
    const { toks, words, el } = this.cur;
    const parts: string[] = [];
    let ghost = "";
    let typing = true;
    for (const tok of toks) {
      const w = words[tok.word];
      const p = Math.min(1, Math.max(0, (t - w.start) / Math.max(1, w.end - w.start)));
      const isClose = tok.text === ";";
      const shown = !typing
        ? 0
        : isClose
          ? t >= w.end
            ? 1
            : 0
          : tok.kind === "punct"
            ? t >= w.start
              ? 1
              : 0
            : Math.ceil(p * tok.text.length);
      if (shown > 0) {
        const active = t >= w.start && t < w.end + 250 && tok.kind !== "punct";
        parts.push(`<span class="c-${tok.kind}${active ? " c-now" : ""}">${esc(tok.text.slice(0, shown))}</span>`);
      }
      if (shown < tok.text.length) {
        typing = false;
        ghost += tok.text.slice(shown);
      }
    }
    const html =
      parts.join("") +
      `<span class="cursor${typing ? " idle" : ""}"></span>` +
      (ghost ? `<span class="ghost">${esc(ghost)}</span>` : "");
    if (el.innerHTML !== html) el.innerHTML = html;
  }

  private newRow(line: Line) {
    // Keep its (now invisible) cursor so the centred row doesn't shift.
    this.cur?.el.querySelector(".cursor")?.classList.add("gone");
    const row = document.createElement("div");
    row.className = "code-row";
    const before = this.el.offsetHeight;
    this.el.append(row);
    // An empty row is one line tall; slide everything up by it rather than jumping.
    if (this.rows.length) this.offset += this.el.offsetHeight - before;
    this.rows.push(row);
    while (this.rows.length > HISTORY + 1) this.rows.shift()!.remove();
    this.rows.forEach((r, k) => (r.style.opacity = String(k === this.rows.length - 1 ? 1 : 0.16 + 0.12 * k)));
    this.cur = { ...toCode(line), el: row };
  }

  destroy() {
    this.el.remove();
    this.idle.destroy();
  }
}

const esc = (s: string) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]!);
