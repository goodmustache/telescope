// The `GEAR` term of a predicate, which asks for an item in the loadout (BUILD-037).
import { ItemState } from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import type { Term } from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import type { Loadout, LoadoutEntry } from "./loadout.ts";
import { isPicked, itemMatches } from "./match.ts";
import { itemOf, picksAt } from "./predicate.ts";
import type { Owner, State } from "./state.ts";

/**
 * Whether the character has gear the term asks for, judged by its printed statistics.
 *
 * Modelling choice: an effect that changes items can itself ask for gear, so the term reads no changed statistic and
 * effects can't depend on each other in a circle.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 * Modelling choice: an item whose slot keeps its effects on counts as used the way they ask, so for its own effects it is
 * in any state (RULING-021).
 */
export function hasGear(
  term: Term,
  state: State,
  owner: Owner,
  { entries }: Loadout,
): boolean {
  if (term.items === undefined) return false;
  const picks = (choiceId: string) => picksAt(state, owner, choiceId);
  const picked = term.choiceId === "" ? undefined : picks(term.choiceId);
  const states = term.states.map((s) => ItemState[s]?.toLowerCase());
  const own = itemOf(owner, state, entries)?.item;
  for (const { item, view } of entries.values()) {
    const inState =
      states.length === 0
        ? item.effectiveState !== "elsewhere"
        : states.includes(item.effectiveState) ||
          (item.keptOn === true && item.address === own?.address);
    if (
      inState &&
      (picked === undefined || isPicked(picked, view)) &&
      itemMatches(term.items, view, {
        characterLevel: state.level,
        picks,
        self: item.address === own?.host,
        ...hostOf(item, entries),
      })
    )
      return true;
  }
  return false;
}

const hostOf = (
  { host }: LoadoutEntry["item"],
  entries: Loadout["entries"],
): { host?: LoadoutEntry["view"] } => {
  const entry = host === undefined ? undefined : entries.get(host);
  return entry === undefined ? {} : { host: entry.view };
};
