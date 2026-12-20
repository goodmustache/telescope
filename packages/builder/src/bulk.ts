/** The Bulk the character carries and its limits (BUILD-038). */

import type { Gear } from "./gear.ts";
import { computeStat } from "./pipeline.ts";
import type { BuildProblem, BulkSheet } from "./types.ts";

/** Modelling choice: no Bulk is worked out, so nothing is carried and the limits are zero. */
export function carriedBulk(gear: Gear): {
  value: BulkSheet;
  problems: readonly BuildProblem[];
} {
  const limit = (id: string) =>
    computeStat(id, [], [], gear.state, () => false);
  return {
    value: {
      carried: 0,
      unverified: false,
      encumbered: limit("encumbered"),
      maximum: limit("maximum"),
      lines: [],
    },
    problems: [],
  };
}
