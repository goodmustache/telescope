import { describe, expect, it } from "vitest";
import { capMessage, MAX_MESSAGE, sortProblems } from "./problems.ts";
import { show } from "./slots.ts";
import type { BuildProblem } from "./types.ts";

const problem = (message: string, key?: string, pick?: number): BuildProblem => ({
  kind: "data",
  severity: "error",
  ...(key === undefined ? {} : { key }),
  ...(pick === undefined ? {} : { pick }),
  message,
});

describe("problems", () => {
  it("[BUILD-030] a message over 1,000 characters keeps its escaping and is cut to 1,000 with an ellipsis", () => {
    const value = 'line one\n"quoted" <script>'.repeat(10);
    const values = Array.from({ length: 20 }, () => show(value)).join(", ");
    const [p] = sortProblems([problem(`The value ${values} is bad.`)]);
    const message = p?.message ?? "";
    expect(message.length).toBe(MAX_MESSAGE);
    expect(message.endsWith("…")).toBe(true);
    expect(message).not.toContain("\n");
    expect(message.startsWith('The value "line one\\n\\"quoted\\" <script>')).toBe(true);
  });

  it("[BUILD-030] the cut never splits a surrogate pair", () => {
    const message = `${"a".repeat(MAX_MESSAGE - 2)}😀😀`;
    const cut = capMessage(message);
    expect(cut.length).toBeLessThanOrEqual(MAX_MESSAGE);
    expect(cut).toBe(`${"a".repeat(MAX_MESSAGE - 2)}…`);
    expect(capMessage("short")).toBe("short");
  });

  it("[BUILD-030] problems sort by key, then pick, keep ties in order and drop repeats", () => {
    const sorted = sortProblems([
      problem("b0", "b", 0),
      problem("a1", "a", 1),
      problem("none"),
      problem("a0", "a", 0),
      problem("a0", "a", 0),
      problem("a-", "a"),
    ]);
    expect(sorted.map((p) => p.message)).toEqual(["none", "a-", "a0", "a1", "b0"]);
  });
});
