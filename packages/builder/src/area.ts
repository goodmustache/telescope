/** The Area Fire and Auto-Fire attacks of the wielded weapons (BUILD-038). */

import type { Gear } from "./gear.ts";
import type { AreaAttack, BuildProblem } from "./types.ts";

/** Modelling choice: no area attack is worked out. */
export const areaAttacks: (gear: Gear) => {
  value: readonly AreaAttack[];
  problems: readonly BuildProblem[];
} = () => ({ value: [], problems: [] });
