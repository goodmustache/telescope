import { describe, expect, it } from "vitest";
import { CSP_DIRECTIVES, DATA_ORIGIN } from "./csp.ts";

describe("content security policy", () => {
  it("[PRIV-002] connect-src allows only self and the game data host", () => {
    expect(DATA_ORIGIN).toBe("https://goodmustache.github.io");
    expect(CSP_DIRECTIVES["connect-src"]).toEqual(["self", "https://goodmustache.github.io"]);
  });

  it("[PRIV-002] scripts, fonts, frames and objects cannot load from other origins", () => {
    expect(CSP_DIRECTIVES["default-src"]).toEqual(["self"]);
    expect(CSP_DIRECTIVES["script-src"]).toEqual(["self"]);
    expect(CSP_DIRECTIVES["font-src"]).toEqual(["self"]);
    expect(CSP_DIRECTIVES["object-src"]).toEqual(["none"]);
  });
});
