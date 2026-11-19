import { ecb } from "@noble/ciphers/aes.js";
import { md5 } from "@noble/hashes/legacy.js";
import { bytesToHex } from "@noble/hashes/utils.js";
import type { Provider } from "../model";
import { pickBest, http } from "./util";

/**
 * NetEase Cloud Music through its desktop "eapi": parameters are signed with
 * MD5 and AES-128-ECB encrypted, and so is the response. Without a login this
 * returns line-timed LRC; the word-timed YRC needs a guest login we don't do.
 */
const EAPI_KEY = new TextEncoder().encode("e82ckenh8dichen8");
const APPVER = "3.1.3.203419";
const UA = `Mozilla/5.0 (Windows NT 10.0; WOW64) AppleWebKit/537.36 (KHTML, like Gecko) Safari/537.36 Chrome/91.0.4472.164 NeteaseMusicDesktop/${APPVER}`;

async function eapi<T>(path: string, params: Record<string, unknown>, signal: AbortSignal): Promise<T> {
  const header = JSON.stringify({ os: "pc", appver: APPVER, requestId: 0 });
  const body = JSON.stringify({ ...params, e_r: true, header });
  const apiPath = path.replace("/eapi/", "/api/");
  const enc = new TextEncoder();
  const sign = bytesToHex(md5(enc.encode(`nobody${apiPath}use${body}md5forencrypt`)));
  const plain = enc.encode(`${apiPath}-36cd479b6b5-${body}-36cd479b6b5-${sign}`);
  const cipher = bytesToHex(ecb(EAPI_KEY).encrypt(plain)).toUpperCase();

  const res = await http(`https://interface.music.163.com${path}`, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: `os=pc; appver=${APPVER}`,
      "User-Agent": UA,
    },
    body: `params=${cipher}`,
  });
  if (!res.ok) throw new Error(`netease ${res.status}`);
  const raw = new Uint8Array(await res.arrayBuffer());
  let text: string;
  try {
    text = new TextDecoder().decode(ecb(EAPI_KEY).decrypt(raw));
  } catch {
    text = new TextDecoder().decode(raw); // some errors come back unencrypted
  }
  return JSON.parse(text) as T;
}

type SongData = { id: number; name: string; dt: number; ar: { name: string }[] };

export const netease: Provider = {
  name: "NetEase",
  async find(q, signal) {
    const s = await eapi<{ code: number; data?: { resources?: { baseInfo: { simpleSongData: SongData } }[] } }>(
      "/eapi/search/song/list/page",
      { keyword: `${q.artist} ${q.title}`, scene: "NORMAL", limit: "10", offset: "0", needCorrect: "true" },
      signal,
    );
    const songs = (s.data?.resources ?? []).map((r) => r.baseInfo.simpleSongData);
    const best = pickBest(
      q,
      songs.map((x) => ({ title: x.name, artist: x.ar.map((a) => a.name).join(", "), durationMs: x.dt, item: x })),
    );
    if (!best) return null;

    const l = await eapi<{ code: number; lrc?: { lyric?: string }; pureMusic?: boolean }>(
      "/eapi/song/lyric/v1",
      { id: best.id, lv: "-1", tv: "-1", rv: "-1", yv: "-1" },
      signal,
    );
    if (l.pureMusic) return { source: "NetEase", instrumental: true };
    const lrc = l.lrc?.lyric?.trim();
    if (!lrc) return null;
    // NetEase serves untimed text in the same field; only call it synced if it has timestamps.
    return /\[\d+:\d+/.test(lrc) ? { source: "NetEase", synced: lrc } : { source: "NetEase", plain: lrc };
  },
};
