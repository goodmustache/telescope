// Phase B: the grant graph, walked in application order (BUILD-002, BUILD-003, BUILD-014, BUILD-015, BUILD-019).
import { Rarity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  type Effect,
  type GrantEntity,
  type GrantProficiency,
  OnRedundant,
  type TemporaryLimit,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { SelectorTarget } from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import {
  changedSize,
  type HandPart,
  handPart,
  type SizeChange,
} from "./body.ts";
import { GRANT, STEPS, stepOf } from "./effect-steps.ts";
import { compareStrings, ownerChoiceKey, trainingKey } from "./keys.ts";
import {
  type FeatStageItem,
  categoryRank,
  featStageOrder,
  slotRank,
} from "./graph-feats.ts";
import type { GrantPath } from "./grant-path.ts";
import {
  characterFeatCategory,
  featCheck,
  type PlacementInfo,
  pickPlacementOf,
} from "./graph-placements.ts";
import {
  checkPicks,
  fits,
  isLineageFeat,
  limitOf,
  pickLimit,
  timesLimit,
} from "./legality.ts";
import { traitName } from "./pools.ts";
import { trainingRank } from "./predicate.ts";
import {
  grantedPlacement,
  type Placement,
  pickPlacement,
} from "./prerequisites.ts";
import {
  CHARACTER,
  characterSlots,
  choosesReplacement,
  dataProblem,
  effectApplies,
  entitySlots,
  grantedSkills,
  pickKey,
  redundantBefore,
  type SlotDef,
  show,
  skillPickKey,
  effectLimit,
  grantLimit,
  matchLimit,
  replacementLimit,
  topicLimit,
} from "./slots.ts";
import {
  type FeatCopies,
  type GrantedCopy,
  type InstanceGrant,
  instanceKey,
  type OwnedEntry,
  type Owner,
  type State,
  stricter,
  limitedTo,
  type Training,
} from "./state.ts";
import {
  type ArmorFamiliarityEntry,
  type GearTraining,
  gearSelector,
  hasBadGearTerm,
  type Mirror,
  type WeaponFamiliarityEntry,
} from "./training.ts";
import type { Attribute, BuildProblem, OpenChoice, Pick } from "./types.ts";
import { worship } from "./worship.ts";

/** What every phase-B run shares: the ruleset, phase A's result and the stored picks. */
export interface GraphInput {
  /** Every entity of the resolved ruleset; one map for every run, so per-map caches are shared. */
  readonly entities: ReadonlyMap<string, Entity>;
  readonly attributes: Readonly<Record<Attribute, number>>;
  readonly keyAttribute?: Attribute;
  /** The stored picks by choice key. */
  readonly stored: ReadonlyMap<string, readonly Pick[]>;
  /** The legal picks of the root slots (ancestry, heritage, background, class, worship, patron deity) by key. */
  readonly rootPicks: ReadonlyMap<string, readonly Pick[]>;
  readonly progression?: Entity;
  /** The active variant entities, in id order. */
  readonly variants: readonly Entity[];
  /** The entities whose `attributeBoosts` effects phase A applies. */
  readonly phaseA: ReadonlySet<string>;
  /** The entity ids the ruleset reports missing (`missingIds`), already a `data` problem each. */
  readonly gaps: ReadonlySet<string>;
  /** The file's number of hands (BUILD-032). */
  readonly fileHands?: number;
  /** The inventory as a choice of owned items reads it, by entry id (BUILD-016). */
  readonly owned?: ReadonlyMap<string, OwnedEntry>;
  /** No worshipped deity is the patron, whatever the picks say (BUILD-045). */
  readonly noPatron?: boolean;
  /**
   * The feat every grant and pick of which is left out, unless its prerequisite is waived (BUILD-019).
   *
   * Known limit: what this feat, or one it leads to, keeps out on the real sheet takes effect here, and can meet the
   * prerequisite being judged. It takes one of these, for example:
   * - The feat leads to a feat with a choice (of a feat, a skill or anything else a prerequisite can read), and a later
   *   source of that one, which only repeats it on the real sheet, fills the choice differently.
   * - The feat is a lineage feat or leads to one, and a second lineage feat, from another choice or a grant, is refused
   *   beside it.
   * - An effect or grant applies only while the character lacks the feat.
   */
  readonly withoutFeat?: string;
  /**
   * The feats whose prerequisite has failed, in the final run or one that judges a placement, and what a run with only
   * the drops so far reaches: a grant or pick of such a feat that `reached` lacks is left out too (BUILD-019).
   */
  readonly failed?: {
    readonly feats: ReadonlySet<string>;
    readonly reached: ReadonlyMap<Placement, PlacementInfo>;
  };
  /** The addresses of the granted items whose effects and choice sets the graph skips (BUILD-002). */
  readonly skipped?: (
    copies: ReadonlyMap<string, GrantedCopy>,
  ) => ReadonlySet<string>;
}

/** A grant, by its grantor's name and by what in it grants: the same in both walks (BUILD-045). */
export type GrantName = string;

/** One granted instance of an entity, in application order. */
export interface Instance {
  readonly name: GrantName;
  readonly entity: Entity;
  readonly owner: Owner;
  readonly order: number;
  readonly grantor?: string;
  /** The placement of a feat (BUILD-019). */
  readonly placement?: Placement;
  /** The instance that granted this one; unset for a root. */
  readonly parent?: Instance;
  /** Set in the second walk. */
  readonly path?: GrantPath;
  /** A pick of an uncommon or rarer entity (RULING-012). */
  readonly uncommonPick: boolean;
  /** A granted item whose effects and choice sets do not apply here (BUILD-002). */
  readonly skipped?: boolean;
  /** Its grant is temporary, or one above it is, with this limit (BUILD-058). */
  readonly temporary?: TemporaryLimit;
}

export type { PlacementInfo } from "./graph-placements.ts";

/** One phase-B run with a fixed set of dropped placements. */
export interface GraphRun {
  readonly state: State;
  readonly instances: readonly Instance[];
  /** The slots granted entities opened, judged, in application order. */
  readonly defs: readonly SlotDef[];
  readonly problems: readonly BuildProblem[];
  /** Every placement the run reached, dropped or not. */
  readonly placements: ReadonlyMap<Placement, PlacementInfo>;
  /** The placements left out by `withoutFeat` or `failed`; one of them can be dropped as well. */
  readonly leftOut: ReadonlySet<Placement>;
  /** What each merged grant was merged into, by their names. */
  readonly merged: ReadonlyMap<GrantName, GrantName>;
  /** The grantor of each merged grant, unset for a root, by the names of both; a pick of an uncommon entity isn't here. */
  readonly mergedUnder: ReadonlyMap<GrantName, GrantName | undefined>;
  /** How many grants the run reached under each name before a number told them apart. */
  readonly named: ReadonlyMap<GrantName, number>;
  /**
   * The instance that a further fixed grant of each feat, by `fixedKey`, or a further grant of a like copy of an item,
   * merges into.
   */
  readonly fixedNames: ReadonlyMap<string, GrantName>;
  readonly copyNames: ReadonlyMap<string, GrantName>;
  /** The names of the placements the run reached, those dropped or left out included. */
  readonly placementNames: ReadonlyMap<Placement, GrantName>;
  /** The prerequisite checks of merged feat grants. */
  readonly mergedChecks: ReadonlyMap<GrantName, PlacementInfo["check"]>;
  /** The prerequisite checks of refused second lineage feats. */
  readonly refusedChecks: ReadonlyMap<GrantName, PlacementInfo["check"]>;
  /** The picks that apply, by choice key, in stored order. */
  readonly applying: ReadonlyMap<string, readonly Pick[]>;
  /** The stored index of each pick in `applying`, of a preset pick its own; a root slot has none. */
  readonly applyingIndexes: ReadonlyMap<string, readonly number[]>;
}

/** A pick with its stored index, or its own for a preset pick. */
export interface IndexedPick {
  readonly pick: Pick;
  readonly index: number;
}

/** A pick of the second walk; `entry` tells it apart in its choice's whole list: the pick and how often it came. */
interface ListedPick extends IndexedPick {
  readonly entry: string;
  readonly path: GrantPath;
}

/** What the second walk leaves out, and what it takes from the first (BUILD-045). */
export interface WalkPlan {
  /** The grants that are left out, by their own names. */
  readonly leave: ReadonlySet<GrantName>;
  readonly dropped: ReadonlySet<Placement>;
  /** The grants that give way to another. */
  readonly gaveWay: ReadonlySet<GrantPath>;
  /** Where every path begins: the same for each run of the walk. */
  readonly root: GrantPath;
  /** What each merged grant of the first walk was merged into. */
  readonly merged: ReadonlyMap<GrantName, GrantName>;
  /** The owner of each instance of the first walk. */
  readonly owners: ReadonlyMap<GrantName, Owner>;
  /** The address of each copy of the first walk, by the `instanceKey` of its owner. */
  readonly addresses: ReadonlyMap<string, string>;
  /** The picks to take, by choice key, in stored order. */
  readonly applying: ReadonlyMap<string, readonly IndexedPick[]>;
  /** What the preset of each slot that one filled in the first walk listed. */
  readonly presets: ReadonlyMap<string, readonly Pick[]>;
  /** The instance that a further fixed grant of each feat, or a further grant of a like copy, would have merged into. */
  readonly fixedNames: ReadonlyMap<string, GrantName>;
  readonly copyNames: ReadonlyMap<string, GrantName>;
  /** How many grants of the first walk had each name before a number told them apart. */
  readonly named: ReadonlyMap<GrantName, number>;
  /** Whether a check that the prerequisite fixed point never judged lets its grant stand. */
  readonly holds: (check: PlacementInfo["check"]) => boolean;
  /** Whether a pick that a preset gives is left out. */
  readonly refusesPreset: (def: SlotDef, pick: Pick) => boolean;
}

const DIVINE_SKILL = `${CHARACTER}/divine-skill@1`;
const ADDITIONAL_SKILLS = `${CHARACTER}/additional-skills@1`;
/** Who asks for a skill when no slot does so for its own judgement. */
const ANYONE = "";

/** The open choice `checkPicks` needs to find `def` again: its key, slot, grantor and `via`. */
export function choiceOf(def: SlotDef): OpenChoice {
  return {
    key: def.key,
    slot: def.slot,
    level: 1,
    ...(def.via === undefined ? {} : { via: def.via }),
    grantor: def.grantor,
    kind: def.kind,
    optional: def.optional,
    options: [],
    freeLore: def.freeLore,
    loreTopics: def.loreTopics,
    picks: [],
    complete: false,
  };
}

type Exclusions = ReadonlyMap<string, ReadonlyMap<number, BuildProblem>>;

/** `a` with what `b` leaves out too. */
function withExclusions(a: Exclusions, b: Exclusions): Exclusions {
  const all = new Map(a);
  for (const [key, picks] of b)
    all.set(key, new Map([...(a.get(key) ?? []), ...picks]));
  return all;
}

/** `a` without the picks of `b`. */
function withoutPicks(a: Exclusions, b: Exclusions): Exclusions {
  const left = [...a].map(
    ([key, picks]) =>
      [
        key,
        new Map([...picks].filter(([i]) => b.get(key)?.has(i) !== true)),
      ] as const,
  );
  return new Map(left.filter(([, picks]) => picks.size > 0));
}

/** Those of `picks` that belong to the first choice. */
function ofFirstChoice(picks: Exclusions): Exclusions {
  const [first] = [...picks].toSorted(([a], [b]) => compareStrings(a, b));
  return first === undefined ? picks : new Map([first]);
}

/**
 * The walk without the skill picks `ofSkills`, whose final state refuses no other applying pick, and the skill pick it
 * refuses.
 *
 * A pick is judged by other picks: those its filter reads, those it may not repeat, and those that decide an entry's
 * tradition or spells (BUILD-016, BUILD-056). They can be excluded later than it, and then nothing refuses it any more.
 * So a state that refuses no applying pick judges the excluded ones again, and those it accepts come back, one choice at
 * a time, since those of two choices can refuse each other. Each comes back at most once, so that picks refusing each
 * other in a circle come to an end.
 *
 * Known limit: a pick that would have to come back a second time stays out, though the final state accepts it. That takes
 * content with a row of choices that are each judged by the next one, such as five entries whose traditions must each
 * differ from the next entry's: the first comes back, goes out for the second, and the second goes out for the third.
 */
function settledPicks(
  input: GraphInput,
  dropped: ReadonlySet<Placement>,
  ofSkills: Exclusions,
): { readonly walk: Walk; readonly ofSkill: Exclusions } {
  let excluded: Exclusions = new Map();
  let back: Exclusions = new Map();
  for (;;) {
    const walk = settledWalk(
      input,
      dropped,
      withExclusions(ofSkills, excluded),
    );
    const { others, ofSkill } = walk.recheck();
    if (others.size > 0) {
      excluded = withExclusions(excluded, others);
      continue;
    }
    const accepted = ofFirstChoice(
      withoutPicks(walk.acceptedOf(excluded), back),
    );
    if (accepted.size === 0) return { walk, ofSkill };
    excluded = withoutPicks(excluded, accepted);
    back = withExclusions(back, accepted);
  }
}

/**
 * Runs phase B with `dropped` placements left out. A choice is judged when the walk opens it, against the state so
 * far; a pick that the final state then refuses (a duplicate or lineage feat held by a choice whose key sorts first,
 * a repeat, a skill something later trains, a spell off the list of a connection picked later) is excluded and the walk
 * reruns, until the final state refuses no applying pick.
 *
 * What a refused skill pick trained or made the graph grant can be why another pick was refused. So once a skill pick is
 * refused, only the refused skill picks stay out, and every other pick is judged again. Skill picks left out only grow.
 * Between two of them, each other pick is excluded at most twice and comes back at most once, so with n stored picks this
 * ends within (n + 1)(3n + 1) walks.
 *
 * Modelling choice: legality is judged on the final level-1 state, as prerequisites are (RULING-007).
 */
export function runGraph(
  input: GraphInput,
  dropped: ReadonlySet<Placement>,
): GraphRun {
  let ofSkills: Exclusions = new Map();
  for (;;) {
    const { walk, ofSkill } = settledPicks(input, dropped, ofSkills);
    if (ofSkill.size === 0) return walk.result();
    ofSkills = withExclusions(ofSkills, ofSkill);
  }
}

/** Runs phase B again as `plan` says, without judging a pick (BUILD-045). */
export const walkAgain = (input: GraphInput, plan: WalkPlan): GraphRun =>
  settledWalk(input, plan.dropped, new Map(), plan).result();

export const isRepeatable = (entity: Entity): boolean =>
  entity.body.case === "feat" && entity.body.value.repeatable;

/** The key of feat `id` in `GraphRun.fixedNames`, where a temporary grant and a permanent one don't merge (BUILD-058). */
export const fixedKey = (id: string, temporary: boolean): string =>
  temporary ? `${id}\ttemporary` : id;

/** Takes the first of `list` that `matches` out of it. */
function takeFirst<T>(
  list: T[],
  matches: (value: T) => boolean,
): T | undefined {
  const at = list.findIndex(matches);
  return at < 0 ? undefined : list.splice(at, 1)[0];
}

/** Each of `picks` with a number, how often it came in the list. */
function entriesOf(picks: readonly Pick[]): readonly string[] {
  const times = new Map<string, number>();
  return picks.map((pick) => {
    const key = pickKey(pick);
    const n = (times.get(key) ?? 0) + 1;
    times.set(key, n);
    return `${key}#${n}`;
  });
}

/** `picks`, the whole list of the choice at `slot`, with their paths. */
function listedAt(
  slot: GrantPath,
  picks: readonly IndexedPick[],
): readonly ListedPick[] {
  const entries = entriesOf(picks.map((e) => e.pick));
  return picks.map((e, i) => {
    const entry = entries[i] ?? `${i}`;
    return { ...e, entry, path: slot.step(entry) };
  });
}

/** The first of `entries` that `def` has places for; skills and Lore have their own where the slot tells them apart. */
function withinPlaces<T extends IndexedPick>(
  def: SlotDef,
  entries: readonly T[],
): readonly T[] {
  if (def.budget !== undefined) {
    let left = def.budget;
    const over = entries.findIndex(({ pick }) => (left -= def.cost(pick)) < 0);
    return over < 0 ? entries : entries.slice(0, over);
  }
  const { places } = def;
  if (places === undefined) return entries.slice(0, def.count);
  const taken = { skills: 0, lore: 0 };
  return entries.filter(({ pick }) => {
    const kind = typeof pick === "string" ? "skills" : "lore";
    return ++taken[kind] <= places[kind];
  });
}

/**
 * The walk that skips exactly the granted items `input.skipped` names among its own copies. Which copies there are, and
 * which address each has, depends on what the skipped ones no longer grant, so each rerun skips what the walk before it
 * named. Where the reruns come back to an earlier set (an item in a host it itself grants), every address named within
 * the loop is skipped in all further walks. That set grows with each loop, so the walk ends, and it takes no side in the
 * loop, so the order of the file doesn't matter.
 */
function settledWalk(
  input: GraphInput,
  dropped: ReadonlySet<Placement>,
  excluded: Exclusions,
  plan?: WalkPlan,
): Walk {
  const same = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
    a.size === b.size && [...a].every((address) => b.has(address));
  let always: ReadonlySet<string> = new Set();
  let tried: ReadonlySet<string>[] = [always];
  for (;;) {
    const skip = tried.at(-1) ?? always;
    const walk = settledGains(input, dropped, excluded, skip, plan);
    const named = input.skipped?.(walk.copies) ?? [];
    const next: ReadonlySet<string> = new Set([...always, ...named]);
    if (same(next, skip)) return walk;
    const loop = tried.findIndex((earlier) => same(earlier, next));
    if (loop < 0) tried.push(next);
    else {
      always = new Set(tried.slice(loop).flatMap((set) => [...set]));
      tried = [always];
    }
  }
}

/** What a walk found out about temporary gains too late to apply it: what a permanent grant after them changes. */
interface Gains {
  /** The temporary feats that apply through a permanent copy (BUILD-058). */
  readonly once: ReadonlySet<GrantName>;
  /** The limit, unset for permanent, of each instance that a laxer grant merged into. */
  readonly loosened: ReadonlyMap<GrantName, TemporaryLimit | undefined>;
}

/**
 * The walk in which what is held both ways applies once and for good, whichever grant comes first. A permanent grant
 * rests on nothing temporary, so a rerun keeps it, and what the reruns know only grows: they end.
 *
 * Modelling choice: a feat held both ways applies once, as the permanent one (RULING-086).
 */
function settledGains(
  input: GraphInput,
  dropped: ReadonlySet<Placement>,
  excluded: Exclusions,
  skip: ReadonlySet<string>,
  plan?: WalkPlan,
): Walk {
  let gains: Gains = { once: new Set(), loosened: new Map() };
  for (;;) {
    const walk = new Walk(input, dropped, excluded, skip, plan, gains);
    walk.run();
    const next = walk.gains();
    if (next === undefined) return walk;
    gains = next;
  }
}

interface GrantOptions {
  /** What in the grantor makes the grant, or which root it is: the last part of its name. */
  readonly by: readonly string[];
  readonly grantor?: string;
  readonly parent?: Instance;
  readonly placement?: Placement;
  readonly path?: GrantPath | undefined;
  /** The placement was judged when its choice was (a pick), so the grant records no check. */
  readonly picked?: boolean;
  readonly uncommonPick?: boolean;
  readonly ignorePrerequisites?: boolean;
  /** The id of the granting effect, which picks the presets the instance takes (BUILD-016). */
  readonly effectId?: string;
  /** `<grantor>/<effect id>` of a grant of another entity, which tells a second instance under one `via` apart. */
  readonly collisionTag?: string;
  readonly grant?: GrantEntity;
  /** The limit of the grant itself, whatever that of its parent. */
  readonly temporary?: TemporaryLimit | undefined;
}

/** Adds `trait` to `traits` for as long as a gain with `limit` lasts; `limits` has those held only temporarily. */
function addTrait(
  trait: string,
  limit: TemporaryLimit | undefined,
  traits: Set<string>,
  limits: Map<string, TemporaryLimit>,
): void {
  const name = traitName(trait);
  const known = limits.get(name);
  if (limit === undefined) limits.delete(name);
  else if (known !== undefined) limits.set(name, Math.min(known, limit));
  else if (!traits.has(name)) limits.set(name, limit);
  traits.add(name);
}

class Walk {
  private order = 0;
  private readonly granted = new Map<
    string,
    { entity: Entity; grantor?: string; order: number; via?: string }
  >();
  private readonly trainings: Training[] = [];
  private readonly gearTrainings: GearTraining[] = [];
  private readonly weaponFamiliarity: WeaponFamiliarityEntry[] = [];
  private readonly armorFamiliarity: ArmorFamiliarityEntry[] = [];
  private readonly mirrors: Mirror[] = [];
  private readonly sizes: SizeChange[] = [];
  private readonly hands: HandPart[] = [];
  private readonly choicePicks = new Map<string, readonly Pick[]>();
  private readonly pickLimits = new Map<string, TemporaryLimit>();
  private readonly grantedIds = new Map<string, number>();
  private readonly selfTraits = new Set<string>();
  private readonly selfTraitLimits = new Map<string, TemporaryLimit>();
  private readonly featPoolTraits = new Set<string>();
  private readonly featPoolLimits = new Map<string, TemporaryLimit>();
  readonly state: State;
  private readonly instances: Instance[] = [];
  /** Judged slots by key: the granted entities' and the character feat and additional-skills slots. */
  private readonly defs = new Map<string, SlotDef>();
  private readonly faulty = new Set<string>();
  private readonly keyProblems = new Map<string, BuildProblem[]>();
  private readonly problems: BuildProblem[] = [];
  /** The stored index of each applying pick, by choice key (preset picks by their own index). */
  private readonly pickIndex = new Map<string, readonly number[]>();
  /** The picks of `choicePicks` in the second walk, by choice key. */
  private readonly pickLists = new Map<string, readonly ListedPick[]>();
  private readonly placements = new Map<Placement, PlacementInfo>();
  /** The entities whose grants are being applied, each with the name of its instance. */
  private readonly stack = new Map<string, GrantName>();
  /** How many grants had each name before a number told them apart. */
  private readonly named = new Map<GrantName, number>();
  /** The names of the instances. */
  private readonly standing = new Set<GrantName>();
  private readonly merged = new Map<GrantName, GrantName>();
  private readonly mergedUnder = new Map<GrantName, GrantName | undefined>();
  private readonly placementNames = new Map<Placement, GrantName>();
  private readonly leftOut = new Set<Placement>();
  private readonly mergedChecks = new Map<GrantName, PlacementInfo["check"]>();
  private readonly refusedChecks = new Map<GrantName, PlacementInfo["check"]>();
  private readonly owners = new Set<string>();
  private readonly grants = new Map<string, InstanceGrant>();
  private readonly byInstance = new Map<
    string,
    {
      owner: Owner;
      order: number;
      temporary?: TemporaryLimit;
      unapplied?: boolean;
    }
  >();
  /** The limits of the temporary instances that grants merge into, by name. */
  private readonly limits = new Map<GrantName, TemporaryLimit>();
  private readonly loosened = new Map<GrantName, TemporaryLimit | undefined>();
  private readonly onlyTemporary = new Map<string, TemporaryLimit>();
  private readonly fixedFeats = new Map<string, FeatCopies>();
  private readonly fixedLanguages = {
    permanent: new Set<string>(),
    temporary: new Set<string>(),
  };
  /** The name of the last fixed grant of each feat that applies, by `fixedKey`. */
  private readonly fixedNames = new Map<string, GrantName>();
  private readonly redundant = new Map<string, readonly string[]>();
  private readonly deferred: FeatStageItem[] = [];
  private featStage = false;
  private readonly boostWarned = new Set<string>();
  readonly copies = new Map<string, GrantedCopy>();
  /** What tells the copies of one item apart: `copyKey` of every copy a later grant merges into, with its name. */
  private readonly copyKeys = new Map<string, GrantName>();
  /** The walk has granted everything, so `state` is final. */
  private finished = false;
  /** The state of a rerun without one skill pick, by the pick's stored place. */
  private readonly withoutPick = new Map<string, State>();
  /** Who asked for each skill or Lore while the walk granted: the one slot, by key, or `ANYONE`. */
  private readonly askers = new Map<string, string>();
  /** The replacement slots whose picks nothing reads but through the trainings they give. */
  private readonly trainOnly = new Set<string>();
  /** A pick that applied for a while went again, so what the walk granted meanwhile can rest on it. */
  private pickWent = false;

  constructor(
    private readonly input: GraphInput,
    private readonly dropped: ReadonlySet<Placement>,
    private readonly excluded: Exclusions,
    private readonly skip: ReadonlySet<string>,
    private readonly plan: WalkPlan | undefined,
    private readonly known: Gains,
  ) {
    // What only the second walk makes takes no owner of the first.
    for (const owner of plan?.owners.values() ?? [])
      this.owners.add(instanceKey(owner));
    this.state = {
      level: 1,
      entities: input.entities,
      attributes: input.attributes,
      ...(input.keyAttribute === undefined
        ? {}
        : { keyAttribute: input.keyAttribute }),
      granted: this.granted,
      trainings: this.trainings,
      choicePicks: this.choicePicks,
      pickLimits: this.pickLimits,
      openDefs: this.defs,
      faultyChoices: this.faulty,
      grantedIds: this.grantedIds,
      selfTraits: this.selfTraits,
      selfTraitLimits: this.selfTraitLimits,
      featPoolTraits: this.featPoolTraits,
      featPoolLimits: this.featPoolLimits,
      grants: this.grants,
      fixedFeats: this.fixedFeats,
      fixedLanguages: this.fixedLanguages,
      instances: this.byInstance,
      onlyTemporary: this.onlyTemporary,
      redundant: this.redundant,
      gearTrainings: this.gearTrainings,
      weaponFamiliarity: this.weaponFamiliarity,
      armorFamiliarity: this.armorFamiliarity,
      mirrors: this.mirrors,
      sizes: this.sizes,
      hands: this.hands,
      ...(input.fileHands === undefined ? {} : { fileHands: input.fileHands }),
      copies: this.copies,
      gaps: input.gaps,
      withoutSkillPick: (key, training) =>
        this.finished && plan === undefined
          ? this.withoutSkillPick(key, training)
          : undefined,
      asked: (skill, by = ANYONE) => {
        if (this.finished || plan !== undefined) return;
        const known = this.askers.get(skill);
        if (known !== by)
          this.askers.set(skill, known === undefined ? by : ANYONE);
      },
      ...(input.owned === undefined ? {} : { owned: input.owned }),
      ...(input.noPatron === undefined ? {} : { noPatron: input.noPatron }),
    };
  }

  /**
   * Phase B in application order: progression, variants, ancestry, heritage, background, patron deity, class (its
   * effects, subclass, class features), the feat stage, then the additional skills.
   *
   * Rules: Starfinder Player Core › Introduction › Character Creation
   * Modelling choice: the application order follows the creation steps; feats apply in slot order, a feat's own
   * slots and grants right after it (RULING-014).
   */
  run(): void {
    for (const [key, picks] of this.input.rootPicks)
      this.choicePicks.set(key, picks);
    const divine =
      this.plan === undefined
        ? this.kept(DIVINE_SKILL)
        : (this.plan.applying.get(DIVINE_SKILL) ?? []);
    if (divine.length > 0) {
      // The divine-skill slot opens only once a granted effect reads it; its picks stand until `recheck` judges them.
      this.choicePicks.set(
        DIVINE_SKILL,
        divine.map((e) => e.pick),
      );
      this.pickIndex.set(
        DIVINE_SKILL,
        divine.map((e) => e.index),
      );
    }
    if (this.input.progression !== undefined) {
      this.grant(
        this.input.progression,
        { entityId: this.input.progression.id },
        { by: ["root", this.input.progression.id] },
      );
    }
    for (const v of this.input.variants)
      this.grant(v, { entityId: v.id }, { by: ["root", v.id] });
    for (const name of ["ancestry", "heritage", "background"])
      this.grantRoot(name);
    const { entities: worshipped, patron } = worship(this.state);
    if (patron !== undefined) this.grantRoot(undefined, patron);
    // Rules: Starfinder Player Core › Introduction › Character Creation › Step 10: Finishing Details › Deity
    // Modelling choice: other worshipped deities and philosophies apply no effects; they count as worshipped for
    // `HAS_ENTITY` and `HAS_KIND` (RULING-024).
    for (const e of worshipped) {
      this.hold(e.id, undefined);
      if (e !== patron && !this.granted.has(e.id)) {
        this.granted.set(e.id, { entity: e, order: this.order++ });
      }
    }
    this.grantRoot("class");
    this.runFeatStage();
    this.runAdditionalSkills();
    this.finished = true;
  }

  private grantRoot(name: string | undefined, entity?: Entity): void {
    const pick =
      entity ??
      (() => {
        const p = this.choicePicks.get(`${CHARACTER}/${name}@1`)?.[0];
        return typeof p === "string" ? this.input.entities.get(p) : undefined;
      })();
    if (pick === undefined) return;
    this.grant(
      pick,
      { entityId: pick.id },
      {
        by:
          name === undefined
            ? ["root", pick.id]
            : [`${CHARACTER}/${name}@1`, "0"],
        uncommonPick: pick.rarity > Rarity.COMMON,
      },
    );
  }

  /**
   * The own name of a grant: its grantor's with `by`, and a number when the grantor's data gives one twice; and whether
   * only the second walk reaches it.
   */
  private ownName(parent: Instance | undefined, by: readonly string[]) {
    const part = by.join("\t");
    const name = parent === undefined ? part : `${parent.name}\n${part}`;
    const n = (this.named.get(name) ?? 0) + 1;
    this.named.set(name, n);
    return {
      ownName: n === 1 ? name : `${name}\n#${n}`,
      isNew: this.plan !== undefined && n > (this.plan.named.get(name) ?? 0),
    };
  }

  /** The path that the grants of `parent`, or of the character itself, go on from. */
  private pathFrom(parent: Instance | undefined): GrantPath | undefined {
    return parent === undefined ? this.plan?.root : parent.path;
  }

  /**
   * The name a grant stands under: that of the one it was merged into in the first walk, or `into`, which it would have
   * been merged into there, unless that one stands too.
   */
  private standingName(own: GrantName, into: GrantName | undefined): GrantName {
    const name = this.plan?.merged.get(own) ?? into ?? own;
    if (!this.standing.has(name)) return name;
    let other = own;
    for (let n = 2; this.standing.has(other); n++) other = `${own}\n+${n}`;
    return other;
  }

  /**
   * Grants one instance of `entity`, opens its slots and applies its effects step by step (`STEPS`), each step in list
   * order, so a granted entity reads what its grantor gives wherever its grant is listed (BUILD-002, BUILD-020).
   *
   * Known limit: each nested grant is a nested call, so a chain of hundreds of grants, each made by the one before, can
   * overflow the stack (BUILD-001). Published chains are a handful long.
   */
  private grant(entity: Entity, owner: Owner, opts: GrantOptions): void {
    const fixedFeat =
      opts.placement !== undefined &&
      !opts.picked &&
      entity.body.case === "feat";
    const granted = stricter(opts.parent?.temporary, opts.temporary);
    const { ownName, isNew } = this.ownName(opts.parent, opts.by);
    if (this.plan?.leave.has(ownName) === true) return;
    const path =
      opts.path ?? this.pathFrom(opts.parent)?.step(opts.by.join("\t"));
    if (path !== undefined && this.plan?.gaveWay.has(path) === true) return;
    const above = this.stack.get(entity.id);
    const check = fixedFeat
      ? {
          ...featCheck(entity, owner, false, opts.ignorePrerequisites ?? false),
          ...limitedTo(granted),
        }
      : undefined;
    if (check !== undefined) {
      if (isNew && this.plan?.holds(check) === false) return;
      if (this.leavesOut(check, opts.placement)) {
        if (opts.placement !== undefined) {
          this.placements.set(opts.placement, { check, featId: entity.id });
          this.nameOf(opts.placement, ownName);
          this.leftOut.add(opts.placement);
        }
        return;
      }
      if (
        above === undefined &&
        this.repeatsFixedFeat(entity, ownName, check, opts, granted)
      )
        return;
      if (opts.placement !== undefined) {
        this.placements.set(opts.placement, { check, featId: entity.id });
        if (this.dropped.has(opts.placement)) {
          this.nameOf(opts.placement, ownName);
          return;
        }
      }
    }
    if (opts.placement !== undefined) this.nameOf(opts.placement, ownName);
    if (above !== undefined) {
      this.merge(ownName, above, opts);
      const judged =
        check ??
        (opts.placement === undefined
          ? undefined
          : this.placements.get(opts.placement)?.check);
      if (judged !== undefined) this.mergedChecks.set(ownName, judged);
      this.problems.push(
        dataProblem(
          entity.id,
          `${show(entity.id)} is granted again through its own grants (${show([...this.stack.keys(), entity.id].join(" > "))}), a grant cycle; it grants nothing further.`,
        ),
      );
      return;
    }
    const key =
      entity.body.case === "item" && opts.grant?.separate !== true
        ? this.copyKey(entity, opts)
        : undefined;
    let into: GrantName | undefined;
    if (isNew && key !== undefined) into = this.plan?.copyNames.get(key);
    else if (isNew && fixedFeat && !isRepeatable(entity))
      into = this.plan?.fixedNames.get(
        fixedKey(entity.id, granted !== undefined),
      );
    const name = this.standingName(ownName, into);
    const limit = this.known.loosened.has(name)
      ? this.known.loosened.get(name)
      : granted;
    const known = this.plan?.owners.get(name);
    if (key !== undefined) {
      const copy = this.copyKeys.get(key);
      // What the first walk made a copy of its own stays one.
      if (copy !== undefined && known === undefined) {
        this.merge(ownName, copy, opts);
        this.loosen(copy, granted);
        this.hold(entity.id, granted);
        return;
      }
      if (copy === undefined) this.copyKeys.set(key, name);
    }
    if (fixedFeat) {
      const { permanent = 0, temporary = 0 } =
        this.fixedFeats.get(entity.id) ?? {};
      this.fixedFeats.set(
        entity.id,
        limit === undefined
          ? { permanent: permanent + 1, temporary }
          : { permanent, temporary: temporary + 1 },
      );
      this.fixedNames.set(fixedKey(entity.id, limit !== undefined), name);
    }
    this.standing.add(name);
    if (limit !== undefined) this.limits.set(name, limit);
    // A pick that the first walk didn't make takes no owner of the first walk.
    const tag =
      opts.collisionTag ??
      (this.plan === undefined
        ? undefined
        : `${opts.grantor ?? entity.id}/${opts.effectId ?? "pick"}`);
    const own = known ?? this.distinctOwner(entity.id, owner, tag);
    if (opts.parent !== undefined) {
      this.grants.set(instanceKey(own), {
        grantor: opts.parent.owner,
        ...(opts.effectId === undefined ? {} : { effectId: opts.effectId }),
      });
    }
    const order = this.order++;
    const unapplied = limit !== undefined && this.known.once.has(name);
    const earlier = this.granted.get(entity.id);
    this.hold(entity.id, limit);
    // An entity whose first copy doesn't apply is what the copy that does gives, from when the first is held.
    if (
      earlier === undefined ||
      (!unapplied &&
        this.byInstance.get(
          instanceKey({
            entityId: entity.id,
            ...(earlier.via === undefined ? {} : { via: earlier.via }),
          }),
        )?.unapplied === true)
    ) {
      this.granted.set(entity.id, {
        entity,
        ...(opts.grantor === undefined ? {} : { grantor: opts.grantor }),
        order: earlier?.order ?? order,
        ...(own.via === undefined ? {} : { via: own.via }),
      });
    }
    this.byInstance.set(instanceKey(own), {
      owner: own,
      order,
      ...limitedTo(limit),
      ...(unapplied ? { unapplied } : {}),
    });
    const skipped =
      unapplied ||
      (entity.body.case === "item" && this.addCopy(entity, owner, own, opts));
    const inst: Instance = {
      name,
      entity,
      owner: own,
      order,
      ...(opts.grantor === undefined ? {} : { grantor: opts.grantor }),
      ...(opts.placement === undefined ? {} : { placement: opts.placement }),
      ...(opts.parent === undefined ? {} : { parent: opts.parent }),
      ...(path === undefined ? {} : { path }),
      uncommonPick: opts.uncommonPick ?? false,
      ...(skipped ? { skipped } : {}),
      ...limitedTo(limit),
    };
    this.instances.push(inst);
    // The picks of a copy that doesn't apply still say what it gives access to, and whether it is a copy.
    if (unapplied) this.openSlots(inst);
    if (skipped) return;
    this.addTraits(entity, inst.temporary);
    this.stack.set(entity.id, name);
    this.openSlots(inst);
    this.warnBoosts(entity);
    const instead = new Map<Effect, GrantEntity>();
    for (const step of STEPS) {
      for (const effect of entity.effects) {
        if (stepOf(effect) === step) this.applyEffect(inst, effect, instead);
        const grant = step === GRANT ? instead.get(effect) : undefined;
        if (grant !== undefined) this.grantFrom(inst, effect, grant);
      }
    }
    if (entity.body.case === "class")
      this.grantClassParts(inst, entity.body.value);
    if (entity.body.case === "progression")
      this.grantUnarmedAttacks(inst, entity.body.value.unarmedAttackIds);
    this.stack.delete(entity.id);
  }

  /**
   * Notes that a grant with `limit`, unset for a permanent one, gives entity, sense, movement or language `id`, before
   * the state has it from that grant.
   */
  private hold(id: string, limit: TemporaryLimit | undefined): void {
    const known = this.onlyTemporary.get(id);
    if (limit === undefined) this.onlyTemporary.delete(id);
    else if (known !== undefined)
      this.onlyTemporary.set(id, Math.min(known, limit));
    else if (!this.granted.has(id) && !this.grantedIds.has(id))
      this.onlyTemporary.set(id, limit);
  }

  /** Notes that the grant `own` merged into the instance `into`. */
  private merge(own: GrantName, into: GrantName, opts: GrantOptions): void {
    this.merged.set(own, into);
    if (opts.uncommonPick !== true)
      this.mergedUnder.set(own, opts.parent?.name);
  }

  /** Notes that a grant with `limit`, unset for a permanent one, merged into the instance `name`. */
  private loosen(name: GrantName, limit: TemporaryLimit | undefined): void {
    const held = this.loosened.has(name)
      ? this.loosened.get(name)
      : this.limits.get(name);
    if (held !== undefined && (limit === undefined || limit < held))
      this.loosened.set(name, limit);
  }

  /** What a rerun must know beside `known`, or undefined when this walk has applied all of it (BUILD-058). */
  gains(): Gains | undefined {
    const picksOf = ({ entity, owner }: Instance): string | undefined => {
      if (!isRepeatable(entity)) return "";
      const picks = entity.effects.flatMap(({ kind }) =>
        kind.case === "choiceSet" && kind.value.distinctAcrossInstances
          ? [
              (this.choicePicks.get(ownerChoiceKey(owner, kind.value.id)) ?? [])
                .map(pickKey)
                .toSorted(compareStrings),
            ]
          : [],
      );
      return picks.length === 0 || picks.some((p) => p.length === 0)
        ? undefined
        : JSON.stringify(picks);
    };
    const feats = this.instances.filter(
      ({ entity }) => entity.body.case === "feat",
    );
    const lent = feats.filter(
      ({ name, temporary }) =>
        temporary !== undefined && !this.known.once.has(name),
    );
    const once = lent.filter((inst) => {
      const picks = picksOf(inst);
      return (
        picks !== undefined &&
        feats.some(
          (other) =>
            other.temporary === undefined &&
            other.entity.id === inst.entity.id &&
            picksOf(other) === picks,
        )
      );
    });
    if (once.length === 0 && this.loosened.size === 0) return undefined;
    return {
      once: new Set([...this.known.once, ...once.map(({ name }) => name)]),
      loosened: new Map([...this.known.loosened, ...this.loosened]),
    };
  }

  /** Whether this run is without the feat of `check`, or that is a new placement of a failed feat (BUILD-019). */
  private leavesOut(
    { featId, ignorePrerequisites }: PlacementInfo["check"],
    placement: Placement | undefined,
  ): boolean {
    if (featId === undefined || ignorePrerequisites) return false;
    const { withoutFeat, failed } = this.input;
    return (
      featId === withoutFeat ||
      (failed?.feats.has(featId) === true &&
        placement !== undefined &&
        !failed.reached.has(placement))
    );
  }

  private nameOf(placement: Placement, name: GrantName): void {
    if (!this.placementNames.has(placement))
      this.placementNames.set(placement, name);
  }

  /** What two grants of one item must share to give one copy: its own grade and the sets of picks that configure it. */
  private copyKey(entity: Entity, { grant, parent }: GrantOptions): string {
    const config = grant?.weaponConfig;
    const picks = [
      config?.damageTypeChoice,
      config?.groupChoice,
      config?.traitsChoice,
    ].map((id) =>
      id === undefined || id === "" || parent === undefined
        ? []
        : (this.choicePicks.get(ownerChoiceKey(parent.owner, id)) ?? [])
            .map((pick) => JSON.stringify(pick))
            .toSorted(compareStrings),
    );
    return JSON.stringify([entity.id, grant?.grade ?? 0, picks]);
  }

  /**
   * Records a copy of a granted item under its address, and tells whether the graph skips it. `owner` is the grant's
   * own, before a second instance under one `via` got another; no other copy of the item has that one.
   *
   * Rules: Starfinder Player Core › Classes › Solarian › Solarian Feats › 1st Level › Twin Weapons
   */
  private addCopy(
    entity: Entity,
    owner: Owner,
    own: Owner,
    { grant, parent }: GrantOptions,
  ): boolean {
    const grantor = parent?.owner ?? { entityId: CHARACTER };
    const first = `granted:${entity.id}`;
    const further = `${first}@${owner.via ?? grantor.entityId}`;
    const address =
      this.plan?.addresses.get(instanceKey(own)) ??
      this.newAddress([
        first,
        further,
        `${first}@${own.via ?? grantor.entityId}`,
      ]);
    const skipped = this.skip.has(address);
    this.copies.set(address, {
      address,
      entity,
      owner: own,
      grantor,
      ...(grant === undefined ? {} : { grant }),
      skipped,
    });
    return skipped;
  }

  /** The first of `candidates` that no copy has, in the second walk none of the first walk either. */
  private newAddress(candidates: readonly [string, ...string[]]): string {
    const used = new Set(this.plan?.addresses.values());
    const free = (a: string): boolean => !this.copies.has(a) && !used.has(a);
    const found = candidates.find(free);
    const last = candidates.at(-1) ?? candidates[0];
    if (found !== undefined || this.plan === undefined) return found ?? last;
    let n = 2;
    while (!free(`${last}-${n}`)) n++;
    return `${last}-${n}`;
  }

  /** The unarmed attacks every character has (BUILD-002). */
  private grantUnarmedAttacks(inst: Instance, ids: readonly string[]): void {
    for (const id of ids) {
      const e = this.input.entities.get(id);
      if (e === undefined) this.missing(inst.entity.id, id);
      else
        this.grant(e, viaOf(e.id, inst.owner.via), {
          by: ["unarmed", id],
          grantor: inst.entity.id,
          parent: inst,
          collisionTag: `${inst.entity.id}/unarmed-attacks`,
        });
    }
  }

  /**
   * Whether a fixed grant of feat `entity` repeats earlier fixed grants that apply: of the same feat without
   * `repeatable` or as often as `maxTimes` allows, or of another lineage feat. Such a grant is one `data` warning and
   * gives nothing; a pick of either feat is the problem instead (`checkPicks`). The grant `name` keeps its `check` for
   * the second walk (BUILD-045).
   *
   * Rules: Starfinder Player Core › Ancestries & Backgrounds › Versatile Heritages › Playing a Versatile Heritage › Lineage Feats
   * Modelling choice: a feat without `repeatable` is taken at most once (RULING-013), and of two fixed grants the
   * first in application order applies.
   */
  private repeatsFixedFeat(
    entity: Entity,
    name: GrantName,
    check: PlacementInfo["check"],
    opts: GrantOptions,
    limit: TemporaryLimit | undefined,
  ): boolean {
    const { grantor } = opts;
    const by = grantor === undefined ? "" : ` by ${show(grantor)}`;
    let message: string | undefined;
    const same = this.fixedNames.get(fixedKey(entity.id, limit !== undefined));
    if (same !== undefined && !isRepeatable(entity)) {
      this.merge(name, same, opts);
      this.loosen(same, limit);
      this.mergedChecks.set(name, check);
      this.hold(entity.id, limit);
      message = `${show(entity.id)} is granted again${by}; a feat that is not repeatable is taken at most once, so this grant gives nothing.`;
    } else if (
      !fits(entity, limit !== undefined, this.fixedFeats.get(entity.id))
    ) {
      this.refusedChecks.set(name, check);
      message = `${show(entity.id)} is granted again${by}; the feat can be taken at most ${String(timesLimit(entity))} times, so this grant gives nothing.`;
    } else if (
      isLineageFeat(entity, this.state) &&
      [...this.fixedFeats.keys()].some(
        (id) =>
          id !== entity.id &&
          isLineageFeat(this.input.entities.get(id), this.state),
      )
    ) {
      this.refusedChecks.set(name, check);
      message = `${show(entity.id)} is granted${by} as a second lineage feat; a character has at most one, so this grant gives nothing.`;
    }
    if (message === undefined) return false;
    this.problems.push(dataProblem(entity.id, message, undefined, "warning"));
    return true;
  }

  /**
   * The owner of a new instance: `owner`, unless an instance of the same entity already has that `via` (two grants
   * under one nearest choice, fixed or of a pick), when the grant's `<grantor>/<effect id>@1` extends the `via` so the
   * two instances' choice keys differ.
   *
   * Modelling choice: the first instance in application order keeps the plain `via`, so the keys are deterministic.
   *
   * Known limit: in a run that leaves out only the first of two such instances (BUILD-019), the second gets the plain
   * `via`, and with it the picks stored for the first. By those wrong picks, the feat or option being judged can stand
   * or drop wrongly. It takes any entity with a choice that applies twice under one nearest choice, first through that
   * feat or option.
   */
  private distinctOwner(
    entityId: string,
    owner: Owner,
    tag: string | undefined,
  ): Owner {
    let o = owner;
    if (this.owners.has(instanceKey(o)) && tag !== undefined) {
      const base = owner.via === undefined ? "" : `${owner.via}>`;
      o = { entityId, via: `${base}${tag}@1` };
      for (let n = 2; this.owners.has(instanceKey(o)); n++)
        o = { entityId, via: `${base}${tag}-${n}@1` };
    }
    this.owners.add(instanceKey(o));
    return o;
  }

  /**
   * Self traits and feat-pool traits.
   *
   * Rules: Starfinder Player Core › Ancestries & Backgrounds › Ancestry Entries › Ancestry Feats
   * Rules: Starfinder Player Core › Ancestries & Backgrounds › Versatile Heritages › Playing a Versatile Heritage
   */
  private addTraits(entity: Entity, limit: TemporaryLimit | undefined): void {
    const b = entity.body;
    if (b.case === "ancestry" || b.case === "heritage" || b.case === "class") {
      for (const t of entity.traits) this.addSelfTrait(t.name, limit);
    }
    if (b.case === "ancestry" || b.case === "heritage")
      for (const t of b.value.featTraits) this.addPoolTrait(t, limit);
  }

  private addSelfTrait(trait: string, limit: TemporaryLimit | undefined): void {
    addTrait(trait, limit, this.selfTraits, this.selfTraitLimits);
  }

  private addPoolTrait(trait: string, limit: TemporaryLimit | undefined): void {
    addTrait(trait, limit, this.featPoolTraits, this.featPoolLimits);
  }

  /** Opens and judges every slot of `inst`, again while a judged pick changes another of its slots. */
  private openSlots(inst: Instance): void {
    const { entity, owner } = inst;
    const seen = new Set<string>();
    let previous: string | undefined;
    let result = entitySlots(entity.id, this.state, owner.via);
    for (let i = 0; i <= result.defs.length + 1; i++) {
      for (const def of result.defs) {
        this.judge(def, inst);
        seen.add(def.key);
      }
      const signature = result.defs
        .map((d) => `${d.key}=${JSON.stringify(this.choicePicks.get(d.key))}`)
        .join("\n");
      if (signature === previous) break;
      previous = signature;
      result = entitySlots(entity.id, this.state, owner.via);
    }
    const live = new Set(result.defs.map((d) => d.key));
    for (const key of seen) {
      if (!live.has(key)) this.closeSlot(key);
    }
    for (const def of result.defs) this.defs.set(def.key, def);
    this.problems.push(...result.problems);
    for (const { key } of result.problems)
      if (key !== undefined) this.faulty.add(key);
  }

  /**
   * Opens or closes the slot that conditional `effect` of `inst` gives, when its step comes, on what the effects
   * before it gave (BUILD-002). A choice set opens before every effect, and `train` opens a replacement slot.
   */
  private updateSlot(inst: Instance, effect: Effect): void {
    const { entity, owner } = inst;
    const kind = effect.kind.case;
    const replaces = kind === "grantProficiency";
    if (
      effect.when === undefined ||
      !(
        replaces ||
        kind === "grantFeatSlot" ||
        kind === "grantLanguage" ||
        kind === "grantSanctification"
      )
    )
      return;
    const key = ownerChoiceKey(owner, effect.id);
    const open = this.defs.has(key);
    if (replaces && !open) return;
    const { defs, problems } = entitySlots(
      entity.id,
      this.state,
      owner.via,
      effect.id,
    );
    const def = defs[0];
    if (def === undefined) {
      if (open) this.closeSlot(key);
    } else if (!open) this.judge(def, inst);
    for (const p of problems) {
      if (this.faulty.has(key)) continue;
      this.problems.push(p);
      this.faulty.add(key);
    }
  }

  private closeSlot(key: string): void {
    this.setPicks(key, []);
    this.choicePicks.delete(key);
    this.pickLimits.delete(key);
    this.defs.delete(key);
    this.keyProblems.delete(key);
    this.pickIndex.delete(key);
    this.pickLists.delete(key);
  }

  private setPicks(key: string, picks: readonly Pick[]): void {
    // By value: a preset gives new picks each time its slot is worked out.
    const now = new Set(picks.map(pickKey));
    const earlier = this.choicePicks.get(key) ?? [];
    if (earlier.some((pick) => !now.has(pickKey(pick)))) this.pickWent = true;
    this.choicePicks.set(key, picks);
  }

  /** The stored picks of `key` that no earlier rerun excluded, with their stored index. */
  private kept(key: string): IndexedPick[] {
    const ex = this.excluded.get(key);
    return (this.input.stored.get(key) ?? [])
      .map((pick, index) => ({ pick, index }))
      .filter(({ index }) => ex?.has(index) !== true);
  }

  /** Judges the stored picks of `def`, a slot of `parent`, on the state so far; the applying go into `choicePicks`. */
  private judge(def: SlotDef, parent?: Instance): void {
    const applies = ({ pick, index }: IndexedPick): boolean => {
      const p = pickPlacementOf(this.input.entities, def, pick, index);
      if (p === undefined) return true;
      const check = {
        ...p.info.check,
        ...limitedTo(pickLimit(def, this.state)),
      };
      this.placements.set(p.placement, { ...p.info, check });
      if (this.dropped.has(p.placement)) return false;
      if (!this.leavesOut(check, p.placement)) return true;
      this.leftOut.add(p.placement);
      return false;
    };
    let applying: readonly IndexedPick[];
    let problems: BuildProblem[] = [];
    if (this.plan === undefined) {
      const legal = this.legalPicks(def);
      applying = legal.entries.filter(applies);
      problems = legal.problems;
    } else {
      const { gaveWay } = this.plan;
      const listed = this.plannedPicks(def, this.plan, parent).filter(
        (e) => applies(e) && !e.path.endsIn(gaveWay),
      );
      this.pickLists.set(def.key, listed);
      applying = listed;
    }
    this.setPicks(
      def.key,
      applying.map((e) => e.pick),
    );
    const limit = limitOf(def, this.state);
    if (limit === undefined) this.pickLimits.delete(def.key);
    else this.pickLimits.set(def.key, limit);
    this.pickIndex.set(
      def.key,
      applying.map((e) => e.index),
    );
    this.keyProblems.set(def.key, problems);
    this.defs.set(def.key, def);
  }

  /**
   * The picks the second walk takes for `def`: those of its plan, as far as the slot has places, or what a preset gives
   * here. A preset pick that the first walk's preset lists too stands only where it applied there, and one that it
   * doesn't list gets an index of its own, so it shares no name with another. Each entry stands for one pick, as a
   * preset can list an entity twice.
   */
  private plannedPicks(
    def: SlotDef,
    plan: WalkPlan,
    parent: Instance | undefined,
  ): readonly ListedPick[] {
    const slot = (this.pathFrom(parent) ?? plan.root).step(
      def.key.slice(def.key.lastIndexOf(">") + 1),
    );
    const planned = plan.applying.get(def.key) ?? [];
    const before = plan.presets.get(def.key);
    if (def.preset === undefined)
      return before === undefined
        ? withinPlaces(def, listedAt(slot, planned))
        : [];
    const further =
      before?.length ?? this.input.stored.get(def.key)?.length ?? 0;
    const applied = [...planned];
    const listed = [...(before ?? [])];
    // A preset that copies a choice has its entries, whatever gave way there.
    const copied = this.pickLists.get(def.preset.reads ?? "");
    const entries = copied?.map((e) => e.entry) ?? entriesOf(def.preset.picks);
    const at = (e: IndexedPick, i: number): ListedPick => {
      const entry = entries[i] ?? `${i}`;
      return { ...e, entry, path: slot.step(entry) };
    };
    return def.preset.picks.flatMap((pick, i) => {
      const key = pickKey(pick);
      const known = takeFirst(applied, (e) => pickKey(e.pick) === key);
      const settled = takeFirst(listed, (p) => pickKey(p) === key);
      if (known !== undefined) return [at(known, i)];
      return settled !== undefined || plan.refusesPreset(def, pick)
        ? []
        : [at({ pick, index: further + i }, i)];
    });
  }

  private legalPicks(def: SlotDef): {
    readonly entries: readonly IndexedPick[];
    readonly problems: BuildProblem[];
  } {
    const kept = this.kept(def.key);
    const r = checkPicks(
      choiceOf(def),
      kept.map((e) => e.pick),
      { ...this.state, ranksPending: true },
      kept.map((e) => e.index),
    );
    const problems = r.problems.map((p) =>
      p.pick === undefined ? p : { ...p, pick: kept[p.pick]?.index ?? p.pick },
    );
    for (const p of this.excluded.get(def.key)?.values() ?? [])
      problems.push(p);
    let entries: IndexedPick[];
    if (def.preset !== undefined)
      entries = r.legal.map((pick, index) => ({ pick, index }));
    else {
      const bad = new Set(r.problems.map((p) => p.pick));
      // A pick of an entry whose item is missing has no problem of its own, and does not apply either.
      const legal = new Set(r.legal);
      entries = kept.filter((e, i) => !bad.has(i) && legal.has(e.pick));
    }
    return { entries, problems };
  }

  /**
   * Reports the first attribute boost effect of an entity that has none in phase A, once per entity.
   *
   * Modelling choice: at level 1 only the ancestry, heritage, background, class and patron deity boost attributes
   * (RULING-015).
   */
  private warnBoosts(entity: Entity): void {
    const effect = entity.effects.find(
      (e) => e.kind.case === "attributeBoosts",
    );
    if (
      effect === undefined ||
      this.input.phaseA.has(entity.id) ||
      this.boostWarned.has(entity.id)
    )
      return;
    this.boostWarned.add(entity.id);
    this.problems.push(
      dataProblem(
        entity.id,
        `${show(entity.id)} has an attribute boost effect, ${show(effect.id)}; at 1st level only the ancestry, heritage, background, class and patron deity boost attributes, so it does not apply.`,
      ),
    );
  }

  /** Applies `effect`; `instead` takes what a redundant training grants, for the grants' step. */
  private applyEffect(
    inst: Instance,
    effect: Effect,
    instead: Map<Effect, GrantEntity>,
  ): void {
    const { entity, owner } = inst;
    const k = effect.kind;
    this.updateSlot(inst, effect);
    if (!effectApplies(effect, this.state, owner)) return;
    const given = {
      source: entity.id,
      order: inst.order,
      owner,
      ...limitedTo(
        stricter(
          inst.temporary,
          effectLimit(entity, effect, this.state, owner),
        ),
      ),
    };
    switch (k.case) {
      case "grantProficiency":
        this.train(inst, effect, k.value, instead);
        break;
      case "weaponFamiliarity":
        // The weapons of a temporary choice are familiar for as long as its picks last.
        for (const [limit, matches] of Map.groupBy(k.value.weapon, (m) =>
          stricter(given.temporary, matchLimit(entity, m, this.state, owner)),
        ))
          this.weaponFamiliarity.push({
            ...given,
            effect: effect.id,
            matches,
            ...limitedTo(limit),
          });
        break;
      case "armorFamiliarity":
        this.armorFamiliarity.push({
          matches: k.value.armor,
          effect: effect.id,
          ...given,
        });
        break;
      case "mirrorProficiency": {
        const { from, to, minRank, classFeaturesOnly } = k.value;
        if (from === undefined || to === undefined) break;
        this.mirrors.push({
          from,
          to,
          minRank: trainingRank(minRank) ?? 1,
          classFeaturesOnly,
          effect: effect.id,
          ...given,
        });
        break;
      }
      case "setSize": {
        const size = changedSize(this.state, k.value);
        if (size !== undefined)
          this.sizes.push({
            size,
            source: entity.id,
            order: inst.order,
            ...limitedTo(given.temporary),
          });
        break;
      }
      case "grantHands": {
        const part = handPart(k.value, entity.id, inst.order);
        if (part !== undefined)
          this.hands.push({ ...part, ...limitedTo(given.temporary) });
        break;
      }
      case "grantEntity":
        this.grantFrom(inst, effect, k.value);
        break;
      case "grantSense":
        this.addId(k.value.senseId, given);
        break;
      case "setSpeed":
        this.addId(k.value.movementId, given);
        break;
      case "grantLanguage":
        for (const id of k.value.fixed) {
          this.addId(id, given);
          if (entity.body.case !== "item")
            this.fixedLanguages[
              given.temporary === undefined ? "permanent" : "temporary"
            ].add(id);
        }
        for (const p of this.choicePicks.get(
          ownerChoiceKey(owner, effect.id),
        ) ?? []) {
          if (typeof p === "string") this.addId(p, given);
        }
        break;
      case "grantFeatPool":
        // Rules: Starfinder Player Core › Feats › Adopted Ancestry
        for (const t of k.value.traits) this.addPoolTrait(t, given.temporary);
        if (k.value.fromChoice !== "") {
          for (const p of this.choicePicks.get(
            ownerChoiceKey(owner, k.value.fromChoice),
          ) ?? []) {
            const a =
              typeof p === "string" ? this.input.entities.get(p) : undefined;
            if (a?.body.case === "ancestry") {
              for (const t of a.body.value.featTraits)
                this.addPoolTrait(t, given.temporary);
            }
          }
        }
        break;
      case "grantSanctification":
        // Rules: Starfinder Player Core › Introduction › Religion › Deities › Sanctification
        for (const p of this.choicePicks.get(
          ownerChoiceKey(owner, effect.id),
        ) ?? []) {
          if (
            typeof p === "object" &&
            "option" in p &&
            (p.option === "holy" || p.option === "unholy")
          )
            this.addSelfTrait(p.option, given.temporary);
        }
        break;
      case "grantFeatSlot": {
        if (k.value.level > this.state.level) break;
        const key = ownerChoiceKey(owner, effect.id);
        if (!this.defs.has(key)) break;
        const run = (): void =>
          this.grantPicks(key, inst, {
            temporary: effectLimit(inst.entity, effect, this.state, inst.owner),
          });
        if (this.featStage) run();
        else
          this.deferred.push({
            rank: slotRank(inst, k.value.category),
            key,
            run,
          });
        break;
      }
      case undefined:
      case "armorStrength":
      case "attributeBoosts":
      case "choiceSet":
      case "grantAccess":
      case "grantSlot":
      case "grantSpellcasting":
      case "grantSpells":
      case "immunity":
      case "modifier":
      case "modifyItem":
      case "modifySpellcasting":
      case "note":
      case "resistance":
      case "resource":
      case "weakness":
      default:
        break;
    }
  }

  private addId(
    id: string,
    {
      order,
      temporary,
    }: Readonly<{ order: number; temporary?: TemporaryLimit }>,
  ): void {
    if (id === "") return;
    this.hold(id, temporary);
    if (!this.grantedIds.has(id)) this.grantedIds.set(id, order);
  }

  /**
   * A proficiency grant's trainings; a skill a training applied before it already gives at its rank or better is
   * redundant, and its `onRedundant` decides what replaces it (BUILD-014).
   *
   * Rules: Starfinder Player Core › Skills
   * Rules: Starfinder Player Core › Ancestries & Backgrounds › Pahtra › Pahtra Ancestry Feats › 1st Level › Harmonic Sensitivity
   * Modelling choice: a redundant `CHOOSE_SKILL` or `CHOOSE_ANY_SKILL` training is replaced by the slot's picks
   * (RULING-001, RULING-078); `NONE` or unset gives nothing in its place (RULING-019).
   */
  private train(
    inst: Instance,
    effect: Effect,
    gp: GrantProficiency,
    instead: Map<Effect, GrantEntity>,
  ): void {
    const rank = trainingRank(gp.rank);
    if (rank === undefined) return;
    const limit = stricter(
      inst.temporary,
      effectLimit(inst.entity, effect, this.state, inst.owner),
    );
    const push = (
      selector: string,
      choice?: string,
      topic?: TemporaryLimit,
    ): void => {
      this.trainings.push({
        selector,
        rank,
        source: inst.entity.id,
        order: inst.order,
        effect: effect.id,
        ...(choice === undefined ? {} : { choice }),
        ...limitedTo(stricter(limit, topic)),
      });
    };
    const gear =
      gp.selector === undefined ? undefined : gearSelector(gp.selector);
    if (gear !== undefined) {
      this.gearTrainings.push({
        ...gear,
        rank,
        source: inst.entity.id,
        order: inst.order,
        effect: effect.id,
        owner: inst.owner,
        ...limitedTo(limit),
      });
      return;
    }
    if (gp.selector?.target !== SelectorTarget.SKILL) {
      const key =
        gp.selector === undefined ? undefined : trainingKey(gp.selector);
      if (key !== undefined) push(key);
      return;
    }
    const key = ownerChoiceKey(inst.owner, effect.id);
    const redundant = redundantBefore(gp, inst.entity, this.state, inst.owner);
    this.redundant.set(key, redundant);
    for (const k of grantedSkills(gp, inst.entity, this.state, inst.owner))
      push(
        k,
        undefined,
        topicLimit(gp, k, inst.entity, this.state, inst.owner),
      );
    if (redundant.length === 0) return;
    if (choosesReplacement(gp)) {
      // The instance's slots opened before its effects applied, so a training that one of them gives already is
      // redundant only now: the slot opens, or takes its count, here.
      const def = entitySlots(
        inst.entity.id,
        this.state,
        inst.owner.via,
        effect.id,
      ).defs[0];
      if (def !== undefined) {
        this.judge(def, inst);
        this.defs.set(key, def);
      }
      if (!namesChoice(inst.entity, effect.id)) this.trainOnly.add(key);
      const topics = replacementLimit(
        gp,
        redundant,
        inst.entity,
        this.state,
        inst.owner,
      );
      for (const p of this.choicePicks.get(key) ?? []) {
        const k = skillPickKey(p);
        if (k !== undefined) push(k, key, topics);
      }
    } else if (
      gp.onRedundant === OnRedundant.GRANT_ENTITY &&
      gp.redundantGrant !== undefined
    ) {
      instead.set(effect, gp.redundantGrant);
    }
  }

  /** The entities a `GrantEntity` grants: its fixed id, or the picks of a local choice. */
  private grantFrom(inst: Instance, effect: Effect, g: GrantEntity): void {
    const { entity, owner } = inst;
    const { kind } = effect;
    const limit = stricter(
      effectLimit(entity, effect, this.state, owner),
      kind.case === "grantProficiency"
        ? replacementLimit(
            kind.value,
            this.redundant.get(ownerChoiceKey(owner, effect.id)) ?? [],
            entity,
            this.state,
            owner,
          )
        : undefined,
    );
    if (g.source.case === "entityId") {
      const e = this.input.entities.get(g.source.value);
      if (e === undefined) {
        this.missing(inst.entity.id, g.source.value);
        return;
      }
      this.grant(e, viaOf(e.id, inst.owner.via), {
        by: [effect.id],
        grantor: inst.entity.id,
        parent: inst,
        path: inst.path?.step(effect),
        ...(e.body.case === "feat"
          ? {
              placement: grantedPlacement(
                inst.placement ?? inst.entity.id,
                effect.id,
                0,
              ),
            }
          : {}),
        ignorePrerequisites: g.ignorePrerequisites,
        effectId: effect.id,
        collisionTag: `${inst.entity.id}/${effect.id}`,
        grant: g,
        temporary: limit,
      });
    } else if (g.source.case === "choiceId") {
      this.grantPicks(ownerChoiceKey(inst.owner, g.source.value), inst, {
        by: effect.id,
        effect,
        effectId: effect.id,
        grant: g,
        temporary: stricter(limit, grantLimit(entity, g, this.state, owner)),
      });
    }
  }

  private missing(grantor: string, id: string): void {
    if (this.input.gaps.has(id)) return;
    this.problems.push(
      dataProblem(
        grantor,
        `${show(grantor)} grants ${show(id)}, which is not in the ruleset.`,
      ),
    );
  }

  /** Grants the entity picks of choice `key`, each with that key as its `via` (or none, for a subclass slot). */
  private grantPicks(
    key: string,
    parent: Instance | undefined,
    opts: {
      /** What of the parent grants them, where that isn't the choice itself. */
      by?: string;
      effect?: Effect;
      noVia?: boolean;
      effectId?: string;
      grant?: GrantEntity;
      temporary?: TemporaryLimit | undefined;
    },
  ): void {
    const picks = this.choicePicks.get(key) ?? [];
    const indices = this.pickIndex.get(key) ?? [];
    const listed = this.pickLists.get(key);
    picks.forEach((pick, i) => {
      if (typeof pick !== "string") return;
      const e = this.input.entities.get(pick);
      if (e === undefined) return;
      const index = indices[i] ?? i;
      this.grant(
        e,
        opts.noVia === true ? { entityId: e.id } : { entityId: e.id, via: key },
        {
          by: [...(opts.by === undefined ? [] : [opts.by]), key, `${index}`],
          path: listed?.[i]?.path.step(opts.effect ?? opts.by ?? "slot"),
          ...(parent === undefined
            ? {}
            : { grantor: parent.entity.id, parent }),
          ...(e.body.case === "feat"
            ? {
                placement: pickPlacement(
                  key,
                  index,
                  this.defs.get(key)?.preset === undefined ? undefined : pick,
                ),
              }
            : {}),
          ...(parent !== undefined && opts.effectId !== undefined
            ? { collisionTag: `${parent.entity.id}/${opts.effectId}` }
            : {}),
          picked: true,
          uncommonPick: e.rarity > Rarity.COMMON,
          ...(opts.effectId === undefined ? {} : { effectId: opts.effectId }),
          ...(opts.grant === undefined ? {} : { grant: opts.grant }),
          temporary: opts.temporary,
        },
      );
    });
  }

  /**
   * A class's subclass picks, then its class features at level ≤ 1 in advancement order.
   *
   * Rules: Starfinder Player Core › Classes › Reading Class Entries › Class Features
   */
  private grantClassParts(
    inst: Instance,
    body: {
      subclassSlots: readonly { id: string; level: number }[];
      advancement: readonly { level: number; featureIds: readonly string[] }[];
    },
  ): void {
    for (const sub of body.subclassSlots) {
      if (sub.level > this.state.level) continue;
      this.grantPicks(ownerChoiceKey(inst.owner, sub.id), inst, {
        by: "subclass",
        noVia: true,
      });
    }
    // Each level-1 class feature has its own placement index, so dropping one feat drops no other.
    let n = 0;
    for (const adv of body.advancement) {
      if (adv.level > this.state.level) continue;
      for (const id of adv.featureIds) {
        const index = n++;
        const e = this.input.entities.get(id);
        if (e === undefined) {
          this.missing(inst.entity.id, id);
          continue;
        }
        this.grant(e, viaOf(e.id, inst.owner.via), {
          by: ["advancement", `${index}`],
          grantor: inst.entity.id,
          parent: inst,
          ...(e.body.case === "feat"
            ? {
                placement: grantedPlacement(
                  inst.placement ?? inst.entity.id,
                  "advancement",
                  index,
                ),
              }
            : {}),
          collisionTag: `${inst.entity.id}/advancement`,
        });
      }
    }
  }

  /**
   * The feat stage: the feat slots opened so far and the progression's, in slot order (ancestry, background-granted,
   * class, skill, general, variant, then the rest; `featStageOrder`), each feat followed by its own slots and grants.
   */
  private runFeatStage(): void {
    this.featStage = true;
    const items = [...this.deferred];
    for (const def of characterSlots(this.state).defs) {
      const category = characterFeatCategory(def.slot);
      if (category === undefined) continue;
      const key = def.key;
      items.push({
        rank: categoryRank(category),
        key,
        run: () => {
          const now = characterSlots(this.state).defs.find(
            (d) => d.key === key,
          );
          if (now === undefined) return;
          this.judge(now);
          this.grantPicks(key, undefined, {});
        },
      });
    }
    for (const item of featStageOrder(items)) item.run();
  }

  /** `character/additional-skills`, last in the order: each pick is trained. */
  private runAdditionalSkills(): void {
    const def = characterSlots(this.state).defs.find(
      (d) => d.key === ADDITIONAL_SKILLS,
    );
    if (def === undefined) return;
    this.judge(def);
    const order = this.order++;
    for (const p of this.choicePicks.get(ADDITIONAL_SKILLS) ?? []) {
      const k = skillPickKey(p);
      if (k !== undefined)
        this.trainings.push({
          selector: k,
          rank: 1,
          source: CHARACTER,
          order,
          choice: ADDITIONAL_SKILLS,
        });
    }
  }

  /** The stored index of the applying pick of skill slot `key` that gives `training`. */
  private skillPickIndex(key: string, training: string): number | undefined {
    const at = (this.choicePicks.get(key) ?? []).findIndex(
      (p) => skillPickKey(p) === training,
    );
    return this.pickIndex.get(key)?.[at];
  }

  /**
   * `State.withoutSkillPick` on the final state, by running the walk again. The other stored picks that do not apply
   * stay out of the rerun: a pick refused because of this one must not come back and refuse it. The additional skills
   * need no rerun: they are the walk's last step, so nothing the graph grants can read them. Nor does the pick of a
   * replacement slot when nothing but the slot's own judgement read, while the walk granted, whether its skill is
   * trained: then only the training goes. A pick that applied only for a while stays out of the rerun from the start, so
   * with one, every pick is judged by the rerun.
   */
  private withoutSkillPick(key: string, training: string): State | undefined {
    if (key === ADDITIONAL_SKILLS) return undefined;
    if (
      !this.pickWent &&
      this.trainOnly.has(key) &&
      (this.askers.get(training) ?? key) === key
    )
      return undefined;
    const index = this.skillPickIndex(key, training);
    if (index === undefined) return undefined;
    const place = `${index}:${key}`;
    let without = this.withoutPick.get(place);
    if (without === undefined) {
      const refused: BuildProblem = {
        kind: "illegal-pick",
        severity: "error",
        key,
        pick: index,
        message: "",
      };
      const excluded = new Map(
        [...this.input.stored].map(([k, picks]) => {
          const applying = this.pickIndex.get(k) ?? [];
          const out = picks
            .map((_, i) => i)
            .filter((i) => !applying.includes(i) || (k === key && i === index));
          return [k, new Map(out.map((i) => [i, refused]))];
        }),
      );
      without = settledWalk(this.input, this.dropped, excluded).state;
      this.withoutPick.set(place, without);
    }
    return without;
  }

  /**
   * The applying picks the final state refuses, by key and stored index, with the problem it gives. Of the picks of skill
   * slots it is only the latest in application order: leaving one out can make the others legal (BUILD-014).
   */
  recheck(): { readonly others: Exclusions; readonly ofSkill: Exclusions } {
    const refused = this.refusedPicks();
    const given = this.trainings.flatMap(({ choice, selector }) =>
      choice === undefined ? [] : [{ key: choice, selector }],
    );
    const skillSlots = new Set(given.map(({ key }) => key));
    const others = new Map(
      [...refused].filter(([key]) => !skillSlots.has(key)),
    );
    for (const { key, selector } of given.toReversed()) {
      const index = this.skillPickIndex(key, selector);
      const problem =
        index === undefined ? undefined : refused.get(key)?.get(index);
      if (index !== undefined && problem !== undefined)
        return {
          others,
          ofSkill: new Map([[key, new Map([[index, problem]])]]),
        };
    }
    return { others, ofSkill: new Map() };
  }

  /**
   * Those of the `excluded` picks that the final state accepts, each judged on its own: how many picks its choice takes
   * is for the next walk to say. A pick that stays refused gets the reason that holds now.
   */
  acceptedOf(excluded: Exclusions): Exclusions {
    const found = new Map<string, Map<number, BuildProblem>>();
    for (const [key, picks] of excluded) {
      const def = this.defs.get(key);
      if (def === undefined) continue;
      for (const [index, problem] of picks) {
        const pick = this.input.stored.get(key)?.[index];
        if (pick === undefined) continue;
        const [now] = checkPicks(choiceOf(def), [pick], this.state, [
          index,
        ]).problems;
        if (now === undefined)
          found.set(key, (found.get(key) ?? new Map()).set(index, problem));
        else
          this.keyProblems.set(
            key,
            (this.keyProblems.get(key) ?? []).map((p) =>
              p === problem ? { ...now, pick: index } : p,
            ),
          );
      }
    }
    return found;
  }

  private refusedPicks(): Map<string, Map<number, BuildProblem>> {
    const found = new Map<string, Map<number, BuildProblem>>();
    const keys = [...this.defs.keys()];
    const divine = characterSlots(this.state).defs.find(
      (d) => d.key === DIVINE_SKILL,
    );
    if (divine !== undefined && this.pickIndex.has(DIVINE_SKILL)) {
      this.defs.set(DIVINE_SKILL, divine);
      keys.push(DIVINE_SKILL);
    }
    for (const key of keys) {
      const def = this.defs.get(key);
      if (def === undefined) continue;
      const kept = this.kept(key);
      const applying = new Set(this.pickIndex.get(key) ?? []);
      const r = checkPicks(
        choiceOf(def),
        kept.map((e) => e.pick),
        this.state,
        kept.map((e) => e.index),
      );
      for (const p of r.problems) {
        const index = p.pick === undefined ? undefined : kept[p.pick]?.index;
        if (
          index === undefined ||
          !applying.has(index) ||
          p.kind === "orphaned-pick"
        )
          continue;
        const m = found.get(key) ?? new Map<number, BuildProblem>();
        m.set(index, { ...p, pick: index });
        found.set(key, m);
      }
    }
    return found;
  }

  /** One problem for each entity the run reached, a dropped feat included, that holds a term BUILD-020 rejects. */
  private badGearTerms(): BuildProblem[] {
    const reached = new Map<string, Entity>();
    for (const { entity } of this.instances) reached.set(entity.id, entity);
    for (const { featId } of this.placements.values()) {
      const feat =
        featId === undefined ? undefined : this.input.entities.get(featId);
      if (feat !== undefined) reached.set(feat.id, feat);
    }
    return [...reached.values()]
      .filter(hasBadGearTerm)
      .map(({ id }) =>
        dataProblem(
          id,
          `${show(id)} has a weapon or armor proficiency condition that does not name only categories or only items, so it is never met.`,
        ),
      );
  }

  result(): GraphRun {
    const problems = [...this.problems];
    for (const ps of this.keyProblems.values()) problems.push(...ps);
    problems.push(...this.badGearTerms());
    // A pick that is granted has its name already; any other has its choice's.
    for (const [p, { key, pick }] of this.placements)
      if (!this.placementNames.has(p))
        this.nameOf(p, `${key ?? p}\t${pick ?? 0}`);
    return {
      state: this.state,
      instances: this.instances,
      defs: [...this.defs.values()].filter((d) => d.grantor !== CHARACTER),
      problems,
      placements: this.placements,
      leftOut: this.leftOut,
      merged: this.merged,
      mergedUnder: this.mergedUnder,
      named: this.named,
      fixedNames: this.fixedNames,
      copyNames: this.copyKeys,
      placementNames: this.placementNames,
      mergedChecks: this.mergedChecks,
      refusedChecks: this.refusedChecks,
      applying: this.choicePicks,
      applyingIndexes: this.pickIndex,
    };
  }
}

const strings = new WeakMap<Entity, ReadonlyMap<string, number>>();

/** How often each string stands in the data of `entity`. */
function stringsOf(entity: Entity): ReadonlyMap<string, number> {
  const known = strings.get(entity);
  if (known !== undefined) return known;
  const found = new Map<string, number>();
  const rest: unknown[] = [entity];
  for (let v = rest.pop(); v !== undefined; v = rest.pop()) {
    if (typeof v === "string") found.set(v, (found.get(v) ?? 0) + 1);
    else if (typeof v === "object" && v !== null)
      rest.push(...Object.values(v).filter((e) => e !== undefined));
  }
  strings.set(entity, found);
  return found;
}

/**
 * Whether the data of `entity` names its effect `id` anywhere but as the effect's own id, so that something can read
 * the picks of its slot. An entity's data names only its own choices.
 */
const namesChoice = (entity: Entity, id: string): boolean =>
  (stringsOf(entity).get(id) ?? 0) > 1;

function viaOf(entityId: string, via: string | undefined): Owner {
  return via === undefined ? { entityId } : { entityId, via };
}
