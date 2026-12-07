---
status: implemented
owner: goodmustache
---
# Architecture

Telescope is split into a thin SvelteKit UI (`apps/web`) and pure TypeScript engines (`packages/ruleset`, `packages/character`, `packages/society`). Keeping the engines free of UI and browser dependencies makes them testable in Node and reusable by other tools. The UI is a static single-page app published on GitHub Pages under the configured base path (the `BASE_PATH` build input, empty by default so the app is served at the root; the e2e suite defaults to `/telescope`, and the published goodmustache site takes `/telescope` from `actions/configure-pages`).

## Requirements

- **[ARCH-001]** Engine packages (`packages/*`) do not import Svelte, SvelteKit, app code (`$app/*`, `$lib`, `#lib/*`, anything under `apps/`) or DOM APIs. Their TypeScript `lib` is `ES2024` only, so DOM use fails type checking, and their only runtime dependencies are `@bufbuild/protobuf` (a version from the registry) and `@goodmustache/sf2e-schema` (pinned to an exact tag).
- **[ARCH-002]** The web app builds to a static single-page app (one `index.html` plus assets) that works under the configured base path (the `BASE_PATH` build input, empty by default so the app is served at the root; the e2e suite defaults to `/telescope`, and the published goodmustache site takes `/telescope` from `actions/configure-pages`): every root-relative asset URL is prefixed with the base path followed by `/`, and routes use hash-based URLs (e.g. `/telescope/#/legal` under `/telescope`) so deep links load without server rewrites. CI's `check` job builds the app and runs the e2e suite under `/telescope`, and its `e2e-delta` job does the same under `/telescope/delta`, the delta channel's base.
