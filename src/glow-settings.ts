export type GlowStyle = "pulse" | "orbit" | "spectrum" | "neon" | "aurora";
export type GlowSettings = { enabled: boolean; style: GlowStyle; intensity: number };

export const GLOW_STYLES: { id: GlowStyle; name: string; about: string }[] = [
  { id: "pulse", name: "Pulse", about: "The whole edge breathes with the bass" },
  { id: "orbit", name: "Orbit", about: "Two comets race round, throwing sparks" },
  { id: "spectrum", name: "Spectrum", about: "Frequency bars rise from every edge" },
  { id: "neon", name: "Neon", about: "A thin neon tube that flares on beats" },
  { id: "aurora", name: "Aurora", about: "Soft curtains of light shaped by the music" },
];

export function loadGlow(): GlowSettings {
  const d: GlowSettings = { enabled: false, style: "pulse", intensity: 0.8 };
  try {
    return { ...d, ...JSON.parse(localStorage.getItem("glow") ?? "{}") };
  } catch {
    return d;
  }
}
