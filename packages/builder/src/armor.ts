/** AC, and what the armor's and shields' own statistics do to the other stats (BUILD-038). */

import type { Gear } from "./gear.ts";
import { type ArmorSheet, computeStat } from "./pipeline.ts";
import { attributePart, rankPart, reachesAc, TEN } from "./stats.ts";
import { armorRank } from "./training.ts";
import type { BuildProblem } from "./types.ts";

/**
 * AC without armor.
 *
 * Rules: Starfinder Player Core › Playing the Game › Checks › Defenses › Armor Class
 * Modelling choice: no armor counts, so AC uses unarmored defense proficiency and every `UNARMORED` modifier.
 */
export function armorClass(gear: Gear): {
  value: ArmorSheet;
  problems: readonly BuildProblem[];
} {
  const { state, ranks, sources, unverified } = gear;
  const base = [
    TEN,
    attributePart(state, "dexterity"),
    rankPart(ranks, armorRank(ranks, undefined)),
  ];
  return {
    value: {
      value: computeStat(
        "ac",
        base,
        sources,
        state,
        reachesAc,
        undefined,
        unverified,
      ),
      sources: [],
    },
    problems: [],
  };
}
