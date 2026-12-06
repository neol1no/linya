import { detectParser, parseQRC } from "@braccato/parsers";
import type { Line, Lyrics, Word } from "./model";

export type ParseOpts = { format?: "qrc"; title?: string; artist?: string };

/**
 * Credit lines that Chinese services put at the top of synced lyrics
 * ("作词 : …", "Producer: …") and lines that only repeat the title and artist.
 */
const CREDIT =
  /^\s*(作词|作曲|编曲|词|曲|制作人|制作|监制|混音|母带|和声|吉他|贝斯|鼓|录音|出品|发行|OP|SP|lyrics? by|written by|composed by|composer|lyricist|producers?|produced by|arranged by|arranger|mixed by|mixing|mastered by|mastering|engineer|vocals? by|recorded by)\s*[:：]/i;

function isHeader(text: string, o: ParseOpts): boolean {
  const t = text.trim();
  if (CREDIT.test(t)) return true;
  if (!o.title) return false;
  const n = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
  const tn = n(t);
  const title = n(o.title);
  const artist = n(o.artist ?? "");
  // "Title - Artist", "Artist、Other - Title (feat. X)" and the like.
  return tn === title || (tn.includes(title) && !!artist && tn.includes(artist));
}

/** Failed decryption and wrong charsets leave replacement or control characters behind. */
function garbled(text: string): boolean {
  return /[\uFFFD\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(text);
}

/** Parses any synced format and fills in word timing when the source only has lines. */
export function parseSynced(text: string, durationMs: number, source: string, opts: ParseOpts = {}): Lyrics | null {
  if (garbled(text)) return null;
  const raw =
    opts.format === "qrc"
      ? parseQRC(text, durationMs || 0, { title: opts.title ?? "", artist: opts.artist ?? "" })
      : detectParser(text).parse(text, durationMs || undefined);
  if (!raw.length) return null;
  // Headers sit in the first few lines only; a chorus that repeats the title later is kept.
  let i = 0;
  while (i < Math.min(raw.length, 8) && (raw[i].isInstrumental || isHeader(raw[i].words, opts))) i++;
  if (i > 0) raw.splice(0, i, ...raw.slice(0, i).filter((l) => l.isInstrumental));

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
  if (garbled(text)) return null;
  const rows = text
    .split(/\r?\n/)
    // Timestamps and [ar:…] tags aren't lyrics, in case a source sends LRC as plain text.
    .map((s) => s.replace(/\[\d+:\d+(?:[.:]\d+)?\]|^\[[a-z]+:[^\]]*\]/gi, "").trim())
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
