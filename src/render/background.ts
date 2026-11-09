/**
 * Full-screen backdrop for stage mode: the album art, hugely blurred and slowly
 * drifting, under a wash of the palette colours. Crossfades between covers.
 */
export class Background {
  private el: HTMLElement;

  constructor(root: HTMLElement) {
    this.el = document.createElement("div");
    this.el.className = "bg";
    this.el.innerHTML = `<div class="bg-wash"></div><div class="bg-grain"></div>`;
    root.prepend(this.el);
  }

  setArtwork(url: string | null) {
    const layer = document.createElement("div");
    layer.className = "bg-art";
    if (url) layer.style.backgroundImage = `url("${url}")`;
    this.el.querySelector(".bg-wash")!.before(layer);
    requestAnimationFrame(() => layer.classList.add("in"));
    // Drop the older layers once the new one has faded in.
    const old = [...this.el.querySelectorAll(".bg-art")].filter((l) => l !== layer);
    setTimeout(() => old.forEach((l) => l.remove()), 1600);
  }
}
