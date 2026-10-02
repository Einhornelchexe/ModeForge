// Pre-render real page text so search engines can index content without running JavaScript.
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import { pageForFile, prerenderHtml } from "./prerender.ts";

const page = (name: string) => fileURLToPath(new URL(`./${name}.html`, import.meta.url));

export default defineConfig({
  base: "./",
  plugins: [
    {
      name: "modeforge-prerender",
      transformIndexHtml: {
        order: "pre",
        handler(html, ctx) {
          const target = pageForFile(ctx.filename);
          return target ? prerenderHtml(html, target.page, target.lang) : html;
        },
      },
    },
  ],
  build: {
    outDir: "../../dist/web",
    emptyOutDir: true,
    rollupOptions: {
      input: {
        index: page("index"),
        workbench: page("workbench"),
        datenschutz: page("datenschutz"),
        guide: page("guide"),
        impressum: page("impressum"),
        "de/index": page("de/index"),
        "de/guide": page("de/guide"),
      },
    },
  },
});
