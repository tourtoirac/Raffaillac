import { resolve } from "node:path";
import { defineConfig } from "vite";

// Public path the build is served from: "/" by default, "/obg/" behind a
// reverse proxy that publishes the application under a sub-path.
const base = process.env.OBG_BASE ?? "/";

export default defineConfig({
  root: ".",
  base,
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: true,
    rolldownOptions: {
      input: {
        index: resolve(import.meta.dirname, "index.html"),
        game: resolve(import.meta.dirname, "game.html"),
        parties: resolve(import.meta.dirname, "parties.html"),
      },
    },
  },
  server: {
    port: 5173,
    // resources shared by the OBG front ends live in OBG/Common, outside this repository
    fs: {
      allow: [".", resolve(import.meta.dirname, "../Common")],
    },
    // tabs of the refereed games: a local Hautefort, as the nginx of the image forwards it
    proxy: {
      // game resources (OBG/Games, outside this repository), mounted in the local Raffaillac container
      "/Games/": "http://localhost:12200",
      // the contact form, a page of the local Chabanas
      "/contact/": "http://localhost:12000",
      "/hautefort/": {
        target: "http://localhost:12210",
        ws: true,
        rewrite: (path) => path.replace(/^\/hautefort/, ""),
      },
    },
  },
});