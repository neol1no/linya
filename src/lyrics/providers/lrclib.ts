import { durationOk, norm } from "../match";
import { http } from "./util";
import type { Found, Provider, Query } from "../model";

const API = "https://lrclib.net/api";
const HEADERS = { "User-Agent": "Linya/1.2.0" };

type Rec = {
  trackName: string;
  artistName: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
};

async function get<T>(path: string, params: Record<string, string>, signal: AbortSignal): Promise<T | null> {
  const url = `${API}${path}?${new URLSearchParams(params)}`;
  const res = await http(url, { headers: HEADERS, signal });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`lrclib ${res.status}`);
  return (await res.json()) as T;
}

function toFound(r: Rec): Found {
  return {
    source: "LRCLIB",
    synced: r.syncedLyrics || undefined,
    plain: r.plainLyrics || undefined,
    instrumental: r.instrumental || undefined,
  };
}

/** Synced beats plain, then the closest duration. */
function best(recs: Rec[], q: Query): Rec | null {
  const t = norm(q.title);
  const ok = recs.filter(
    (r) => durationOk(q.durationMs, r.duration) && (norm(r.trackName).includes(t) || t.includes(norm(r.trackName))),
  );
  ok.sort(
    (a, b) =>
      Number(!!b.syncedLyrics) - Number(!!a.syncedLyrics) ||
      Math.abs((a.duration ?? 0) * 1000 - q.durationMs) - Math.abs((b.duration ?? 0) * 1000 - q.durationMs),
  );
  return ok[0] ?? null;
}

export const lrclib: Provider = {
  name: "LRCLIB",
  async find(q, signal) {
    // 1. Exact lookup: fastest and most precise.
    const exact: Record<string, string> = { track_name: q.title, artist_name: q.artist };
    if (q.album) exact.album_name = q.album;
    if (q.durationMs) exact.duration = String(Math.round(q.durationMs / 1000));
    const hit = await get<Rec>("/get", exact, signal);
    if (hit && (hit.syncedLyrics || hit.plainLyrics || hit.instrumental)) return toFound(hit);

    // 2. Search by fields, then 3. free text (handles odd titles from browsers).
    const searches: Record<string, string>[] = [
      { track_name: q.title, artist_name: q.artist },
      { q: `${q.artist} ${q.title}` },
    ];
    for (const params of searches) {
      const recs = await get<Rec[]>("/search", params, signal);
      const r = recs && best(recs, q);
      if (r) return toFound(r);
    }
    return null;
  },
};
