import { unzlibSync } from "fflate";
import type { Provider } from "../model";
import { fromBase64, pickBest, http } from "./util";

/** XOR key for KRC files (from LDDC / QQMusicDecoder-era tools). */
const KRC_KEY = [0x40, 0x47, 0x61, 0x77, 0x5e, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2d, 0xce, 0xd2, 0x6e, 0x69];

type Cand = { id: string; accesskey: string; song: string; singer: string; duration: number; score: number };

/**
 * Kugou's lyrics service searches by "Artist - Title" and duration, with no
 * account or device registration. Its KRC format has real word timing.
 */
export const kugou: Provider = {
  name: "Kugou",
  async find(q, signal) {
    const search = new URLSearchParams({
      ver: "1",
      man: "yes",
      client: "pc",
      keyword: `${q.artist} - ${q.title}`,
      duration: String(Math.round(q.durationMs)),
      hash: "",
    });
    const s = (await (await http(`https://lyrics.kugou.com/search?${search}`, { signal })).json()) as {
      candidates?: Cand[];
    };
    const cands = (s.candidates ?? []).map((c) => ({
      title: c.song,
      artist: c.singer,
      durationMs: c.duration,
      item: c,
    }));
    const best = pickBest(q, cands);
    if (!best) return null;

    const dl = new URLSearchParams({
      ver: "1",
      client: "pc",
      id: best.id,
      accesskey: best.accesskey,
      fmt: "krc",
      charset: "utf8",
    });
    const d = (await (await http(`https://lyrics.kugou.com/download?${dl}`, { signal })).json()) as {
      content?: string;
      contenttype?: number;
    };
    if (!d.content) return null;
    if (d.contenttype === 2) {
      const text = new TextDecoder().decode(fromBase64(d.content));
      return /\[\d+:\d+/.test(text) ? { source: "Kugou", synced: text } : { source: "Kugou", plain: text };
    }
    const krc = decryptKrc(fromBase64(d.content));
    return { source: "Kugou", synced: krcToQrc(krc), format: "qrc" };
  },
};

export function decryptKrc(raw: Uint8Array): string {
  const body = raw.subarray(4); // "krc1" magic
  const out = new Uint8Array(body.length);
  for (let i = 0; i < body.length; i++) out[i] = body[i] ^ KRC_KEY[i % KRC_KEY.length];
  return new TextDecoder().decode(unzlibSync(out));
}

/**
 * KRC puts each word's timing before it, relative to the line:
 *   [lineStart,lineDur]<offset,dur,0>word
 * QRC puts it after, in absolute time, which `@braccato/parsers` reads:
 *   [lineStart,lineDur]word(start,dur)
 */
export function krcToQrc(krc: string): string {
  return krc
    .split(/\r?\n/)
    .map((line) => {
      const m = line.match(/^\[(\d+),(\d+)\](.*)$/);
      if (!m) return /^\[[a-z]+:/i.test(line) ? line : "";
      const start = Number(m[1]);
      const words = [...m[3].matchAll(/<(\d+),(\d+),\d+>([^<]*)/g)];
      return `[${m[1]},${m[2]}]` + words.map((w) => `${w[3]}(${start + Number(w[1])},${w[2]})`).join("");
    })
    .filter(Boolean)
    .join("\n");
}
