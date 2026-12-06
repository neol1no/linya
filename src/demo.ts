import type { Line, Lyrics } from "./lyrics/model";
import { estimateWords } from "./lyrics/parse";

/** Original placeholder lines for the browser preview; not from any song. */
const TEXT = [
  "Paper lanterns drifting over the harbour",
  "Counting every window lit across the city",
  "I kept your number written on a matchbox",
  "",
  "Neon rivers running down to the station",
  "We were static on a midnight radio",
  "Hold the moment like it's made of glass",
];

const LINE_MS = 3400;
const START_MS = 1500;

const lines: Line[] = TEXT.map((text, i) => {
  const start = START_MS + i * LINE_MS;
  const line: Line = { start, end: start + LINE_MS, text, words: [], instrumental: text ? undefined : true };
  estimateWords(line);
  return line;
});

/** A soft magenta/violet gradient standing in for album art. */
const ART =
  "data:image/svg+xml;base64," +
  btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300">
  <defs><radialGradient id="g" cx="30%" cy="35%" r="80%">
    <stop offset="0" stop-color="#ff4fa3"/><stop offset="0.5" stop-color="#7b2ff7"/><stop offset="1" stop-color="#12062b"/>
  </radialGradient></defs>
  <rect width="300" height="300" fill="url(#g)"/>
  <circle cx="210" cy="200" r="70" fill="#ff9a3c" opacity="0.6"/>
</svg>`);

/** "Auld Lang Syne" (Burns, 1788): public domain, so the README animation can show real lyrics. `?song=auld`. */
const AULD = [
  "Should old acquaintance be forgot,",
  "and never brought to mind?",
  "Should old acquaintance be forgot,",
  "and auld lang syne?",
  "For auld lang syne, my dear,",
  "for auld lang syne,",
  "we'll take a cup of kindness yet,",
  "for auld lang syne.",
];
const AULD_ART =
  "data:image/svg+xml;base64," +
  btoa(`<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300">
  <defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#f6c453"/><stop offset="0.55" stop-color="#e0572f"/><stop offset="1" stop-color="#3a1233"/>
  </linearGradient></defs>
  <rect width="300" height="300" fill="url(#g)"/>
  <circle cx="90" cy="95" r="46" fill="#fff4d6" opacity="0.85"/>
</svg>`);

function song(text: string[], title: string, artist: string, art: string) {
  const ls: Line[] = text.map((t, i) => {
    const start = START_MS + i * LINE_MS;
    const line: Line = { start, end: start + LINE_MS, text: t, words: [] };
    estimateWords(line);
    return line;
  });
  return {
    title,
    artist,
    lyrics: { lines: ls, syncLevel: "line", source: "Demo" } satisfies Lyrics as Lyrics,
    duration: START_MS + text.length * LINE_MS + 1500,
    art,
  };
}

export const DEMO = {
  title: "Paper Lanterns",
  artist: "Demo Artist",
  lyrics: { lines, syncLevel: "line", source: "Demo" } satisfies Lyrics as Lyrics,
  duration: START_MS + TEXT.length * LINE_MS + 1500,
  art: ART,
};
export const DEMO_SONGS: Record<string, typeof DEMO> = {
  auld: song(AULD, "Auld Lang Syne", "Robert Burns", AULD_ART),
};
