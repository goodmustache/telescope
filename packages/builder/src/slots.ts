// The slots an entity opens (BUILD-003 to BUILD-016). Contract stub: the signature is fixed, the body not implemented.
import type { State } from "./state.ts";
import type { OpenChoice } from "./types.ts";

/**
 * The slots `entityId` opens on `state`; `parentKey` is the `via` of its slots (`Owner.via`). Options come from
 * `state.entities`, so a filter offers every matching entity of the ruleset.
 */
export const openSlotsFor: (
  entityId: string,
  state: State,
  parentKey?: string,
) => OpenChoice[] = () => {
  throw new Error("not implemented");
};

/**
 * Every `character/*` slot the engine opens on `state` (BUILD-004 to BUILD-015): `character/ancestry`,
 * `character/heritage`, `character/background`, `character/class`, `character/deity`, `character/patron-deity`
 * and `character/divine-skill` when they open, `character/free-boosts`, `character/alternate-ancestry-boosts`,
 * `character/voluntary-flaws`, `character/additional-skills`, and `character/<category>-feat-<n>` for each level-1
 * progression feat slot. Options come from `state.entities`.
 */
export const openCharacterSlots: (state: State) => OpenChoice[] = () => {
  throw new Error("not implemented");
};
