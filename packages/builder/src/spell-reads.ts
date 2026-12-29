// What a choice of spells or traditions reads of the character's spellcasting (BUILD-056).
import { FeatCategory } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  type Effect,
  type GrantSpellcasting,
  type SpellcastingMatch,
  SpellcastingKind,
  type SpellcastingRef,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { compareChoices, ownerChoiceKey } from "./keys.ts";
import { traitNames } from "./pools.ts";
import { effectApplies } from "./slots.ts";
import { instanceKey, type Owner, type State } from "./state.ts";
import { worship } from "./worship.ts";

/** An applying effect with its carrier; `ModifierSource` satisfies it. */
export interface SpellEffect {
  readonly effect: Effect;
  readonly source: string;
  /** The carrying instance's `via` (`Owner.via`). */
  readonly via?: string;
  /** The carrier's place in application order. */
  readonly order: number;
  readonly unverified: boolean;
  /** Every effect of the carrier at its grade, when that isn't its entity's own list. */
  readonly siblings?: readonly Effect[];
}

/** An entry's tradition: unset while nothing has decided it. */
export interface EntryTradition {
  readonly tradition?: string;
  /** The different traditions that changes set, in application order; the first one stands. */
  readonly conflict?: readonly string[];
}

const NO_EFFECTS: readonly Effect[] = [];

/** Each entity's effects on spellcasting; most entities have none. */
const spellEffects = new WeakMap<Entity, readonly Effect[]>();

function spellEffectsOf(entity: Entity): readonly Effect[] {
  let effects = spellEffects.get(entity);
  if (effects === undefined) {
    effects = entity.effects.filter(
      ({ kind }) =>
        kind.case === "grantSpellcasting" ||
        kind.case === "grantSpells" ||
        kind.case === "modifySpellcasting",
    );
    spellEffects.set(entity, effects.length === 0 ? NO_EFFECTS : effects);
  }
  return effects;
}

const ownerAt = (entityId: string, via: string | undefined): Owner =>
  via === undefined ? { entityId } : { entityId, via };

/** The key of the choice `id` of the instance that carries `effect`. */
const choiceOf = ({ source, via }: SpellEffect, id: string): string =>
  ownerChoiceKey(ownerAt(source, via), id);

const filledByPreset = (key: string, state: State): boolean =>
  state.openDefs?.get(key)?.preset !== undefined;

/** Whether the picks of the choice `id` of the instance that carries `from` are the player's, not a preset's. */
export const isPlayersPick = (
  from: SpellEffect,
  id: string,
  state: State,
): boolean => !filledByPreset(choiceOf(from, id), state);

/**
 * The applying effects on spellcasting of the graph's instances, in application order. The state holds no verification,
 * so none is `unverified`.
 *
 * An owned item's effects aren't among them, so the choice filters and the repeats don't see its entries, spells or
 * choices. That would matter for an item with a spellcasting entry, or with a choice of a spell for an entry.
 */
export function grantedSpellEffects(state: State): readonly SpellEffect[] {
  const instances =
    state.instances === undefined
      ? [...state.granted].map(([id, { via, order }]) => ({
          owner: ownerAt(id, via),
          order,
        }))
      : [...state.instances.values()];
  const skipped = new Set<string>();
  for (const copy of state.copies?.values() ?? [])
    if (copy.skipped) skipped.add(instanceKey(copy.owner));
  const out: SpellEffect[] = [];
  for (const { owner, order } of instances) {
    const entity = state.entities.get(owner.entityId);
    if (entity === undefined || skipped.has(instanceKey(owner))) continue;
    for (const effect of spellEffectsOf(entity))
      if (effectApplies(effect, state, owner))
        out.push({
          effect,
          source: owner.entityId,
          ...(owner.via === undefined ? {} : { via: owner.via }),
          order,
          unverified: false,
        });
  }
  return out.sort((a, b) => a.order - b.order);
}

/** A kind of entry that data may name. */
export type EntryKind = Exclude<SpellcastingKind, SpellcastingKind.UNSPECIFIED>;

interface EntryGrant {
  readonly value: GrantSpellcasting;
  readonly from: SpellEffect;
}

/** The effects that grant one entry, in application order: the first sets its kind. */
export interface EntryGrants {
  readonly kind: EntryKind;
  readonly grants: [EntryGrant, ...EntryGrant[]];
}

