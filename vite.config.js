import path from "path";
import { fileURLToPath } from "url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

console.log("[EmoSense] Local proxy active: /api -> http://localhost:5000");

// https://vite.dev/config/
export default defineConfig({
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  server: {
    host: true, // Listen on all local IPv4 and IPv6 addresses (0.0.0.0 and ::)
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:5000",
        changeOrigin: true,
        secure: false,
        ws: true,
        configure: (proxy) => {
          proxy.on("error", (err) => {
            if (err && err.code === "ECONNRESET") return;
            console.warn("[vite ws proxy]", err?.message || err);
          });
        },
      },
    },
  },
  plugins: [react()],
});