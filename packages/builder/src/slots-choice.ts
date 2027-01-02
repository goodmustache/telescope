// `ChoiceSet` slots and the presets that fill them (BUILD-016).
import type {
  ChoiceFilter,
  ChoicePreset,
  ChoiceSet,
  SpellcastingRef,
  TemporaryLimit,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import {
  type Effect,
  SpellFilterSchema,
  TraitsMatch,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import {
  EntityKind,
  ProficiencyRank,
  Rarity,
  WeaponCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import { isFieldSet } from "@bufbuild/protobuf";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import {
  type Predicate,
  TermKind,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import { SelectorTarget } from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import { compareStrings, loreTopicKey, ownerChoiceKey } from "./keys.ts";
import { isPicked, type ItemView, itemMatches } from "./match.ts";
import { listedView } from "./owned.ts";
import { neverFits } from "./place.ts";
import { traitName, traitNames } from "./pools.ts";
import {
  choicesRead,
  evaluate,
  picksAt,
  picksEntity,
  trainingRank,
} from "./predicate.ts";
import {
  dataProblem,
  effectApplies,
  entitiesOfKind,
  evalCount,
  grantedSkills,
  isReprintedLanguage,
  isSkillEntity,
  kindOf,
  ownLimit,
  redundantBefore,
  REPRINTED_LANGUAGE,
  type SlotDef,
  show,
  skillPickKey,
  type Waits,
} from "./slots.ts";
import {
  entryTradition,
  repeatsBefore,
  repertoireChoices,
} from "./spell-reads.ts";
import {
  instanceKey,
  instanceOrder,
  limitedTo,
  type Owner,
  type State,
  stricter,
  supporting,
  type Training,
} from "./state.ts";
import { gearRank, trainingsOf, withoutChoice } from "./training.ts";
import type { BuildProblem, ChoiceKind, Pick } from "./types.ts";
import { divineSkill } from "./worship.ts";

/**
 * The picks a preset fills a choice with, whether they are all known, the key of the choice they come from and the
 * limit of that choice when it is temporary (BUILD-058).
 */
export type Preset = {
  picks: Pick[];
  complete: boolean;
  reads?: string;
  readonly temporary?: TemporaryLimit;
};

// ---- Presets (BUILD-002, BUILD-016) ----------------------------------------------------------------------------

/**
 * The presets that fill choices of `entityId`, by choice id, from the `GrantEntity` (or `redundantGrant`) of its
 * grantor that granted it. `parentKey` is the entity's `via`. The presets come from the instance's own grant in
 * `state.grants`; only a state without `state.grants` falls back to the entity's first grantor, with its `via`
 * recovered from `parentKey`.
 */
export function presetsFor(
  entityId: string,
  state: State,
  parentKey: string | undefined,
): Map<string, Preset> {
  const out = new Map<string, Preset>();
  const record = state.grants?.get(
    instanceKey({
      entityId,
      ...(parentKey === undefined ? {} : { via: parentKey }),
    }),
  );
  if (record !== undefined) {
    const effect = state.entities
      .get(record.grantor.entityId)
      ?.effects.find((e) => e.id === record.effectId);
    const k = effect?.kind;
    const grant =
      k?.case === "grantEntity"
        ? k.value
        : k?.case === "grantProficiency"
          ? k.value.redundantGrant
          : undefined;
    for (const preset of grant?.presets ?? [])
      out.set(preset.choiceId, resolvePreset(preset, state, record.grantor));
    return out;
  }
  // The walk records every instance a `GrantEntity` gives, so an instance without a record took no grant's presets.
  if (state.grants !== undefined) return out;
  const grantorId = state.granted.get(entityId)?.grantor;
  const grantor =
    grantorId === undefined ? undefined : state.entities.get(grantorId);
  if (grantor === undefined) return out;
  for (const effect of grantor.effects) {
    const k = effect.kind;
    const grant =
      k.case === "grantEntity"
        ? k.value
        : k.case === "grantProficiency"
          ? k.value.redundantGrant
          : undefined;
    if (grant === undefined || grant.presets.length === 0) continue;
    let grantorVia: string | undefined;
    if (grant.source.case === "entityId") {
      if (grant.source.value !== entityId) continue;
      grantorVia = parentKey;
    } else if (grant.source.case === "choiceId") {
      const tail = `${grantor.id}/${grant.source.value}@1`;
      if (parentKey === tail) grantorVia = undefined;
      else if (parentKey?.endsWith(`>${tail}`))
        grantorVia = parentKey.slice(0, -tail.length - 1);
      else continue;
    } else {
      continue;
    }
    const grantorOwner: Owner = {
      entityId: grantor.id,
      ...(grantorVia === undefined ? {} : { via: grantorVia }),
    };
    for (const preset of grant.presets)
      out.set(preset.choiceId, resolvePreset(preset, state, grantorOwner));
  }
  return out;
}

/** The picks `preset` fills a choice with; a `fromChoice` reads the choice of `grantor`. */
export function resolvePreset(
  preset: ChoicePreset,
  state: State,
  grantor: Owner,
): Preset {
  const v = preset.value;
  if (v.case === "picks") {
    const picks: Pick[] = [];
    for (const p of v.value.picks) {
      if (p.kind.case === "entityId") picks.push(p.kind.value);
      else if (p.kind.case === "lore") picks.push({ lore: p.kind.value });
      else if (p.kind.case === "option") picks.push({ option: p.kind.value });
    }
    return { picks, complete: true };
  }
  if (v.case === "fromChoice") {
    const reads = ownerChoiceKey(grantor, v.value);
    const picks = [...(state.choicePicks.get(reads) ?? [])];
    const entity = state.entities.get(grantor.entityId);
    return {
      picks,
      complete: picks.length > 0,
      reads,
      ...limitedTo(entity && choiceLimit(entity, v.value, state, grantor)),
    };
  }
  if (v.case === "deityDivineSkill") {
    const skill = divineSkill(state);
    return skill === undefined
      ? { picks: [], complete: false }
      : { picks: [skill], complete: true };
  }
  return { picks: [], complete: false };
}

/**
 * The limit of what the picks of choice `id` of `owner`, an instance of `entity`, give: the strictest of the choice's
 * own and those of the choices its preset, its `when` and its `matchesChoice` read; unset when they are permanent
 * (BUILD-058). `seen` has the choices whose limit is being found, so that choices that read each other end.
 *
 * Known limit: a choice of spells whose filter reads a temporary choice of tradition (`traditionChoice`) doesn't take
 * that choice's limit.
 */
export function choiceLimit(
  entity: Entity,
  id: string,
  state: State,
  owner: Owner,
  seen: readonly string[] = [],
): TemporaryLimit | undefined {
  const effect = seen.includes(id)
    ? undefined
    : entity.effects.find(
        ({ kind }) => kind.case === "choiceSet" && kind.value.id === id,
      );
  if (effect === undefined) return undefined;
  const read = [...seen, id];
  const matched = matchedChoice(effect);
  return [
    presetsFor(entity.id, state, owner.via).get(id)?.temporary,
    whenLimit(entity, effect, state, owner, read),
    matched === undefined
      ? undefined
      : choiceLimit(entity, matched, state, owner, read),
  ].reduce(stricter, ownLimit(effect));
}

/** The choice whose picks are the options of the choice set `effect`; unset when its options are its own. */
function matchedChoice({ kind }: Effect): string | undefined {
  const options = kind.case === "choiceSet" ? kind.value.options : undefined;
  return options?.case === "filter" && options.value.matchesChoice !== ""
    ? options.value.matchesChoice
    : undefined;
}

/** The strictest limit of the temporary choices whose picks the `when` of `effect` reads (BUILD-058). */
export const whenLimit = (
  entity: Entity,
  { when }: Effect,
  state: State,
  owner: Owner,
  seen?: readonly string[],
): TemporaryLimit | undefined =>
  choicesRead(when)
    .map((id) => choiceLimit(entity, id, state, owner, seen))
    .reduce(stricter, undefined);

// ---- Choice sets (BUILD-016) -----------------------------------------------------------------------------------

/** What a filter judges: an entity, with the item it is when it is one (an owned one has an address). */
interface Candidate {
  readonly entity: Entity;
  readonly item?: ItemView | undefined;
}

/** A candidate's level for a filter's `maxLevel`: a feat's, class feature's or item's level, a spell's rank. */
function levelOf({ entity, item }: Candidate): number | undefined {
  if (item !== undefined) return item.level;
  const b = entity.body;
  if (b.case === "feat" || b.case === "classFeature") return b.value.level;
  if (b.case === "spell") return b.value.rank;
  return undefined;
}

/**
 * Why a picked feat's level keeps it out of a choice: a picked feat's level is at most the character's (BUILD-017).
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Ancestry Entries › Ancestry Feats
 * Modelling choice: only a fixed grant skips the level cap, so a feat offered by an explicit list is a pick.
 */
function featLevelReason(e: Entity, state: State): string | undefined {
  return e.body.case === "feat" && e.body.value.level > state.level
    ? "its level is above the character's"
    : undefined;
}

/** What of `state` the picks of choice `choiceId` of `owner` can rest on (BUILD-058). */
const readsFor = (state: State, owner: Owner, choiceId: string): State => {
  const entity = state.entities.get(owner.entityId);
  const limit = entity && choiceLimit(entity, choiceId, state, owner);
  const held = state.instances?.get(instanceKey(owner))?.temporary;
  return supporting(state, stricter(held, limit));
};

/** What tells which effect gave an entry of the state. */
interface Given {
  readonly order: number;
  readonly effect?: string;
}

/**
 * `state` without the trainings, familiarity and mirrors that the instance `owner` gives only because of its picks in
 * choice `choiceId`. One it gives anyway, or that another instance gives, stays, and so does a gear entry whose match reads
 * the picks: `withoutChoice` leaves it out.
 */
function withoutPicked(state: State, owner: Owner, choiceId: string): State {
  const entity = state.entities.get(owner.entityId);
  if (entity === undefined || picksAt(state, owner, choiceId).length === 0)
    return state;
  const choicePicks = new Map(state.choicePicks);
  choicePicks.delete(ownerChoiceKey(owner, choiceId));
  const trainings: Training[] = [];
  // Each training is judged on those kept before it, as what replaces a redundant one depends on them.
  const unpicked: State = { ...state, choicePicks, trainings };
  const order = instanceOrder(state, owner);
  /** The effect of this instance that gave an entry; undefined for an entry from elsewhere. */
  const ownEffect = (t: Given): Effect | undefined =>
    t.order === order
      ? entity.effects.find((e) => e.id === t.effect)
      : undefined;
  const applies = (t: Given): boolean => {
    const effect = ownEffect(t);
    return effect === undefined || effectApplies(effect, unpicked, owner);
  };
  const given = (t: Training): boolean => {
    if (!applies(t)) return false;
    const { selector, choice } = t;
    const effect = ownEffect(t);
    if (effect?.kind.case !== "grantProficiency") return true;
    const grant = effect.kind.value;
    if (grant.selector?.target !== SelectorTarget.SKILL) return true;
    // The grant's own trainings stand before what replaces them, and don't make it redundant.
    return choice === undefined
      ? grantedSkills(grant, entity, unpicked, owner).includes(selector)
      : redundantBefore(
          grant,
          entity,
          {
            ...unpicked,
            trainings: trainings.filter((kept) => ownEffect(kept) !== effect),
          },
          owner,
        ).length > 0;
  };
  for (const t of state.trainings) if (given(t)) trainings.push(t);
  return {
    ...state,
    trainings,
    gearTrainings: (state.gearTrainings ?? []).filter(applies),
    weaponFamiliarity: (state.weaponFamiliarity ?? []).filter(applies),
    armorFamiliarity: (state.armorFamiliarity ?? []).filter(applies),
    mirrors: (state.mirrors ?? []).filter(applies),
  };
}

/**
 * Whether the character has the filter's `minRank` with `subject`: an item, or the key of a skill or a Lore topic. What
 * the choice's own pick trains does not count, and while the graph still grants, every subject may yet reach the rank
 * (RULING-007).
 *
 * Rules: Starfinder Absalom Station: Center of the Galaxy › Factions › Stewards › Peacekeeper › Peacekeeper’s Armory
 * Rules: Starfinder Player Core › Feats › Assurance
 * Rules: Starfinder Player Core › Classes › Witchwarper › Anchors › Core Memories
 * Modelling choice: an unarmed attack counts as a weapon only for a filter that asks for one (RULING-029).
 */
function reachesRank(
  filter: ChoiceFilter,
  subject: ItemView | string,
  state: State,
  owner: Owner,
  choiceId: string,
): boolean {
  if (filter.minRank === ProficiencyRank.UNSPECIFIED) return true;
  // What is temporary is left out last: a grant that it lets apply, or makes redundant, still gives what it gave.
  const held = readsFor(withoutPicked(state, owner, choiceId), owner, choiceId);
  let rank: number | undefined;
  if (typeof subject === "string") {
    const trainings = trainingsOf(held, subject);
    rank = Math.max(0, ...trainings.map((t) => t.rank));
  } else {
    const namesUnarmed =
      filter.item?.weapon.some(
        (w) =>
          w.includeUnarmed || w.categories.includes(WeaponCategory.UNARMED),
      ) === true;
    rank = gearRank(
      withoutChoice(held, owner, choiceId),
      subject,
      namesUnarmed,
    );
  }
  if (rank === undefined) return false;
  return (
    state.ranksPending === true || rank >= (trainingRank(filter.minRank) ?? 0)
  );
}

/** Whether `candidate` is one of the picks of the choice `matchesChoice` names. */
const isMatched = ({ entity, item }: Candidate, picks: readonly Pick[]) =>
  item?.address === undefined
    ? picks.some((pick) => picksEntity(pick, entity.id))
    : isPicked(picks, item);

/** The traditions picked in the choice `choiceId` of `owner`, or undefined while it has no pick. */
function pickedTraditions(
  choiceId: string,
  state: State,
  owner: Owner,
): readonly Pick[] | undefined {
  const picks = picksAt(state, owner, choiceId);
  return picks.length === 0 ? undefined : picks;
}

/** What a choice reads of the character's entries, each at most once; for one look at the state, which may change. */
interface EntryReads {
  /** The entry's tradition; undefined while it is not known, or when the character lacks the entry. */
  readonly tradition: (ref: SpellcastingRef) => string | undefined;
  /** The other choices whose picks the player can have in the entry; undefined when it isn't spontaneous or none joins it. */
  readonly choices: (ref: SpellcastingRef) => readonly string[] | undefined;
  /** Whether a spell, at a rank if the pick names one, repeats what an entry that takes the choice has before it. */
  readonly repeats: (id: string, rank: number | undefined) => boolean;
}

function entryReads(choiceId: string, state: State, owner: Owner): EntryReads {
  const key = ownerChoiceKey(owner, choiceId);
  const traditions = new Map<SpellcastingRef, string | undefined>();
  const choices = new Map<SpellcastingRef, readonly string[] | undefined>();
  let repeats: EntryReads["repeats"] | undefined;
  return {
    tradition: (ref) => {
      if (!traditions.has(ref))
        traditions.set(ref, entryTradition(ref, state)?.tradition);
      return traditions.get(ref);
    },
    choices: (ref) => {
      if (!choices.has(ref)) {
        const others = repertoireChoices(ref, state).filter((k) => k !== key);
        choices.set(ref, others.length === 0 ? undefined : others);
      }
      return choices.get(ref);
    },
    repeats: (id, rank) => (repeats ??= repeatsBefore(key, state))(id, rank),
  };
}

/** Every filter in `filter`: itself and its alternatives. */
const allFilters = (filter: ChoiceFilter): readonly ChoiceFilter[] => [
  filter,
  ...filter.anyOf,
];

/** Whether `filter`, or one of its alternatives, reads a tradition that is not known yet (BUILD-056). */
const awaitsTradition = (
  filter: ChoiceFilter,
  state: State,
  owner: Owner,
  reads: EntryReads,
): boolean =>
  allFilters(filter).some(
    ({ spell, notTraditionOf }) =>
      (spell !== undefined &&
        spell.traditionChoice !== "" &&
        pickedTraditions(spell.traditionChoice, state, owner) === undefined) ||
      [spell?.traditionOf, notTraditionOf].some(
        (ref) => ref !== undefined && reads.tradition(ref) === undefined,
      ),
  );

/**
 * What `filter` waits for (BUILD-056): each tradition it reads, and the choices of the entries whose picks it offers.
 *
 * Known limit: it names every choice of the entry, also one whose spells the rest of `filter` refuses. So a choice of
 * cantrips stays open when the entry's only choices with options take ranked spells. That would matter for a spontaneous
 * entry that choices join, none of which lets the player pick a cantrip.
 */
function waitsOf(
  filter: ChoiceFilter,
  state: State,
  owner: Owner,
  reads: EntryReads,
): Waits {
  const groups: (readonly string[])[] = [];
  let unnamed = false;
  for (const { spell, notTraditionOf } of allFilters(filter)) {
    const choiceId = spell?.traditionChoice ?? "";
    if (
      choiceId !== "" &&
      pickedTraditions(choiceId, state, owner) === undefined
    )
      groups.push([ownerChoiceKey(owner, choiceId)]);
    for (const ref of [spell?.traditionOf, notTraditionOf])
      unnamed ||= ref !== undefined && reads.tradition(ref) === undefined;
  }
  const pickedIn = filter.spell?.pickedIn;
  const picks = pickedIn === undefined ? undefined : reads.choices(pickedIn);
  if (picks !== undefined) groups.push(picks);
  return { groups, unnamed };
}

/**
 * Whether `filter` asks for a pick of an entry that keeps none, as it is prepared, the character lacks it or no choice
 * joins it.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Human › Human Ancestry Feats › 1st Level › Adapted Cantrip
 * Modelling choice: there is nothing to replace then, so the choice needs no pick (RULING-069).
 */
const needsNoPick = ({ spell }: ChoiceFilter, reads: EntryReads): boolean =>
  spell?.pickedIn !== undefined && reads.choices(spell.pickedIn) === undefined;

/**
 * Why `filter.spell` refuses `entity` (BUILD-056). A tradition that is not known yet refuses nothing, and neither does
 * what is read of the entries while the graph still grants, which can still change it.
 *
 * Rules: Starfinder Player Core › Spells › Cantrips
 * Rules: Starfinder Player Core › Spells › Focus Spells › Spellcasters with Focus Spells › Magical Traditions
 * Modelling choice: a cantrip is what the data marks as one (RULING-073).
 */
function spellReason(
  { spell: wanted }: ChoiceFilter,
  { id: spellId, body }: Entity,
  state: State,
  owner: Owner,
  reads: EntryReads,
): string | undefined {
  if (wanted === undefined || body.case !== "spell") return undefined;
  const { cantrip, traditions } = body.value;
  if (
    isFieldSet(wanted, SpellFilterSchema.field.cantrip) &&
    cantrip !== wanted.cantrip
  )
    return cantrip ? "it is a cantrip" : "it is not a cantrip";
  if (state.ranksPending === true) return undefined;
  const picked =
    wanted.traditionChoice === ""
      ? undefined
      : pickedTraditions(wanted.traditionChoice, state, owner);
  if (
    picked !== undefined &&
    !traditions.some((id) => picked.some((pick) => picksEntity(pick, id)))
  )
    return "it is not of the slot's tradition";
  const own =
    wanted.traditionOf === undefined
      ? undefined
      : reads.tradition(wanted.traditionOf);
  if (own !== undefined && !traditions.includes(own))
    return "it is not of the slot's tradition";
  const choices =
    wanted.pickedIn === undefined ? undefined : reads.choices(wanted.pickedIn);
  if (
    choices !== undefined &&
    !choices.some((key) =>
      state.choicePicks.get(key)?.some((pick) => picksEntity(pick, spellId)),
    )
  )
    return "it is not one of the entry's picked spells";
  return undefined;
}

/** The skills in which `predicate` asks for a proficiency rank, outside `not`. */
function skillsAskedFor({ test }: Predicate): readonly string[] {
  switch (test.case) {
    case "term": {
      const { kind, selector } = test.value;
      return kind === TermKind.PROFICIENCY_AT_LEAST &&
        selector?.target === SelectorTarget.SKILL
        ? [selector.key]
        : [];
    }
    case "all":
    case "any":
      return test.value.items.flatMap(skillsAskedFor);
    case "not":
    case "compare":
    case undefined:
    default:
      return [];
  }
}

/**
 * Whether `e` is a feat for the skill `skillId`.
 *
 * Rules: Starfinder Player Core › Classes › Operative › Class Features › Operative’s Specialization
 * Modelling choice: a feat is for the one skill that its prerequisites name, so one that names none or several is for
 * no skill (RULING-087).
 */
function isFeatFor({ body }: Entity, skillId: string): boolean {
  if (body.case !== "feat" || body.value.prerequisites === undefined)
    return false;
  const asked = skillsAskedFor(body.value.prerequisites);
  return asked.length > 0 && asked.every((id) => id === skillId);
}

/**
 * Why a filter refuses an entity of this kind, whether or not it names the kind.
 *
 * Modelling choice: these entries are text to read, with nothing that a pick would add to the character, so a filter
 * without a kind doesn't mean them.
 */
const NEVER_OFFERED: ReadonlyMap<EntityKind, string> = new Map([
  [EntityKind.RITUAL, "it is a ritual, which no filter offers"],
  [EntityKind.ACTION, "it is an action, which no filter offers"],
  [EntityKind.MATERIAL, "it is a material, which no filter offers"],
]);

const LACKS_RANK = "the character lacks the proficiency rank it needs";

function filterAccepts(
  filter: ChoiceFilter,
  candidate: Candidate,
  state: State,
  maxLevel: number | undefined,
  matched: readonly Pick[] | undefined,
  owner: Owner,
  choiceId: string,
  reads: EntryReads,
): string | undefined {
  const { entity: e, item } = candidate;
  if (filter.kind !== EntityKind.UNSPECIFIED && kindOf(e) !== filter.kind)
    return "it is not of the slot's kind";
  // A Lore is picked by its topic, never as the template skill.
  if (e.body.case === "skill" && e.body.value.isLoreTemplate)
    return "a Lore is picked as a topic";
  if (isReprintedLanguage(e)) return REPRINTED_LANGUAGE;
  const neverOffered = NEVER_OFFERED.get(kindOf(e));
  if (neverOffered !== undefined) return neverOffered;
  if (
    filter.prerequisiteSkillId !== "" &&
    !isFeatFor(e, filter.prerequisiteSkillId)
  )
    return "it is not a feat for the slot's skill";
  if (filter.traits.length > 0) {
    const has =
      item === undefined
        ? traitNames(e)
        : new Set(item.traits.map((t) => traitName(t.name)));
    const wanted = filter.traits.map(traitName);
    const ok =
      filter.traitsMatch === TraitsMatch.ALL
        ? wanted.every((t) => has.has(t))
        : wanted.some((t) => has.has(t));
    if (!ok) return "it lacks the slot's traits";
  }
  if (filter.rarity !== Rarity.UNSPECIFIED && e.rarity !== filter.rarity)
    return "it is not of the slot's rarity";
  const level = levelOf(candidate);
  if (maxLevel !== undefined && level !== undefined && level > maxLevel)
    return "its level is above the slot's";
  const tooHigh = featLevelReason(e, state);
  if (tooHigh !== undefined) return tooHigh;
  if (
    e.body.case === "skill" &&
    !reachesRank(filter, e.id, state, owner, choiceId)
  )
    return LACKS_RANK;
  if (
    filter.traditionId !== "" &&
    !(
      e.body.case === "spell" &&
      e.body.value.traditions.includes(filter.traditionId)
    )
  ) {
    return "it is not of the slot's tradition";
  }
  const unfit = spellReason(filter, e, state, owner, reads);
  if (unfit !== undefined) return unfit;
  // Modelling choice: a tradition is another than the entry's when it isn't the same one (RULING-069).
  if (
    filter.notTraditionOf !== undefined &&
    state.ranksPending !== true &&
    reads.tradition(filter.notTraditionOf) === e.id
  )
    return "it is the entry's own tradition";
  if (matched !== undefined && !isMatched(candidate, matched))
    return "it is not a pick of the matched choice";
  if (item !== undefined) {
    if (
      filter.item !== undefined &&
      !itemMatches(filter.item, item, { characterLevel: state.level })
    )
      return "it is not an item the slot takes";
    if (!reachesRank(filter, item, state, owner, choiceId)) return LACKS_RANK;
  }
  // Rules: Starfinder Galactic Ancestries › New Ancestries › Entu Colony › Entu Ancestry Feats › 1st Level › Psychic Fungus
  const fitsOne = (f: ChoiceFilter): boolean =>
    filterAccepts(
      f,
      candidate,
      state,
      undefined,
      undefined,
      owner,
      choiceId,
      reads,
    ) === undefined;
  if (filter.anyOf.length > 0 && !filter.anyOf.some(fitsOne))
    return "it matches none of the slot's alternatives";
  return undefined;
}

/** The slot of a `ChoiceSet`, or undefined when its count or level bound cannot be computed (a data problem). */
export function choiceSetDef(
  cs: ChoiceSet,
  entityId: string,
  owner: Owner,
  state: State,
  preset: Preset | undefined,
  problems: BuildProblem[],
): SlotDef | undefined {
  const key = ownerChoiceKey(owner, cs.id);
  const slot = `${entityId}/${cs.id}`;
  // Modelling choice: an unset count is 1, the schema's documented default for a single pick.
  const size =
    cs.budget === undefined
      ? evalCount(cs.count, state, owner, 1, cs.id)
      : evalCount(cs.budget, state, owner, 0, cs.id);
  if ("problem" in size) {
    problems.push(
      dataProblem(
        entityId,
        `The count of slot ${show(slot)} ${size.problem}.`,
        key,
      ),
    );
    return undefined;
  }
  const opts = cs.options;
  let maxLevel: number | undefined;
  if (opts.case === "filter" && opts.value.maxLevel !== undefined) {
    const r = evalCount(opts.value.maxLevel, state, owner, 0, cs.id);
    if ("problem" in r) {
      problems.push(
        dataProblem(
          entityId,
          `The level bound of slot ${show(slot)} ${r.problem}.`,
          key,
        ),
      );
      return undefined;
    }
    maxLevel = r.value;
  }
  // Modelling choice: the schema names the matched choice but not the match, so `matchesChoice` limits the options to
  // the picks of that choice of the same instance.
  const matched =
    opts.case === "filter" && opts.value.matchesChoice !== ""
      ? (state.choicePicks.get(
          ownerChoiceKey(owner, opts.value.matchesChoice),
        ) ?? [])
      : undefined;
  const topics = new Set(cs.loreTopics.map(loreTopicKey));

  const itemFilter =
    opts.case === "filter" && opts.value.kind === EntityKind.ITEM
      ? opts.value
      : undefined;
  const offersPicks =
    opts.case === "filter" && opts.value.spell?.pickedIn !== undefined;
  const ranked = opts.case === "filter" && opts.value.spell?.pickRank === true;
  // Read when asked: what decides a tradition can come after the choice opens.
  const look = () => entryReads(cs.id, state, owner);
  const waits = (reads: EntryReads): boolean =>
    opts.case === "filter" && awaitsTradition(opts.value, state, owner, reads);
  const judge = (
    filter: ChoiceFilter,
    candidate: Candidate,
    reads: EntryReads,
  ) =>
    filterAccepts(
      filter,
      candidate,
      state,
      maxLevel,
      matched,
      owner,
      cs.id,
      reads,
    );

  /**
   * Why the slot refuses the inventory entry `id`.
   *
   * Rules: Starfinder Galaxy Guide › Ancestries › Kalo › Kalo Ancestry Feats › 1st Level › Check It Out!
   * Modelling choice: a custom item has no data a filter can judge, so it is never offered.
   */
  const acceptOwned = (id: string, reads: EntryReads): string | undefined => {
    if (itemFilter?.owned !== true)
      return "the slot does not take an owned item";
    const item = state.owned?.get(id);
    if (item === "custom") return "it is a custom item";
    const entity =
      typeof item === "object" ? state.entities.get(item.itemId) : undefined;
    return typeof item !== "object" || entity === undefined
      ? "it is not in the ruleset"
      : judge(itemFilter, { entity, item }, reads);
  };

  /**
   * Whether every grant that reads the choice puts its pick where the item can never go.
   *
   * Rules: Starfinder Player Core › Ancestries & Backgrounds › Android › Android Heritages › Mod Fanatic Android
   * Modelling choice: an upgrade's own usage still limits it there, so the choice leaves it out (RULING-091).
   */
  const hasNoPlace = (e: Entity): boolean => {
    if (e.body.case !== "item") return false;
    const grants = (state.entities.get(entityId)?.effects ?? []).flatMap(
      ({ kind: k }) =>
        k.case === "grantEntity" &&
        k.value.source.case === "choiceId" &&
        k.value.source.value === cs.id
          ? [k.value]
          : [],
    );
    return grants.length > 0 && grants.every((g) => neverFits(e, g, state));
  };
  const offers = (id: string, reads: EntryReads): string | undefined => {
    const e = state.entities.get(id);
    if (opts.case === "explicit") {
      if (!opts.value.ids.includes(id) || e === undefined)
        return "it is not offered";
      return featLevelReason(e, state);
    }
    if (opts.case === "filter") {
      if (itemFilter?.owned === true)
        return "the slot takes an item the character owns";
      return e === undefined
        ? "it is not in the ruleset"
        : judge(opts.value, { entity: e, item: listedView(e) }, reads);
    }
    return "the slot does not take an entity";
  };
  const acceptEntity = (id: string, reads: EntryReads): string | undefined => {
    const reason = offers(id, reads);
    if (reason !== undefined) return reason;
    const e = state.entities.get(id);
    return e !== undefined && hasNoPlace(e)
      ? "it can't be installed where the choice puts it"
      : undefined;
  };
  /**
   * Why the slot refuses the spell `id` at `rank`.
   *
   * Rules: Starfinder Player Core › Spells › Spell Slots › Heightened Spells
   */
  const acceptRanked = (
    id: string,
    rank: number,
    reads: EntryReads,
  ): string | undefined => {
    const reason = acceptEntity(id, reads);
    if (reason !== undefined) return reason;
    const own = ownRank(id);
    if (rank < own) return "its rank is below the spell's own";
    return rank > (maxLevel ?? own)
      ? "its rank is above the slot's"
      : undefined;
  };
  /**
   * Why the slot refuses the spell `id`, at `rank` if it names one, as a repeat of what its entry has (BUILD-056). The
   * slot offers the spell all the same.
   *
   * Modelling choice: a pick may not give what the entry has at that rank (RULING-068).
   */
  const repeats = (
    id: string,
    rank: number | undefined,
    reads: EntryReads,
  ): string | undefined =>
    state.ranksPending !== true && reads.repeats(id, rank)
      ? "the entry already has it"
      : undefined;
  const ownRank = (id: string): number => {
    const body = state.entities.get(id)?.body;
    return body?.case === "spell" ? body.value.rank : 0;
  };
  /** The picks that the slot offers of the entity `id`: with `pickRank`, one for each rank it can have. */
  const picksOf = (id: string): Pick[] => {
    if (!ranked) return [id];
    const own = ownRank(id);
    return Array.from(
      { length: Math.max(0, (maxLevel ?? own) - own + 1) },
      (_, i) => ({ spell: id, rank: own + i }),
    );
  };
  /**
   * Whether the character has the rank the slot's filter asks for in the Lore topic `pick`.
   *
   * Known limit: an `anyOf` alternative's own `minRank` judges no topic. That would matter for a choice that takes a
   * topic and ranks only an alternative.
   */
  const loreReaches = (pick: { readonly lore: string }): boolean =>
    opts.case !== "filter" ||
    reachesRank(opts.value, skillPickKey(pick) ?? "", state, owner, cs.id);
  const option = (id: string) =>
    opts.case === "optionList"
      ? opts.value.options.find((o) => o.id === id)
      : undefined;

  let kind: ChoiceKind = "entity";
  if (opts.case === "optionList") kind = "option";
  else if (opts.case === undefined && cs.allowLoreTopic) kind = "lore";
  else if (opts.case === "filter" && opts.value.kind === EntityKind.SKILL)
    kind = "skill";
  else if (
    opts.case === "explicit" &&
    opts.value.ids.length > 0 &&
    opts.value.ids.every((id) => isSkillEntity(state.entities.get(id)))
  ) {
    kind = "skill";
  }

  return {
    key,
    slot,
    ...(owner.via === undefined ? {} : { via: owner.via }),
    grantor: entityId,
    kind,
    ...(cs.budget === undefined
      ? { count: size.value }
      : { budget: size.value }),
    optional: cs.budget !== undefined && cs.optional,
    freeLore: cs.allowLoreTopic && cs.loreTopics.length === 0,
    loreTopics: cs.loreTopics,
    distinctAcrossInstances: cs.distinctAcrossInstances,
    ...(preset === undefined ? {} : { preset }),
    ...(itemFilter?.owned === true
      ? {
          absent: (pick: Pick) => {
            if (typeof pick === "string" || !("owned" in pick))
              return undefined;
            const entry = state.owned?.get(pick.owned);
            if (entry === undefined) return "orphaned";
            return entry === "missing" ? "reported" : undefined;
          },
        }
      : {}),
    // So does a choice from an entry's picks when no choice of the entry can take one.
    // Rules: Starfinder Player Core › Ancestries & Backgrounds › Shirren › Shirren Ancestry Feats › 1st Level › Unconventional Weaponry
    // Modelling choice: the rules offer items the data may not have, so a choice that can offer none holds nothing open.
    mayLackOptions:
      (itemFilter !== undefined || offersPicks) &&
      preset === undefined &&
      !cs.allowLoreTopic,
    ...(opts.case === "filter"
      ? {
          waitsFor: () => {
            const waited = waitsOf(opts.value, state, owner, look());
            return matched?.length === 0
              ? {
                  ...waited,
                  groups: [
                    [ownerChoiceKey(owner, opts.value.matchesChoice)],
                    ...waited.groups,
                  ],
                }
              : waited;
          },
        }
      : {}),
    ...(opts.case === "filter" && preset === undefined
      ? {
          needsNoPick: () => needsNoPick(opts.value, look()),
          complete: () => {
            const reads = look();
            return needsNoPick(opts.value, reads) || !waits(reads);
          },
        }
      : {}),
    // Modelling choice: an option with no cost (0, the proto default) costs 1, so every pick spends the budget.
    cost: (pick) => {
      const o =
        typeof pick === "object" && "option" in pick
          ? option(pick.option)
          : undefined;
      return o === undefined || o.cost === 0 ? 1 : o.cost;
    },
    accept: (pick) => {
      const reads = look();
      if (typeof pick === "string")
        return ranked
          ? "the slot takes a spell with a rank"
          : (acceptEntity(pick, reads) ?? repeats(pick, undefined, reads));
      if ("spell" in pick && ranked)
        return (
          acceptRanked(pick.spell, pick.rank, reads) ??
          repeats(pick.spell, pick.rank, reads)
        );
      if ("lore" in pick) {
        if (!cs.allowLoreTopic) return "the slot does not take a Lore topic";
        if (topics.size > 0 && !topics.has(loreTopicKey(pick.lore)))
          return "the Lore topic is not offered";
        return loreReaches(pick) ? undefined : LACKS_RANK;
      }
      if ("option" in pick) {
        if (opts.case !== "optionList")
          return "the slot does not take an option";
        return option(pick.option) === undefined
          ? "the option is not offered"
          : undefined;
      }
      if ("owned" in pick) return acceptOwned(pick.owned, reads);
      return "the slot does not take this kind of pick";
    },
    options: () => {
      const out: Pick[] = [];
      const reads = look();
      if (opts.case === "explicit")
        out.push(
          ...opts.value.ids.filter(
            (id) => acceptEntity(id, reads) === undefined,
          ),
        );
      if (itemFilter?.owned === true)
        out.push(
          ...[...(state.owned?.keys() ?? [])]
            .filter((id) => acceptOwned(id, reads) === undefined)
            .map((owned) => ({ owned })),
        );
      else if (opts.case === "filter" && !waits(reads)) {
        const pool =
          opts.value.kind === EntityKind.UNSPECIFIED
            ? [...state.entities.values()].toSorted((a, b) =>
                compareStrings(a.id, b.id),
              )
            : entitiesOfKind(state, opts.value.kind);
        out.push(
          ...pool
            .filter((e) => acceptEntity(e.id, reads) === undefined)
            .flatMap((e) => picksOf(e.id)),
        );
      }
      if (opts.case === "optionList") {
        // Shown while its `when` is not false; the pick itself is judged in the fixed point (BUILD-019; RULING-007).
        const read = readsFor(state, owner, cs.id);
        for (const o of opts.value.options) {
          if (
            o.when === undefined ||
            evaluate(o.when, read, Number.POSITIVE_INFINITY, owner) !== false
          ) {
            out.push({ option: o.id });
          }
        }
      }
      out.push(...cs.loreTopics.map((lore) => ({ lore })).filter(loreReaches));
      return out;
    },
  };
}
