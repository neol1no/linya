import { invoke } from "@tauri-apps/api/core";
import "../lyric-list.css";
import type { Palette } from "../artwork";
import { LyricList } from "../lyric-list";
import type { Lyrics } from "../lyrics/model";
import type { Media, Renderer, TrackInfo } from "./types";

const inApp = "__TAURI_INTERNALS__" in window && window.top === window;
/** Where the card sits on the full-screen stage, as fractions of the screen. Set by arranging. */
const KEY = "album-card";
const DEFAULT = { x: 0.28, y: 0.3, w: 0.44, h: 0.4 };
const MIN_W = 260,
  MIN_H = 96;

const fmt = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * A player card on the lyrics background: cover, title, scrolling lyrics with
 * per-word fill, progress and controls. On the full-screen stage you can move and
 * resize it (Settings → Arrange); in overlay mode it fills the overlay window,
 * which is arranged instead. Its controls work: the window lets clicks through
 * everywhere except over the card (overlay_hit).
 */
export class AlbumRenderer implements Renderer {
  private card: HTMLElement;
  private list: LyricList;
  private media: Media | null = null;
  private t = 0;
  private last = performance.now();
  private box = { ...DEFAULT };
  private ro: ResizeObserver;

  constructor(private root: HTMLElement) {
    try {
      this.box = { ...DEFAULT, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
    } catch {}
    this.card = document.createElement("div");
    this.card.className = "album-card";
    this.card.innerHTML = `
      <div class="ac-bg"><img class="ac-bg-art" alt="" /></div>
      <div class="ac-inner">
        <img class="ac-art" alt="" />
        <div class="ac-meta"><b class="ac-title"></b><span class="ac-artist"></span></div>
        <div class="ac-lyrics"></div>
        <div class="ac-progress"><span class="ac-el">0:00</span><div class="ac-track"><div class="ac-fill"></div></div><span class="ac-left"></span></div>
        <div class="ac-controls">
          <button data-act="prev" aria-label="Previous"><svg viewBox="0 0 24 24"><path d="M6 5h2v14H6zM20 5v14L9 12z" /></svg></button>
          <button data-act="toggle" class="ac-play" aria-label="Play or pause">
            <svg class="i-play" viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>
            <svg class="i-pause" viewBox="0 0 24 24"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z" /></svg>
          </button>
          <button data-act="next" aria-label="Next"><svg viewBox="0 0 24 24"><path d="M16 5h2v14h-2zM4 5v14l11-7z" /></svg></button>
        </div>
      </div>
      <div class="ac-grip" aria-hidden="true"></div>`;
    root.append(this.card);
    const control = (action: string, positionMs?: number) =>
      inApp && invoke("media_control", { action, positionMs }).catch(console.error);
    this.list = new LyricList(this.$(".ac-lyrics"), (ms) => control("seek", ms));
    for (const b of this.card.querySelectorAll<HTMLButtonElement>("button[data-act]"))
      b.onclick = () => control(b.dataset.act!);
    this.$(".ac-track").addEventListener("click", (e) => {
      const d = this.media?.durationMs;
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      if (d) control("seek", ((e.clientX - r.left) / r.width) * d);
    });
    this.place();
    // Tell the window where the card is, so clicks land on it and pass through everywhere else.
    this.ro = new ResizeObserver(() => this.reportHit());
    this.ro.observe(this.card);
    this.ro.observe(root);
    this.dragging();
  }

  private $<T extends HTMLElement = HTMLElement>(sel: string) {
    return this.card.querySelector<T>(sel)!;
  }

  private get stage() {
    return this.root.dataset.mode !== "overlay";
  }

  /** Stage: where you put it. Overlay: the whole window (the window is what gets arranged). */
  private place() {
    const s = this.card.style;
    if (!this.stage) {
      s.left = s.top = "12px";
      s.width = "calc(100% - 24px)";
      s.height = "calc(100% - 24px)";
    } else {
      s.left = `${this.box.x * 100}%`;
      s.top = `${this.box.y * 100}%`;
      s.width = `${this.box.w * 100}%`;
      s.height = `${this.box.h * 100}%`;
    }
  }

  private reportHit() {
    this.place();
    if (!inApp) return;
    const r = this.card.getBoundingClientRect();
    invoke("overlay_hit", { rect: [r.left, r.top, r.width, r.height] }).catch(console.error);
  }

  /** While arranging on the stage: drag the card to move it, its corner to resize. */
  private dragging() {
    this.card.addEventListener("pointerdown", (e) => {
      if (!this.root.classList.contains("arranging") || !this.stage) return;
      const resize = (e.target as Element).closest(".ac-grip");
      const W = this.root.clientWidth,
        H = this.root.clientHeight;
      const start = { ...this.box },
        x0 = e.clientX,
        y0 = e.clientY;
      this.card.setPointerCapture(e.pointerId);
      e.preventDefault();
      const move = (ev: PointerEvent) => {
        const dx = (ev.clientX - x0) / W,
          dy = (ev.clientY - y0) / H;
        if (resize) {
          this.box.w = Math.min(1 - start.x, Math.max(MIN_W / W, start.w + dx));
          this.box.h = Math.min(1 - start.y, Math.max(MIN_H / H, start.h + dy));
        } else {
          this.box.x = Math.min(1 - start.w, Math.max(0, start.x + dx));
          this.box.y = Math.min(1 - start.h, Math.max(0, start.y + dy));
        }
        this.place();
      };
      const up = () => {
        this.card.removeEventListener("pointermove", move);
        localStorage.setItem(KEY, JSON.stringify(this.box));
        this.reportHit();
      };
      this.card.addEventListener("pointermove", move);
      this.card.addEventListener("pointerup", up, { once: true });
    });
  }

  setLyrics(lyrics: Lyrics | null) {
    this.list.set(lyrics?.lines ?? []);
    this.card.classList.toggle("no-lyrics", this.list.empty);
  }
  setTrack(track: TrackInfo | null) {
    this.$(".ac-title").textContent = track?.title ?? "";
    this.$(".ac-artist").textContent = track?.artist ?? "";
  }
  setArt(url: string | null) {
    for (const img of [this.$<HTMLImageElement>(".ac-art"), this.$<HTMLImageElement>(".ac-bg-art")])
      url ? (img.src = url) : img.removeAttribute("src");
  }
  setMedia(m: Media | null) {
    this.media = m;
    this.card.classList.toggle("playing", !!m?.playing);
  }
  setPalette(p: Palette) {
    this.card.style.setProperty("--accent", p.accent);
  }

  frame(t: number) {
    const now = performance.now();
    const dt = Math.min(0.1, (now - this.last) / 1000);
    this.last = now;
    this.t = t;
    const d = this.media?.durationMs ?? 0;
    this.$(".ac-fill").style.width = d ? `${Math.min(100, (t / d) * 100)}%` : "0";
    this.$(".ac-el").textContent = fmt(t);
    this.$(".ac-left").textContent = d ? `−${fmt(d - this.t)}` : "";
    this.list.frame(t, dt);
  }

  destroy() {
    this.ro.disconnect();
    this.card.remove();
    if (inApp) invoke("overlay_hit", { rect: null }).catch(console.error);
  }
}
