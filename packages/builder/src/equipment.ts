// The equipment hook (BUILD-029): equipped items' effects as modifier sources.
import { Activation } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import type { ModifierSource } from "./pipeline.ts";
import { evaluate } from "./predicate.ts";
import { dataProblem, show } from "./slots.ts";
import type { State } from "./state.ts";
import type { BuildOptions, BuildProblem, EquipState } from "./types.ts";

/**
 * Whether an effect of `activation` applies to an item in `state`.
 *
 * Rules: Starfinder Player Core › Equipment › Magic Items › Investing Magic Items
 * Rules: Starfinder Player Core › Equipment › Items and Sizes › Wielding Items
 * Modelling choice: `WHILE_EQUIPPED` merges worn, held and carried, so it applies in every listed state (RULING-021).
 */
export function appliesWhile(
  activation: Activation,
  state: EquipState,
): boolean {
  switch (activation) {
    case Activation.WHILE_EQUIPPED:
      return true;
    case Activation.WHILE_INVESTED:
      return state === "invested";
    case Activation.WHILE_WIELDED:
      return state === "wielded";
    default:
      return false;
  }
}

/**
 * The modifier sources of the listed items, in list order: each `WHILE_*` effect whose activation the item's state
 * meets, with its `when` read on the final state. An item the ruleset lacks is one `data` problem.
 */
export function equipmentSources(
  equipment: BuildOptions["equipment"],
  entities: ReadonlyMap<string, Entity>,
  state: State,
): { sources: ModifierSource[]; problems: BuildProblem[] } {
  const sources: ModifierSource[] = [];
  const problems: BuildProblem[] = [];
  for (const item of equipment ?? []) {
    const e = entities.get(item.entityId);
    if (e === undefined) {
      problems.push(
        dataProblem(
          item.entityId,
          `Equipped item ${show(item.entityId)} is not in the ruleset.`,
        ),
      );
      continue;
    }
    for (const effect of e.effects) {
      if (!appliesWhile(effect.activation, item.state)) continue;
      const truth =
        effect.when === undefined
          ? true
          : evaluate(effect.when, state, Number.POSITIVE_INFINITY, {
              entityId: e.id,
            });
      sources.push({ effect, source: e.id, truth, unverified: false });
    }
  }
  return { sources, problems };
}
