// The choices of an owned item and the stored picks that answer them (BUILD-035).
import { type AccessGrant, isUnverifiedPick } from "./access.ts";
import { choiceKey, compareChoices, ownerChoiceKey } from "./keys.ts";
import { judgePicks } from "./legality.ts";
import type { OwnedItem } from "./owned.ts";
import { evaluate } from "./predicate.ts";
import {
  dataProblem,
  languageDef,
  type SlotDef,
  show,
  toChoices,
} from "./slots.ts";
import { choiceSetDef, type Preset, resolvePreset } from "./slots-choice.ts";
import type { Owner, State } from "./state.ts";
import type { BuildProblem, OpenChoice, Pick } from "./types.ts";

export interface ItemChoices {
  readonly choices: readonly OpenChoice[];
  /** The picks that apply, by `ownerChoiceKey` of the item (its address as `via`). */
  readonly picks: ReadonlyMap<string, readonly Pick[]>;
  readonly problems: readonly BuildProblem[];
}

/**
 * The choices `item` opens, the picks that answer them, and one problem per pick that answers none. `state` holds the
 * picks of the choices its presets read and, in `openDefs`, those choices. An item the graph applied has its choices
 * there, one on a companion has none computed, and a custom item has none, so each of its stored picks is a problem.
 */
export function itemChoices(item: OwnedItem, state: State): ItemChoices {
  const { entity, address } = item;
  if (
    item.viaGraph ||
    item.notComputed ||
    (entity === undefined && item.custom === undefined)
  )
    return { choices: [], picks: new Map(), problems: [] };
  const work = workOn(state);
  const { defs, problems } = settle(item, work, () => true);
  if (item.origin !== "granted")
    problems.push(
      ...unusedPicks(
        item,
        new Set(defs.map((d) => d.slot)),
        new Set(problems.flatMap((p) => p.key ?? [])),
      ),
    );
  return {
    choices: toChoices(defs, work),
    picks: new Map(defs.map((d) => [d.key, work.choicePicks.get(d.key) ?? []])),
    problems: problems.map((p) => ({ ...p, item: address })),
  };
}

/**
 * `state` with the picks that apply in the choices of `items`, in the order of choices: an item's address sorts before
 * those of its parts, so a part's preset reads its host's choice. `onlyVerified` leaves out the uncommon picks
 * (BUILD-049), other than those that `access` covers and the languages that their effect allows.
 */
export function withItemPicks(
  items: readonly OwnedItem[],
  state: State,
  onlyVerified = false,
  access: readonly AccessGrant[] = [],
): State {
  const work = workOn(state);
  const kept = (pick: Pick, { languageGrant }: SlotDef): boolean =>
    !onlyVerified ||
    languageGrant?.allowsUncommon === true ||
    !isUnverifiedPick(work, access, pick);
  for (const item of items.toSorted(compareChoices)) settle(item, work, kept);
  return work;
}

/** A state whose picks of owned items can still change. */
interface Work extends State {
  readonly choicePicks: Map<string, readonly Pick[]>;
  readonly itemAddresses: Map<string, string>;
  readonly openDefs: Map<string, SlotDef>;
  readonly faultyChoices: Set<string>;
}

const workOn = (state: State): Work => ({
  ...state,
  choicePicks: new Map(state.choicePicks),
  itemAddresses: new Map(state.itemAddresses),
  openDefs: new Map(state.openDefs),
  faultyChoices: new Set(state.faultyChoices),
});

/** Opens the choices of `item` on `work`, which takes the picks that apply and that `kept` lets through. */
function settle(
  item: OwnedItem,
  work: Work,
  kept: (pick: Pick, def: SlotDef) => boolean,
): Judged {
  const { entity, address } = item;
  if (entity === undefined || item.viaGraph || item.notComputed)
    return { defs: [], problems: [] };
  const owner: Owner = { entityId: entity.id, via: address };
  const { sets, problems } = choiceSets(item, owner);
  for (const { id } of sets)
    work.itemAddresses.set(ownerChoiceKey(owner, id), address);
  let judged: Judged = { defs: [], problems: [] };
  // A filter, count or `when` may read a choice listed after its own, so each pass reads the picks of the one before.
  for (let pass = 0; pass <= sets.length; pass++)
    judged = judgeAll(item, owner, sets, work, kept);
  problems.push(...judged.problems);
  for (const def of judged.defs) work.openDefs.set(def.key, def);
  for (const { kind, key } of problems)
    if (kind === "data" && key !== undefined) work.faultyChoices.add(key);
  return { defs: judged.defs, problems };
}

interface OpenSet {
  readonly id: string;
  readonly when: OwnedItem["effects"][number]["when"];
  /** The choice on the picks so far; undefined, with a problem, when it can't open. */
  readonly open: (work: Work, problems: BuildProblem[]) => SlotDef | undefined;
}

