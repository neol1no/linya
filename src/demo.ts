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

export const DEMO = {
  lyrics: { lines, syncLevel: "line", source: "Demo" } satisfies Lyrics as Lyrics,
  duration: START_MS + TEXT.length * LINE_MS + 1500,
  art: ART,
};
