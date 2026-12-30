// The character's spellcasting entries, known spells and focus pool (BUILD-052 to BUILD-054).
import {
  type GrantSpells,
  Recharge as SchemaRecharge,
  SpellcastingKind as SchemaKind,
  type SpellcastingMatch,
  type SpellcastingRef,
  type SpellGrant,
  type SpellSlots,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { TextBlock } from "@goodmustache/sf2e-schema/ts/sf2e/v1/text_pb.js";
import { isUnverifiedPick } from "./access.ts";
import { attributeName } from "./expr.ts";
import { picksAt } from "./predicate.ts";
import { dataProblem, evalCount, ofEffect, show } from "./slots.ts";
import {
  classEntryId,
  entriesOf,
  type EntryGrants,
  entryIdOf,
  type EntryKind,
  entryTraditions,
  heightenedRank,
  isPlayersPick,
  matchesEntry,
  spellAtRank,
  type SpellEffect,
  spellRankOf,
} from "./spell-reads.ts";
import type { Owner, State } from "./state.ts";
import type {
  Attribute,
  BuildProblem,
  EntrySpell,
  FocusPool,
  Pick,
  Recharge,
  SpellcastingEntry,
  SpellcastingKind,
  SpellSource,
} from "./types.ts";
import { worship } from "./worship.ts";

export interface Spellcasting {
  readonly entries: readonly SpellcastingEntry[];
  /** Unset without a focus spell that costs a point. */
  readonly focusPool?: FocusPool;
  readonly problems: readonly BuildProblem[];
}

/** Rules: Starfinder Player Core › Spells › Focus Spells › Focus Points From Multiple Sources */
const MAX_FOCUS_POINTS = 3;

const KINDS: Readonly<Record<EntryKind, SpellcastingKind>> = {
  [SchemaKind.PREPARED]: "prepared",
  [SchemaKind.SPONTANEOUS]: "spontaneous",
  [SchemaKind.INNATE]: "innate",
  [SchemaKind.FOCUS]: "focus",
};

/** Rules: Starfinder Player Core › Spells › Spell Slots */
const RECHARGES: Readonly<Record<SchemaRecharge, Recharge>> = {
  [SchemaRecharge.UNSPECIFIED]: "daily",
  [SchemaRecharge.DAILY]: "daily",
  [SchemaRecharge.TEN_MINUTES]: "ten-minutes",
  [SchemaRecharge.NEVER]: "never",
  [SchemaRecharge.HOUR]: "hour",
  [SchemaRecharge.MINUTE]: "minute",
  [SchemaRecharge.ROUND]: "round",
  [SchemaRecharge.SESSION]: "session",
};

/** What one source gives an entry: a spell at a rank, or a spell without an id. */
interface Given {
  readonly spell?: string;
  readonly rank: number;
  /** The rank the spell itself has. */
  readonly ownRank: number;
  readonly cantrip: boolean;
  readonly removedTraits: readonly string[];
  readonly note?: TextBlock;
  readonly source: SpellSource;
  readonly unverified: boolean;
  /** The grant that added it, for the marks it gives; unset for the entry's own. */
  readonly marks?: GrantSpells;
}

/** An entry while it is put together. */
interface Draft {
  readonly id: string;
  readonly kind: SpellcastingKind;
  readonly entry: EntryGrants;
  readonly given: Given[];
  readonly slots: Map<number, { count: number; unverified: boolean }>;
}

const ownerOf = (from: SpellEffect): Owner =>
  from.via === undefined
    ? { entityId: from.source }
    : { entityId: from.source, via: from.via };

const sourceOf = (from: SpellEffect, picked: boolean): SpellSource => ({
  source: from.source,
  ...(from.via === undefined ? {} : { via: from.via }),
  picked,
});

/** Resolves the entries from `effects`, which always apply and are in application order. */
export function resolveSpellcasting(
  effects: readonly SpellEffect[],
  state: State,
): Spellcasting {
  const problems = new Map<string, BuildProblem>();
  const report = (problem: BuildProblem): void => {
    const { entityId, effectId, message } = problem;
    problems.set(JSON.stringify([entityId, effectId, message]), problem);
  };
  const granted = entriesOf(effects);
  const drafts = new Map(
    [...granted].map(([id, entry]): [string, Draft] => [
      id,
      { id, kind: KINDS[entry.kind], entry, given: [], slots: new Map() },
    ]),
  );
  const named = (ref: SpellcastingRef | undefined): Draft | undefined => {
    const id = entryIdOf(ref, granted, state);
    return id === undefined ? undefined : drafts.get(id);
  };
  const classId = classEntryId(granted, state);
  const classEntry = classId === undefined ? undefined : drafts.get(classId);
  const spells: { value: GrantSpells; from: SpellEffect }[] = [];
  const statistics: SpellcastingMatch[] = [];
  for (const from of effects) {
    const { kind } = from.effect;
    if (kind.case === "grantSpells") spells.push({ value: kind.value, from });
    if (
      kind.case === "modifySpellcasting" &&
      kind.value.change.case === "classStatistics" &&
      kind.value.match !== undefined
    )
      statistics.push(kind.value.match);
  }

  for (const draft of drafts.values())
    for (const { value, from } of draft.entry.grants) {
      addSlots(draft, value.slots, from, state, report);
      for (const spellId of value.spellIds)
        addSpell(draft, { spellId }, from, state);
      addPicks(draft, value.choiceIds, from, state);
    }
  for (const { value, from } of spells) {
    const draft = named(value.entry);
    if (draft === undefined) continue;
    addSlots(draft, value.slots, from, state, report);
    for (const grant of value.spells)
      addSpell(draft, grant, from, state, value);
    if (value.deitySpells)
      for (const grant of deitySpells(state))
        addSpell(draft, grant, from, state, value);
    addPicks(draft, value.choiceIds, from, state, value);
  }
  for (const { value, from } of spells) {
    const draft = named(value.entry);
    if (draft !== undefined && value.replacesChoice !== "")
      replacePicks(draft, value, from, state);
  }

  const traditions = entryTraditions(effects, state);
  const entries = [...drafts.values()].map((draft): SpellcastingEntry => {
    // Rules: Starfinder Galactic Ancestries › Core Ancestries › Lashunta › Heritages › Ascendant Psychic Lashunta
    const model =
      classEntry !== undefined &&
      statistics.some((match) =>
        matchesEntry(match, draft.id, draft.entry, state),
      )
        ? classEntry
        : draft;
    const attribute = attributeOf(model, state);
    // Rules: Starfinder Player Core › Classes › Mystic › Class Features › Connection
    const tradition = traditions.get(model.id)?.tradition;
    const conflict = traditions.get(draft.id)?.conflict;
    if (conflict !== undefined) report(traditionConflict(draft, conflict));
    return {
      id: draft.id,
      kind: draft.kind,
      ...(tradition === undefined ? {} : { tradition }),
      ...(attribute === undefined ? {} : { attribute }),
      attack: `spell-attack.${model.id}`,
      dc: `spell-dc.${model.id}`,
      slots: [...draft.slots]
        .map(([rank, slot]) => ({ rank, ...slot }))
        .toSorted((a, b) => a.rank - b.rank),
      recharge: RECHARGES[draft.entry.grants[0].value.recharge],
      spells: knownSpells(draft, state),
      sources: distinctSources(
        draft.entry.grants.map(({ from }) => sourceOf(from, false)),
      ),
      unverified: draft.entry.grants.every(({ from }) => from.unverified),
    };
  });
  const pool = focusPool(entries);
  return {
    entries,
    ...(pool === undefined ? {} : { focusPool: pool }),
    problems: [...problems.values()],
  };
}

/**
 * Rules: Starfinder Player Core › Classes › Reading Class Entries › Key Attribute
 * Rules: Starfinder Player Core › Spells › Innate Spells
 */
function attributeOf(draft: Draft, state: State): Attribute | undefined {
  const own = attributeName(draft.entry.grants[0].value.attribute);
  if (own !== undefined) return own;
  return draft.kind === "innate" ? "charisma" : state.keyAttribute;
}

/** Changes set different traditions for the entry: reported on what grants it. */
function traditionConflict(
  { id, entry }: Draft,
  traditions: readonly string[],
): BuildProblem {
  const [{ from }] = entry.grants;
  const list = traditions.map(show).join(", ");
  return ofEffect(
    from.effect,
    dataProblem(
      from.source,
      `Changes set different traditions for the spellcasting entry ${show(id)}: ${list}. The first one stands.`,
    ),
  );
}

function addSlots(
  draft: Draft,
  slots: readonly SpellSlots[],
  from: SpellEffect,
  state: State,
  report: (problem: BuildProblem) => void,
): void {
  for (const { rank, count } of slots) {
    const n = evalCount(count, state, ownerOf(from), 0);
    if ("problem" in n) {
      report(
        ofEffect(
          from.effect,
          dataProblem(
            from.source,
            `The number of its spell slots of rank ${rank} ${n.problem}.`,
          ),
        ),
      );
      continue;
    }
    if (n.value <= 0) continue;
    const before = draft.slots.get(rank);
    draft.slots.set(rank, {
      count: (before?.count ?? 0) + n.value,
      unverified: from.unverified || before?.unverified === true,
    });
  }
}

/** The spell of a grant or a pick; what sets no rank leaves it out. */
type Named = Partial<
  globalThis.Pick<SpellGrant, "spellId" | "rank" | "removeTraits" | "note">
>;

/**
 * Adds a fixed spell. One that no source has an entry for has no id (RULING-072); one the ruleset lacks is left
 * out.
 */
function addSpell(
  draft: Draft,
  { spellId = "", rank = 0, removeTraits = [], note }: Named,
  from: SpellEffect,
  state: State,
  marks?: GrantSpells,
): void {
  const more = {
    removedTraits: removeTraits,
    ...(note === undefined ? {} : { note }),
    source: sourceOf(from, false),
    unverified: from.unverified,
    ...(marks === undefined ? {} : { marks }),
  };
  if (spellId === "") {
    draft.given.push({ rank, ownRank: rank, cantrip: false, ...more });
    return;
  }
  const spell = spellAt(draft, spellId, rank, true, state);
  if (spell !== undefined) draft.given.push({ ...spell, ...more });
}

function addPicks(
  draft: Draft,
  choiceIds: readonly string[],
  from: SpellEffect,
  state: State,
  marks?: GrantSpells,
): void {
  for (const choiceId of choiceIds)
    for (const pick of picksAt(state, ownerOf(from), choiceId)) {
      const spell = pickedSpell(draft, pick, state);
      if (spell === undefined) continue;
      draft.given.push({
        ...spell,
        removedTraits: [],
        source: sourceOf(from, isPlayersPick(from, choiceId, state)),
        // Access covers items only (BUILD-059), and this is a spell.
        unverified: from.unverified || isUnverifiedPick(state, [], pick),
        ...(marks === undefined ? {} : { marks }),
      });
    }
}

type SpellAt = globalThis.Pick<Given, "rank" | "ownRank" | "cantrip"> & {
  readonly spell: string;
};

/** Spell `id` as the entry has it when a grant or a pick gives it at `rank` (`spellRankOf`). */
function spellAt(
  { entry }: Draft,
  id: string,
  rank: number | undefined,
  granted: boolean,
  state: State,
): SpellAt | undefined {
  const body = state.entities.get(id)?.body;
  const at = spellRankOf(id, rank, state, { kind: entry.kind, granted });
  if (body?.case !== "spell" || at === undefined) return undefined;
  const { rank: ownRank, cantrip } = body.value;
  return { spell: id, rank: at, ownRank, cantrip };
}

function pickedSpell(
  draft: Draft,
  pick: Pick,
  state: State,
): SpellAt | undefined {
  if (typeof pick === "string")
    return spellAt(draft, pick, undefined, false, state);
  return "spell" in pick
    ? spellAt(draft, pick.spell, pick.rank, false, state)
    : undefined;
}

/** Rules: Starfinder Player Core › Classes › Mystic › Mystic Feats › 1st Level › Divine Bond */
function deitySpells(state: State): readonly SpellGrant[] {
  const body = worship(state).patron?.body;
  return body?.case === "deity" ? body.value.spells : [];
}

/**
 * Takes the picks that `replacing` names out of the entry, but not the ones it adds.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Human › Human Ancestry Feats › 1st Level › Adapted Cantrip
 * Modelling choice: only a cantrip the player picked is replaced, and only in a spell repertoire (RULING-069).
 */
function replacePicks(
  draft: Draft,
  replacing: GrantSpells,
  from: SpellEffect,
  state: State,
): void {
  if (draft.kind !== "spontaneous") return;
  const replaced = new Set(
    picksAt(state, ownerOf(from), replacing.replacesChoice).map((pick) => {
      const spell = pickedSpell(draft, pick, state);
      return spell === undefined ? undefined : lineKey(spell);
    }),
  );
  const kept = draft.given.filter(
    (g) =>
      !g.source.picked || g.marks === replacing || !replaced.has(lineKey(g)),
  );
  draft.given.splice(0, draft.given.length, ...kept);
}

/** What the givings of one spell at one rank share; undefined for a spell without an id, which has its own line. */
const lineKey = ({
  spell,
  rank,
}: globalThis.Pick<Given, "spell" | "rank">): string | undefined =>
  spell === undefined ? undefined : spellAtRank(spell, rank);

function knownSpells(draft: Draft, state: State): EntrySpell[] {
  const lines = new Map<string | Given, [Given, ...Given[]]>();
  for (const given of draft.given) {
    const key = lineKey(given) ?? given;
    const line = lines.get(key);
    if (line === undefined) lines.set(key, [given]);
    else line.push(given);
  }
  const highest = Math.max(0, ...draft.slots.keys());
  return [...lines.values()].map((line): EntrySpell => {
    const [{ spell, rank, cantrip }] = line;
    return {
      ...(spell === undefined ? {} : { spell }),
      rank,
      cantrip,
      castable: isCastable(draft, line[0], highest, state),
      signature: line.some((g) => g.marks?.signature === true),
      onSpellList: line.some((g) => g.marks?.onSpellList === true),
      cached: line.some((g) => g.marks?.cached === true),
      removedTraits: [...new Set(line.flatMap((g) => g.removedTraits))],
      notes: distinctNotes(line),
      sources: distinctSources(line.map((g) => g.source)),
      unverified: line.every((g) => g.unverified),
    };
  });
}

/**
 * Whether the character can cast the spell, with slots up to rank `highest`.
 *
 * Rules: Starfinder Player Core › Spells › Spell Slots › Heightened Spells
 * Rules: Starfinder Player Core › Spells › Focus Spells
 * Modelling choice: a spell above the slots waits outside the repertoire (RULING-067).
 */
function isCastable(
  draft: Draft,
  { rank, ownRank, cantrip }: Given,
  highest: number,
  state: State,
): boolean {
  if (cantrip) return true;
  return draft.kind === "focus"
    ? ownRank <= heightenedRank(state)
    : rank <= highest;
}

function distinctNotes(line: readonly Given[]): TextBlock[] {
  const notes = new Map<string, TextBlock>();
  for (const { note } of line)
    if (note !== undefined && !notes.has(note.markdown))
      notes.set(note.markdown, note);
  return [...notes.values()];
}

const distinctSources = (sources: readonly SpellSource[]): SpellSource[] => [
  ...new Map(
    sources.map((s) => [JSON.stringify([s.source, s.via, s.picked]), s]),
  ).values(),
];

/**
 * A point for each different focus spell; a cantrip costs none. A spell without an id adds none either, because nothing
 * says whether it costs a point; that would matter for a focus spell that a list names but no source prints.
 *
 * Rules: Starfinder Player Core › Spells › Focus Spells
 * Rules: Starfinder Player Core › Spells › Focus Spells › Focus Points From Multiple Sources
 */
function focusPool(
  entries: readonly SpellcastingEntry[],
): FocusPool | undefined {
  const spells = new Set<string>();
  const verified = new Set<string>();
  for (const entry of entries) {
    if (entry.kind !== "focus") continue;
    for (const { spell, cantrip, unverified } of entry.spells) {
      if (spell === undefined || cantrip) continue;
      spells.add(spell);
      if (!unverified) verified.add(spell);
    }
  }
  if (spells.size === 0) return undefined;
  const max = Math.min(spells.size, MAX_FOCUS_POINTS);
  return {
    max,
    spells: [...spells],
    unverified: Math.min(verified.size, MAX_FOCUS_POINTS) !== max,
  };
}
