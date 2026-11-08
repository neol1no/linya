import { detectParser, parseQRC } from "@braccato/parsers";
import type { Line, Lyrics, Word } from "./model";

export type ParseOpts = { format?: "qrc"; title?: string; artist?: string };

/** Parses any synced format and fills in word timing when the source only has lines. */
export function parseSynced(text: string, durationMs: number, source: string, opts: ParseOpts = {}): Lyrics | null {
  const raw =
    opts.format === "qrc"
      ? parseQRC(text, durationMs || 0, { title: opts.title ?? "", artist: opts.artist ?? "" })
      : detectParser(text).parse(text, durationMs || undefined);
  if (!raw.length) return null;
  let wordLevel = false;
  const lines: Line[] = raw.map((l) => {
    const start = l.startTimeMs;
    const end = start + (l.durationMs || 0);
    const parts = (l.parts ?? []).filter((p) => !p.isBackground && p.words.length > 0);
    if (parts.length > 1) wordLevel = true;
    const words: Word[] =
      parts.length > 1
        ? parts.map((p) => ({ text: p.words, start: p.startTimeMs, end: p.startTimeMs + p.durationMs }))
        : [];
    return { start, end, text: l.words, words, instrumental: l.isInstrumental || undefined };
  });

  if (!wordLevel) lines.forEach(estimateWords);
  // A timed line with no words is a stray blank; drop it unless it marks an instrumental.
  const kept = lines.filter((l) => l.instrumental || l.text.trim());
  if (!kept.some((l) => !l.instrumental)) return null;
  return { lines: kept, syncLevel: wordLevel ? "word" : "line", source };
}

/** Plain lyrics: no timing, so spread the lines evenly over the song. */
export function parsePlain(text: string, durationMs: number, source: string): Lyrics | null {
  const rows = text
    .split(/\r?\n/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (!rows.length) return null;
  const step = durationMs ? durationMs / rows.length : 3500;
  const lines = rows.map((t, i) => {
    const start = i * step;
    return { start, end: start + step, text: t, words: [{ text: t, start, end: start + step }] };
  });
  return { lines, syncLevel: "plain", source };
}

/**
 * Guesses word timing for line-timed lyrics: caps the sung part at about
 * 3.5 syllables a second and splits it by syllable count.
 */
export function estimateWords(line: Line): void {
  if (line.instrumental) return;
  const tokens = line.text.match(/\S+\s*/g) ?? [];
  if (!tokens.length) return;
  const weights = tokens.map((t) => syllables(t) + (/[,.;:!?…]\s*$/.test(t) ? 0.6 : 0));
  const total = weights.reduce((a, b) => a + b, 0);
  const span = line.end > line.start ? line.end - line.start : total * 300;
  const sung = Math.min(span * 0.95, Math.max(total * 285, 700));

  let t = line.start;
  line.words = tokens.map((text, i) => {
    const d = (weights[i] / total) * sung;
    const w = { text, start: t, end: t + d };
    t += d;
    return w;
  });
}

/** Rough syllable count: vowel groups for Latin text, one per character for CJK/kana/hangul. */
export function syllables(word: string): number {
  const cjk = word.match(/[぀-ヿ㐀-鿿가-힯]/g)?.length ?? 0;
  if (cjk) return cjk;
  const w = word.toLowerCase().replace(/[^a-zÀ-ɏ']/g, "");
  if (!w) return 0.5;
  const groups = w.match(/[aeiouyàáâãäåèéêëìíîïòóôõöùúûüý]+/g)?.length ?? 0;
  const silentE = /[^aeiouy]e$/.test(w) && groups > 1 ? 1 : 0;
  return Math.max(1, groups - silentE);
}
