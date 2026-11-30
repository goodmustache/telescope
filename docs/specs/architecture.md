---
status: implemented
owner: goodmustache
---
# Architecture

Telescope is split into a thin SvelteKit UI (`apps/web`) and pure TypeScript engines (`packages/ruleset`, `packages/character`, `packages/society`). Keeping the engines free of UI and browser dependencies makes them testable in Node and reusable by other tools. The UI is a static single-page app published on GitHub Pages under `/telescope`.

## Requirements

- **[ARCH-001]** Engine packages (`packages/*`) do not import Svelte, SvelteKit, app code (`$app/*`, `$lib`, `#lib/*`, anything under `apps/`) or DOM APIs. Their TypeScript `lib` is `ES2024` only, so DOM use fails type checking, and their only runtime dependencies are `@bufbuild/protobuf` (a version from the registry) and `@goodmustache/sf2e-schema` (pinned to an exact tag).
- **[ARCH-002]** The web app builds to a static single-page app (one `index.html` plus assets) that works under the `/telescope` base path: when built with `BASE_PATH=/telescope`, every root-relative asset URL is prefixed with `/telescope/`, and routes use hash-based URLs (e.g. `/telescope/#/legal`) so deep links load without server rewrites.
