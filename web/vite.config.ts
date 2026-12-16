import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const dir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: { chunkSizeWarningLimit: 800 },
  resolve: { alias: { "@": path.resolve(dir, "src") } },
  server: {
    // In development the API runs on :4000; proxying keeps requests same-origin.
    proxy: { "/api": "http://localhost:4000" },
  },
});
