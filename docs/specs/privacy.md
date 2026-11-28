---
status: implemented
owner: goodmustache
---
# Privacy

Telescope is free and has no tracking. It runs entirely in the browser, talks only to its own origin and the game data host (`https://goodmustache.github.io`, which serves sf2e-data), and ships no analytics, telemetry or third-party SDKs. These requirements keep that promise enforceable.

## Requirements

- **[PRIV-001]** The built app makes no network requests to origins other than its own and `https://goodmustache.github.io`.
- **[PRIV-002]** The app ships a Content Security Policy whose `connect-src` allows only `'self'` and `https://goodmustache.github.io`, whose `default-src`, `script-src` and `font-src` allow only `'self'` (plus SvelteKit's build-time script hashes), and whose `object-src` is `'none'`. Pages load without CSP violations.
- **[PRIV-003]** No workspace package depends, directly or transitively, on an analytics, telemetry or error-reporting SDK (for example `@sentry/*`, `posthog*`, `mixpanel*`, `@segment/*`, `react-ga*`, `gtag*`, `@vercel/analytics`, `plausible*`, `@datadog/*`, `amplitude*`, `logrocket`, `hotjar*`, `@google-analytics/*`, `@bugsnag/*`, `newrelic`).
