import { colourKey, type Scope } from "./artwork";
import { saveCfg } from "./config";

/** Small row-based forms for the Mini player and Notch & dock pages, built from a list of fields. */

type Opt = { v: string | number | null; label: string };
type Base<C> = { key: keyof C & string; label: string; hint?: string; icon?: string };
export type Field<C> =
  | (Base<C> & { type: "toggle" })
  | (Base<C> & { type: "range"; min: number; max: number; step: number; show: (v: number) => string })
  | (Base<C> & { type: "seg"; options: Opt[] })
  | (Base<C> & { type: "select"; options: Opt[] | (() => Promise<Opt[]>) })
  | (Base<C> & { type: "chips"; options: { id: string; label: string }[] })
  | { type: "button"; label: string; hint?: string; icon?: string; text: string; run: () => void };

const ICONS: Record<string, string> = {
  dot: '<circle cx="12" cy="12" r="3.2"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  size: '<path d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6"/>',
  round: '<path d="M4 20V10a6 6 0 0 1 6-6h10"/>',
  drop: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
  speed: '<path d="M4 18a8 8 0 1 1 16 0M12 18l4-6"/>',
  clock: '<circle cx="12" cy="13" r="8"/><path d="M12 9v4l2.5 2.5M9 2h6"/>',
  tabs: '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M9 5v5"/>',
  hand: '<path d="M8 12V6a1.5 1.5 0 0 1 3 0v5m0-1V4.5a1.5 1.5 0 0 1 3 0V11m0-3a1.5 1.5 0 0 1 3 0v6a6 6 0 0 1-6 6h-1a6 6 0 0 1-5-3l-2-3a1.5 1.5 0 0 1 2.5-1.5L8 14"/>',
  bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4zM10 20a2 2 0 0 0 4 0"/>',
  screen: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  text: '<path d="M5 6h14M12 6v13M9 19h6"/>',
  pin: '<path d="M12 17v5M8 3h8l-1 7 3 3H6l3-3z"/>',
};
const icon = (name = "dot") => `<i class="ico"><svg viewBox="0 0 24 24">${ICONS[name] ?? ICONS.dot}</svg></i>`;
const head = (f: { label: string; hint?: string; icon?: string }) =>
  `${icon(f.icon)}<span><b>${f.label}</b>${f.hint ? `<small>${f.hint}</small>` : ""}</span>`;

/** Slides the highlight under the selected button; only measurable while the page is showing. */
export function markSeg(seg: HTMLElement) {
  const on = seg.querySelector<HTMLElement>("button.sel");
  const pill = seg.querySelector<HTMLElement>(".seg-pill");
  if (!on || !pill || !on.offsetWidth) return;
  pill.style.width = `${on.offsetWidth}px`;
  pill.style.transform = `translateX(${on.offsetLeft}px)`;
}

type Bag = Record<string, unknown>;

