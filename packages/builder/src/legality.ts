// Pick legality (BUILD-017). Feat pools and option `when` are judged in the fixed point (`prerequisites.ts`), never
// here.
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { compareChoices } from "./keys.ts";
import { traitName, traitNames } from "./pools.ts";
import {
  CHARACTER,
  characterSlots,
  entitySlots,
  pickKey,
  progressionOf,
  type SlotDef,
  show,
} from "./slots.ts";
import type { State } from "./state.ts";
import type { BuildProblem, OpenChoice, Pick, ProblemKind } from "./types.ts";

/** The slot def behind `choice`, rebuilt from the same state. */
function defOf(choice: OpenChoice, state: State): SlotDef | undefined {
  const { defs } =
    choice.grantor === CHARACTER
      ? characterSlots(state)
      : entitySlots(
          choice.grantor,
          state,
          choice.via,
          choice.slot.slice(choice.grantor.length + 1),
        );
  return defs.find((d) => d.key === choice.key);
}

/** The feat a pick names, when it names one. */
function featOf(pick: Pick, state: State): Entity | undefined {
  const e = typeof pick === "string" ? state.entities.get(pick) : undefined;
  return e?.body.case === "feat" ? e : undefined;
}

/** The lineage trait the progression names, when it names one. */
function lineageTraitOf(state: State): string | undefined {
  const p = progressionOf(state);
  return p?.body.case === "progression" && p.body.value.lineageTrait !== ""
    ? traitName(p.body.value.lineageTrait)
    : undefined;
}

/**
 * Whether `entity` is a lineage feat: it carries the progression's lineage trait.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Versatile Heritages › Playing a Versatile Heritage › Lineage Feats
 */
export function isLineageFeat(
  entity: Entity | undefined,
  state: State,
): boolean {
  const lineage = lineageTraitOf(state);
  return (
    entity?.body.case === "feat" &&
    lineage !== undefined &&
    traitNames(entity).has(lineage)
  );
}

/** Whether choice `a` comes before choice `b` in the order of choices. */
const comesBefore = (a: string, b: string, state: State): boolean =>
  compareChoices(
    { address: state.itemAddresses?.get(a), key: a },
    { address: state.itemAddresses?.get(b), key: b },
  ) < 0;

/**
 * Whether the feat `featId` is held before choice `key`: by a fixed grant that applies (which comes first), or by a
 * pick in a choice that comes before it.
 *
 * Modelling choice: a clash goes to the fixed grant, then to the first choice (`compareChoices`), then to the earlier
 * pick; the order is total and needs no application order.
 *
 * Known limit: two feats that grant each other, directly or through other feats, refuse each other when both are picked
 * in one choice: each pick is a duplicate of the other's grant. Neither applies, whatever their prerequisites. It takes
 * two such feats that aren't repeatable.
 */
function heldBefore(featId: string, key: string, state: State): boolean {
  if (state.fixedFeats?.has(featId) === true) return true;
  for (const [k, picks] of state.choicePicks) {
    if (picks.includes(featId) && comesBefore(k, key, state)) return true;
  }
  return false;
}

/**
 * Splits the stored `picks` of `choice` into the legal ones that apply and one problem per other pick. A picked
 * entity's kind, traits, rarity and level are read from `state.entities`. Option `when` is judged in the fixed point
 * (`prerequisites.ts`), never here. A choice a preset fills applies the preset's picks, and every stored pick is
 * `illegal-pick`. `stored` gives the stored positions of `picks` when some are left out.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Versatile Heritages › Playing a Versatile Heritage › Lineage Feats
 * Modelling choice: a feat without `repeatable` is taken at most once (RULING-013).
 * Modelling choice: excess picks are a problem and legal picks apply in stored order up to the count (RULING-016).
 */
export const checkPicks = (
  choice: OpenChoice,
  picks: readonly Pick[],
  state: State,
  stored?: readonly number[],
): { legal: Pick[]; problems: BuildProblem[] } => {
  const def = defOf(choice, state);
  if (def !== undefined) return judgePicks(def, picks, state, stored);
  const { problems, report } = reporter(choice.key, picks);
  picks.forEach((p, i) =>
    report(
      "orphaned-pick",
      i,
      `Pick ${show(p)} is in slot ${show(choice.slot)}, which is not open.`,
    ),
  );
  return { legal: [], problems };
};

/** A problem list, and how to add one for the pick at an index. */
function reporter(key: string, picks: readonly Pick[]) {
  const problems: BuildProblem[] = [];
  const report = (kind: ProblemKind, index: number, message: string): void => {
    const pick = picks[index];
    problems.push({
      kind,
      severity: "error",
      key,
      pick: index,
      ...(typeof pick === "string" ? { entityId: pick } : {}),
      message,
    });
  };
  return { problems, report };
}

