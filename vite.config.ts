import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// Lets WebAssembly use several threads in the browser.
const headers = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };

export default defineConfig({
  base: "./",
  plugins: [react()],
  // One fixed address, because browsers keep songs per address.
  server: { headers, port: 5173, strictPort: true },
  preview: { headers, port: 5173, strictPort: true },
  worker: { format: "es" },
  build: { target: "chrome110", chunkSizeWarningLimit: 1500 },
  // Synthesising guitar sound is slow on a busy computer.
  test: { environment: "node", testTimeout: 60_000 },
});
