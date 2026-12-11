import type { CharacterFile, Problem } from "./types.ts";

/**
 * Validates a format-1 document (CHAR-001 to CHAR-007). `problems` is empty exactly when `file` is set; the file's
 * choices are sorted by (level, key).
 */
export function validateV1(doc: unknown): { file?: CharacterFile; problems: Problem[] } {
  return {
    problems: [{ path: "", message: `format 1 validation is not available yet for ${typeof doc}` }],
  };
}
