import { findLyrics } from "./lyrics";
import { onMedia } from "./media";

const root = document.getElementById("app")!;

onMedia(async (s, changed) => {
  if (!changed) return;
  root.textContent = s ? `${s.artist} - ${s.title}` : "";
  if (!s?.title) return;
  const found = await findLyrics({ title: s.title, artist: s.artist, album: s.album, durationMs: s.durationMs });
  console.log(found);
});