/**
 * `checkPicks` for a slot already worked out: one of the character's, or an owned item's (BUILD-035).
 *
 * Known limit: prerequisites are not known here, so a lineage feat that is dropped for a false one still counts, and a
 * second lineage feat after it in the same choice is refused. It takes a choice of two or more feats that admits a
 * lineage feat with a prerequisite.
 */
export function judgePicks(
  def: SlotDef,
  picks: readonly Pick[],
  state: State,
  stored?: readonly number[],
): { legal: Pick[]; problems: BuildProblem[] } {
  const { problems, report } = reporter(def.key, picks);
  if (def.preset !== undefined) {
    picks.forEach((p, i) =>
      report(
        "illegal-pick",
        i,
        `Pick ${show(p)} of slot ${show(def.slot)} is not needed: the slot is filled for you.`,
      ),
    );
    return { legal: [...def.preset.picks], problems };
  }

  const isLineage = (e: Entity | undefined): boolean => isLineageFeat(e, state);
  const lineageHeld = (featId: string): boolean => {
    const held = new Set([
      ...state.granted.keys(),
      ...[...state.choicePicks.values()]
        .flat()
        .filter((p) => typeof p === "string"),
    ]);
    for (const id of held) {
      if (
        id !== featId &&
        isLineage(state.entities.get(id)) &&
        heldBefore(id, def.key, state)
      )
        return true;
    }
    return false;
  };
  // Other instances of the same slot (the same entity granted again), which a distinct-across-instances choice
  // must not repeat; one that a preset fills keeps a shared pick, else the first in the order of choices.
  // Modelling choice: the choices of owned items are settled one item at a time, so only their order counts.
  const isItems = (key: string) => state.itemAddresses?.has(key) === true;
  const goesFirst = (key: string): boolean =>
    comesBefore(key, def.key, state) ||
    (key !== def.key &&
      !isItems(key) &&
      !isItems(def.key) &&
      state.openDefs?.get(key)?.preset !== undefined);
  const otherInstances = def.distinctAcrossInstances
    ? new Set(
        [...state.choicePicks]
          .filter(
            ([k]) =>
              (k === `${def.slot}@1` || k.endsWith(`>${def.slot}@1`)) &&
              goesFirst(k),
          )
          .flatMap(([, ps]) => ps.map(pickKey)),
      )
    : new Set<string>();

  const legal: Pick[] = [];
  const taken = new Set<string>();
  let spent = 0;
  let full = false;
  picks.forEach((pick, index) => {
    const absent = def.absent?.(pick);
    if (absent === "orphaned")
      report(
        "orphaned-pick",
        index,
        `Pick ${show(pick)} of slot ${show(def.slot)} is not in the inventory.`,
      );
    if (absent !== undefined) return;
    const reason = def.accept(pick, stored?.[index] ?? index);
    if (reason !== undefined) {
      report(
        "illegal-pick",
        index,
        `Pick ${show(pick)} is not legal in slot ${show(def.slot)}: ${reason}.`,
      );
      return;
    }
    const k = pickKey(pick);
    if (taken.has(k)) {
      report(
        "illegal-pick",
        index,
        `Pick ${show(pick)} is repeated in slot ${show(def.slot)}.`,
      );
      return;
    }
    if (otherInstances.has(k)) {
      report(
        "illegal-pick",
        index,
        `Pick ${show(pick)} of slot ${show(def.slot)} is already picked by another instance.`,
      );
      return;
    }
    const feat = featOf(pick, state);
    if (
      feat !== undefined &&
      !(feat.body.case === "feat" && feat.body.value.repeatable) &&
      heldBefore(feat.id, def.key, state)
    ) {
      report(
        "duplicate-feat",
        index,
        `Feat ${show(feat.id)} is already taken and cannot be taken again.`,
      );
      return;
    }
    if (
      isLineage(feat) &&
      (lineageHeld(feat?.id ?? "") ||
        legal.some((p) => isLineage(featOf(p, state))))
    ) {
      report(
        "lineage-limit",
        index,
        `Feat ${show(feat?.id)} is a second lineage feat; a character has at most one.`,
      );
      return;
    }
    if (def.budget !== undefined) {
      const cost = def.cost(pick);
      if (full || spent + cost > def.budget) {
        full = true;
        report(
          "too-many-picks",
          index,
          `Pick ${show(pick)} goes over the budget of slot ${show(def.slot)}.`,
        );
        return;
      }
      spent += cost;
    } else if (def.count !== undefined && legal.length >= def.count) {
      report(
        "too-many-picks",
        index,
        `Pick ${show(pick)} is more than slot ${show(def.slot)} takes.`,
      );
      return;
    }
    taken.add(k);
    legal.push(pick);
  });
  return { legal, problems };
}