/**
 * The entries by id. Instances of one entity share theirs.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Borai › Borai Ancestry Feats › 1st Level › Death-Touched Caster
 */
export function entriesOf(
  effects: readonly SpellEffect[],
): ReadonlyMap<string, EntryGrants> {
  const entries = new Map<string, EntryGrants>();
  for (const from of effects) {
    if (from.effect.kind.case !== "grantSpellcasting") continue;
    const { value } = from.effect.kind;
    const { id, kind } = value;
    if (kind === SpellcastingKind.UNSPECIFIED) continue;
    const entry = entries.get(id);
    if (entry === undefined)
      entries.set(id, { kind, grants: [{ value, from }] });
    else entry.grants.push({ value, from });
  }
  return entries;
}

/** Whether `source` is a granted class, or a class feature of one. */
function isOfClass(source: string, state: State): boolean {
  const body = state.entities.get(source)?.body;
  return (
    body?.case === "class" ||
    (body?.case === "classFeature" && state.granted.has(body.value.classId))
  );
}

/** The id of the class entry: the first prepared or spontaneous entry that the class or a feature of it grants. */
export function classEntryId(
  entries: ReadonlyMap<string, EntryGrants>,
  state: State,
): string | undefined {
  for (const [id, { kind, grants }] of entries)
    if (
      (kind === SpellcastingKind.PREPARED ||
        kind === SpellcastingKind.SPONTANEOUS) &&
      grants.some(({ from }) => isOfClass(from.source, state))
    )
      return id;
  return undefined;
}

/** The id of the entry `ref` names; undefined when the character has no such entry. */
export function entryIdOf(
  ref: SpellcastingRef | undefined,
  entries: ReadonlyMap<string, EntryGrants>,
  state: State,
): string | undefined {
  if (ref?.ref.case === "classEntry") return classEntryId(entries, state);
  if (ref?.ref.case !== "entryId") return undefined;
  return entries.has(ref.ref.value) ? ref.ref.value : undefined;
}

/**
 * Whether `match` takes the entry `id`. By feat category or feat traits, one feat that grants the entry must be of the
 * category and have every trait.
 */
export function matchesEntry(
  match: SpellcastingMatch,
  id: string,
  { kind, grants }: EntryGrants,
  state: State,
): boolean {
  if (match.entryIds.length > 0) return match.entryIds.includes(id);
  if (match.kind !== kind) return false;
  const { featCategory, featTraits } = match;
  if (featCategory === FeatCategory.UNSPECIFIED && featTraits.length === 0)
    return true;
  return grants.some(({ from }) => {
    const feat = state.entities.get(from.source);
    if (feat?.body.case !== "feat") return false;
    if (
      featCategory !== FeatCategory.UNSPECIFIED &&
      feat.body.value.category !== featCategory
    )
      return false;
    const traits = traitNames(feat);
    return featTraits.every((t) => traits.has(t));
  });
}

/** The tradition picked in the choice `id` of the instance that carries `from`. */
function pickedTradition(
  from: SpellEffect,
  id: string,
  state: State,
): string | undefined {
  const pick = state.choicePicks.get(choiceOf(from, id))?.[0];
  return typeof pick === "string" ? pick : undefined;
}

/** The tradition the entry's own grants give it: the first known one. */
function ownTradition(
  { grants }: EntryGrants,
  state: State,
): string | undefined {
  for (const { value, from } of grants) {
    const tradition =
      value.traditionId ||
      (value.traditionChoice === ""
        ? undefined
        : pickedTradition(from, value.traditionChoice, state));
    if (tradition !== undefined) return tradition;
  }
  return undefined;
}

/**
 * Each entry's tradition after every `ModifySpellcasting`, by entry id. `effects` are in application order. The first
 * change of an entry stands, and leaves it unset while the choice it reads has no pick. An entry with class statistics
 * has the class entry's tradition.
 */
