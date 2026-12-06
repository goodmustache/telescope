import { describe, expect, expectTypeOf, it } from "vitest";
import { escapeForLog } from "../../scripts/cli.mjs";
import { cspDirectives, DEFAULT_DATA_URL, parseDataUrl } from "./csp.ts";

describe("SF2E_DATA_URL", () => {
  it("[PRIV-002] the default is the published game data", () => {
    expect(DEFAULT_DATA_URL).toBe("https://goodmustache.github.io/sf2e-data");
  });

  it.each([
    [undefined, "https://goodmustache.github.io"],
    ["", "https://goodmustache.github.io"],
    ["https://goodmustache.github.io/sf2e-data", "https://goodmustache.github.io"],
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
  ])("[RELEASE-006] rejects %j, printed escaped", (value) => {
    expect(() => parseDataUrl(value)).toThrow(
      new Error(
        `SF2E_DATA_URL must be an https URL with a DNS host name and no credentials, query, fragment, "*" or port, in canonical form, got ${escapeForLog(value)}`,
      ),
    );
  });

  it("[PRIV-002] returns an https origin with a dotted host, the type Kit's CSP host sources accept", () => {
    expectTypeOf(parseDataUrl).returns.toEqualTypeOf<`https://${string}.${string}`>();
  });
});

describe("content security policy", () => {
  it("[PRIV-002] connect-src allows only self and the given data origin", () => {
    expect(cspDirectives("https://example.org")["connect-src"]).toEqual([
      "self",
      "https://example.org",
    ]);
    expect(cspDirectives("https://goodmustache.github.io")["connect-src"]).toEqual([
      "self",
      "https://goodmustache.github.io",
    ]);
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
