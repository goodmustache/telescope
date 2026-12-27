import { describe, expect, it, vi } from "vitest";
import { parseBunLock } from "../scripts/upstream.mjs";
import { committedLock } from "./helpers/lock.ts";
import { root, workspaceDirs, workspaceManifest } from "./helpers/repo.ts";

vi.setConfig({ testTimeout: 30_000 });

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
      const manifest = JSON.parse(workspaceManifest(dir));
      for (const field of DEP_FIELDS) {
        for (const name of Object.keys(manifest[field] ?? {})) {
          if (isDenied(name))
            found.push(`${dir}/package.json ${field}: ${name}`);
        }
      }
    }
    expect(found).toEqual([]);
  });

  it("[PRIV-003] the lockfile contains no denylisted package, even transitively", () => {
    const lock = parseBunLock(committedLock(root)) as {
      packages: Record<string, string[]>;
    };
    // Each entry's [0] is name@spec; a nested entry's key is parent/name, so the name comes from the value.
    const names = new Set(
      Object.values(lock.packages).map(([id = ""]) =>
        id.slice(0, id.indexOf("@", 1)),
      ),
    );
    expect(names.size).toBeGreaterThan(0);
    expect([...names].filter(isDenied)).toEqual([]);
  });

  it.each(["@sentry/browser", "posthog-js", "@vercel/analytics", "newrelic"])(
    "[PRIV-003] the denylist matches known tracking packages %j",
    (name) => {
      expect(isDenied(name), name).toBe(true);
    },
  );

  it("[PRIV-003] the denylist does not match an ordinary package", () => {
    expect(isDenied("svelte")).toBe(false);
  });
});
