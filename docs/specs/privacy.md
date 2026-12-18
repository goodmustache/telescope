---
status: implemented
owner: goodmustache
---

# Privacy

Telescope is free and has no tracking. It runs entirely in the browser, talks only to its own origin and the configured game data origin (the origin of the `SF2E_DATA_URL` build input, which serves sf2e-data; `https://goodmustache.github.io` by default), and ships no analytics, telemetry or third-party SDKs. These requirements keep that promise enforceable.

## Requirements

- **[PRIV-001]** The built app makes no network requests to origins other than its own and the configured game data origin: the origin of `SF2E_DATA_URL` (`https://goodmustache.github.io` by default).
- **[PRIV-002]** The app ships a Content Security Policy whose `connect-src` allows only `'self'` and the configured game data origin (the origin of `SF2E_DATA_URL`, `https://goodmustache.github.io` by default), whose `default-src`, `script-src` and `font-src` allow only `'self'` (plus SvelteKit's build-time script hashes), and whose `object-src` is `'none'`. Pages load without CSP violations.
- **[PRIV-003]** No workspace package depends, directly or transitively, on an analytics, telemetry or error-reporting SDK (for example `@sentry/*`, `posthog*`, `mixpanel*`, `@segment/*`, `react-ga*`, `gtag*`, `@vercel/analytics`, `plausible*`, `@datadog/*`, `amplitude*`, `logrocket`, `hotjar*`, `@google-analytics/*`, `@bugsnag/*`, `newrelic`). The transitive check reads the package names in `bun.lock`'s `packages`, taking each entry's `name@…` as the name, since nested entries are keyed `parent/name`.
