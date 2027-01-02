// Access to uncommon items, which options of the character give (BUILD-059).
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import {
  type ItemGrade,
  Rarity,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { ItemMatch } from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import type { PlacementInfo } from "./graph-placements.ts";
import type { GrantName, GraphRun } from "./graph.ts";
import { type ItemView, itemMatches } from "./match.ts";
import { listedView } from "./owned.ts";
import { inFeatPool } from "./pools.ts";
import { picksAt } from "./predicate.ts";
import { keepPlacement, nonMonotonePlacement } from "./prerequisites.ts";
import { effectApplies, isUncommon, type SlotDef } from "./slots.ts";
import { instanceKey, type State } from "./state.ts";
import type { Pick } from "./types.ts";

/** A `GrantAccess` effect that applies. */
export interface AccessGrant {
  /** It covers the uncommon items that one of these matches. */
  readonly items: readonly ItemMatch[];
  readonly characterLevel: number;
  /** The picks of a choice of the instance that gives it. */
  readonly picks: (choiceId: string) => readonly Pick[];
}

/** Whether the prerequisite of a grant whose placement isn't judged holds on `state`, and verifiably. */
export function holdsVerified(
  check: PlacementInfo["check"],
  state: State,
): boolean {
  // A non-monotone prerequisite that is false keeps its feat, with a problem (BUILD-019).
  return (
    keepPlacement(check, state, inFeatPool) === true &&
    nonMonotonePlacement(check, state) !== "situational"
  );
}

/** The instances of the first walk, `run`, that some grant gives with nothing unverified in it or above it. */
function verifiedInstances(
  run: GraphRun,
  unverified: readonly boolean[],
): ReadonlySet<GrantName> {
  const under = new Map<GrantName | undefined, GrantName[]>();
  const gives = (grantor: GrantName | undefined, name: GrantName): void => {
    const given = under.get(grantor);
    if (given === undefined) under.set(grantor, [name]);
    else given.push(name);
  };
  for (const [i, { name, parent, uncommonPick }] of run.instances.entries())
    if (unverified[i] !== true && !uncommonPick) gives(parent?.name, name);
  for (const [own, grantor] of run.mergedUnder) {
    const into = run.merged.get(own);
    const check = run.mergedChecks.get(own);
    if (
      into !== undefined &&
      (check === undefined || holdsVerified(check, run.state))
    )
      gives(grantor, into);
  }
  // From the roots down, so a grant cycle doesn't vouch for itself.
  const found = new Set<GrantName>();
  const next = [...(under.get(undefined) ?? [])];
  for (let name = next.pop(); name !== undefined; name = next.pop()) {
    if (found.has(name)) continue;
    found.add(name);
    next.push(...(under.get(name) ?? []));
  }
  return found;
}

/**
 * What gives access: the effects that apply on the final state of the first walk, `run`, of the instances that some
 * grant gives without anything unverified or an uncommon pick. `unverified` says it of each instance by its own
 * placement.
 */
export function verifiedAccess(
  run: GraphRun,
  unverified: readonly boolean[],
): readonly AccessGrant[] {
  const { instances, state } = run;
  let verified: ReadonlySet<GrantName> | undefined;
  return instances.flatMap(({ name, entity, owner, skipped }) => {
    // A temporary copy that a permanent one replaces is skipped, but gives the same.
    if (
      skipped === true &&
      state.instances?.get(instanceKey(owner))?.unapplied !== true
    )
      return [];
    const given = entity.effects.flatMap((effect) =>
      effect.kind.case === "grantAccess" && effectApplies(effect, state, owner)
        ? [
            {
              items: effect.kind.value.items,
              characterLevel: state.level,
              picks: (choiceId: string) => picksAt(state, owner, choiceId),
            },
          ]
        : [],
    );
    if (given.length === 0) return [];
    verified ??= verifiedInstances(run, unverified);
    return verified.has(name) ? given : [];
  });
}

/**
 * Whether the rarity of an item that is bought or picked leaves it unverified. `view` is what a match reads of it.
 *
 * Rules: Starfinder Player Core › Equipment
 */
export function isDoubtedItem(
  { rarity }: Entity,
  view: ItemView | undefined,
  access: readonly AccessGrant[],
): boolean {
  if (rarity <= Rarity.COMMON) return false;
  if (rarity !== Rarity.UNCOMMON || view === undefined) return true;
  return !access.some(({ items, ...ctx }) =>
    items.some((match) => itemMatches(match, view, ctx)),
  );
}

/** The grades of the grants on `state` that give the picks of `def`; 0 where a grant names none. */
function grantedGrades(
  state: State,
  { grantor, slot, via }: SlotDef,
): readonly ItemGrade[] {
  const owner = { entityId: grantor, ...(via === undefined ? {} : { via }) };
  const effects = state.entities.get(grantor)?.effects ?? [];
  return effects.flatMap((effect) => {
    const { kind } = effect;
    return kind.case === "grantEntity" &&
      kind.value.source.case === "choiceId" &&
      slot === `${grantor}/${kind.value.source.value}` &&
      effectApplies(effect, state, owner)
      ? [kind.value.grade]
      : [];
  });
}

const allowsUncommon = (def: SlotDef | undefined): boolean =>
  def?.languageGrant?.allowsUncommon === true;

/**
 * `isUnverifiedPick` for a choice `def` of an owned item, which reads a picked item at its default grade: what gives
 * the picks is the item, not a grant of the graph.
 */
export const isUnverifiedItemPick = (
  at: State,
  access: readonly AccessGrant[],
  pick: Pick,
  def: SlotDef | undefined,
): boolean => !allowsUncommon(def) && isUnverifiedPick(at, access, pick);

/**
 * Whether `pick`, in the choice `def`, is of an uncommon or rarer entity (RULING-012), other than an item that
 * `access` covers at the grade of each grant of the choice's picks that applies, and a language that the effect of the
 * choice allows.
 *
 * Rules: Starfinder Player Core › Feats › Multilingual
 */
export function isUnverifiedPick(
  at: State,
  access: readonly AccessGrant[],
  pick: Pick,
  def?: SlotDef,
): boolean {
  if (allowsUncommon(def) || !isUncommon(at, pick)) return false;
  const entry =
    typeof pick === "object" && "owned" in pick
      ? at.owned?.get(pick.owned)
      : undefined;
  const view = typeof entry === "object" ? entry : undefined;
  const entity = at.entities.get(
    view?.itemId ?? (typeof pick === "string" ? pick : ""),
  );
  if (entity === undefined) return true;
  const grades = def === undefined ? [] : grantedGrades(at, def);
  const views =
    view === undefined && grades.length > 0
      ? grades.map((grade) => listedView(entity, grade))
      : [view ?? listedView(entity)];
  return views.some((v) => isDoubtedItem(entity, v, access));
}
