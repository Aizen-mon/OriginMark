import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import basicSsl from "@vitejs/plugin-basic-ssl";
import { defineConfig } from "vite";

const dir = path.dirname(fileURLToPath(import.meta.url));

// `npm run dev:https` serves over https with a self-signed certificate so phones on
// your network can use the camera scanner (browsers only allow the camera on https).
export default defineConfig(({ mode }) => ({
  plugins: [react(), tailwindcss(), ...(mode === "https" ? [basicSsl()] : [])],
  build: { chunkSizeWarningLimit: 800 },
  resolve: { alias: { "@": path.resolve(dir, "src") } },
  server: {
    // In development the API runs on :4000; proxying keeps requests same-origin.
    proxy: { "/api": "http://localhost:4000" },
  },
}));
