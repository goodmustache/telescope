import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const LEGAL_MD = readFileSync(
  fileURLToPath(new URL("../../../LEGAL.md", import.meta.url)),
  "utf8",
);

/** Pages to exercise, relative to the app's base URL (hash routing). */
export const PAGES = [
  { name: "home", path: "./" },
  { name: "legal", path: "./#/legal" },
] as const;

/** The Paizo Community Use Policy notice paragraph, exactly as in LEGAL.md. */
export function cupNotice(): string {
  const section = LEGAL_MD.split(/^## /m).find((s) =>
    s.startsWith("Paizo Community Use Policy"),
  );
  const paragraph = section?.split(/\n\s*\n/)[1]?.trim();
  if (!paragraph?.startsWith("Telescope uses trademarks")) {
    throw new Error("Could not find the CUP notice in LEGAL.md");
  }
  return paragraph;
}

export const normalize = (s: string) => s.replace(/\s+/g, " ").trim();
