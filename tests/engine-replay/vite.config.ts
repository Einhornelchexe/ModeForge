// Vite configuration for the cross-engine replay gate on isolated port 5197.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const root = fileURLToPath(new URL(".", import.meta.url));
const worktree = fileURLToPath(new URL("../..", import.meta.url));

export default defineConfig({
  root,
  logLevel: "warn",
  server: {
    host: "127.0.0.1",
    port: 5197,
    strictPort: true,
    fs: { allow: [worktree] },
  },
  resolve: {
    alias: {
      "node:fs": fileURLToPath(new URL("./fs-shim.ts", import.meta.url)),
    },
  },
});
