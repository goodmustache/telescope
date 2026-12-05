import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { root, workspaceDirs } from "./helpers/repo.ts";

// Analytics, telemetry, session-replay and error-reporting SDKs.
const DENYLIST = [
  /^@sentry\//,
  /^posthog/,
  /^mixpanel/,
  /^@segment\//,
  /^analytics-node$/,
  /^react-ga/,
  /^gtag/,
  /^@vercel\/analytics$/,
  /^@vercel\/speed-insights$/,
  /^plausible/,
  /^@datadog\//,
  /^dd-trace$/,
  /^amplitude/,
  /^@amplitude\//,
  /^logrocket/,
  /^hotjar/,
  /^@hotjar\//,
  /^@google-analytics\//,
  /^@bugsnag\//,
  /^newrelic$/,
  /^@newrelic\//,
  /^@fullstory\//,
  /^heap-api$/,
  /^@microsoft\/applicationinsights/,
];

const isDenied = (name: string) => DENYLIST.some((re) => re.test(name));

const DEP_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

describe("no analytics or telemetry dependencies", () => {
  it("[PRIV-003] no workspace package.json declares a denylisted dependency", () => {
    const found: string[] = [];
    for (const dir of workspaceDirs()) {
      const manifest = JSON.parse(readFileSync(join(root, dir, "package.json"), "utf8"));
      for (const field of DEP_FIELDS) {
        for (const name of Object.keys(manifest[field] ?? {})) {
          if (isDenied(name)) found.push(`${dir}/package.json ${field}: ${name}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  it("[PRIV-003] the lockfile contains no denylisted package, even transitively", () => {
    const lock = readFileSync(join(root, "pnpm-lock.yaml"), "utf8");
    // Package keys look like "  '@scope/name@1.2.3':" or "  name@1.2.3(peer@x):".
    const names = new Set(
      [...lock.matchAll(/^ {2}'?((?:@[^/@\s]+\/)?[^@\s'(]+)@/gm)].map((m) => m[1] ?? ""),
    );
    expect(names.size).toBeGreaterThan(0);
    expect([...names].filter(isDenied)).toEqual([]);
  });

  it("[PRIV-003] the denylist matches known tracking packages", () => {
    for (const name of ["@sentry/browser", "posthog-js", "@vercel/analytics", "newrelic"]) {
      expect(isDenied(name), name).toBe(true);
    }
    expect(isDenied("svelte")).toBe(false);
  });
});
