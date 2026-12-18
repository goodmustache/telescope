// Content Security Policy for the web app. Kept in its own module so tests
// can assert on it (see docs/specs/privacy.md, PRIV-002).
//
// The only network origins the app may contact are its own and the game data
// origin, which a build takes from SF2E_DATA_URL. Do not add other origins
// here without updating the privacy spec.
//
// The build wiring's tests copy this file with only scripts/, so its only
// value import is ../../scripts/cli.mjs.
import type { Config } from "@sveltejs/kit/vite";
import { escapeForLog } from "../../scripts/cli.mjs";

type CspDirectives = NonNullable<NonNullable<Config["csp"]>["directives"]>;

/** The published game data, used when SF2E_DATA_URL is unset or empty. */
export const DEFAULT_DATA_URL = "https://goodmustache.github.io/sf2e-data";

/** Lowercase LDH labels with at least one dot: no "*", "_", ";", IPv6 address or trailing dot. */
const DNS_HOST =
  /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/**
 * The origin of the game data URL from `SF2E_DATA_URL` (the default when unset or empty). The value must be an https
 * URL with a DNS host name and no credentials, query, fragment, `*` or port, written in canonical form: equal to its
 * `href`, or to its `href` without the one trailing `/`. Any path is dropped. A rejected value is printed through
 * escapeForLog.
 */
export function parseDataUrl(
  value: string | undefined,
): `https://${string}.${string}` {
  const input = value === undefined || value === "" ? DEFAULT_DATA_URL : value;
  const reject = () =>
    new Error(
      `SF2E_DATA_URL must be an https URL with a DNS host name and no credentials, query, fragment, "*" or port, in canonical form, got ${escapeForLog(input)}`,
    );
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    throw reject();
  }
  if (
    url.protocol !== "https:" ||
    url.username !== "" ||
    url.password !== "" ||
    url.href.includes("?") ||
    url.href.includes("#") ||
    url.href.includes("*") ||
    url.port !== "" ||
    !DNS_HOST.test(url.hostname) ||
    /^\d+$/.test(url.hostname.split(".").at(-1) ?? "") ||
    (input !== url.href && `${input}/` !== url.href)
  ) {
    throw reject();
  }
  return url.origin as `https://${string}.${string}`;
}

/** The channel a build serves: `delta` and `semver` are published sites, `local` any other build. */
export type Channel = "delta" | "semver" | "local";

/**
 * The channel from `TELESCOPE_CHANNEL`: `delta` or `semver`, and `local` when unset or empty. Any other value, `local`
 * included, is rejected and printed through escapeForLog, so a typo can't build a site for the wrong channel.
 */
export function parseChannel(value: string | undefined): Channel {
  if (value === undefined || value === "") return "local";
  if (value === "delta" || value === "semver") return value;
  throw new Error(
    `TELESCOPE_CHANNEL must be empty, delta or semver, got ${escapeForLog(value)}`,
  );
}

/**
 * The URL the app loads game data from: the validated `SF2E_DATA_URL` (the default when unset or empty) with its path
 * kept and every trailing `/` removed, plus `/delta` on `delta` and `local`, where sf2e-data publishes its delta
 * channel. Its origin is the one `parseDataUrl` gives the CSP. A rejected value fails with `parseDataUrl`'s message.
 */
export function dataBaseUrl(
  value: string | undefined,
  channel: Channel,
): string {
  parseDataUrl(value);
  const href = new URL(
    value === undefined || value === "" ? DEFAULT_DATA_URL : value,
  ).href;
  let end = href.length;
  while (end > 0 && href[end - 1] === "/") end -= 1;
  const base = href.slice(0, end);
  return channel === "semver" ? base : `${base}/delta`;
}

/** The app's CSP directives, with `connect-src` allowing only the app's own origin and the game data origin. */
export function cspDirectives(
  origin: `https://${string}.${string}`,
): CspDirectives {
  return {
    "default-src": ["self"],
    "script-src": ["self"],
    // 'unsafe-inline' is needed only because SvelteKit's route announcer
    // (#svelte-announcer) sets a style attribute. Scripts stay hash-locked.
    "style-src": ["self", "unsafe-inline"],
    "img-src": ["self", "data:", "blob:"],
    "font-src": ["self"],
    "connect-src": ["self", origin],
    "object-src": ["none"],
    "base-uri": ["self"],
    "form-action": ["self"],
  };
}
