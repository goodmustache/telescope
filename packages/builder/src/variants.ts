// Active variant rules (BUILD-028).
import {
  Automation,
  type Entity,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { compareStrings } from "./keys.ts";
import { dataProblem, show } from "./slots.ts";
import type { State } from "./state.ts";
import type { BuildProblem, Sheet } from "./types.ts";

/**
 * The active variants of `ids` in id order, with their problems: a `data` problem for an id that names no variant
 * entity, and a `variant-not-automated` problem for each variant whose `automation` is not `AUTOMATION_FULL` (unset
 * included), which makes the sheet unreliable. A variant applies generically, like any granted entity: its passive
 * effects and its feat slots.
 *
 * Rules: Starfinder GM Core › Building Games › Variant Rules › Proficiency Without Level
 * Rules: Starfinder GM Core › Building Games › Variant Rules › Skill Paragon
 * Modelling choice: a variant the data does not fully automate makes every number unreliable, never silently wrong
 * (RULING-009).
 */
export function activeVariants(
  ids: readonly string[],
  entities: ReadonlyMap<string, Entity>,
): { variants: Entity[]; problems: BuildProblem[]; reliable: boolean } {
  const variants: Entity[] = [];
  const problems: BuildProblem[] = [];
  let reliable = true;
  for (const id of [...new Set(ids)].toSorted(compareStrings)) {
    const e = entities.get(id);
    if (e?.body.case !== "variant") {
      problems.push(
        dataProblem(
          id,
          `Active variant ${show(id)} is not a variant rule of the ruleset.`,
        ),
      );
      continue;
    }
    variants.push(e);
    if (e.automation !== Automation.FULL) {
      reliable = false;
      problems.push({
        kind: "variant-not-automated",
        severity: "warning",
        entityId: id,
        message: `Variant rule ${show(id)} is not fully automated, so the sheet's numbers may be wrong.`,
      });
    }
  }
  return { variants, problems, reliable };
}

/**
 * Whether the sheet's numbers hold under the active variants that take bonuses away from items.
 *
 * Modelling choice: no variant is checked here, so every number holds.
 */
export const removedItemBonuses: (
  sheet: Sheet,
  state: State,
) => { reliable: boolean; problems: readonly BuildProblem[] } = () => ({
  reliable: true,
  problems: [],
});
