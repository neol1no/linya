import { cleanQuery } from "./match";
import type { Found, Lyrics, Provider, Query } from "./model";
import { parsePlain, parseSynced } from "./parse";
import { lrclib } from "./providers/lrclib";

/** In priority order. All are asked at once. */
const PROVIDERS: Provider[] = [lrclib];

const TIMEOUT_MS = 8000;

export async function findLyrics(raw: Query): Promise<Lyrics | null> {
  const q = cleanQuery(raw);
  const { lyrics } = await fromProviders(q);
  return lyrics;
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
