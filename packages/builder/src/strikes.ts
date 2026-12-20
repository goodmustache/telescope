/** The Strikes of the wielded weapons and the unarmed attacks (BUILD-038). */

import type { Gear } from "./gear.ts";
import type { BuildProblem, Strike } from "./types.ts";

/** Modelling choice: no Strike is worked out. */
export const strikes: (gear: Gear) => {
  value: readonly Strike[];
  problems: readonly BuildProblem[];
} = () => ({ value: [], problems: [] });
