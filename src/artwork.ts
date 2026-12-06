import { invoke } from "@tauri-apps/api/core";

export type Palette = { accent: string; accent2: string; dark: string; rgbAccent: [number, number, number] };

export const DEFAULT_PALETTE: Palette = makePalette(330, 0.85, 275, 0.7);

/** Waits up to ~6 s for the watcher to read this track's album art. */
export async function artworkFor(trackId: string, isCurrent: () => boolean): Promise<string | null> {
  for (let i = 0; i < 16 && isCurrent(); i++) {
    const art = await invoke<[string, string] | null>("get_artwork").catch(() => null);
    if (art && art[0] === trackId) return art[1];
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}

/** Lyrics (and the edge light), the notch and the mini player each keep their own colour choice. */
export type Scope = "lyrics" | "notch" | "player";
const COLOUR_KEY: Record<Scope, string> = { lyrics: "colours", notch: "colours-notch", player: "colours-player" };
export const colourKey = (scope: Scope) => COLOUR_KEY[scope];

/** The user's own colours, if they chose fixed colours over the cover's (Settings). */
export function fixedPalette(scope: Scope = "lyrics"): Palette | null {
  try {
    const c = JSON.parse(localStorage.getItem(COLOUR_KEY[scope]) ?? "null");
    if (c?.mode !== "fixed") return null;
    const [h1, s1, l1] = rgbToHsl(...hexToRgb(c.a));
    const [h2, s2, l2] = rgbToHsl(...hexToRgb(c.b));
    const hsl = (h: number, s: number, l: number) =>
      `hsl(${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%)`;
    return {
      accent: hsl(h1, s1, l1),
      accent2: hsl(h2, s2, l2),
      dark: `hsl(${Math.round(h1)} 45% 9%)`,
      rgbAccent: hexToRgb(c.a),
    };
  } catch {
    return null;
  }
}

/** What to use without a cover: the fixed colours, else the default pink. */
export const fallbackPalette = (scope: Scope = "lyrics") => fixedPalette(scope) ?? DEFAULT_PALETTE;

const hexToRgb = (hex: string): [number, number, number] => {
  const n = parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
};

/**
 * Picks the most prominent hue on the cover and a second one at least 40° away.
 * Nearly grey covers only get a light tint.
 */
export async function paletteFrom(url: string, scope: Scope = "lyrics"): Promise<Palette> {
  const fixed = fixedPalette(scope);
  if (fixed) return fixed;
  const img = new Image();
  img.src = url;
  await img.decode();
  const N = 64;
  const c = document.createElement("canvas");
  c.width = c.height = N;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(img, 0, 0, N, N);
  const px = ctx.getImageData(0, 0, N, N).data;

  const B = 36; // 10° bins
  const bins = Array.from({ length: B }, () => ({ w: 0, s: 0, x: 0, y: 0 }));
  let colourful = 0;
  for (let i = 0; i < px.length; i += 4) {
    const [h, s, l] = rgbToHsl(px[i], px[i + 1], px[i + 2]);
    if (l < 0.1 || l > 0.95 || s < 0.12) continue;
    // Chroma, not saturation: pale or murky pixels count for less.
    const chroma = s * (1 - Math.abs(2 * l - 1));
    const w = chroma * chroma;
    colourful += w;
    const b = bins[Math.floor(h / (360 / B)) % B];
    b.w += w;
    b.s += s * w;
    b.x += Math.cos((h * Math.PI) / 180) * w;
    b.y += Math.sin((h * Math.PI) / 180) * w;
  }
  // How colourful the cover is overall, 0 (black and white) to 1. Below a few percent it's a
  // grey cover with a faint cast, and the palette stays grey-silver rather than inventing a colour.
  const amount = colourful / (N * N);
  if (amount < 0.004) return makePalette(220, 0, 220, 0); // black and white: silver
  // Each bin with half of each neighbour, so a hue on a bin edge isn't split in two.
  const smooth = bins.map((b, i) => b.w + 0.5 * (bins[(i + B - 1) % B].w + bins[(i + 1) % B].w));
  const pick = (skip: (hue: number) => boolean) => {
    let best = -1;
    for (let i = 0; i < B; i++) if (!skip(i * 10 + 5) && (best < 0 || smooth[i] > smooth[best])) best = i;
    if (best < 0 || !smooth[best]) return null;
    // Exact hue: the weighted circular mean of the bin and its neighbours.
    let x = 0,
      y = 0,
      w = 0,
      sw = 0;
    for (const k of [best - 1, best, best + 1]) {
      const b = bins[(k + B) % B];
      x += b.x;
      y += b.y;
      w += b.w;
      sw += b.s;
    }
    return { hue: ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360, s: w ? sw / w : 0.7, w: smooth[best] };
  };
  const first = pick(() => false)!;
  const second = pick((h) => hueDist(h, first.hue) < 40);
  const useSecond = second && second.w > first.w * 0.12;
  // A nearly grey cover keeps only a gentle tint; colourful covers get at least a clear colour.
  const tint = Math.min(1, (amount - 0.004) / 0.04);
  const sat = (s: number) => (tint < 1 ? Math.min(s, 0.15 + 0.45 * tint) : Math.max(0.45, s));
  const s1 = sat(first.s);
  return makePalette(first.hue, s1, useSecond ? second.hue : (first.hue + 40) % 360, useSecond ? sat(second.s) : s1);
}

function makePalette(h1: number, s1: number, h2: number, s2: number): Palette {
  const sat = (s: number) => Math.max(0, Math.min(1, s));
  // Greyer colours sit lighter, so a silver cover gives silver, not a dull mid-grey.
  const light = (s: number) => 0.62 + (1 - Math.min(1, s / 0.45)) * 0.16;
  const rgbAccent = hslToRgb(h1, sat(s1), light(s1));
  return {
    accent: `hsl(${Math.round(h1)} ${Math.round(sat(s1) * 100)}% ${Math.round(light(s1) * 100)}%)`,
    accent2: `hsl(${Math.round(h2)} ${Math.round(sat(s2) * 100)}% ${Math.round((light(s2) - (s2 < 0.2 ? 0.14 : 0.02)) * 100)}%)`,
    dark: `hsl(${Math.round(h1)} ${Math.round(sat(s1) * 45)}% 9%)`,
    rgbAccent,
  };
}

const hueDist = (a: number, b: number) => Math.min(Math.abs(a - b), 360 - Math.abs(a - b));

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  r /= 255;
  g /= 255;
  b /= 255;
  const max = Math.max(r, g, b),
    min = Math.min(r, g, b),
    l = (max + min) / 2;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const k = (n: number) => (n + h / 30) % 12;
  const a = s * Math.min(l, 1 - l);
  const f = (n: number) => l - a * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}
