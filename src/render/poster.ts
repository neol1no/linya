import type { Palette } from "../artwork";
import type { Line, Lyrics } from "../lyrics/model";
import { lineAt, type Renderer, type TrackInfo } from "./types";

/** Short words set small in italic serif between the big ones, like a poster. */
const SMALL = new Set(
  (
    "a an the and or but nor of to in into on onto at by for from with without as is are was were be been " +
    "am im i'm its it's my your our their his her me you we they he she it i oh ooh ah yeah so if then " +
    "than that this these those just all up out off down over no not do don't can't won't like when what"
  ).split(" "),
);

type Token = { el: HTMLElement; start: number; end: number; small: boolean };

/** Each line is set as a 2-4 row poster; one word per line gets a colour block. */
export class PosterRenderer implements Renderer {
  private root: HTMLElement;
  private stage: HTMLElement;
  private lyrics: Lyrics | null = null;
  private index = -2;
  private block: HTMLElement | null = null;
  private tokens: Token[] = [];
  private resizeObs: ResizeObserver;

  constructor(root: HTMLElement) {
    this.root = root;
    this.stage = document.createElement("div");
    this.stage.className = "poster";
    root.append(this.stage);
    this.resizeObs = new ResizeObserver(() => this.block && this.fit(this.block));
    this.resizeObs.observe(this.stage);
  }

  setLyrics(lyrics: Lyrics | null) {
    this.lyrics = lyrics?.lines.length ? lyrics : null;
    this.index = -2;
    if (this.lyrics) this.swap(null);
  }

  setTrack(track: TrackInfo | null) {
    if (this.lyrics) return;
    if (!track) return this.swap(null);
    // Idle poster: the title big, the artist in italic underneath.
    const block = document.createElement("div");
    block.className = "pblock idle";
    block.append(row([word(track.title, false, true)]));
    if (track.artist) block.append(row([word(track.artist, true, false)]));
    this.tokens = [];
    this.swap(block);
  }

  setPalette(_: Palette) {} // colours come from CSS variables

  frame(t: number) {
    const lines = this.lyrics?.lines;
    if (!lines) return;
    const i = lineAt(lines, t);
    if (i !== this.index) {
      this.index = i;
      this.swap(i >= 0 ? this.build(lines[i]) : null);
    }
    const plain = this.lyrics!.syncLevel === "plain";
    for (const tok of this.tokens) {
      const state = plain || t >= tok.end ? "past" : t >= tok.start ? "active" : "future";
      if (tok.el.dataset.state !== state) tok.el.dataset.state = state;
    }
  }

  destroy() {
    this.resizeObs.disconnect();
    this.stage.remove();
  }

  private build(line: Line): HTMLElement {
    const block = document.createElement("div");
    block.className = "pblock";
    this.tokens = [];

    if (line.instrumental) {
      block.classList.add("instrumental");
      block.innerHTML = `<div class="prow"><span class="pnote">♪</span></div>`;
      return block;
    }

    const words = line.words.filter((w) => w.text.trim());
    const isSmall = words.map((w) => SMALL.has(bare(w.text)) && words.length > 1);
    // The longest big word gets the colour block.
    let hi = -1;
    words.forEach((w, i) => {
      if (!isSmall[i] && (hi < 0 || bare(w.text).length > bare(words[hi].text).length)) hi = i;
    });

    const els = words.map((w, i) => {
      const el = word(w.text.trim(), isSmall[i], i === hi);
      this.tokens.push({ el, start: w.start, end: w.end, small: isSmall[i] });
      return el;
    });
    for (const r of splitRows(words.map((w, i) => ({ len: bare(w.text).length, small: isSmall[i] })))) {
      block.append(row(r.map((i) => els[i])));
    }
    return block;
  }

  /** Old block flies out, new one comes in. */
  private swap(next: HTMLElement | null) {
    const old = this.block;
    if (old) {
      old.classList.add("exit");
      setTimeout(() => old.remove(), 420);
    }
    this.block = next;
    if (next) {
      this.stage.append(next);
      this.fit(next);
    }
    this.root.classList.toggle("has-lyrics", !!this.lyrics);
  }

  /** Sizes each row to fill the width, then shrinks everything to fit the height. */
  private fit(block: HTMLElement) {
    const W = this.stage.clientWidth;
    const H = this.stage.clientHeight;
    if (!W || !H) return;
    const rows = [...block.querySelectorAll<HTMLElement>(".prow")];
    const maxPx = H / Math.max(2, rows.length) / 0.95;
    for (const r of rows) {
      r.style.fontSize = "100px";
      const w = r.scrollWidth || 1;
      r.style.fontSize = `${Math.min(maxPx, (100 * W) / w)}px`;
    }
    const total = block.scrollHeight;
    if (total > H) {
      const k = H / total;
      for (const r of rows) r.style.fontSize = `${parseFloat(r.style.fontSize) * k}px`;
    }
  }
}

function word(text: string, small: boolean, highlight: boolean): HTMLElement {
  const el = document.createElement("span");
  el.className = `pw ${small ? "small" : "big"}${highlight ? " hi" : ""}`;
  el.textContent = small ? text.toLowerCase() : text.toUpperCase();
  el.dataset.state = "future";
  return el;
}

function row(children: HTMLElement[]): HTMLElement {
  const r = document.createElement("div");
  r.className = "prow";
  r.append(...children);
  return r;
}

const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");

/**
 * Greedy rows by character count. Small words count for little and lean onto the
 * row after them ("from NOWHERE"), so big words carry each row.
 */
function splitRows(words: { len: number; small: boolean }[]): number[][] {
  const weight = (w: { len: number; small: boolean }) => (w.small ? w.len * 0.45 : w.len);
  const total = words.reduce((a, w) => a + weight(w), 0);
  const target = total <= 9 ? total : total <= 18 ? total / 2 : total <= 32 ? total / 3 : total / 4;
  const rows: number[][] = [];
  let cur: number[] = [];
  let len = 0;
  words.forEach((w, i) => {
    const bigInRow = cur.some((j) => !words[j].small);
    if (cur.length && bigInRow && len + weight(w) > target * 1.15 && !w.small) {
      // Carry trailing small words over to the new row.
      const carry: number[] = [];
      while (cur.length > 1 && words[cur[cur.length - 1]].small) carry.unshift(cur.pop()!);
      rows.push(cur);
      cur = carry;
      len = carry.reduce((a, j) => a + weight(words[j]), 0);
    }
    cur.push(i);
    len += weight(w);
  });
  if (cur.length) rows.push(cur);
  return rows;
}
