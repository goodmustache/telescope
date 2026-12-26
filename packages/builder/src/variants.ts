// Active variant rules (BUILD-028).
import {
  Automation,
  type Entity,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { compareStrings } from "./keys.ts";
import { dataProblem, show } from "./slots.ts";
import type { State } from "./state.ts";
import type { BuildProblem, ModifierLine, Sheet, Stat } from "./types.ts";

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
 * Whether the sheet's numbers hold under the active variants that take bonuses away from items. The numbers keep the
 * bonuses: the sheet is marked instead, with one problem in all.
 *
 * Rules: Starfinder GM Core › Building Games › Variant Rules › Automatic Bonus Progression
 * Modelling choice: numbers with bonuses the variant takes away are shown as unreliable, never silently wrong
 * (RULING-009).
 */
export function removedItemBonuses(
  sheet: Sheet,
  state: State,
): { reliable: boolean; problems: readonly BuildProblem[] } {
  const variant = [...state.granted.keys()]
    .filter((id) => {
      const body = state.entities.get(id)?.body;
      return body?.case === "variant" && body.value.removesItemBonuses;
    })
    .toSorted(compareStrings)[0];
  if (variant === undefined || !statsOf(sheet).some(hasItemBonus))
    return { reliable: true, problems: [] };
  return {
    reliable: false,
    problems: [
      {
        kind: "item-bonus-removed",
        severity: "warning",
        entityId: variant,
        message: `Variant rule ${show(variant)} takes item bonuses away, but the sheet's numbers still have them, so they may be wrong.`,
      },
    ],
  };
}

type Modified = Pick<Stat, "id"> & {
  readonly modifiers: readonly Omit<ModifierLine, "unverified">[];
};

/** Every roll and DC of the sheet, whose item bonuses the variant replaces; Hit Points, Speed and the limits are none. */
const statsOf = (sheet: Sheet): Modified[] =>
  [
    ...[...sheet.stats.values()].filter(({ id }) => id !== "hp.max"),
    { id: "initiative", modifiers: sheet.initiative },
    ...sheet.strikes.flatMap((s) => [s.attack, s.damage.bonus]),
    ...sheet.areaAttacks.flatMap((a) => [a.dc, a.damage?.bonus]),
  ].filter((s) => s !== undefined);

/** Whether an item bonus other than armor's own AC counts in the stat, or could in play. */
const hasItemBonus = ({ id, modifiers }: Modified): boolean =>
  modifiers.some(
    ({ bonusType, effectId, status, value }) =>
      bonusType === "item" &&
      !(id === "ac" && effectId.startsWith("item:")) &&
      // A situational line whose value only play decides has 0.
      (status === "situational"
        ? value >= 0
        : status === "applied" && value > 0),
  );
