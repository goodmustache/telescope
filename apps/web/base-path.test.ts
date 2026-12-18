import { describe, expect, expectTypeOf, it } from "vitest";
import { escapeForLog } from "../../scripts/cli.mjs";
import { basePath, isBasePath } from "./base-path.ts";

const rejection = (value: string) =>
  new Error(
    `BASE_PATH must be empty or /name segments of letters, digits, ".", "_", "~" and "-", none "." or "..", got ${escapeForLog(value)}`,
  );

describe("BASE_PATH", () => {
  it.each([
    [undefined, ""],
    ["", ""],
    ["/telescope", "/telescope"],
    ["/telescope/delta", "/telescope/delta"],
    ["/a.b~c_d-e", "/a.b~c_d-e"],
  ])("[ARCH-002] accepts %j as %j", (value, base) => {
    expect(basePath(value)).toBe(base);
  });

  it.each([
    "/a b",
    '/a"b',
    "/a?b",
    "/a#b",
    "/.",
    "/a/..",
    "/a/",
    "//a",
    "telescope",
    "/",
  ])("[RELEASE-011] rejects %j", (value) => {
    expect(() => basePath(value)).toThrow(rejection(value));
  });

  it("[RELEASE-011] prints a rejected value escaped", () => {
    const value = "/a\n::error::x##[error]y";
    expect(escapeForLog(value)).not.toBe(value);
    expect(() => basePath(value)).toThrow(rejection(value));
  });
});

describe("base path type", () => {
  it.each([
    ["", true],
    ["/telescope", true],
    ["/telescope/delta", true],
    ["telescope", false],
    ["/", false],
    ["/a/", false],
  ])("[ARCH-002] isBasePath(%j) is %j", (value, expected) => {
    expect(isBasePath(value)).toBe(expected);
  });

  it("[ARCH-002] returns the base type Kit's paths.base accepts", () => {
    expectTypeOf(basePath).returns.toEqualTypeOf<"" | `/${string}`>();
  });
});