export function entryTraditions(
  effects: readonly SpellEffect[],
  state: State,
): ReadonlyMap<string, EntryTradition> {
  const entries = entriesOf(effects);
  const classId = classEntryId(entries, state);
  const changes = new Map<string, (string | undefined)[]>();
  const asClass = new Set<string>();
  for (const from of effects) {
    const { kind } = from.effect;
    if (kind.case !== "modifySpellcasting") continue;
    const { match, change } = kind.value;
    if (match === undefined || change.case === undefined) continue;
    for (const [id, entry] of entries) {
      if (!matchesEntry(match, id, entry, state)) continue;
      if (change.case === "classStatistics") {
        asClass.add(id);
        continue;
      }
      const tradition =
        change.case === "traditionId"
          ? change.value
          : pickedTradition(from, change.value, state);
      const list = changes.get(id);
      if (list === undefined) changes.set(id, [tradition]);
      else list.push(tradition);
    }
  }
  const out = new Map<string, EntryTradition>();
  for (const [id, entry] of entries) {
    const set = changes.get(id);
    const tradition = set === undefined ? ownTradition(entry, state) : set[0];
    const different = [...new Set(set)].filter((t) => t !== undefined);
    out.set(id, {
      ...(tradition === undefined ? {} : { tradition }),
      ...(different.length > 1 ? { conflict: different } : {}),
    });
  }
  const ofClass = classId === undefined ? undefined : out.get(classId);
  if (ofClass !== undefined)
    for (const id of asClass)
      if (id !== classId)
        out.set(
          id,
          ofClass.tradition === undefined
            ? {}
            : { tradition: ofClass.tradition },
        );
  return out;
}

/** The tradition of the entry `ref` names; undefined when the character has no such entry. */
export function entryTradition(
  ref: SpellcastingRef,
  state: State,
): EntryTradition | undefined {
  const effects = grantedSpellEffects(state);
  const id = entryIdOf(ref, entriesOf(effects), state);
  return id === undefined ? undefined : entryTraditions(effects, state).get(id);
}

/** The keys of the choices whose picks join each entry, by entry id, in application order. */
function entryChoices(
  effects: readonly SpellEffect[],
  entries: ReadonlyMap<string, EntryGrants>,
  state: State,
): ReadonlyMap<string, ReadonlySet<string>> {
  const out = new Map<string, Set<string>>();
  for (const from of effects) {
    const { kind } = from.effect;
    let id: string | undefined;
    if (kind.case === "grantSpellcasting") id = kind.value.id;
    else if (kind.case === "grantSpells")
      id = entryIdOf(kind.value.entry, entries, state);
    else continue;
    if (id === undefined) continue;
    let keys = out.get(id);
    if (keys === undefined) {
      keys = new Set();
      out.set(id, keys);
    }
    for (const choiceId of kind.value.choiceIds)
      keys.add(choiceOf(from, choiceId));
  }
  return out;
}

/**
 * Half the character's level rounded up.
 *
 * Rules: Starfinder Player Core › Spells › Cantrips
 * Rules: Starfinder Player Core › Spells › Focus Spells
 */
export const heightenedRank = (state: State): number =>
  Math.ceil(state.level / 2);

/** How an entry comes to have a spell; by default, by a pick for an entry that isn't a focus entry. */
interface Given {
  /** The kind of the entry. */
  readonly kind?: SpellcastingKind | undefined;
  /** Whether an effect grants the spell: only then does its rank fix that of a cantrip or a focus spell. */
  readonly granted?: boolean;
}

/**
 * The rank at which an entry has the spell `id` that a grant or a pick gives at `rank`, unset or 0 when it names none.
 * Undefined for a spell the ruleset lacks.
 *
 * Rules: Starfinder Player Core › Spells › Cantrips
 * Rules: Starfinder Player Core › Spells › Focus Spells
 */
export function spellRankOf(
  id: string,
  rank: number | undefined,
  state: State,
  { kind, granted = false }: Given = {},
): number | undefined {
  const body = state.entities.get(id)?.body;
  if (body?.case !== "spell") return undefined;
  const heightens = body.value.cantrip || kind === SpellcastingKind.FOCUS;
  if (heightens && !granted) return heightenedRank(state);
  if (rank !== undefined && rank > 0) return rank;
  return heightens ? heightenedRank(state) : body.value.rank;
}

/** A spell at a rank, as one string. */
export const spellAtRank = (id: string, rank: number): string =>
  `${id}@${rank}`;

/** Whether the fixed spells that entity `source` grants stop a pick; a feat's merge with it. */
function stopsPicks(source: string, state: State): boolean {
  const body = state.entities.get(source)?.body.case;
  return body === "class" || body === "classFeature" || body === "subclass";
}

/** The spells that an entry has before a choice. */
interface EntrySpells {
  /** The kind of the entry. */
  readonly kind: EntryKind | undefined;
  /** Each as `spellAtRank` writes it. */
  readonly spells: ReadonlySet<string>;
}

