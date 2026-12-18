---
status: implemented
owner: goodmustache
---

# Legal notices

Telescope uses Paizo's trademarks and game mechanics under the Paizo Community Use Policy (CUP) and the ORC License. Both require notices to be visible to users, and the CUP forbids using Paizo's artwork, logos and trade dress. `LEGAL.md` at the repository root is the single source of truth for the notice text; the app shows it in a footer on every page and in full on the Legal page.

## Requirements

- **[LEGAL-001]** Every page renders a footer containing the CUP notice exactly as written in `LEGAL.md` (with "Telescope" as the project name). Without JavaScript, the `<noscript>` in `apps/web/src/app.html` carries `LEGAL.md`'s CUP paragraph (kept equal by the e2e test in `apps/web/e2e/legal.test.ts`), then the sentence "This app needs JavaScript. The full notices are in LEGAL.md shipped with this site.", where "LEGAL.md" links, through `%sveltekit.assets%`, to the copy of the repository's `LEGAL.md` that the build emits beside `index.html` and `bun run dev` serves at `<base>/LEGAL.md` as `text/markdown`, answering no other URL (`legalNotices` in `apps/web/legal-plugin.ts`), so the link resolves in the dev server and in the built site, and is right under every `BASE_PATH` (RELEASE-011). The e2e test fetches that link from the built site and checks the file equals the repository's `LEGAL.md`; a unit test covers the dev middleware. A link is navigation, not a fetch, so the CSP is unaffected.
- **[LEGAL-002]** The footer states that game mechanics are used under the ORC License, states that Telescope is not affiliated with Paizo Inc., links to the Legal page (`/legal`), and links to the contact address: the configured repository's issues page, `https://github.com/<owner>/<name>/issues` (`https://github.com/goodmustache/telescope/issues` by default).
- **[LEGAL-003]** The Legal page (`/legal`) renders the full content of `LEGAL.md`, bundled at build time, including the ORC notice, the attribution list, the Reserved Material statement and the Expressly Designated Licensed Material statement. It renders Markdown without injecting raw HTML.
- **[LEGAL-004]** The repository contains no Paizo artwork or logos: the only image assets are the project's own icons (currently `apps/web/static/favicon.svg`).
- **[LEGAL-005]** The build emits the licences of the packages bundled into the client as `third-party-licenses.md` at the site's root (Vite's `build.license`, so Vite derives the package list), and the Legal page links to it at `<base>/third-party-licenses.md`, the URL `__TELESCOPE_LICENSES_URL__` (set by `apps/web/vite.config.ts`'s `define`) defines, with `rel="external"`, so the hash router leaves the link to the browser. `bun run dev` doesn't serve the file, so the link fails there; only builds ship it.
