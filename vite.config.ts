import path from "path"
import tailwindcss from "@tailwindcss/vite"
import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

const api = `http://localhost:${process.env.API_PORT || 5300}`
export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: { alias: [
    { find: "@", replacement: path.resolve(import.meta.dirname, "./src") },
    // the on-device words (voice/whisper.worker.ts) use only the wasm backend: its webgpu bundle would ship a second 26 MB wasm nothing loads
    { find: /^onnxruntime-web\/webgpu$/, replacement: "onnxruntime-web/wasm" },
  ] },
  server: { proxy: { "/api": api, "/hooks": api, "/login": api, "/auth": api } },
})
