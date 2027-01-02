// The slots an entity or the engine opens (BUILD-003 to BUILD-016). Each slot is built once as a `SlotDef`: what it
// offers, what it accepts and when it is complete. `openSlotsFor` and `openCharacterSlots` turn the defs into open
// choices; `checkPicks` (legality.ts) judges stored picks against the same defs, so options and legality never drift.
// `ChoiceSet` slots live in slots-choice.ts, the `character/*` slots in slots-character.ts and the deity reads in
// worship.ts.
import { Sanctification } from "@goodmustache/sf2e-schema/ts/sf2e/v1/bodies_pb.js";
import {
  Activation,
  type Effect,
  type GrantEntity,
  type GrantLanguage,
  type GrantProficiency,
  OnRedundant,
  TemporaryLimit,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import {
  EntityKind,
  FeatCategory,
  Rarity,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import type { Expr } from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import type { WeaponMatch } from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import {
  type Selector,
  SelectorTarget,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import { stepOf } from "./effect-steps.ts";
import { evalExpr } from "./expr.ts";
import { compareStrings, loreTopicKey, ownerChoiceKey } from "./keys.ts";
import { knownLanguages } from "./legality.ts";
import { inFeatPool, traitNames } from "./pools.ts";
import { evaluate, readsLoadout, trainingRank } from "./predicate.ts";
import { characterSlots } from "./slots-character.ts";
import {
  choiceLimit,
  whenLimit,
  choiceSetDef,
  type Preset,
  presetsFor,
} from "./slots-choice.ts";
import { trainingsOf } from "./training.ts";
import {
  instanceKey,
  instanceOrder,
  type Owner,
  type State,
  stricter,
  supporting,
  type Training,
} from "./state.ts";
import type { BuildProblem, ChoiceKind, OpenChoice, Pick } from "./types.ts";
import { divineSkill, worship } from "./worship.ts";

export { characterSlots };

/** The grantor of every slot the engine opens. */
export const CHARACTER = "character";

/** What a choice without options waits for. */
export interface Waits {
  /** Groups of choice keys: a pick in one choice of every group can give the options. */
  readonly groups: readonly (readonly string[])[];
  /** It also waits for something that no choice key names, such as the tradition of an entry. */
  readonly unnamed: boolean;
}

/** One slot: the open choice without its picks, plus how it judges a pick. */
export interface SlotDef {
  readonly key: string;
  readonly slot: string;
  readonly via?: string;
  readonly grantor: string;
  readonly kind: ChoiceKind;
  /** Unset for a budget choice and for an unbounded one (worship). */
  readonly count?: number;
  readonly budget?: number;
  /** The places of a slot that has some for skills and others for Lore; `count` is their sum. */
  readonly places?: { readonly skills: number; readonly lore: number };
  readonly optional: boolean;
  readonly freeLore: boolean;
  readonly loreTopics: readonly string[];
  /**
   * The legal options, in a stable order. `held`, by default the state of the slot, has the picks that a language slot
   * doesn't offer, and can hold those of owned items too.
   */
  readonly options: (held?: State) => Pick[];
  /** Why the slot refuses `pick` at stored position `index`, or undefined when it accepts it. */
  readonly accept: (pick: Pick, index: number) => string | undefined;
  /** A pick's cost against `budget`. */
  readonly cost: (pick: Pick) => number;
  /** Whether each instance of the grantor must pick differently (PC p. 65). */
  readonly distinctAcrossInstances: boolean;
  /** The picks a preset fills the choice with; such a choice takes no stored pick. */
  readonly preset?: {
    readonly picks: readonly Pick[];
    readonly complete: boolean;
    /** The key of the choice the picks come from. */
    readonly reads?: string;
  };
  /** The grant that the slot picks languages for; only a language slot has one. */
  readonly languageGrant?: GrantLanguage;
  /** Why a pick of an owned item does not reach `accept`: its entry is gone, or its item is a fault reported elsewhere. */
  readonly absent?: (pick: Pick) => "orphaned" | "reported" | undefined;
  /** With no option to pick, and none to come from the choice it waits for, the choice is complete. */
  readonly mayLackOptions?: boolean;
  /** What must be known before the choice has the options it lacks. */
  readonly waitsFor?: () => Waits;
  /** Whether the choice is complete without reaching its count or budget. */
  readonly needsNoPick?: () => boolean;
  /** A completeness rule beyond the count or budget. */
  readonly complete?: (picks: readonly Pick[]) => boolean;
}

// ---- Shared helpers --------------------------------------------------------------------------------------------

const MAX_SHOWN = 200;

/** `value` for a problem message: JSON-escaped, and cut so that a message stays within 1,000 characters. */
export function show(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN)}…` : text;
}

/** One comparable string per pick, so `{ lore }` topics compare as CHAR-004 compares them. */
export function pickKey(pick: Pick): string {
  if (typeof pick === "string") return `entity:${pick}`;
  if ("lore" in pick) return `lore:${loreTopicKey(pick.lore)}`;
  if ("attribute" in pick) return `attribute:${pick.attribute}`;
  if ("option" in pick) return `option:${pick.option}`;
  if ("owned" in pick) return `owned:${pick.owned}`;
  return `spell:${pick.spell}@${pick.rank}`;
}

const KINDS: Readonly<Record<NonNullable<Entity["body"]["case"]>, EntityKind>> =
  {
    ancestry: EntityKind.ANCESTRY,
    heritage: EntityKind.HERITAGE,
    background: EntityKind.BACKGROUND,
    class: EntityKind.CLASS,
    subclass: EntityKind.SUBCLASS,
    classFeature: EntityKind.CLASS_FEATURE,
    feat: EntityKind.FEAT,
    skill: EntityKind.SKILL,
    condition: EntityKind.CONDITION,
    trait: EntityKind.TRAIT,
    progression: EntityKind.PROGRESSION,
    variant: EntityKind.VARIANT,
    spell: EntityKind.SPELL,
    language: EntityKind.LANGUAGE,
    sense: EntityKind.SENSE,
    movement: EntityKind.MOVEMENT,
    damageType: EntityKind.DAMAGE_TYPE,
    weaponGroup: EntityKind.WEAPON_GROUP,
    tradition: EntityKind.TRADITION,
    item: EntityKind.ITEM,
    deity: EntityKind.DEITY,
    philosophy: EntityKind.PHILOSOPHY,
    armorGroup: EntityKind.ARMOR_GROUP,
    ritual: EntityKind.RITUAL,
    action: EntityKind.ACTION,
    material: EntityKind.MATERIAL,
  };

/** The `EntityKind` of an entity's body. */
export function kindOf(entity: Entity): EntityKind {
  return entity.body.case === undefined
    ? EntityKind.UNSPECIFIED
    : KINDS[entity.body.case];
}

const byKindCache = new WeakMap<
  ReadonlyMap<string, Entity>,
  Map<EntityKind, Entity[]>
>();

/** Every entity of `kind` in the ruleset, in id order; cached per entity map, which every run shares. */
export function entitiesOfKind(
  state: State,
  kind: EntityKind,
): readonly Entity[] {
  let byKind = byKindCache.get(state.entities);
  if (byKind === undefined) {
    byKind = new Map();
    for (const e of [...state.entities.values()].toSorted((a, b) =>
      compareStrings(a.id, b.id),
    )) {
      const k = kindOf(e);
      const list = byKind.get(k);
      if (list === undefined) byKind.set(k, [e]);
      else list.push(e);
    }
    byKindCache.set(state.entities, byKind);
  }
  return byKind.get(kind) ?? [];
}

/** The first entity pick of a root slot. */
export function rootPick(state: State, name: string): Entity | undefined {
  const pick = state.choicePicks.get(`${CHARACTER}/${name}@1`)?.[0];
  return typeof pick === "string" ? state.entities.get(pick) : undefined;
}

/** The ruleset's progression entity, when it has exactly one (BUILD-002). */
export function progressionOf(state: State): Entity | undefined {
  const all = entitiesOfKind(state, EntityKind.PROGRESSION);
  return all.length === 1 ? all[0] : undefined;
}

/** Whether `e` is a skill other than the Lore template. */
export const isSkillEntity = (e: Entity | undefined): e is Entity =>
  e?.body.case === "skill" && !e.body.value.isLoreTemplate;

/**
 * A count or budget `Expr`, or the problem that keeps the slot from opening: a predicate for "The count of slot …",
 * with the evaluator's error escaped and cut by `show`.
 */
export function evalCount(
  e: Expr | undefined,
  state: State,
  owner: Owner,
  fallback: number,
  counting?: string,
): { value: number } | { problem: string } {
  if (e === undefined) return { value: fallback };
  const r = evalExpr(e, state, owner, counting, instanceOrder(state, owner));
  if ("value" in r) return { value: r.value };
  if ("situational" in r)
    return { problem: "depends on a value that is not known at build" };
  return { problem: `cannot be computed: ${show(r.error)}` };
}

/** A `data` problem of `entityId`, on choice `key` when the problem belongs to one. */
export const dataProblem = (
  entityId: string,
  message: string,
  key?: string,
  severity: "error" | "warning" = "error",
): BuildProblem => ({
  kind: "data",
  severity,
  ...(key === undefined ? {} : { key }),
  entityId,
  message,
});

/** `problem` as one of the effect, so that two effects of one entity have separate problems (BUILD-030). */
export const ofEffect = (
  { id }: Effect,
  problem: BuildProblem,
): BuildProblem => ({
  ...problem,
  effectId: id,
});

/**
 * What of `state` the `when` of `effect` of instance `owner` reads: what a permanent instance gives for good reads
 * nothing that is held only temporarily (BUILD-058), but for the picks of its own choices, whose limit it takes.
 *
 * Modelling choice: a temporary training counts for no permanent rank (RULING-085).
 */
export function readsOf(effect: Effect, state: State, owner: Owner): State {
  const inst = state.instances?.get(instanceKey(owner));
  return inst !== undefined &&
    inst.temporary === undefined &&
    ownLimit(effect) === undefined &&
    (effect.kind.case === "choiceSet" || stepOf(effect) !== undefined)
    ? { ...supporting(state, undefined), choicePicks: state.choicePicks }
    : state;
}

/**
 * Whether a passive effect of instance `owner` applies, reading its activation predicate on the state before that
 * instance (BUILD-020). One whose `when` reads the loadout never does: it waits for the owned items (BUILD-037).
 */
export function effectApplies(
  effect: Effect,
  state: State,
  owner: Owner,
): boolean {
  if (effect.activation !== Activation.PASSIVE) return false;
  if (effect.when === undefined) return true;
  if (readsLoadout(effect.when)) return false;
  const read = readsOf(effect, state, owner);
  return (
    evaluate(effect.when, read, instanceOrder(state, owner), owner) === true
  );
}

// ---- Trainings -------------------------------------------------------------------------------------------------

/** The training key of a skill or `{ lore }` pick; undefined for any other pick. */
export function skillPickKey(pick: Pick): string | undefined {
  if (typeof pick === "string") return pick;
  if ("lore" in pick) return `lore.${loreTopicKey(pick.lore)}`;
  return undefined;
}

const isLoreKey = (key: string): boolean => key.startsWith("lore.");

/**
 * Whether `training` trains its skill for good, or `temporary` for a gain that is itself temporary (BUILD-058).
 *
 * Rules: Starfinder Player Core › Skills
 * Modelling choice: a temporary training doesn't count for a permanent grant or its slot (RULING-086).
 */
const countsFor = (training: Training, temporary: boolean): boolean =>
  temporary || training.temporary === undefined;

/** The places of a skill slot: any number that take either kind, or a number of each kind, the skills' first. */
type SkillPlaces =
  | { readonly either: number }
  | { readonly skills: number; readonly lore: number };

/**
 * Whether slot `key` can take a training key because nothing else trains it: the one rule behind the slot's options
 * and its legality (BUILD-014). A key the slot holds is judged without its own pick; another one with the picks the
 * slot holds while a place is free, else in place of one of them. The function reads the slot's picks once, so it is
 * made anew for each reading. `temporary` says that what the slot gives is temporary (`countsFor`).
 */
function untrainedIn(
  state: State,
  key: string,
  places: SkillPlaces,
  temporary: boolean,
): (training: string) => boolean {
  const held = (state.choicePicks.get(key) ?? [])
    .map(skillPickKey)
    .filter((k) => k !== undefined);
  const states = new Map<string, State | undefined>();
  /** Whether `training` is trained without the held pick `own`, or with every pick. */
  const trained = (training: string, own?: string): boolean => {
    if (own !== undefined && !states.has(own))
      states.set(own, state.withoutSkillPick?.(key, own));
    const rerun = own === undefined ? undefined : states.get(own);
    return trainingsOf(rerun ?? state, training, {
      by: key,
      without:
        own === undefined || rerun !== undefined
          ? undefined
          : { choice: key, selector: own },
    }).some((t) => t.rank > 0 && countsFor(t, temporary));
  };
  return (training) => {
    if (held.includes(training)) return !trained(training, training);
    const lore = isLoreKey(training);
    const [rivals, room] =
      "either" in places
        ? [held, places.either]
        : [
            held.filter((k) => isLoreKey(k) === lore),
            lore ? places.lore : places.skills,
          ];
    return rivals.length === 0 || rivals.length < room
      ? !trained(training)
      : rivals.some((own) => !trained(training, own));
  };
}

type UntrainedCache = WeakMap<
  readonly Training[],
  { readonly read: number; readonly ids: readonly string[] }
>;
const untrainedForGood: UntrainedCache = new WeakMap();
const untrainedAtAll: UntrainedCache = new WeakMap();

/**
 * The skills no training gives that counts for the slot (`countsFor`), in id order; made once for the same trainings,
 * and only for a state without mirrors.
 */
function untrainedSkills(state: State, temporary: boolean): readonly string[] {
  const cache = temporary ? untrainedAtAll : untrainedForGood;
  const known = cache.get(state.trainings);
  if (known?.read === state.trainings.length) return known.ids;
  const ids = entitiesOfKind(state, EntityKind.SKILL)
    .filter(
      (e) =>
        isSkillEntity(e) &&
        !trainingsOf(state, e.id).some(
          (t) => t.rank > 0 && countsFor(t, temporary),
        ),
    )
    .map((e) => e.id);
  cache.set(state.trainings, { read: state.trainings.length, ids });
  return ids;
}

/** The skills that slot `key` can take, in id order (`untrainedIn`). */
function skillOptions(
  state: State,
  key: string,
  places: SkillPlaces,
  temporary: boolean,
): string[] {
  const untrained = untrainedIn(state, key, places, temporary);
  const held = (state.choicePicks.get(key) ?? [])
    .map(skillPickKey)
    .filter((k) => k !== undefined);
  if (
    (state.mirrors ?? []).length > 0 ||
    held.some((own) => state.withoutSkillPick?.(key, own) !== undefined)
  )
    return entitiesOfKind(state, EntityKind.SKILL)
      .filter((e) => isSkillEntity(e) && untrained(e.id))
      .map((e) => e.id);
  // Leaving out a held pick takes only its own training away, so the slot offers what every slot does, and its picks.
  const ids = [...untrainedSkills(state, temporary)];
  for (const own of held) {
    if (
      ids.includes(own) ||
      !isSkillEntity(state.entities.get(own)) ||
      !untrained(own)
    )
      continue;
    const at = ids.findIndex((id) => compareStrings(id, own) > 0);
    ids.splice(at < 0 ? ids.length : at, 0, own);
  }
  return ids;
}

/**
 * A slot taking skills or Lore topics not already trained (BUILD-013, BUILD-014). `temporary` says that what it gives
 * is temporary, so that temporary trainings count too.
 */
export function untrainedSkillDef(
  state: State,
  base: {
    key: string;
    slot: string;
    via?: string;
    grantor: string;
  },
  places: SkillPlaces,
  temporary = false,
): SlotDef {
  const either = "either" in places;
  const takes = {
    skills: either || places.skills > 0,
    lore: either || places.lore > 0,
  };
  return {
    ...base,
    count: either ? places.either : places.skills + places.lore,
    ...(either ? {} : { places }),
    kind: takes.skills ? "skill" : "lore",
    optional: false,
    freeLore: takes.lore,
    loreTopics: [],
    distinctAcrossInstances: false,
    cost: () => 1,
    options: () =>
      takes.skills ? skillOptions(state, base.key, places, temporary) : [],
    accept: (pick, index) => {
      const at =
        !either && takes.skills && takes.lore
          ? { skills: index < places.skills, lore: index >= places.skills }
          : takes;
      if (typeof pick === "string") {
        if (!at.skills) return "the slot takes a Lore topic";
        if (!isSkillEntity(state.entities.get(pick)))
          return "it is not a skill";
      } else if (!("lore" in pick) || !at.lore) {
        return at.lore
          ? "the slot takes a skill or a Lore topic"
          : "the slot takes a skill";
      }
      const k = skillPickKey(pick);
      return k === undefined ||
        untrainedIn(state, base.key, places, temporary)(k)
        ? undefined
        : "it is already trained";
    },
  };
}

// ---- Feat slots (BUILD-015) ------------------------------------------------------------------------------------

/**
 * Whether a feat of `category` fits a slot of `slotCategory`.
 *
 * Rules: Starfinder Player Core › Classes › Reading Class Entries › Class Features › Ancestry Feats
 * Rules: Starfinder Player Core › Classes › Reading Class Entries › Class Features › Class Feats
 * Rules: Starfinder Player Core › Classes › Reading Class Entries › Class Features › Skill Feats
 * Rules: Starfinder Player Core › Classes › Reading Class Entries › Class Features › General Feats
 * Rules: Starfinder Player Core › Classes › Archetypes
 */
function fitsCategory(
  slotCategory: FeatCategory,
  category: FeatCategory,
): boolean {
  switch (slotCategory) {
    case FeatCategory.CLASS:
      return (
        category === FeatCategory.CLASS || category === FeatCategory.ARCHETYPE
      );
    case FeatCategory.GENERAL:
      return (
        category === FeatCategory.GENERAL || category === FeatCategory.SKILL
      );
    case FeatCategory.UNSPECIFIED:
    case FeatCategory.ANCESTRY:
    case FeatCategory.SKILL:
    case FeatCategory.ARCHETYPE:
    default:
      return category === slotCategory;
  }
}

/**
 * Why a class slot refuses class feat `e`: a class slot takes only the class feats that carry the picked class's
 * `classTrait`. An archetype feat needs no class trait; only the slot's other limits apply to it.
 *
 * Rules: Starfinder Player Core › Classes › Reading Class Entries › Class Features › Class Feats
 * Rules: Starfinder Player Core › Classes › Archetypes › Additional Feats
 */
function classTraitReason(e: Entity, state: State): string | undefined {
  const cls = rootPick(state, "class");
  if (cls?.body.case !== "class") return "the character has no class";
  const classTrait = cls.body.value.classTrait;
  if (classTrait === "") return "the class names no class trait";
  return [...traitNames(e)].some((t) => compareStrings(t, classTrait) === 0)
    ? undefined
    : "it lacks the class's trait";
}

/** A slot taking one feat of `category` with level ≤ the character's (BUILD-015, BUILD-017), kept as `limit` says. */
export function featSlotDef(
  state: State,
  base: { key: string; slot: string; via?: string; grantor: string },
  category: FeatCategory,
  limit?: TemporaryLimit,
): SlotDef {
  const accept = (pick: Pick): string | undefined => {
    if (typeof pick !== "string") return "the slot takes a feat";
    const e = state.entities.get(pick);
    if (e?.body.case !== "feat") return "it is not a feat";
    if (!fitsCategory(category, e.body.value.category))
      return "it does not fit the slot's category";
    if (
      category === FeatCategory.CLASS &&
      e.body.value.category === FeatCategory.CLASS
    ) {
      const reason = classTraitReason(e, state);
      if (reason !== undefined) return reason;
    }
    if (e.body.value.level > state.level)
      return "its level is above the character's";
    return undefined;
  };
  return {
    ...base,
    kind: "entity",
    count: 1,
    optional: false,
    freeLore: false,
    loreTopics: [],
    distinctAcrossInstances: false,
    cost: () => 1,
    accept,
    // The ancestry-slot pool is judged in the fixed point (BUILD-019), so an out-of-pool feat is accepted here but
    // not offered.
    options: () => {
      const read = supporting(state, limit);
      return entitiesOfKind(state, EntityKind.FEAT)
        .filter((e) => accept(e.id) === undefined)
        .filter(
          (e) => category !== FeatCategory.ANCESTRY || inFeatPool(e.id, read),
        )
        .map((e) => e.id);
    },
  };
}

/** `FEAT_CATEGORY_ANCESTRY` → `ancestry`. */
export function categoryName(category: FeatCategory): string {
  return (FeatCategory[category] ?? "unspecified").toLowerCase();
}

// ---- Entity slots ----------------------------------------------------------------------------------------------

/** A slot an entity could open, before the id-collision check. */
interface Candidate {
  readonly id: string;
  readonly what: string;
  readonly build: () => SlotDef | undefined;
}

/** The limit that `effect` itself sets; unset when what it gives is permanent. */
export const ownLimit = (
  effect: Effect | undefined,
): TemporaryLimit | undefined =>
  effect === undefined || effect.temporary === TemporaryLimit.UNSPECIFIED
    ? undefined
    : effect.temporary;

/** The limit of the weapons `match` takes from a temporary choice of `owner`, an instance of `entity` (BUILD-058). */
export const matchLimit = (
  entity: Entity,
  match: WeaponMatch | undefined,
  state: State,
  owner: Owner,
): TemporaryLimit | undefined =>
  match === undefined
    ? undefined
    : choiceLimit(entity, match.fromChoice, state, owner);

/** The limit of what `grant` of `owner`, an instance of `entity`, takes from a temporary choice (BUILD-058). */
export const grantLimit = (
  entity: Entity,
  { source }: GrantEntity,
  state: State,
  owner: Owner,
): TemporaryLimit | undefined =>
  source.case === "choiceId"
    ? choiceLimit(entity, source.value, state, owner)
    : undefined;

/**
 * The limit of what `effect` of `owner`, an instance of `entity`, gives, apart from the limit of the instance: its
 * own or that of a temporary choice whose picks it gives or its `when` reads, whichever is the strictest (BUILD-058).
 * `topicLimit` adds that of a Lore topic.
 */
export function effectLimit(
  entity: Entity,
  effect: Effect,
  state: State,
  owner: Owner,
): TemporaryLimit | undefined {
  const from = (selector: Selector | undefined) =>
    matchLimit(entity, selector?.weapon, state, owner);
  const { kind } = effect;
  let picked: TemporaryLimit | undefined;
  if (kind.case === "grantEntity")
    picked = grantLimit(entity, kind.value, state, owner);
  else if (kind.case === "grantFeatPool")
    picked = choiceLimit(entity, kind.value.fromChoice, state, owner);
  else if (kind.case === "grantProficiency") {
    const { selector, skillSource } = kind.value;
    picked =
      skillSource.case === "choiceId"
        ? choiceLimit(entity, skillSource.value, state, owner)
        : from(selector);
  } else if (kind.case === "mirrorProficiency")
    picked = stricter(from(kind.value.from), from(kind.value.to));
  return stricter(
    stricter(ownLimit(effect), picked),
    whenLimit(entity, effect, state, owner),
  );
}

/** The keys of the skills and Lore topics that choice `choiceId` of `owner` picks. */
const pickedSkills = (state: State, owner: Owner, choiceId: string): string[] =>
  (state.choicePicks.get(ownerChoiceKey(owner, choiceId)) ?? [])
    .map(skillPickKey)
    .filter((k) => k !== undefined);

/**
 * The limit of the topic `key` that a grant keyed to the Lore template trains: the least strict of the entity's Lore
 * choices that pick it, and none when one of them is permanent (BUILD-058).
 */
export function topicLimit(
  gp: GrantProficiency,
  key: string,
  entity: Entity,
  state: State,
  owner: Owner,
): TemporaryLimit | undefined {
  if (gp.skillSource.case !== undefined || key === gp.selector?.key)
    return undefined;
  const limits = entity.effects.flatMap((e) =>
    e.kind.case === "choiceSet" &&
    e.kind.value.allowLoreTopic &&
    pickedSkills(state, owner, e.kind.value.id).includes(key)
      ? [choiceLimit(entity, e.kind.value.id, state, owner)]
      : [],
  );
  const known = limits.filter((l) => l !== undefined);
  return known.length === 0 || known.length < limits.length
    ? undefined
    : Math.min(...known);
}

/**
 * The limit that the topics `redundant` add to what replaces them: the strictest of their own (`topicLimit`), for every
 * pick, as a pick isn't tied to one topic (BUILD-058).
 */
export const replacementLimit = (
  gp: GrantProficiency,
  redundant: readonly string[],
  entity: Entity,
  state: State,
  owner: Owner,
): TemporaryLimit | undefined =>
  redundant
    .map((key) => topicLimit(gp, key, entity, state, owner))
    .reduce(stricter, undefined);

/**
 * The training keys skill grant `gp` of one instance (`owner`) of `entity` trains: the picks of its `choiceId`, the
 * patron deity's divine skill, the topics of every Lore choice of the entity for a grant keyed to the Lore template
 * (as `SKILL` modifiers keyed to it read them), or the selector's skill.
 */
export function grantedSkills(
  gp: GrantProficiency,
  entity: Entity,
  state: State,
  owner: Owner,
): string[] {
  const fromChoice = (choiceId: string): string[] =>
    pickedSkills(state, owner, choiceId);
  const src = gp.skillSource;
  if (src.case === "choiceId") return fromChoice(src.value);
  if (src.case === "deityDivineSkill") {
    const skill = divineSkill(state);
    return skill === undefined ? [] : [skill];
  }
  const key = gp.selector?.key ?? "";
  if (key === "") return [];
  const target = state.entities.get(key);
  if (target?.body.case === "skill" && target.body.value.isLoreTemplate) {
    // A Lore grant's topics come from the entity's Lore choices (sf2e-schema model.md, `SELECTOR_TARGET_SKILL`).
    const topics = entity.effects.flatMap((e) =>
      e.kind.case === "choiceSet" && e.kind.value.allowLoreTopic
        ? fromChoice(e.kind.value.id)
        : [],
    );
    return [...new Set(topics.filter((k) => k.startsWith("lore.")))];
  }
  return [key];
}

/** The limit of what `effect`, a grant of `entity`, trains, apart from that of a topic (`topicLimit`). */
const trainingLimit = (
  effect: Effect | undefined,
  entity: Entity,
  state: State,
  owner: Owner,
): TemporaryLimit | undefined =>
  stricter(
    state.instances?.get(instanceKey(owner))?.temporary,
    effect === undefined
      ? undefined
      : effectLimit(entity, effect, state, owner),
  );

/**
 * The skills of grant `gp` that `earlier` already trains at the grant's rank or better (BUILD-014).
 *
 * Rules: Starfinder Player Core › Skills
 * Modelling choice: a grant is redundant only at the granted rank or better; the book speaks only of "already trained"
 * (RULING-025).
 * Modelling choice: a temporary training makes no permanent grant redundant (RULING-086).
 */
export function redundantSkills(
  gp: GrantProficiency,
  entity: Entity,
  state: State,
  owner: Owner,
  earlier: readonly Training[],
): string[] {
  return redundantAmong(gp, entity, state, owner, (key) =>
    earlier.filter((t) => t.selector === key),
  );
}

/** `redundantSkills` for the trainings whose order is below `before`. */
export const redundantBefore = (
  gp: GrantProficiency,
  entity: Entity,
  state: State,
  owner: Owner,
  before = Number.POSITIVE_INFINITY,
): string[] =>
  redundantAmong(gp, entity, state, owner, (key) =>
    trainingsOf(state, key, { before }),
  );

function redundantAmong(
  gp: GrantProficiency,
  entity: Entity,
  state: State,
  owner: Owner,
  earlier: (key: string) => readonly Training[],
): string[] {
  const rank = trainingRank(gp.rank);
  if (rank === undefined || rank < 1) return [];
  const isTemporary = (key: string): boolean => {
    const effect = entity.effects.find((e) => e.kind.value === gp);
    return (
      stricter(
        trainingLimit(effect, entity, state, owner),
        topicLimit(gp, key, entity, state, owner),
      ) !== undefined
    );
  };
  return grantedSkills(gp, entity, state, owner).filter((k) => {
    const enough = earlier(k).filter((t) => t.rank >= rank);
    // Finding the grant's limit reads every effect of the entity, so it waits until a temporary training needs it.
    return (
      enough.some((t) => countsFor(t, false)) ||
      (enough.length > 0 && isTemporary(k))
    );
  });
}

/** Whether the player picks what replaces a redundant training of the grant. */
export const choosesReplacement = ({
  onRedundant,
}: GrantProficiency): boolean =>
  onRedundant === OnRedundant.CHOOSE_SKILL ||
  onRedundant === OnRedundant.CHOOSE_ANY_SKILL;

/**
 * The redundant-training slot of a skill grant (BUILD-014): one replacement per redundant training. With
 * `CHOOSE_SKILL` the redundant skills' come first and the redundant Lore topics' after them; with
 * `CHOOSE_ANY_SKILL` each may be a skill or a Lore topic.
 *
 * Rules: Starfinder Player Core › Skills
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 7: Record Class Details
 * Rules: Starfinder Player Core › Classes › Reading Class Entries › Initial Proficiencies
 * Rules: Starfinder Player Core › Classes › Mystic › Mystic Feats › 1st Level › Xenodruid Bond
 * Modelling choice: the replacement is mandatory; a Lore is replaced only by a Lore, and any other skill never by one
 * (RULING-001).
 * Modelling choice: an option that trains a Lore and prints its own any-skill replacement takes any skill or Lore the
 * character isn't trained in (RULING-078).
 */
function redundantDef(
  effect: Effect,
  gp: GrantProficiency,
  entity: Entity,
  owner: Owner,
  state: State,
): SlotDef | undefined {
  const order = instanceOrder(state, owner);
  const redundant =
    state.redundant?.get(ownerChoiceKey(owner, effect.id)) ??
    redundantBefore(gp, entity, state, owner, order);
  if (redundant.length === 0) return undefined;
  const lore = redundant.filter(isLoreKey).length;
  return untrainedSkillDef(
    state,
    {
      key: ownerChoiceKey(owner, effect.id),
      slot: `${entity.id}/${effect.id}`,
      ...(owner.via === undefined ? {} : { via: owner.via }),
      grantor: entity.id,
    },
    gp.onRedundant === OnRedundant.CHOOSE_ANY_SKILL
      ? { either: redundant.length }
      : { skills: redundant.length - lore, lore },
    stricter(
      trainingLimit(effect, entity, state, owner),
      replacementLimit(gp, redundant, entity, state, owner),
    ) !== undefined,
  );
}

/**
 * The sanctification slot (BUILD-008), bounded by the patron deity.
 *
 * Rules: Starfinder Player Core › Introduction › Religion › Deities › Sanctification
 */
function sanctificationDef(
  effect: Effect,
  entityId: string,
  owner: Owner,
  state: State,
): SlotDef | undefined {
  const patron = worship(state).patron;
  if (patron?.body.case !== "deity") return undefined;
  const allowed: Record<number, string[]> = {
    [Sanctification.CAN_HOLY]: ["holy", "none"],
    [Sanctification.CAN_UNHOLY]: ["unholy", "none"],
    [Sanctification.CAN_EITHER]: ["holy", "unholy", "none"],
    [Sanctification.MUST_HOLY]: ["holy"],
    [Sanctification.MUST_UNHOLY]: ["unholy"],
  };
  const options = allowed[patron.body.value.sanctification];
  if (options === undefined) return undefined;
  return {
    key: ownerChoiceKey(owner, effect.id),
    slot: `${entityId}/${effect.id}`,
    ...(owner.via === undefined ? {} : { via: owner.via }),
    grantor: entityId,
    kind: "option",
    count: 1,
    optional: false,
    freeLore: false,
    loreTopics: [],
    distinctAcrossInstances: false,
    cost: () => 1,
    options: () => options.map((option) => ({ option })),
    accept: (pick) =>
      typeof pick === "object" &&
      "option" in pick &&
      options.includes(pick.option)
        ? undefined
        : "the patron deity does not allow it",
  };
}

/**
 * Whether `e` is a language that a source only reprints, which no open pick gives: an effect has to name it.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Languages › Regional Languages
 * Modelling choice: a regional language of another setting is open to no pick (RULING-081).
 */
export const isReprintedLanguage = (e: Entity): boolean =>
  e.body.case === "language" && (e.provenance?.printedIn ?? "") !== "";

/** Why an open pick refuses a language of `isReprintedLanguage`. */
export const REPRINTED_LANGUAGE =
  "it is a reprinted language, which only an effect that names it gives";

/**
 * The language slot of a `grantLanguage` effect with a `choiceCount` (BUILD-026): that many languages, common or
 * uncommon, other than the effect's fixed ones. It offers none that the character knows or picks elsewhere (BUILD-063).
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Ancestry Entries › Languages
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Languages
 * Modelling choice: uncommon access is not checked, so an uncommon language is offered and its pick stands, flagged
 * unverified unless the effect allows it (RULING-012).
 */
export function languageDef(
  effect: Effect,
  gl: GrantLanguage,
  entityId: string,
  owner: Owner,
  state: State,
  problems: BuildProblem[],
): SlotDef | undefined {
  const key = ownerChoiceKey(owner, effect.id);
  const slot = `${entityId}/${effect.id}`;
  const n = evalCount(gl.choiceCount, state, owner, 0, effect.id);
  if ("problem" in n) {
    problems.push(
      dataProblem(
        entityId,
        `The count of slot ${show(slot)} ${n.problem}.`,
        key,
      ),
    );
    return undefined;
  }
  const accept = (pick: Pick): string | undefined => {
    const e = typeof pick === "string" ? state.entities.get(pick) : undefined;
    if (e?.body.case !== "language") return "it is not a language";
    if (e.rarity > Rarity.UNCOMMON) return "it is neither common nor uncommon";
    if (isReprintedLanguage(e)) return REPRINTED_LANGUAGE;
    return gl.fixed.includes(e.id) ? "the effect already grants it" : undefined;
  };
  const def: SlotDef = {
    key,
    slot,
    ...(owner.via === undefined ? {} : { via: owner.via }),
    grantor: entityId,
    kind: "entity",
    count: Math.max(0, n.value),
    optional: false,
    freeLore: false,
    loreTopics: [],
    distinctAcrossInstances: false,
    languageGrant: gl,
    cost: () => 1,
    accept,
    options: (held = state) => {
      const known = knownLanguages(def, held, true);
      return entitiesOfKind(state, EntityKind.LANGUAGE)
        .filter((e) => accept(e.id) === undefined && !known.has(e.id))
        .map((e) => e.id);
    },
  };
  return def;
}

const effectsBySlotCache = new WeakMap<
  Entity,
  ReadonlyMap<string, readonly Effect[]>
>();

/** The effects of `entity` by the id of the slot each could open, in list order; cached per entity. */
function effectsBySlot(entity: Entity): ReadonlyMap<string, readonly Effect[]> {
  let effects = effectsBySlotCache.get(entity);
  if (effects === undefined) {
    effects = Map.groupBy(entity.effects, ({ id, kind }) =>
      kind.case === "choiceSet" ? kind.value.id : id,
    );
    effectsBySlotCache.set(entity, effects);
  }
  return effects;
}

/**
 * The slots `entity` could open, or only those with the id `only`. Nothing is built until a candidate's `build` runs;
 * `problems` gets the problems of this instance's slots.
 */
function candidatesFor(
  entity: Entity,
  owner: Owner,
  state: State,
  presets: Map<string, Preset>,
  problems: BuildProblem[],
  only?: string,
): Candidate[] {
  const out: Candidate[] = [];
  const body = entity.body;
  if (body.case === "class") {
    for (const sub of body.value.subclassSlots.filter(
      (s) => s.level <= state.level && (only === undefined || s.id === only),
    )) {
      out.push({
        id: sub.id,
        what: "subclass slot",
        build: () =>
          subclassDef(entity.id, sub.id, sub.subclassKind, owner, state),
      });
    }
  }
  const effects =
    only === undefined
      ? entity.effects
      : (effectsBySlot(entity).get(only) ?? []);
  for (const effect of effects) {
    const k = effect.kind;
    if (k.case === "choiceSet") {
      const cs = k.value;
      out.push({
        id: cs.id,
        what: "choice",
        build: () =>
          effectApplies(effect, state, owner)
            ? choiceSetDef(
                cs,
                entity.id,
                owner,
                state,
                presets.get(cs.id),
                problems,
              )
            : undefined,
      });
    } else if (k.case === "grantFeatSlot" && k.value.level <= state.level) {
      const category = k.value.category;
      out.push({
        id: effect.id,
        what: "feat slot",
        build: () =>
          effectApplies(effect, state, owner)
            ? featSlotDef(
                state,
                {
                  key: ownerChoiceKey(owner, effect.id),
                  slot: `${entity.id}/${effect.id}`,
                  ...(owner.via === undefined ? {} : { via: owner.via }),
                  grantor: entity.id,
                },
                category,
                stricter(
                  state.instances?.get(instanceKey(owner))?.temporary,
                  effectLimit(entity, effect, state, owner),
                ),
              )
            : undefined,
      });
    } else if (
      k.case === "grantLanguage" &&
      k.value.choiceCount !== undefined
    ) {
      const gl = k.value;
      out.push({
        id: effect.id,
        what: "language choice",
        build: () =>
          effectApplies(effect, state, owner)
            ? languageDef(effect, gl, entity.id, owner, state, problems)
            : undefined,
      });
    } else if (k.case === "grantSanctification") {
      out.push({
        id: effect.id,
        what: "sanctification",
        build: () =>
          effectApplies(effect, state, owner)
            ? sanctificationDef(effect, entity.id, owner, state)
            : undefined,
      });
    } else if (
      k.case === "grantProficiency" &&
      k.value.selector?.target === SelectorTarget.SKILL &&
      choosesReplacement(k.value)
    ) {
      const gp = k.value;
      out.push({
        id: effect.id,
        what: "redundant training",
        build: () =>
          effectApplies(effect, state, owner)
            ? redundantDef(effect, gp, entity, owner, state)
            : undefined,
      });
    }
  }
  return out;
}

/**
 * The subclass slot of a class (BUILD-012).
 *
 * Rules: Starfinder Player Core › Classes › Reading Class Entries › Class Features
 */
function subclassDef(
  classId: string,
  id: string,
  subclassKind: string,
  owner: Owner,
  state: State,
): SlotDef {
  const accept = (pick: Pick): string | undefined => {
    if (typeof pick !== "string") return "the slot takes a subclass";
    const e = state.entities.get(pick);
    if (e?.body.case !== "subclass") return "it is not a subclass";
    if (
      e.body.value.classId !== classId ||
      e.body.value.subclassKind !== subclassKind
    ) {
      return "it is not of the slot's class and kind";
    }
    return undefined;
  };
  return {
    key: ownerChoiceKey(owner, id),
    slot: `${classId}/${id}`,
    ...(owner.via === undefined ? {} : { via: owner.via }),
    grantor: classId,
    kind: "entity",
    count: 1,
    optional: false,
    freeLore: false,
    loreTopics: [],
    distinctAcrossInstances: false,
    cost: () => 1,
    accept,
    options: () =>
      entitiesOfKind(state, EntityKind.SUBCLASS)
        .filter((e) => accept(e.id) === undefined)
        .map((e) => e.id),
  };
}

/**
 * The warning for each skill grant of `entity` with unset `onRedundant`, and the problem for its slots with no id
 * (BUILD-003, BUILD-014): the data problems that do not depend on the instance. The slots are the `candidates`.
 */
function ownDataProblems(
  entity: Entity,
  candidates: readonly Candidate[],
): BuildProblem[] {
  const out: BuildProblem[] = [];
  for (const effect of entity.effects) {
    const k = effect.kind;
    if (
      k.case === "grantProficiency" &&
      k.value.selector?.target === SelectorTarget.SKILL &&
      k.value.onRedundant === OnRedundant.UNSPECIFIED
    ) {
      // Modelling choice: a level-1 skill grant should say what redundancy does (RULING-002).
      out.push(
        ofEffect(
          effect,
          dataProblem(
            entity.id,
            `Skill grant ${show(effect.id)} of ${show(entity.id)} does not say what happens when the skill is already trained.`,
            undefined,
            "warning",
          ),
        ),
      );
    }
  }
  const idless = candidates.filter((c) => c.id === "");
  if (idless.length > 0) {
    out.push(
      dataProblem(
        entity.id,
        `A ${idless[0]?.what ?? "slot"} of ${show(entity.id)} has no id, so it does not open.`,
      ),
    );
  }
  return out;
}

/**
 * Every slot `entityId` opens on `state`, and the data problems of this instance's slots. A slot with no id does not
 * open; `entityDataProblems` reports it. With `only`, just the slot with that id.
 */
export function entitySlots(
  entityId: string,
  state: State,
  parentKey?: string,
  only?: string,
): { defs: SlotDef[]; problems: BuildProblem[] } {
  const entity = state.entities.get(entityId);
  if (entity === undefined) return { defs: [], problems: [] };
  const owner: Owner = {
    entityId,
    ...(parentKey === undefined ? {} : { via: parentKey }),
  };
  const problems: BuildProblem[] = [];
  const candidates = candidatesFor(
    entity,
    owner,
    state,
    presetsFor(entityId, state, parentKey),
    problems,
    only,
  );
  const byId = Map.groupBy(candidates, (c) => c.id);
  const defs: SlotDef[] = [];
  for (const [id, group] of byId) {
    if (id === "") continue;
    if (group.length > 1) {
      problems.push(
        dataProblem(
          entityId,
          `${show(entityId)} has ${group.length} slots with the id ${show(id)} (${group.map((c) => c.what).join(", ")}), so none opens.`,
          ownerChoiceKey(owner, id),
        ),
      );
      continue;
    }
    const def = group[0]?.build();
    if (def !== undefined) defs.push(def);
  }
  return { defs, problems };
}

/** The keys of the choices that the entity of `owner` has, whether or not they are open. */
export function possibleChoices(owner: Owner, state: State): string[] {
  const entity = state.entities.get(owner.entityId);
  return entity === undefined
    ? []
    : candidatesFor(entity, owner, state, new Map(), []).map(({ id }) =>
        ownerChoiceKey(owner, id),
      );
}

const NO_WAITS: Waits = { groups: [], unnamed: false };

// ---- Open choices ----------------------------------------------------------------------------------------------

/**
 * The open choices of `defs`, which hold every choice that one of them can wait for; `state.openDefs` holds those
 * their presets read. The picks of each are the preset's, or the legal picks `state.choicePicks` holds. `held` is what
 * their options are offered beside, such as `state` with the picks of the owned items.
 */
export function toChoices(
  defs: readonly SlotDef[],
  state: State,
  held = state,
): OpenChoice[] {
  const byKey = new Map(defs.map((def) => [def.key, def]));
  const openDef = (key: string): SlotDef | undefined =>
    byKey.get(key) ?? state.openDefs?.get(key);
  const offered = new Map<SlotDef, readonly Pick[]>();
  const optionsOf = (def: SlotDef): readonly Pick[] => {
    const known = offered.get(def) ?? def.preset?.picks ?? def.options(held);
    offered.set(def, known);
    return known;
  };
  /** Whether the count or budget of `def`, which has an option, leaves room for a pick. */
  const takesPick = (def: SlotDef): boolean => {
    const { budget, count } = def;
    if (budget === undefined) return count === undefined || count > 0;
    return (
      (def.freeLore && def.cost({ lore: "" }) <= budget) ||
      optionsOf(def).some((pick) => def.cost(pick) <= budget)
    );
  };
  /** Whether a choice can take a pick, or the groups of choices of which it needs one each to be able to. */
  const needs = (def: SlotDef): boolean | Waits["groups"] => {
    if (def.preset !== undefined) {
      const { complete, reads } = def.preset;
      if (reads === undefined) return !complete;
      return [[reads]];
    }
    if (def.freeLore || optionsOf(def).length > 0) return takesPick(def);
    const { groups, unnamed } = def.waitsFor?.() ?? NO_WAITS;
    return groups.length === 0 ? unnamed : groups;
  };
  /** Whether a choice that is not among the open ones may yet take a pick, as far as the state says. */
  const isUnsettled = (key: string): boolean =>
    state.openDefs === undefined || state.faultyChoices?.has(key) === true;
  const settled = new Map<string, boolean>();
  /**
   * Whether `def`, which has no pick, can take none later. One that waits for choices, or whose preset reads one, can
   * take a pick if they can.
   *
   * Modelling choice: no pick can end a wait for a choice that is not open, or for one that waits for this one in turn.
   * Only the data can open a choice that has a data problem, so what waits for it is not settled.
   */
  const neverAnswered = (def: SlotDef): boolean => {
    const waiting = new Map<string, Waits["groups"]>();
    const reached = new Map<string, SlotDef | undefined>([[def.key, def]]);
    for (const [key, at] of reached) {
      if (settled.has(key)) continue;
      const need = at === undefined ? isUnsettled(key) : needs(at);
      if (typeof need === "boolean") {
        settled.set(key, need);
        continue;
      }
      waiting.set(key, need);
      for (const next of need.flat())
        if (!reached.has(next)) reached.set(next, openDef(next));
    }
    // The last ones reached come first, so that a chain takes one round.
    const order = [...waiting].reverse();
    for (let changed = true; changed;) {
      changed = false;
      for (const [key, groups] of order) {
        if (
          settled.has(key) ||
          !groups.every((group) => group.some((k) => settled.get(k) === true))
        )
          continue;
        settled.set(key, true);
        changed = true;
      }
    }
    // What is left waits for a choice that never takes a pick, or for itself.
    for (const key of waiting.keys())
      if (!settled.has(key)) settled.set(key, false);
    return settled.get(def.key) !== true;
  };
  return defs.map((def) =>
    toChoice(
      def,
      state,
      optionsOf(def),
      (def.mayLackOptions === true || def.preset?.reads !== undefined) &&
        neverAnswered(def),
    ),
  );
}

function toChoice(
  def: SlotDef,
  state: State,
  options: readonly Pick[],
  neverAnswered: boolean,
): OpenChoice {
  const picks = def.preset?.picks ?? state.choicePicks.get(def.key) ?? [];
  const optional = def.optional || def.needsNoPick?.() === true;
  let complete: boolean;
  if (def.preset !== undefined) complete = def.preset.complete;
  else if (def.budget !== undefined) {
    const spent = picks.reduce((sum, p) => sum + def.cost(p), 0);
    complete = optional ? spent <= def.budget : spent === def.budget;
  } else if (def.count !== undefined)
    complete = optional || picks.length >= def.count;
  else complete = true;
  if (def.complete !== undefined) complete = complete && def.complete(picks);
  if (neverAnswered) complete = true;
  return {
    key: def.key,
    slot: def.slot,
    level: 1,
    ...(def.via === undefined ? {} : { via: def.via }),
    grantor: def.grantor,
    kind: def.kind,
    ...(def.count === undefined ? {} : { count: def.count }),
    ...(def.budget === undefined ? {} : { budget: def.budget }),
    optional: def.optional,
    options,
    freeLore: def.freeLore,
    loreTopics: def.loreTopics,
    picks,
    complete,
  };
}

/**
 * The slots `entityId` opens on `state`; `parentKey` is the `via` of its slots (`Owner.via`). Options come from
 * `state.entities`, so a filter offers every matching entity of the ruleset. `entitySlotProblems` gives the data
 * problems of the same entity.
 */
export const openSlotsFor = (
  entityId: string,
  state: State,
  parentKey?: string,
): OpenChoice[] =>
  toChoices(entitySlots(entityId, state, parentKey).defs, state);

/**
 * The data problems of the slots one instance of `entityId` opens: an id collision, and a count or level `Expr` that
 * cannot be computed (BUILD-003, BUILD-016). `entityDataProblems` gives the problems of the entity's own data.
 */
export const entitySlotProblems = (
  entityId: string,
  state: State,
  parentKey?: string,
): BuildProblem[] => entitySlots(entityId, state, parentKey).problems;

/**
 * The data problems of `entityId`'s own data, which are the same for every instance and so are reported once per
 * entity: a slot with no id (BUILD-003), and the warning for a skill grant with unset `onRedundant` (BUILD-014).
 */
export function entityDataProblems(
  entityId: string,
  state: State,
): BuildProblem[] {
  const entity = state.entities.get(entityId);
  if (entity === undefined) return [];
  return ownDataProblems(
    entity,
    candidatesFor(entity, { entityId }, state, new Map(), []),
  );
}

/**
 * Every `character/*` slot the engine opens on `state` (BUILD-004 to BUILD-015): `character/ancestry`,
 * `character/heritage`, `character/background`, `character/class`, `character/deity`, `character/patron-deity`
 * and `character/divine-skill` when they open, `character/additional-skills`, and `character/<category>-feat-<n>`
 * for each level-1 progression feat slot. Options come from `state.entities`. `characterSlotProblems` gives their data
 * problems. The phase-A slots `character/free-boosts`, `character/alternate-ancestry-boosts` and
 * `character/voluntary-flaws` are not here: `settleAttributes` (attributes.ts) opens and checks them.
 */
export const openCharacterSlots = (state: State): OpenChoice[] =>
  toChoices(characterSlots(state).defs, state);

/** The data problems of the `character/*` slots (an additional-skills count that does not evaluate). */
export const characterSlotProblems = (state: State): BuildProblem[] =>
  characterSlots(state).problems;

/** What says which entity a pick names. */
export interface Named {
  readonly owned?: State["owned"];
  readonly entities: ReadonlyMap<string, Entity>;
}

/** The entity that `pick` names, for an inventory entry its item. */
function entityOf({ owned }: Named, pick: Pick): string | undefined {
  if (typeof pick === "string") return pick;
  if ("spell" in pick) return pick.spell;
  const entry = "owned" in pick ? owned?.get(pick.owned) : undefined;
  return typeof entry === "object" ? entry.itemId : undefined;
}

/** Whether `pick` is of an uncommon or rarer entity (RULING-012). */
export function isUncommon(at: Named, pick: Pick): boolean {
  const id = entityOf(at, pick);
  const entity = id === undefined ? undefined : at.entities.get(id);
  return entity !== undefined && entity.rarity > Rarity.COMMON;
}
