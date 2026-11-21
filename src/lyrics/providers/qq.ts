import { unzlibSync } from "fflate";
import { qrcDecryptBytes } from "../crypto/qqdes";
import type { Provider } from "../model";
import { BROWSER_UA, pickBest, toBase64, http } from "./util";

type Song = {
  songid: number;
  songname: string;
  albumname: string;
  interval: number;
  singer: { name: string }[];
};

/**
 * Tauri's HTTP client sends the app's own Origin (localhost) unless told
 * otherwise, and QQ answers that with an empty body.
 */
const QQ_HEADERS = { Origin: "https://y.qq.com", Referer: "https://y.qq.com/", "User-Agent": BROWSER_UA };

async function readJson(res: Response, what: string): Promise<unknown> {
  const text = await res.text();
  if (!text.trim()) throw new Error(`QQ ${what}: empty response (HTTP ${res.status})`);
  return JSON.parse(text);
}

/**
 * QQ Music: the public web search finds the song, then the app's lyric API
 * returns encrypted QRC with syllable timing. No account or session needed.
 */
export const qq: Provider = {
  name: "QQ Music",
  async find(q, signal) {
    const search = new URLSearchParams({ w: `${q.artist} ${q.title}`, format: "json", p: "1", n: "10", cr: "1" });
    const res = await http(`https://c.y.qq.com/soso/fcgi-bin/client_search_cp?${search}`, {
      signal,
      headers: QQ_HEADERS,
    });
    const s = (await readJson(res, "search")) as { data?: { song?: { list?: Song[] } } };
    const songs = s.data?.song?.list ?? [];
    const best = pickBest(
      q,
      songs.map((x) => ({
        // QQ adds "(Explicit)" and remix notes to names; matching strips nothing, so compare the base name too.
        title: x.songname.replace(/\s*\((explicit|clean)\)\s*$/i, ""),
        artist: x.singer.map((a) => a.name).join(", "),
        durationMs: x.interval * 1000,
        item: x,
      })),
    );
    if (!best) return null;

    const body = {
      comm: { ct: 11, cv: "1003006" },
      request: {
        method: "GetPlayLyricInfo",
        module: "music.musichallSong.PlayLyricInfo",
        param: {
          albumName: toBase64(best.albumname ?? ""),
          crypt: 1,
          ct: 19,
          cv: 2111,
          interval: best.interval,
          lrc_t: 0,
          qrc: 1,
          qrc_t: 0,
          roma: 0,
          roma_t: 0,
          singerName: toBase64(best.singer[0]?.name ?? ""),
          songID: best.songid,
          songName: toBase64(best.songname),
          trans: 0,
          trans_t: 0,
          type: 0,
        },
      },
    };
    const l = await http("https://u.y.qq.com/cgi-bin/musicu.fcg", {
      method: "POST",
      signal,
      headers: { ...QQ_HEADERS, "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const j = (await readJson(l, "lyric")) as { request?: { code: number; data?: { lyric?: string; qrc?: number } } };
    const hex = j.request?.data?.lyric;
    if (!hex) return null;
    const text = new TextDecoder().decode(unzlibSync(qrcDecryptBytes(hex)));
    // qrc=1 means QRC (word timing); otherwise the payload is plain LRC.
    return { source: "QQ Music", synced: text, format: j.request?.data?.qrc ? "qrc" : undefined };
  },
};
