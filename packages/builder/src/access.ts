// Access to uncommon items, which options of the character give (BUILD-059).
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { Rarity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { ItemMatch } from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import type { GraphRun, Instance } from "./graph.ts";
import { type ItemView, itemMatches } from "./match.ts";
import { listedView } from "./owned.ts";
import { picksAt } from "./predicate.ts";
import { effectApplies, isUncommon, type Named } from "./slots.ts";
import type { Pick } from "./types.ts";

/** A `GrantAccess` effect that applies. */
export interface AccessGrant {
  /** It covers the uncommon items that one of these matches. */
  readonly items: readonly ItemMatch[];
  readonly characterLevel: number;
  /** The picks of a choice of the instance that gives it. */
  readonly picks: (choiceId: string) => readonly Pick[];
}

/**
 * What gives access: the effects that apply on the final state of the first walk, `run`, unless their instance or one
 * above it is unverified or comes from an uncommon pick. `unverified` says it of each instance by its own placement.
 */
export function verifiedAccess(
  run: GraphRun,
  unverified: readonly boolean[],
): readonly AccessGrant[] {
  const { instances, state } = run;
  const doubted = new Set(instances.filter((_, i) => unverified[i]));
  const isDoubted = (instance: Instance | undefined): boolean =>
    instance !== undefined &&
    (instance.uncommonPick ||
      doubted.has(instance) ||
      isDoubted(instance.parent));
  return instances.flatMap((instance) => {
    const { entity, owner, skipped } = instance;
    if (skipped === true) return [];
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
    return given.length === 0 || isDoubted(instance) ? [] : given;
  });
}

/**
 * Whether the rarity of an item that is bought or picked leaves it unverified. `view` is what a match reads of it.
 *
 * Rules: Starfinder Player Core › Equipment (p. 233)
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

/** Whether `pick` is of an uncommon or rarer entity (RULING-012), other than an item that `access` covers. */
export function isUnverifiedPick(
  at: Named,
  access: readonly AccessGrant[],
  pick: Pick,
): boolean {
  if (!isUncommon(at, pick)) return false;
  const entry =
    typeof pick === "object" && "owned" in pick
      ? at.owned?.get(pick.owned)
      : undefined;
  const view = typeof entry === "object" ? entry : undefined;
  const entity = at.entities.get(
    view?.itemId ?? (typeof pick === "string" ? pick : ""),
  );
  return (
    entity === undefined ||
    isDoubtedItem(entity, view ?? listedView(entity), access)
  );
}
