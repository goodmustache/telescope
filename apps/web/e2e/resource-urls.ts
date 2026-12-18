/** Input to {@link resourceUrls}: inert HTML to parse, or none for the live document. */
export interface ResourceUrlsInput {
  /** HTML source to parse without loading anything; omit to read the current page's DOM. */
  html?: string;
  /** The URL relative references resolve against. */
  base: string;
}

/**
 * Every URL in `input`'s document that the browser may fetch or connect to on its own: all
 * `link[href]` (resource hints, stylesheets, icons and the rest) and `link[imagesrcset]`, `[src]`,
 * `[srcset]`, `[poster]`, `object[data]`, `form[action]`, `base[href]`, SVG `image`/`use` hrefs,
 * `a`/`area` `ping` targets, and `a`/`area` hrefs whose `rel` names a resource hint. Navigation
 * `a[href]` links are left out. Each URL is resolved against `input.base`; only network schemes
 * are kept.
 *
 * Runs in the browser through `page.evaluate`, so it must not refer to anything outside its body.
 */
export function resourceUrls(input: ResourceUrlsInput): string[] {
  const doc =
    input.html === undefined
      ? document
      : new DOMParser().parseFromString(input.html, "text/html");
  const HINTS = [
    "preconnect",
    "dns-prefetch",
    "preload",
    "prefetch",
    "modulepreload",
    "prerender",
  ];
  const raw: string[] = [];
  const srcset = (value: string) =>
    value
      .split(",")
      .map((candidate) => candidate.trim().split(/\s+/)[0] ?? "")
      .filter((url) => url !== "");
  const attr = (selector: string, name: string, split = false) => {
    for (const el of doc.querySelectorAll(selector)) {
      const value = el.getAttribute(name);
      if (value === null) continue;
      if (split) raw.push(...srcset(value));
      else
        raw.push(
          ...value
            .trim()
            .split(/\s+/)
            .filter((url) => url !== ""),
        );
    }
  };
  attr("link[href]", "href");
  attr("link[imagesrcset]", "imagesrcset", true);
  attr("[src]", "src");
  attr("[srcset]", "srcset", true);
  attr("[poster]", "poster");
  attr("object[data]", "data");
  attr("form[action]", "action");
  attr("base[href]", "href");
  attr("image[href], use[href]", "href");
  attr("a[ping], area[ping]", "ping");
  for (const el of doc.querySelectorAll("a[rel][href], area[rel][href]")) {
    const rel = (el.getAttribute("rel") ?? "").toLowerCase().split(/\s+/);
    if (rel.some((token) => HINTS.includes(token)))
      raw.push(el.getAttribute("href") ?? "");
  }
  const urls: string[] = [];
  for (const value of raw) {
    let url: URL;
    try {
      url = new URL(value, input.base);
    } catch {
      continue;
    }
    if (["http:", "https:", "ws:", "wss:", "ftp:"].includes(url.protocol))
      urls.push(url.href);
  }
  return urls;
}
