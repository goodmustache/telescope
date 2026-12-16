import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";

const REPO_LEGAL = fileURLToPath(new URL("../../LEGAL.md", import.meta.url));

/**
 * Emits the repository's `LEGAL.md` beside `index.html`, so the page's `<noscript>` link
 * reaches the notices the build shipped (LEGAL-001).
 */
export function legalNotices(path: string = REPO_LEGAL): Plugin {
  return {
    name: "telescope-legal-notices",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "LEGAL.md", source: readFileSync(path, "utf8") });
    },
  };
}
