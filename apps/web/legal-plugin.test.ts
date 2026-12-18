import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import type { Connect } from "vite";
import { describe, expect, it, vi } from "vitest";
import { legalNotices } from "./legal-plugin.ts";

const REPO_LEGAL = readFileSync(
  fileURLToPath(new URL("../../LEGAL.md", import.meta.url)),
  "utf8",
);

/** What the plugin passes to Rollup's `emitFile` when the bundle is generated. */
function emitted(plugin: Plugin): unknown[] {
  const emitFile = vi.fn();
  const hook = plugin.generateBundle;
  const handler = typeof hook === "function" ? hook : hook?.handler;
  void handler?.call({ emitFile } as never, {} as never, {}, false);
  return emitFile.mock.calls.map((call) => call[0]);
}

describe("legalNotices", () => {
  it("[LEGAL-001] emits the repo-root LEGAL.md as an asset named LEGAL.md", () => {
    expect(emitted(legalNotices())).toEqual([
      { type: "asset", fileName: "LEGAL.md", source: REPO_LEGAL },
    ]);
  });

  it("[LEGAL-001] reads the file it is given", () => {
    const path = fileURLToPath(new URL("./package.json", import.meta.url));
    const [asset] = emitted(legalNotices(path)) as { source: string }[];
    expect(asset?.source).toBe(readFileSync(path, "utf8"));
  });
});

type Middleware = Connect.NextHandleFunction;

/** The middleware the plugin registers on the dev server, and the base it was given. */
function devMiddleware(base: string, path?: string): Middleware {
  const use = vi.fn();
  const hook = legalNotices(path).configureServer;
  const handler = typeof hook === "function" ? hook : hook?.handler;
  void handler?.call(
    {} as never,
    { config: { base }, middlewares: { use } } as never,
  );
  expect(use).toHaveBeenCalledTimes(1);
  return use.mock.calls[0]?.[0] as Middleware;
}

/** Runs `url` through `middleware`, returning what it wrote and whether it passed the request on. */
function request(middleware: Middleware, url: string, method = "GET") {
  const headers: Record<string, string> = {};
  const res = {
    statusCode: 0,
    setHeader: (k: string, v: string) => void (headers[k.toLowerCase()] = v),
    end: vi.fn(),
  };
  const next = vi.fn();
  middleware({ url, method } as never, res as never, next);
  return { res, headers, next };
}

describe("legalNotices dev server", () => {
  it("[LEGAL-001] serves the repo-root LEGAL.md at the base as text/markdown", () => {
    const { res, headers, next } = request(
      devMiddleware("/telescope/"),
      "/telescope/LEGAL.md",
    );
    expect(res.statusCode).toBe(200);
    expect(headers["content-type"]).toMatch(/^text\/markdown\b/);
    expect(res.end).toHaveBeenCalledWith(REPO_LEGAL);
    expect(next).not.toHaveBeenCalled();
  });

  it("[LEGAL-001] serves LEGAL.md at the root when the base is /", () => {
    const { res } = request(devMiddleware("/"), "/LEGAL.md");
    expect(res.end).toHaveBeenCalledWith(REPO_LEGAL);
  });

  it("[LEGAL-001] ignores a query string and serves the file it was given", () => {
    const path = fileURLToPath(new URL("./package.json", import.meta.url));
    const { res } = request(
      devMiddleware("/telescope/", path),
      "/telescope/LEGAL.md?x=1",
    );
    expect(res.end).toHaveBeenCalledWith(readFileSync(path, "utf8"));
  });

  it.each([
    ["/LEGAL.md", "GET"],
    ["/telescope/", "GET"],
    ["/telescope/legal", "GET"],
    ["/telescope/LEGAL.md.map", "GET"],
    ["/telescope/sub/LEGAL.md", "GET"],
    ["/telescope/LEGAL.md", "POST"],
    ["//x/telescope/LEGAL.md", "GET"],
  ])("[LEGAL-001] passes %s (%s) on untouched", (url, method) => {
    const { res, next } = request(devMiddleware("/telescope/"), url, method);
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.end).not.toHaveBeenCalled();
    expect(res.statusCode).toBe(0);
  });
});
