// Pick legality (BUILD-017). Feat pools and option `when` are judged in the fixed point (`prerequisites.ts`), never
// here.
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { compareStrings } from "./keys.ts";
import { traitName, traitNames } from "./pools.ts";
import {
  CHARACTER,
  effectApplies,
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
      : entitySlots(choice.grantor, state, choice.via);
  return defs.find((d) => d.key === choice.key);
}

/** The feat a pick names, when it names one. */
function featOf(pick: Pick, state: State): Entity | undefined {
  const e = typeof pick === "string" ? state.entities.get(pick) : undefined;
  return e?.body.case === "feat" ? e : undefined;
}

/**
 * Whether an applying effect of a granted entity grants feat `featId` by id (a `GrantEntity` with `entityId`): a
 * fixed grant, which no pick gives and which `state.choicePicks` therefore never hides.
 */
function fixedGrant(featId: string, state: State): boolean {
  for (const { entity } of state.granted.values()) {
    for (const effect of entity.effects) {
      const k = effect.kind;
      if (
        k.case === "grantEntity" &&
        k.value.source.case === "entityId" &&
        k.value.source.value === featId &&
        effectApplies(effect, entity.id, state, { entityId: entity.id })
      ) {
        return true;
      }
    }
  }
  return false;
}

/** The entity that owns choice `key` (`[via>]<entity id>/<choice id>@1`); `character` for the engine's slots. */
function keyOwner(key: string): string {
  const tail = key.slice(key.lastIndexOf(">") + 1);
  return tail.slice(0, tail.indexOf("/"));
}

/**
 * Whether the feat `featId` is held before choice `key`: by a fixed grant (which comes first), by a granted entry whose
 * grantor holds it through no pick, or by a pick in a choice whose key sorts before `key`.
 *
 * Modelling choice: a clash goes to the fixed grant, then to the choice whose key sorts first, then to the earlier
 * pick; the order is total and needs no application order.
 */
function heldBefore(featId: string, key: string, state: State): boolean {
  if (fixedGrant(featId, state)) return true;
  const grantor = state.granted.get(featId)?.grantor;
  let pickedByGrantor = false;
  for (const [k, picks] of state.choicePicks) {
    if (!picks.includes(featId)) continue;
    if (keyOwner(k) === grantor) pickedByGrantor = true;
    if (k !== key && compareStrings(k, key) < 0) return true;
  }
  return grantor !== undefined && !pickedByGrantor;
}

/**
 * Splits the stored `picks` of `choice` into the legal ones that apply and one problem per other pick. A picked
 * entity's kind, traits, rarity and level are read from `state.entities`. Option `when` is judged in the fixed point
 * (`prerequisites.ts`), never here. A choice a preset fills applies the preset's picks, and every stored pick is
 * `illegal-pick`.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Versatile Heritages › Lineage Feats
 * Modelling choice: a feat without `repeatable` is taken at most once (RULING-013).
 * Modelling choice: excess picks are a problem and legal picks apply in stored order up to the count (RULING-016).
 */
export const checkPicks = (
  choice: OpenChoice,
  picks: readonly Pick[],
  state: State,
): { legal: Pick[]; problems: BuildProblem[] } => {
  const problems: BuildProblem[] = [];
  const report = (kind: ProblemKind, index: number, message: string): void => {
    const pick = picks[index];
    problems.push({
      kind,
      severity: "error",
      slot: choice.key,
      pick: index,
      ...(typeof pick === "string" ? { entityId: pick } : {}),
      message,
    });
  };
  const def = defOf(choice, state);
  if (def === undefined) {
    picks.forEach((p, i) =>
      report(
        "orphaned-pick",
        i,
        `Pick ${show(p)} is in slot ${show(choice.slot)}, which is not open.`,
      ),
    );
    return { legal: [], problems };
  }
  if (def.preset !== undefined) {
    picks.forEach((p, i) =>
      report(
        "illegal-pick",
        i,
        `Pick ${show(p)} of slot ${show(choice.slot)} is not needed: the slot is filled for you.`,
      ),
    );
    return { legal: [...def.preset.picks], problems };
  }

  const lineage = (() => {
    const p = progressionOf(state);
    return p?.body.case === "progression" && p.body.value.lineageTrait !== ""
      ? traitName(p.body.value.lineageTrait)
      : undefined;
  })();
  const isLineage = (e: Entity | undefined): boolean =>
    e !== undefined && lineage !== undefined && traitNames(e).has(lineage);
  const lineageHeld = (featId: string): boolean => {
    const held = new Set([
      ...state.granted.keys(),
      ...[...state.choicePicks.values()].flat().filter((p) => typeof p === "string"),
    ]);
    for (const id of held) {
      if (id !== featId && isLineage(state.entities.get(id)) && heldBefore(id, choice.key, state))
        return true;
    }
    return false;
  };
  // Other instances of the same slot (the same entity granted again), which a distinct-across-instances choice
  // must not repeat; the instance whose key sorts first keeps a shared pick.
  const otherInstances = def.distinctAcrossInstances
    ? new Set(
        [...state.choicePicks]
          .filter(
            ([k]) =>
              k !== choice.key &&
              compareStrings(k, choice.key) < 0 &&
              (k === `${def.slot}@1` || k.endsWith(`>${def.slot}@1`)),
          )
          .flatMap(([, ps]) => ps.map(pickKey)),
      )
    : new Set<string>();

  const legal: Pick[] = [];
  const taken = new Set<string>();
  let spent = 0;
  let full = false;
  picks.forEach((pick, index) => {
    const reason = def.accept(pick, index);
    if (reason !== undefined) {
      report(
        "illegal-pick",
        index,
        `Pick ${show(pick)} is not legal in slot ${show(choice.slot)}: ${reason}.`,
      );
      return;
    }
    const k = pickKey(pick);
    if (taken.has(k)) {
      report("illegal-pick", index, `Pick ${show(pick)} is repeated in slot ${show(choice.slot)}.`);
      return;
    }
    if (otherInstances.has(k)) {
      report(
        "illegal-pick",
        index,
        `Pick ${show(pick)} of slot ${show(choice.slot)} is already picked by another instance.`,
      );
      return;
    }
    const feat = featOf(pick, state);
    if (
      feat !== undefined &&
      !(feat.body.case === "feat" && feat.body.value.repeatable) &&
      heldBefore(feat.id, choice.key, state)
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
      (lineageHeld(feat?.id ?? "") || legal.some((p) => isLineage(featOf(p, state))))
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
          `Pick ${show(pick)} goes over the budget of slot ${show(choice.slot)}.`,
        );
        return;
      }
      spent += cost;
    } else if (def.count !== undefined && legal.length >= def.count) {
      report(
        "too-many-picks",
        index,
        `Pick ${show(pick)} is more than slot ${show(choice.slot)} takes.`,
      );
      return;
    }
    taken.add(k);
    legal.push(pick);
  });
  return { legal, problems };
};
