// A deliberately tiny Markdown parser for trusted repo documents (LEGAL.md).
// It produces a small AST that Markdown.svelte renders with ordinary Svelte
// elements, so no raw HTML is ever injected into the page.
//
// Supported: ATX headings, paragraphs, "-" / "*" bullet lists, **strong**,
// `code`, <https://autolinks> and [text](https://links). Anything else is
// rendered as plain text. Only http(s) link targets become links.

export type Inline =
  | { type: "text"; text: string }
  | { type: "strong"; children: Inline[] }
  | { type: "code"; text: string }
  | { type: "link"; href: string; children: Inline[] };

export type Block =
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; children: Inline[] }
  | { type: "paragraph"; children: Inline[] }
  | { type: "list"; items: Inline[][] };

// Closing # signs need a space before them, so "## C#" keeps its own.
const HEADING = /^(#{1,6})\s+(.*?)\s*(?:(?<=\s)#+)?\s*$/;
const LIST_ITEM = /^\s*[-*]\s+(.*)$/;

export function parseMarkdown(source: string): Block[] {
  const blocks: Block[] = [];
  let paragraph: string[] = [];
  let list: string[] | null = null;

  const flush = () => {
    if (paragraph.length) {
      blocks.push({
        type: "paragraph",
        children: parseInline(paragraph.join(" ")),
      });
      paragraph = [];
    }
    if (list) {
      blocks.push({ type: "list", items: list.map(parseInline) });
      list = null;
    }
  };

  for (const raw of source.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trimEnd();
    if (line.trim() === "") {
      flush();
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      flush();
      const level = (heading[1] ?? "#").length as 1 | 2 | 3 | 4 | 5 | 6;
      blocks.push({
        type: "heading",
        level,
        children: parseInline(heading[2] ?? ""),
      });
      continue;
    }
    const item = LIST_ITEM.exec(line);
    if (item) {
      if (paragraph.length) flush();
      list ??= [];
      list.push(item[1] ?? "");
      continue;
    }
    if (list && /^\s+\S/.test(raw)) {
      // Continuation line of the previous list item.
      list[list.length - 1] += ` ${line.trim()}`;
      continue;
    }
    if (list) flush();
    paragraph.push(line.trim());
  }
  flush();
  return blocks;
}

const SAFE_HREF = /^https?:\/\/[^\s<>"]+$/;

export function parseInline(text: string): Inline[] {
  const out: Inline[] = [];
  let buffer = "";
  const pushText = () => {
    if (buffer) out.push({ type: "text", text: buffer });
    buffer = "";
  };

  let i = 0;
  while (i < text.length) {
    const rest = text.slice(i);

    if (rest.startsWith("**")) {
      const end = text.indexOf("**", i + 2);
      if (end > i + 2) {
        pushText();
        out.push({
          type: "strong",
          children: parseInline(text.slice(i + 2, end)),
        });
        i = end + 2;
        continue;
      }
    }

    if (rest.startsWith("`")) {
      const end = text.indexOf("`", i + 1);
      if (end > i + 1) {
        pushText();
        out.push({ type: "code", text: text.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }

    if (rest.startsWith("<")) {
      const end = text.indexOf(">", i + 1);
      const href = end > 0 ? text.slice(i + 1, end) : "";
      if (SAFE_HREF.test(href)) {
        pushText();
        out.push({
          type: "link",
          href,
          children: [{ type: "text", text: href }],
        });
        i = end + 1;
        continue;
      }
    }

    if (rest.startsWith("[")) {
      const m = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest);
      if (m) {
        pushText();
        const label = parseInline(m[1] ?? "");
        const href = m[2] ?? "";
        if (SAFE_HREF.test(href))
          out.push({ type: "link", href, children: label });
        else out.push(...label);
        i += m[0].length;
        continue;
      }
    }

    buffer += text[i];
    i += 1;
  }
  pushText();
  return out;
}

/** Plain-text content of inline nodes (used by tests and for headings ids). */
export function inlineText(nodes: Inline[]): string {
  return nodes
    .map((n) =>
      n.type === "text" || n.type === "code" ? n.text : inlineText(n.children),
    )
    .join("");
}
