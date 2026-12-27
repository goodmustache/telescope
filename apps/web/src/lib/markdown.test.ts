import { describe, expect, it } from "vitest";
import { inlineText, parseInline, parseMarkdown } from "./markdown.ts";

describe("parseMarkdown", () => {
  it("parses headings, paragraphs and lists", () => {
    const blocks = parseMarkdown(
      "# Title\n\nLine one\nline two.\n\n- a\n- **b**\n",
    );
    expect(blocks.map((b) => b.type)).toEqual(["heading", "paragraph", "list"]);
    expect(blocks[1]).toEqual({
      type: "paragraph",
      children: [{ type: "text", text: "Line one line two." }],
    });
  });

  it.each([
    ["## C#", "C#"],
    ["## C# ##", "C#"],
    ["## A ##", "A"],
    ["## A", "A"],
  ])("closes the heading %j only with # after a space", (source, text) => {
    expect(parseMarkdown(source)).toEqual([
      { type: "heading", level: 2, children: [{ type: "text", text }] },
    ]);
  });

  it("parses strong, code and links", () => {
    expect(parseInline("**Contact:** <https://example.com/x>")).toEqual([
      { type: "strong", children: [{ type: "text", text: "Contact:" }] },
      { type: "text", text: " " },
      {
        type: "link",
        href: "https://example.com/x",
        children: [{ type: "text", text: "https://example.com/x" }],
      },
    ]);
    expect(
      inlineText(parseInline("see `A.md` in [repo](https://example.com)")),
    ).toBe("see A.md in repo");
  });

  it("never produces links to non-http(s) targets", () => {
    const nodes = parseInline("[x](javascript:alert(1)) <javascript:alert(1)>");
    expect(JSON.stringify(nodes)).not.toContain('"link"');
  });
});
