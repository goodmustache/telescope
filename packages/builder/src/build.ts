// Build assembly (BUILD-001, BUILD-002). Contract stub: the signature is fixed, the body not implemented.
import type { Build, BuildOptions, CharacterFile, Ruleset } from "./types.ts";

/** Turns a character file and a resolved ruleset into open choices, problems and a computed sheet. */
export const build: (
  file: CharacterFile,
  ruleset: Ruleset,
  options?: BuildOptions,
) => Build = () => {
  throw new Error("not implemented");
};
