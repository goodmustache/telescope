import adapter from "@sveltejs/adapter-static";
import { sveltekit } from "@sveltejs/kit/vite";
import { defineConfig } from "vitest/config";
import { basePath } from "./base-path.ts";
import { CSP_DIRECTIVES } from "./csp.ts";

// GitHub Pages serves the app from /telescope; CI sets BASE_PATH accordingly.
const base = basePath(process.env.BASE_PATH);

export default defineConfig({
  plugins: [
    sveltekit({
      // Pure SPA: a single index.html; routes live in the URL hash so deep
      // links work on GitHub Pages without 404.html tricks.
      adapter: adapter(),
      router: { type: "hash" },
      paths: { base: base as "" | `/${string}`, relative: false },
      csp: { mode: "hash", directives: CSP_DIRECTIVES },
    }),
  ],
  test: {
    name: "web",
    include: ["src/**/*.test.ts", "*.test.ts"],
  },
});
