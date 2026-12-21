/**
 * What the functions that work out the numbers of owned items take: the file, the effective items and the sheet's
 * sources, after every stage that can change them.
 */

import type { CharacterFile } from "@telescope/character";
import type { EffectiveItem } from "./effective.ts";
import type { Loadout } from "./loadout.ts";
import type { Address } from "./owned.ts";
import type { ModifierSource } from "./pipeline.ts";
import type { State } from "./state.ts";

export interface Gear {
  readonly file: CharacterFile;
  /** The items with a body, by address. */
  readonly items: ReadonlyMap<Address, EffectiveItem>;
  /** The state that holds the items' picks, and no training of theirs: predicates and values read this one. */
  readonly state: State;
  /** `state` with the trainings that items give: only the proficiency ranks the sheet shows read it (BUILD-037). */
  readonly ranks: State;
  /** Every source of the sheet. */
  readonly sources: readonly ModifierSource[];
  readonly loadout: Loadout;
  /** The addresses of the items that stand unverified (BUILD-033), those without a body included. */
  readonly unverifiedItems: ReadonlySet<Address>;
  /** The entities that stand unverified, for `computeStat`. */
  readonly unverified: ReadonlySet<string>;
}
