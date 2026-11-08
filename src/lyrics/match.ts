import type { Query } from "./model";

/** Strips the decorations players and YouTube add, so searches match. */
export function cleanQuery(q: Query): Query {
  let title = q.title;
  let artist = q.artist
    .replace(/\s*-\s*Topic$/i, "")
    .replace(/VEVO$/i, "")
    .trim();

  // YouTube-style "Artist - Title" when the "artist" is just a channel name.
  const dash = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  const tight = (s: string) => norm(s).replace(/ /g, "");
  if (dash && (!artist || tight(dash[1]).includes(tight(artist)) || tight(artist).includes(tight(dash[1])))) {
    artist = dash[1];
    title = dash[2];
  }

  title = title
    .replace(
      /\s*[([]\s*(official|lyric|lyrics|audio|video|visualizer|music video|mv|hd|4k|explicit|clean)[^)\]]*[)\]]/gi,
      "",
    )
    .replace(/\s*[([]\s*(feat|ft|with)\.?\s[^)\]]*[)\]]/gi, "")
    .replace(/\s+-\s+(\d{4}\s+)?(remaster(ed)?|live|radio edit|single version|mono|stereo)\b.*$/i, "")
    .replace(/\s+(feat|ft)\.?\s.*$/i, "")
    .trim();

  // "Artist1, Artist2" / "Artist1 & Artist2": the first is enough to search.
  artist = artist.split(/\s*(?:,|&|\bfeat\.?|\bft\.?|\bx\b)\s*/i)[0]?.trim() || artist;

  return { ...q, title, artist };
}

export function norm(s: string): string {
  return s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Durations within 3 s, or one of them unknown. */
export function durationOk(wantMs: number, gotSec: number | undefined): boolean {
  if (!wantMs || !gotSec) return true;
  return Math.abs(wantMs / 1000 - gotSec) <= 3;
}
