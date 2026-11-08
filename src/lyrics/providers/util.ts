import { fetch as tauriFetch } from "@tauri-apps/plugin-http";
import { norm } from "../match";
import type { Query } from "../model";

export type Candidate<T> = { title: string; artist: string; durationMs: number; item: T };

/**
 * The candidate that best matches the query: duration within 3 s (when both are
 * known), title matching after normalising, then closest duration. Null if none fit.
 */
export function pickBest<T>(q: Query, cands: Candidate<T>[]): T | null {
  const t = norm(q.title);
  const a = norm(q.artist);
  const scored = cands
    .map((c) => {
      const ct = norm(c.title);
      const ca = norm(c.artist);
      const dur = q.durationMs && c.durationMs ? Math.abs(q.durationMs - c.durationMs) : 0;
      const titleOk = ct === t || ct.startsWith(t) || t.startsWith(ct) || ct.includes(t);
      const artistOk = !a || ca.includes(a) || a.includes(ca.split(" ")[0] ?? "");
      return { c, dur, titleOk, artistOk, exact: ct === t };
    })
    .filter((s) => s.titleOk && s.artistOk && s.dur <= 3000);
  scored.sort((x, y) => Number(y.exact) - Number(x.exact) || x.dur - y.dur);
  return scored[0]?.c.item ?? null;
}

export const toBase64 = (s: string) => btoa(String.fromCharCode(...new TextEncoder().encode(s)));

export function fromBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";

/** Tauri's HTTP client in the app (no CORS, custom headers); plain fetch elsewhere, e.g. tests in Node. */
export const http = (input: string, init?: RequestInit): Promise<Response> =>
  "__TAURI_INTERNALS__" in globalThis ? tauriFetch(input, init) : fetch(input, init);
