import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const REPO_LEGAL = fileURLToPath(new URL("../../LEGAL.md", import.meta.url));

/**
 * Emits the repository's `LEGAL.md` beside `index.html`, and serves it at `<base>/LEGAL.md` under
 * the dev server, so the page's `<noscript>` link reaches the notices in both (LEGAL-001).
 */
export function legalNotices(path: string = REPO_LEGAL): Plugin {
  return {
    name: "telescope-legal-notices",
    configureServer(server) {
      const url = `${server.config.base.replace(/\/?$/, "/")}LEGAL.md`;
      server.middlewares.use((req, res, next) => {
        if (req.method !== "GET" || (req.url ?? "").split("?")[0] !== url) {
          next();
          return;
        }
        res.statusCode = 200;
        res.setHeader("Content-Type", "text/markdown; charset=utf-8");
        res.end(readFileSync(path, "utf8"));
      });
    },
    generateBundle() {
      this.emitFile({
        type: "asset",
        fileName: "LEGAL.md",
        source: readFileSync(path, "utf8"),
      });
    },
  };
}
