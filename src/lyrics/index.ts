import { invoke } from "@tauri-apps/api/core";
import { cleanQuery } from "./match";
import type { Found, Lyrics, Provider, Query } from "./model";
import { parsePlain, parseSynced } from "./parse";
import { kugou } from "./providers/kugou";
import { lrclib } from "./providers/lrclib";
import { netease } from "./providers/netease";
import { qq } from "./providers/qq";

/** In priority order. All are asked at once. */
const PROVIDERS: Provider[] = [lrclib, netease, kugou, qq];

const TIMEOUT_MS = 8000;
const NOT_FOUND_TTL_MS = 24 * 3600 * 1000;
const CACHE_VERSION = 2;

type Cached = { v: number; at: number; lyrics: Lyrics | null };

export async function findLyrics(raw: Query, opts: { skipCache?: boolean } = {}): Promise<Lyrics | null> {
  // Local files win and are cheap to check, so they skip the cache.
  const local = await fromLocal(raw);
  if (local) return local;

  const q = cleanQuery(raw);
  const key = cacheKey(q);
  if (!opts.skipCache) {
    const hit = await readCache(key);
    if (hit) return hit.lyrics;
  }

  const { lyrics, errored } = await fromProviders(q);
  // Don't remember "not found" when a source was down, and a failed re-search keeps the old entry.
  if (lyrics || (!errored && !opts.skipCache)) {
    await invoke("cache_put", {
      key,
      value: JSON.stringify({ v: CACHE_VERSION, at: Date.now(), lyrics } satisfies Cached),
    }).catch(() => {});
  }
  return lyrics;
}

async function fromLocal(q: Query): Promise<Lyrics | null> {
  const hit = await invoke<[string, string] | null>("local_lyrics", { artist: q.artist, title: q.title }).catch(
    () => null,
  );
  return hit ? parseSynced(hit[1], q.durationMs, "Local file") : null;
}

async function fromProviders(q: Query): Promise<{ lyrics: Lyrics | null; errored: boolean }> {
  let errored = false;
  const ask = async (p: Provider) => {
    const f = await askOne(p, q);
    if (f === "error") errored = true;
    return f === "error" ? null : f;
  };
  const lyrics = await pick(q, ask);
  return { lyrics, errored };
}

async function pick(q: Query, ask: (p: Provider) => Promise<Found | null>): Promise<Lyrics | null> {
  const found = await Promise.all(PROVIDERS.map(ask));

  // Word timing beats line timing; otherwise the provider order decides.
  let best: Lyrics | null = null;
  for (const f of found) {
    const l = f?.synced
      ? safeParse(() =>
          parseSynced(f.synced!, q.durationMs, f.source, { format: f.format, title: q.title, artist: q.artist }),
        )
      : null;
    if (l && (!best || (l.syncLevel === "word" && best.syncLevel !== "word"))) best = l;
  }
  if (best) return best;

  if (found.some((f) => f?.instrumental)) {
    return { lines: [], syncLevel: "plain", source: found.find((f) => f?.instrumental)!.source, instrumental: true };
  }

  for (const f of found) {
    const l = f?.plain ? parsePlain(f.plain, q.durationMs, `${f.source} (plain)`) : null;
    if (l) return l;
  }
  return null;
}

async function askOne(p: Provider, q: Query): Promise<Found | null | "error"> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    return await p.find(q, ctl.signal);
  } catch (e) {
    console.warn(`[lyrics] ${p.name} failed`, e);
    return "error";
  } finally {
    clearTimeout(timer);
  }
}

function safeParse(fn: () => Lyrics | null): Lyrics | null {
  try {
    return fn();
  } catch (e) {
    console.warn("[lyrics] parse failed", e);
    return null;
  }
}

async function readCache(key: string): Promise<Cached | null> {
  const text = await invoke<string | null>("cache_get", { key }).catch(() => null);
  if (!text) return null;
  try {
    const c = JSON.parse(text) as Cached;
    if (c.v !== CACHE_VERSION) return null;
    if (!c.lyrics && Date.now() - c.at > NOT_FOUND_TTL_MS) return null;
    return c;
  } catch {
    return null;
  }
}

/** FNV-1a over artist|title|duration in seconds, as hex. */
function cacheKey(q: Query): string {
  const s = `${q.artist}|${q.title}|${Math.round(q.durationMs / 1000)}`.toLowerCase();
  let h1 = 0x811c9dc5,
    h2 = 0x01000193 ^ s.length;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193);
    h2 = Math.imul(h2 ^ c, 0x5bd1e995);
  }
  return (h1 >>> 0).toString(16).padStart(8, "0") + (h2 >>> 0).toString(16).padStart(8, "0");
}
