import { onMedia } from "./media";

const root = document.getElementById("app")!;

onMedia((s) => {
  root.textContent = s ? `${s.artist} - ${s.title}` : "";
});
