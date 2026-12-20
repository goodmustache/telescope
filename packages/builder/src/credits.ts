/** The character's budget and what the owned items cost (BUILD-038). */

import type { Gear } from "./gear.ts";
import type { BuildProblem, Wealth } from "./types.ts";

/** Modelling choice: no item's price counts, so nothing is spent. */
export const wealth: (gear: Gear) => {
  value: Wealth;
  problems: readonly BuildProblem[];
} = () => ({
  value: {
    budget: 0,
    spent: 0,
    left: 0,
    upb: 0,
    unverified: false,
    budgetParts: [],
    lines: [],
  },
  problems: [],
});
