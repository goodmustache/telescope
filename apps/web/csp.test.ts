import { describe, expect, expectTypeOf, it } from "vitest";
import { escapeForLog } from "../../scripts/cli.mjs";
import {
  cspDirectives,
  dataBaseUrl,
  DEFAULT_DATA_URL,
  parseChannel,
  parseDataUrl,
} from "./csp.ts";

describe("SF2E_DATA_URL", () => {
  it("[PRIV-002] the default is the published game data", () => {
    expect(DEFAULT_DATA_URL).toBe("https://goodmustache.github.io/sf2e-data");
  });

  it.each([
    [undefined, "https://goodmustache.github.io"],
    ["", "https://goodmustache.github.io"],
    [
      "https://goodmustache.github.io/sf2e-data",
      "https://goodmustache.github.io",
    ],
    ["https://example.org", "https://example.org"],
    ["https://example.org/", "https://example.org"],
    ["https://xn--bcher-kva.example", "https://xn--bcher-kva.example"],
    ["https://a-b.example/c/d/", "https://a-b.example"],
  ])("[PRIV-002] accepts %j as the origin %j", (value, origin) => {
    expect(parseDataUrl(value)).toBe(origin);
  });

  it.each([
    "http://example.org",
    "https://u:p@example.org",
    "https://u@example.org",
    "https://:p@example.org",
    "https://example.org?q",
    "https://example.org#f",
    "https://example.org/?",
    "https://example.org/#",
    "https://example.org/a?",
    "https://*.example.org",
    "https://example.org/*",
    "https://example.org/a*b",
    "https://example.org:8443",
    "https://example.org:443",
    "HTTPS://EXAMPLE.ORG",
    " https://example.org",
    '"https://example.org"',
    "https://exa\nmple.org",
    "https://example.org/\n::error::x",
    "data:x",
    "https://",
    "https://a;sandbox",
    "https://[::1]",
    "https://a_b.example",
    "https://localhost",
    "https://-a.example",
    "https://a-.example",
    "https://Example.org",
    "https://example.org/a/../b",
    "https://example.org.",
    "https://127.0.0.1",
    "https://b\u00fccher.example",
  ])("[RELEASE-011] rejects %j, printed escaped", (value) => {
    expect(() => parseDataUrl(value)).toThrow(
      new Error(
        `SF2E_DATA_URL must be an https URL with a DNS host name and no credentials, query, fragment, "*" or port, in canonical form, got ${escapeForLog(value)}`,
      ),
    );
  });

  it("[PRIV-002] returns an https origin with a dotted host, the type Kit's CSP host sources accept", () => {
    expectTypeOf(
      parseDataUrl,
    ).returns.toEqualTypeOf<`https://${string}.${string}`>();
  });
});

describe("content security policy", () => {
  it("[PRIV-002] connect-src allows only self and the given data origin", () => {
    expect(cspDirectives("https://example.org")["connect-src"]).toEqual([
      "self",
      "https://example.org",
    ]);
    expect(
      cspDirectives("https://goodmustache.github.io")["connect-src"],
    ).toEqual(["self", "https://goodmustache.github.io"]);
  });

  it("[PRIV-002] every other directive allows only the app's own origin", () => {
    expect(cspDirectives("https://example.org")).toEqual({
      "default-src": ["self"],
      "script-src": ["self"],
      "style-src": ["self", "unsafe-inline"],
      "img-src": ["self", "data:", "blob:"],
      "font-src": ["self"],
      "connect-src": ["self", "https://example.org"],
      "object-src": ["none"],
      "base-uri": ["self"],
      "form-action": ["self"],
    });
  });
});

describe("TELESCOPE_CHANNEL", () => {
  it.each([
    [undefined, "local"],
    ["", "local"],
    ["delta", "delta"],
    ["semver", "semver"],
  ])("[RELEASE-011] reads %j as the %j channel", (value, channel) => {
    expect(parseChannel(value)).toBe(channel);
  });

  it.each([
    "Delta",
    "SEMVER",
    "prod",
    "local",
    " delta",
    "delta ",
    "delta\n",
    "0",
    "false",
    "\u2028#",
  ])("[RELEASE-011] rejects %j, printed escaped", (value) => {
    expect(() => parseChannel(value)).toThrow(
      new Error(
        `TELESCOPE_CHANNEL must be empty, delta or semver, got ${escapeForLog(value)}`,
      ),
    );
  });

  it("[RELEASE-011] returns only the three channels", () => {
    expectTypeOf(parseChannel).returns.toEqualTypeOf<
      "delta" | "semver" | "local"
    >();
  });
});

describe("data base URL", () => {
  it.each([
    [undefined, "semver", "https://goodmustache.github.io/sf2e-data"],
    ["", "semver", "https://goodmustache.github.io/sf2e-data"],
    [undefined, "delta", "https://goodmustache.github.io/sf2e-data/delta"],
    [undefined, "local", "https://goodmustache.github.io/sf2e-data/delta"],
    ["https://x.example/a/b///", "semver", "https://x.example/a/b"],
    ["https://x.example/a/b///", "delta", "https://x.example/a/b/delta"],
    ["https://x.example/a/b///", "local", "https://x.example/a/b/delta"],
    ["https://x.example", "semver", "https://x.example"],
    ["https://x.example/", "delta", "https://x.example/delta"],
    ["https://x.example/a%2F", "semver", "https://x.example/a%2F"],
    ["https://x.example/a;b", "semver", "https://x.example/a;b"],
  ] as const)("[RELEASE-011] %j on %s is %j", (value, channel, expected) => {
    expect(dataBaseUrl(value, channel)).toBe(expected);
  });

  it.each(["delta", "semver", "local"] as const)(
    "[RELEASE-011] keeps the CSP's data origin on %s",
    (channel) => {
      for (const value of [
        undefined,
        "https://x.example/a/b///",
        "https://x.example/",
      ]) {
        expect(new URL(dataBaseUrl(value, channel)).origin).toBe(
          parseDataUrl(value),
        );
      }
    },
  );

  it("[RELEASE-011] removes a long run of trailing slashes", () => {
    const value = `https://x.example/a${"/".repeat(100_000)}`;
    expect(dataBaseUrl(value, "semver")).toBe("https://x.example/a");
  });

  it.each([
    "http://x.example/a",
    "https://user:pw@x.example/a",
    "https://x.example/a?x=1",
    "https://x.example/a#f",
    "https://x.example:443/a",
    "HTTP://x.example/a",
    "https://x.example/a/../b",
    "https://x.example/a b",
    "https://x.example/b\u00fccher",
    'https://x.example/a"b',
    "https://x.example/</script>",
    "not a url",
  ])("[RELEASE-011] rejects %j with parseDataUrl's message", (value) => {
    expect(() => dataBaseUrl(value, "semver")).toThrow(
      new Error(
        `SF2E_DATA_URL must be an https URL with a DNS host name and no credentials, query, fragment, "*" or port, in canonical form, got ${escapeForLog(value)}`,
      ),
    );
  });
});
