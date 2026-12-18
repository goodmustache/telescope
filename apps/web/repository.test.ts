import { describe, expect, it } from "vitest";
import { escapeForLog } from "../../scripts/cli.mjs";
import { DEFAULT_REPOSITORY, issuesUrl } from "./repository.ts";

describe("GITHUB_REPOSITORY", () => {
  it("[LEGAL-002] defaults to goodmustache/telescope", () => {
    expect(DEFAULT_REPOSITORY).toBe("goodmustache/telescope");
  });

  it.each([
    [undefined, "https://github.com/goodmustache/telescope/issues"],
    ["", "https://github.com/goodmustache/telescope/issues"],
    ["acme/scope", "https://github.com/acme/scope/issues"],
  ])("[LEGAL-002] gives the issues URL of %j as %j", (value, url) => {
    expect(issuesUrl(value)).toBe(url);
  });

  it.each(["a/b/c", "../x", "a/b\n::error::x##[error]y"])(
    "[RELEASE-011] rejects %j, printed escaped",
    (value) => {
      expect(() => issuesUrl(value)).toThrow(
        new Error(
          `GITHUB_REPOSITORY must be owner/name, got ${escapeForLog(value)}`,
        ),
      );
    },
  );
});