/**
 * For each entry that takes the choice `key`, the spells it has before that choice: its own fixed spells, those that
 * the class, a class feature or the subclass grants, the presets' picks, and the picks of earlier choices. A pick that
 * a `replacesChoice` takes out of the entry is still among them.
 */
export function spellsBefore(
  key: string,
  state: State,
): readonly EntrySpells[] {
  const effects = grantedSpellEffects(state);
  const entries = entriesOf(effects);
  const taking = new Map<
    string,
    { readonly kind: EntryKind | undefined; readonly spells: Set<string> }
  >();
  const add = (
    entryId: string | undefined,
    id: string,
    rank: number | undefined,
    granted: boolean,
  ): void => {
    const entry = entryId === undefined ? undefined : taking.get(entryId);
    if (entry === undefined) return;
    const at = spellRankOf(id, rank, state, { kind: entry.kind, granted });
    if (at !== undefined) entry.spells.add(spellAtRank(id, at));
  };
  for (const [entryId, keys] of entryChoices(effects, entries, state)) {
    if (!keys.has(key)) continue;
    taking.set(entryId, {
      kind: entries.get(entryId)?.kind,
      spells: new Set(),
    });
    for (const other of keys) {
      if (other === key) continue;
      const preset = state.openDefs?.get(other)?.preset;
      if (preset !== undefined || compareChoices({ key: other }, { key }) < 0)
        for (const pick of preset?.picks ?? state.choicePicks.get(other) ?? [])
          if (typeof pick === "string") add(entryId, pick, undefined, false);
          else if ("spell" in pick) add(entryId, pick.spell, pick.rank, false);
    }
  }
  for (const { effect, source } of effects) {
    const { kind } = effect;
    if (kind.case === "grantSpellcasting") {
      for (const id of kind.value.spellIds)
        add(kind.value.id, id, undefined, true);
    } else if (kind.case === "grantSpells" && stopsPicks(source, state)) {
      const entryId = entryIdOf(kind.value.entry, entries, state);
      for (const s of kind.value.spells) add(entryId, s.spellId, s.rank, true);
      const patron = kind.value.deitySpells
        ? worship(state).patron?.body
        : undefined;
      if (patron?.case === "deity")
        for (const s of patron.value.spells)
          add(entryId, s.spellId, s.rank, true);
    }
  }
  return [...taking.values()];
}

/**
 * Whether a pick of a spell, at a rank if it names one, for the choice `key` repeats what an entry that takes the
 * choice has before it. Each entry judges the pick at the rank it would have there.
 *
 * The choice's own picks aren't compared here, and `judgePicks` compares them by the ranks they name. So one choice can
 * take the same cantrip, or the same spell for a focus entry, at two ranks, though the entry has it at one. That would
 * matter for a choice of more than one spell with `pickRank` and a `maxLevel` above the spell's rank, when its filter
 * admits cantrips or it joins a focus entry.
 *
 * Modelling choice: the rules name no repeat inside one entry; a pick may not give what the entry has (RULING-068)
 */
export function repeatsBefore(
  key: string,
  state: State,
): (id: string, rank: number | undefined) => boolean {
  const before = spellsBefore(key, state);
  return (id, rank) =>
    before.some(({ kind, spells }) => {
      const at = spellRankOf(id, rank, state, { kind });
      return at !== undefined && spells.has(spellAtRank(id, at));
    });
}

/**
 * The keys of the choices whose picks the player makes for the entry `ref` names, when it is spontaneous; none
 * otherwise. A choice that isn't open is among them; one that a preset fills isn't, nor one whose picks replace others.
 */
export function repertoireChoices(
  ref: SpellcastingRef,
  state: State,
): readonly string[] {
  const effects = grantedSpellEffects(state);
  const entries = entriesOf(effects);
  const id = entryIdOf(ref, entries, state);
  if (
    id === undefined ||
    entries.get(id)?.kind !== SpellcastingKind.SPONTANEOUS
  )
    return [];
  const replacing = new Set<string>();
  for (const from of effects) {
    const { kind } = from.effect;
    if (kind.case === "grantSpells" && kind.value.replacesChoice !== "")
      for (const choiceId of kind.value.choiceIds)
        replacing.add(choiceOf(from, choiceId));
  }
  return [...(entryChoices(effects, entries, state).get(id) ?? [])].filter(
    (key) => !replacing.has(key) && !filledByPreset(key, state),
  );
}
