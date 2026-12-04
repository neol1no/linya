import { defineConfig } from "vite";
// @ts-expect-error type error without @types/node package
import process from "node:process";

const host = process.env.TAURI_DEV_HOST;

export default defineConfig({
  clearScreen: false,
  // One page per window.
  build: {
    rollupOptions: {
      input: {
        main: "index.html",
        notch: "notch.html",
        glow: "glow.html",
        settings: "settings.html",
        player: "player.html",
        taskbar: "taskbar.html",
      },
    },
  },
  // Tauri expects a fixed port.
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host, port: 1421 } : undefined,
    watch: { ignored: ["**/src-tauri/**"] },
  },
});
