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
  const host = itemOf(owner, state, entries)?.item.host;
  for (const { item, view } of entries.values()) {
    const inState =
      states.length === 0
        ? item.effectiveState !== "elsewhere"
        : states.includes(item.effectiveState);
    if (
      inState &&
      (picked === undefined || isPicked(picked, view)) &&
      itemMatches(term.items, view, {
        characterLevel: state.level,
        picks,
        self: item.address === host,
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