/** The choice sets and language choices of the item's effects that can open: each has an id of its own. */
function choiceSets(
  item: OwnedItem,
  owner: Owner,
): { sets: readonly OpenSet[]; problems: BuildProblem[] } {
  const { entityId } = owner;
  const problems: BuildProblem[] = [];
  const byId = new Map<string, OpenSet[]>();
  const add = (set: OpenSet): void => {
    byId.set(set.id, [...(byId.get(set.id) ?? []), set]);
  };
  for (const effect of item.effects) {
    const { id, kind, when } = effect;
    if (kind.case === "choiceSet") {
      const set = kind.value;
      add({
        id: set.id,
        when,
        open: (work, faults) =>
          choiceSetDef(
            set,
            entityId,
            owner,
            work,
            presetOf(item, owner, set.id, work),
            faults,
          ),
      });
    } else if (
      kind.case === "grantLanguage" &&
      kind.value.choiceCount !== undefined
    ) {
      const grant = kind.value;
      add({
        id,
        when,
        open: (work, faults) =>
          languageDef(effect, grant, entityId, owner, work, faults),
      });
    }
  }
  const sets: OpenSet[] = [];
  for (const [id, group] of byId) {
    if (id === "")
      problems.push(
        dataProblem(
          entityId,
          `A choice of ${show(entityId)} has no id, so it does not open.`,
        ),
      );
    else if (group.length > 1)
      problems.push(
        dataProblem(
          entityId,
          `${show(entityId)} has ${group.length} choices with the id ${show(id)}, so none opens.`,
          ownerChoiceKey(owner, id),
        ),
      );
    else sets.push(...group);
  }
  return { sets, problems };
}

interface Judged {
  readonly defs: SlotDef[];
  readonly problems: BuildProblem[];
}

/**
 * Opens each set on `work` and stores the picks that apply there. Only an entry at level 0 with no `via` answers a
 * choice of the item itself (CHAR-003).
 *
 * Modelling choice: a choice opens whether or not the item is worn or installed, so the player can answer it at any
 * time; only a `when` known to be false closes it.
 */
function judgeAll(
  item: OwnedItem,
  owner: Owner,
  sets: readonly OpenSet[],
  work: Work,
  kept: (pick: Pick, def: SlotDef) => boolean,
): Judged {
  const defs: SlotDef[] = [];
  const problems: BuildProblem[] = [];
  for (const { id, when, open } of sets) {
    const key = ownerChoiceKey(owner, id);
    const closed =
      when !== undefined &&
      evaluate(when, work, Number.POSITIVE_INFINITY, owner) === false;
    const def = closed ? undefined : open(work, problems);
    if (def === undefined) {
      work.choicePicks.delete(key);
      continue;
    }
    const answer =
      item.choices.find(
        (c) => c.via === undefined && c.level === 0 && c.slot === def.slot,
      )?.picks ?? [];
    const result = judgePicks(def, answer, work);
    work.choicePicks.set(
      key,
      result.legal.filter((pick) => kept(pick, def)),
    );
    defs.push(def);
    problems.push(...result.problems);
  }
  return { defs, problems };
}

function presetOf(
  item: OwnedItem,
  owner: Owner,
  choiceId: string,
  state: State,
): Preset | undefined {
  const preset = item.presets.find((p) => p.choiceId === choiceId);
  return preset === undefined
    ? undefined
    : resolvePreset(preset, state, item.grantor ?? owner);
}

/**
 * One problem per stored entry that answers no open choice. An entry with a `via` answers a choice of something a pick
 * of the item grants. What follows from a choice in `faulty`, the keys that have a problem already, gets none.
 */
function unusedPicks(
  item: OwnedItem,
  open: ReadonlySet<string>,
  faulty: ReadonlySet<string>,
): BuildProblem[] {
  const problems: BuildProblem[] = [];
  const entries = item.choices.map((c) => {
    const { via } = c;
    const key = choiceKey(c);
    const [root = ""] = (via ?? key).split(">", 1);
    return { c, via, key, root };
  });
  // A `via` begins with the key of a choice of the item itself, stored at level 0.
  const isFaulty = (root: string): boolean =>
    root.endsWith("@0") &&
    faulty.has(`${item.address}>${root.slice(0, -"@0".length)}@1`);
  const under = Map.groupBy(entries, (e) => e.via);
  // The entries a walk from the item's own choices reaches. A set takes new members while it is read.
  const known = new Set([...open].map((slot) => `${slot}@0`));
  for (const key of known)
    for (const entry of under.get(key) ?? []) known.add(entry.key);
  for (const { c, via, key, root } of entries) {
    if (
      c.picks.length === 0 ||
      (via === undefined && c.level === 0 && open.has(c.slot)) ||
      isFaulty(root)
    )
      continue;
    const badVia = via !== undefined && !known.has(via);
    problems.push({
      kind: badVia ? "bad-via" : "orphaned-pick",
      severity: "error",
      key,
      message: badVia
        ? `The stored choice ${show(key)} of ${show(item.address)} names the via ${show(via)}, which is not an open choice of the item.`
        : `The picks of ${show(key)} do not apply: ${show(item.address)} has no such choice.`,
    });
  }
  return problems;
}
