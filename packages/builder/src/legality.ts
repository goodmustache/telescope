// Pick legality (BUILD-017). Contract stub: the signature is fixed, the body not implemented. Feat pools are checked in the fixed point, never here.
import type { State } from "./state.ts";
import type { BuildProblem, OpenChoice, Pick } from "./types.ts";

/**
 * Splits the stored `picks` of `choice` into the legal ones that apply and one problem per other pick. A picked
 * entity's kind, traits, rarity and level are read from `state.entities`. Option `when` is judged in the fixed point
 * (`prerequisites.ts`), never here.
 */
export const checkPicks: (
  choice: OpenChoice,
  picks: readonly Pick[],
  state: State,
) => { legal: Pick[]; problems: BuildProblem[] } = () => {
  throw new Error("not implemented");
};
