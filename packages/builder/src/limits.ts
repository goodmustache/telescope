/** The character's hands, and how many items it can implant and invest (BUILD-038). */

import type { Gear } from "./gear.ts";
import { computeStat } from "./pipeline.ts";
import type { BuildProblem, HandsSheet, Limits } from "./types.ts";

/** Modelling choice: no item holds a hand, so none is used. */
export function hands(gear: Gear): {
  value: HandsSheet;
  problems: readonly BuildProblem[];
} {
  return {
    value: {
      total: gear.loadout.hands,
      used: 0,
      unverified: gear.loadout.handsUnverified,
      parts: [],
    },
    problems: [],
  };
}

/** Modelling choice: no limit is worked out, so both are zero and no item counts against them. */
export function limits(gear: Gear): {
  value: Limits;
  problems: readonly BuildProblem[];
} {
  return {
    value: {
      implants: {
        used: 0,
        max: computeStat("implants", [], [], gear.state, () => false),
        unverified: false,
      },
      invested: { used: 0, max: 0, unverified: false },
    },
    problems: [],
  };
}