/** Builds one card of rows. Every change is merged into `cfg`, saved under `key`, and other windows hear it. */
export function card<C extends object>(host: HTMLElement, key: string, cfg: C, fields: Field<C>[]) {
  const box = document.createElement("div");
  box.className = "card glass";
  const bag = cfg as Bag;
  const save = () => saveCfg(key, cfg);
  const set = (k: string, v: unknown) => {
    bag[k] = v;
    save();
  };
  for (const f of fields) {
    const row = document.createElement(f.type === "toggle" ? "label" : "div");
    row.className = "row";
    row.innerHTML = head(f);
    if (f.type === "toggle") {
      const input = Object.assign(document.createElement("input"), { type: "checkbox", className: "switch" });
      input.checked = Boolean(bag[f.key]);
      input.onchange = () => set(f.key, input.checked);
      row.append(input);
    } else if (f.type === "range") {
      const input = Object.assign(document.createElement("input"), {
        type: "range",
        min: String(f.min),
        max: String(f.max),
        step: String(f.step),
      });
      const out = document.createElement("output");
      out.className = "range-val";
      const paint = () => {
        const v = Number(input.value);
        out.textContent = f.show(v);
        input.style.setProperty("--fill", `${((v - f.min) / (f.max - f.min)) * 100}%`);
      };
      input.value = String(bag[f.key]);
      input.oninput = () => {
        paint();
        set(f.key, Number(input.value));
      };
      paint();
      row.append(input, out);
    } else if (f.type === "seg") {
      const seg = document.createElement("div");
      seg.className = "seg";
      seg.innerHTML = '<span class="seg-pill"></span>';
      const mark = () => {
        seg
          .querySelectorAll<HTMLButtonElement>("button")
          .forEach((b, i) => b.classList.toggle("sel", f.options[i].v === bag[f.key]));
        markSeg(seg);
      };
      f.options.forEach((o) => {
        const b = document.createElement("button");
        b.textContent = o.label;
        b.onclick = () => {
          set(f.key, o.v);
          mark();
        };
        seg.append(b);
      });
      seg.addEventListener("seg-mark", mark);
      mark();
      row.append(seg);
    } else if (f.type === "select") {
      const sel = document.createElement("select");
      sel.className = "select";
      const fill = (opts: Opt[]) => {
        sel.replaceChildren(
          ...opts.map((o) =>
            Object.assign(document.createElement("option"), { value: String(o.v), textContent: o.label }),
          ),
        );
        sel.value = String(bag[f.key]);
      };
      if (typeof f.options === "function") void f.options().then(fill);
      else fill(f.options);
      sel.onchange = () => {
        const n = Number(sel.value);
        set(f.key, sel.value === "null" ? null : Number.isNaN(n) ? sel.value : n);
      };
      row.append(sel);
    } else if (f.type === "chips") {
      const wrap = document.createElement("div");
      wrap.className = "chips";
      const map = bag[f.key] as Record<string, boolean>;
      for (const o of f.options) {
        const b = document.createElement("button");
        b.textContent = o.label;
        b.classList.toggle("sel", map[o.id]);
        b.onclick = () => {
          // Keep at least one, or there would be nothing left to show.
          if (map[o.id] && Object.values(map).filter(Boolean).length <= 1) return;
          map[o.id] = !map[o.id];
          b.classList.toggle("sel", map[o.id]);
          save();
        };
        wrap.append(b);
      }
      row.append(wrap);
    } else {
      const b = document.createElement("button");
      b.className = "btn";
      b.textContent = f.text;
      b.onclick = f.run;
      row.append(b);
    }
    box.append(row);
  }
  host.append(box);
  return box;
}

/** A "From cover / Fixed" choice with two colour wells, kept under its own storage key. */
export function colourCard(host: HTMLElement, scope: Scope, label: string, hint: string) {
  const key = colourKey(scope);
  const c = { mode: "cover", a: "#ff4fa3", b: "#8b5cf6", ...JSON.parse(localStorage.getItem(key) ?? "{}") };
  const box = document.createElement("div");
  box.className = "card glass";
  box.innerHTML = `
    <div class="row">${head({ label, hint, icon: "drop" })}
      <div class="seg"><span class="seg-pill"></span><button data-v="cover">From cover</button><button data-v="fixed">Fixed</button></div>
    </div>
    <div class="row fixed-row">${head({ label: "Your colours", hint: "Main colour, and a second for gradients." })}
      <div class="swatches"><input type="color" aria-label="Main colour" /><input type="color" aria-label="Second colour" /></div>
    </div>`;
  const seg = box.querySelector<HTMLElement>(".seg")!;
  const [a, b] = [...box.querySelectorAll<HTMLInputElement>("input")];
  a.value = c.a;
  b.value = c.b;
  const mark = () => {
    seg.querySelectorAll<HTMLElement>("button").forEach((x) => x.classList.toggle("sel", x.dataset.v === c.mode));
    box.querySelector(".fixed-row")!.classList.toggle("off", c.mode !== "fixed");
    markSeg(seg);
  };
  const save = () => {
    saveCfg(key, c);
    mark();
  };
  seg.querySelectorAll<HTMLButtonElement>("button").forEach((x) => {
    x.onclick = () => {
      c.mode = x.dataset.v!;
      save();
    };
  });
  a.oninput = () => ((c.a = a.value), save());
  b.oninput = () => ((c.b = b.value), save());
  seg.addEventListener("seg-mark", mark);
  mark();
  host.append(box);
}

/** Called when a page is shown: its segmented controls couldn't measure themselves while hidden. */
export function remarkSegs(page: HTMLElement) {
  page.querySelectorAll(".seg").forEach((s) => s.dispatchEvent(new Event("seg-mark")));
}
