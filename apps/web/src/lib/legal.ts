// LEGAL.md at the repository root is the single source of truth for the
// legal notices. It is bundled at build time; nothing is fetched at runtime.
import legalMarkdown from "../../../../LEGAL.md?raw";
import { parseMarkdown } from "./markdown.ts";

export const LEGAL_BLOCKS = parseMarkdown(legalMarkdown);
