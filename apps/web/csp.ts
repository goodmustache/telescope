// Content Security Policy for the web app. Kept in its own module so tests
// can assert on it (see docs/specs/privacy.md, PRIV-002).
//
// The only network origins the app may contact are its own and the game data
// host. Do not add origins here without updating the privacy spec.
import type { Config } from "@sveltejs/kit/vite";

type CspDirectives = NonNullable<NonNullable<Config["csp"]>["directives"]>;

/** Host of the published game data (https://goodmustache.github.io/sf2e-data/). */
export const DATA_ORIGIN = "https://goodmustache.github.io";

export const CSP_DIRECTIVES = {
  "default-src": ["self"],
  "script-src": ["self"],
  // 'unsafe-inline' is needed only because SvelteKit's route announcer
  // (#svelte-announcer) sets a style attribute. Scripts stay hash-locked.
  "style-src": ["self", "unsafe-inline"],
  "img-src": ["self", "data:", "blob:"],
  "font-src": ["self"],
  "connect-src": ["self", DATA_ORIGIN],
  "object-src": ["none"],
  "base-uri": ["self"],
  "form-action": ["self"],
} satisfies CspDirectives;
