// The shared engine state: the build assembles it; attributes, predicates, prerequisites, the pipeline and the
// slot and legality checks read it.
import {
  type GrantEntity,
  TemporaryLimit,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import type { HandPart, SizeChange } from "./body.ts";
import type { ItemView } from "./match.ts";
import type { SlotDef } from "./slots.ts";
import type {
  ArmorFamiliarityEntry,
  GearTraining,
  Mirror,
  WeaponFamiliarityEntry,
} from "./training.ts";
import type { Attribute, Pick } from "./types.ts";

/**
 * A granted proficiency rank (BUILD-024). `selector` is the training key `trainingKey` gives; `rank` is the
 * `ProficiencyRank` number (0 untrained, 1 trained … 4 legendary); `source` is the granting entity; `order` is the
 * grant's application-order index.
 */
export interface Training {
  readonly selector: string;
  readonly rank: number;
  readonly source: string;
  readonly order: number;
  /**
   * The id of the effect of `source` that gave it; unset for the class's additional skills (BUILD-013) and for what an
   * owned item gives.
   */
  readonly effect?: string;
  /** The key of the skill slot whose pick gave it (BUILD-013, BUILD-014); unset for any other training. */
  readonly choice?: string;
  /** What gives it is unverified (BUILD-049). */
  readonly unverified?: boolean;
  /** What gives it is temporary, with this limit (BUILD-058). */
  readonly temporary?: TemporaryLimit;
}

/**
 * Of two limits, each unset for a permanent gain, the stricter, which holds where temporary gains nest (BUILD-058). The
 * numbers of `TemporaryLimit` rise with its strictness.
 */
export const stricter = (
  a: TemporaryLimit | undefined,
  b: TemporaryLimit | undefined,
): TemporaryLimit | undefined =>
  a === undefined ? b : b === undefined ? a : Math.max(a, b);

/** `temporary` as an optional property. */
export const limitedTo = (
  temporary: TemporaryLimit | undefined,
): { readonly temporary?: TemporaryLimit } =>
  temporary === undefined ? {} : { temporary };

/**
 * The entity instance that owns an effect, a predicate or an expression: its entity id, and the `via` its slots
 * carry (BUILD-003). A local `choiceId` in it names the choice keyed `ownerChoiceKey(owner, choiceId)`.
 */
export interface Owner {
  readonly entityId: string;
  /**
   * The key of the nearest choice up the grant chain whose pick granted the entity, directly or through fixed
   * grants and class advancement; unset when that choice is a root or subclass slot, so a class feature, a
   * root-picked ancestry or a progression has none. Two instances of one repeatable feat differ here.
   */
  readonly via?: string;
}

/** How many copies of a feat stand, those held for good and the temporary ones apart (BUILD-058). */
export interface FeatCopies {
  readonly permanent: number;
  readonly temporary: number;
}

/** Languages by whether they are held for good or only temporarily (BUILD-058). */
export interface FixedLanguages {
  readonly permanent: ReadonlySet<string>;
  readonly temporary: ReadonlySet<string>;
}

/**
 * The level-1 state after phase B (BUILD-002). Every `order` field is an application-order index; a before-state
 * term (BUILD-020) evaluated with `before` sees only the entries whose `order` is less than `before`.
 */
export interface State {
  readonly level: 1;
  /** Every entity of the resolved ruleset by id, granted or not: slot options and pick checks read it. */
  readonly entities: ReadonlyMap<string, Entity>;
  /** Final attribute modifiers from phase A. */
  readonly attributes: Readonly<Record<Attribute, number>>;
  readonly keyAttribute?: Attribute;
  /**
   * Granted entities by id, with the entity that granted each (unset for a root pick), its order and its `Owner.via`;
   * an entity granted more than once keeps its first instance in application order.
   */
  readonly granted: ReadonlyMap<
    string,
    {
      readonly entity: Entity;
      readonly grantor?: string;
      readonly order: number;
      readonly via?: string;
    }
  >;
  readonly trainings: readonly Training[];
  /** The legal picks that apply, by choice key (CHAR-003), so each instance of a repeatable feat has its own. */
  readonly choicePicks: ReadonlyMap<string, readonly Pick[]>;
  /** The limit of each temporary choice, by choice key (BUILD-058); an owned item's choices have no entry. */
  readonly pickLimits?: ReadonlyMap<string, TemporaryLimit>;
  /** The address of the owned item that has the choice, by choice key; a choice of the graph has none (BUILD-017). */
  readonly itemAddresses?: ReadonlyMap<string, string>;
  /**
   * The open choices by key: those of the graph, then those of each owned item whose picks `choicePicks` has. A choice
   * reads it for one of its grantor that its preset names (BUILD-016).
   */
  readonly openDefs?: ReadonlyMap<string, SlotDef>;
  /** The keys of the choices that a data problem, such as a count that cannot be computed, keeps from opening. */
  readonly faultyChoices?: ReadonlySet<string>;
  /** Sense, language and movement ids, each with the application-order index of its first grant. */
  readonly grantedIds: ReadonlyMap<string, number>;
  /** Traits of the granted ancestry, heritage and class entities, and of the sanctification pick. */
  readonly selfTraits: ReadonlySet<string>;
  /** The traits of `selfTraits` held only temporarily, each with the least strict limit (BUILD-058). */
  readonly selfTraitLimits?: ReadonlyMap<string, TemporaryLimit>;
  /** The traits whose ancestry feats an ancestry slot may take (BUILD-017). */
  readonly featPoolTraits: ReadonlySet<string>;
  /** The traits of `featPoolTraits` held only temporarily, each with the least strict limit (BUILD-058). */
  readonly featPoolLimits?: ReadonlyMap<string, TemporaryLimit>;
  /**
   * How each granted instance was granted, by `instanceKey`: its grantor instance and the effect that granted it
   * (unset for a feat-slot or subclass pick, which no `GrantEntity` grants). Presets read it, so every instance takes
   * the presets of its own grant, and an instance without an entry takes none. Without the map, presets are found
   * from `granted` and the instance's `via`.
   */
  readonly grants?: ReadonlyMap<string, InstanceGrant>;
  /**
   * The feats a fixed grant gave (a `GrantEntity` by id, a redundant grant or class advancement), counted per grant.
   * A grant whose placement the fixed point dropped, or that a cycle cuts, gives nothing and is not here.
   * The duplicate and lineage checks read it (BUILD-017).
   */
  readonly fixedFeats?: ReadonlyMap<string, FeatCopies>;
  /** The languages that fixed grants gave, those of items left out (BUILD-063). */
  readonly fixedLanguages?: FixedLanguages;
  /**
   * Every granted instance by `instanceKey`, with its owner, its application-order index and, when its grant is
   * temporary, the limit (BUILD-058). An instance's own effects
   * read the state before its own order (BUILD-020), and until `redundant` has an entry its skill grants are
   * redundant against the trainings before it (BUILD-014). Without it, the entity's first instance in `granted`
   * stands for every instance.
   */
  readonly instances?: ReadonlyMap<
    string,
    {
      readonly owner: Owner;
      readonly order: number;
      readonly temporary?: TemporaryLimit;
      /** A permanent copy applies in its place, so its own effects give nothing (BUILD-058). */
      readonly unapplied?: boolean;
    }
  >;
  /**
   * The entities, senses, movements and languages that the character holds through temporary grants alone, with the
   * least strict of their limits (BUILD-058). Unset means none.
   */
  readonly onlyTemporary?: ReadonlyMap<string, TemporaryLimit>;
  /**
   * The skills each skill grant found already trained, at its rank or better, when it applied, by the grant's choice
   * key (`ownerChoiceKey(owner, effect id)`); an empty list when none was. A skill grant sees what the skill grants
   * listed before it in its own entity trained (BUILD-014). Without an entry, the trainings before the grant's instance
   * stand in.
   */
  readonly redundant?: ReadonlyMap<string, readonly string[]>;
  /** Weapon and armor proficiency, keyed by what an item is (BUILD-031); `trainings` holds every other one. */
  readonly gearTrainings?: readonly GearTraining[];
  /** The weapons whose rank is read one category lower. */
  readonly weaponFamiliarity?: readonly WeaponFamiliarityEntry[];
  /** The armor whose rank is read one category lower. */
  readonly armorFamiliarity?: readonly ArmorFamiliarityEntry[];
  /** The proficiencies that follow another one's rank. */
  readonly mirrors?: readonly Mirror[];
  /** What the applied `SetSize` effects changed the size to (BUILD-032); `sizeAt` gives the size. */
  readonly sizes?: readonly SizeChange[];
  /** What the applied `GrantHands` effects gave (BUILD-032); `handsAt` adds the ancestry's hands. */
  readonly hands?: readonly HandPart[];
  /** The file's number of hands, which stands wherever the total is read (BUILD-032). */
  readonly fileHands?: number;
  /** The granted items, one entry a copy, by address, in application order (BUILD-033). */
  readonly copies?: ReadonlyMap<string, GrantedCopy>;
  /** The entity ids the ruleset reports missing, already a `data` problem each. */
  readonly gaps?: ReadonlySet<string>;
  /** The character's inventory as a choice of owned items reads it, by entry id, in file order (BUILD-016). */
  readonly owned?: ReadonlyMap<string, OwnedEntry>;
  /** No worshipped deity is the patron, whatever the picks say (BUILD-045). */
  readonly noPatron?: boolean;
  /**
   * The graph is still granting: a choice's `minRank` waits for the final state (BUILD-016), and so do the tradition
   * its filter reads and what repeats a spell the entry has (BUILD-056).
   */
  readonly ranksPending?: boolean;
  /**
   * The state without the pick of skill slot `key` that gives the training `training`, and without what the graph
   * grants only because of that pick (BUILD-014). Undefined when leaving out that training is enough: while the
   * graph is still granting, and for a pick that nothing granted can read.
   */
  readonly withoutSkillPick?: (
    key: string,
    training: string,
  ) => State | undefined;
  /**
   * Hears of every reading of whether or how the skill or Lore `skill` is trained, with the key `by` of the slot whose
   * own judgement reads it. `withoutSkillPick` leaves out only the training for a pick whose skill nothing else reads,
   * so a reading that is not heard gives wrong results. `trainingsOf` is the one place that reads single skills.
   */
  readonly asked?: (skill: string, by?: string) => void;
}

/** An inventory entry: its item, or why it has none the rules know. */
export type OwnedEntry = ItemView | "custom" | "missing";

/** One copy of an item the graph granted (BUILD-033). */
export interface GrantedCopy {
  readonly address: string;
  readonly entity: Entity;
  /** The copy's instance. */
  readonly owner: Owner;
  readonly grantor: Owner;
  /** The grant that gave the copy; unset for a progression's unarmed attack. */
  readonly grant?: GrantEntity;
  /** The graph applied none of its effects and opened none of its slots (BUILD-002). */
  readonly skipped: boolean;
}

/** The grant that gave one instance: the granting instance, and the granting effect's id. */
export interface InstanceGrant {
  readonly grantor: Owner;
  readonly effectId?: string;
}

/** The key of one instance in `State.grants`: its `via` and entity id. */
export const instanceKey = (owner: Owner): string =>
  `${owner.via ?? ""}\u0000${owner.entityId}`;

/** The application-order index of instance `owner`; past every index when it is not granted. */
export const instanceOrder = (state: State, owner: Owner): number =>
  (state.instances === undefined
    ? state.granted.get(owner.entityId)?.order
    : state.instances.get(instanceKey(owner))?.order) ??
  Number.POSITIVE_INFINITY;

/**
 * The granted instances whose own effects can give something: none that a permanent copy replaces (BUILD-058). Without
 * `State.instances`, each entity's one instance in `State.granted`.
 */
export const standingInstances = (
  state: State,
): readonly { readonly owner: Owner; readonly order: number }[] =>
  state.instances === undefined
    ? [...state.granted].map(([entityId, { via, order }]) => ({
        owner: { entityId, ...(via === undefined ? {} : { via }) },
        order,
      }))
    : [...state.instances.values()].filter((i) => i.unapplied !== true);

/** The order of the first owned item's effects: past every instance of the graph. */
export const firstItemOrder = (state: State): number => {
  let last = -1;
  for (const { order } of (state.instances ?? state.granted).values())
    last = Math.max(last, order);
  return last + 1;
};

/** Whether a gain with `held`, unset for a permanent one, can support one with `limit` (BUILD-058). */
const keeps = (
  held: TemporaryLimit | undefined,
  limit: TemporaryLimit | undefined,
): boolean =>
  held === undefined ||
  (limit !== undefined && held !== TemporaryLimit.ANY_OPTION);

/** A cache of its own for what can support a permanent gain, and one for a temporary gain. */
const cachesOf = <K extends object, V>() => {
  const [permanent, temporary] = [new WeakMap<K, V>(), new WeakMap<K, V>()];
  return (limit: TemporaryLimit | undefined): WeakMap<K, V> =>
    limit === undefined ? permanent : temporary;
};

interface Held {
  readonly temporary?: TemporaryLimit;
}

/** What of a list was kept, and how much of the list was read. */
interface Kept {
  read: number;
  readonly list: Held[];
}

const keptLists = cachesOf<readonly Held[], Kept>();

const NONE: readonly never[] = [];

/** `list`, which only grows, with only what can support a gain with `limit`; `list` itself when that is everything. */
function keptOf<T extends Held>(
  list: readonly T[],
  limit: TemporaryLimit | undefined,
): readonly T[] {
  const cache = keptLists(limit);
  let kept = cache.get(list);
  if (kept === undefined) {
    kept = { read: 0, list: [] };
    cache.set(list, kept);
  }
  for (; kept.read < list.length; kept.read++) {
    const entry = list[kept.read];
    if (entry !== undefined && keeps(entry.temporary, limit))
      kept.list.push(entry);
  }
  return kept.list.length === list.length ? list : (kept.list as T[]);
}

type Instances = NonNullable<State["instances"]>;
type GrantedInstance =
  Instances extends ReadonlyMap<string, infer I> ? I : never;

/** What of a map of instances was kept: the first instance of each entity, unset for one without any. */
interface KeptInstances {
  read: number;
  /** The instances after the first `read`: never asked past the last, as an iterator that has ended stays so. */
  readonly rest: Iterator<GrantedInstance, unknown>;
  readonly first: Map<string, GrantedInstance | undefined>;
  isEvery: boolean;
}

const keptInstances = cachesOf<Instances, KeptInstances>();

/** The first instance of each entity in `instances`, which only grows, that can support a gain with `limit`. */
function firstKept(
  instances: Instances,
  limit: TemporaryLimit | undefined,
): KeptInstances {
  const cache = keptInstances(limit);
  let kept = cache.get(instances);
  if (kept === undefined) {
    kept = {
      read: 0,
      rest: instances.values(),
      first: new Map(),
      isEvery: true,
    };
    cache.set(instances, kept);
  }
  for (; kept.read < instances.size; kept.read++) {
    const next = kept.rest.next();
    if (next.done === true) break;
    const { value } = next;
    const id = value.owner.entityId;
    const known = kept.first.get(id);
    if (!keeps(value.temporary, limit)) {
      kept.isEvery = false;
      kept.first.set(id, known);
    } else if (known === undefined || value.order < known.order)
      kept.first.set(id, value);
  }
  return kept;
}

/** `source` as `read` gives each of its values, without those it gives nothing for, read only when asked. */
class MapView<V> implements ReadonlyMap<string, V> {
  constructor(
    private readonly source: ReadonlyMap<string, V>,
    private readonly read: (id: string, value: V) => V | undefined,
  ) {}
  get(id: string): V | undefined {
    const value = this.source.get(id);
    return value === undefined ? undefined : this.read(id, value);
  }
  has(id: string): boolean {
    return this.get(id) !== undefined;
  }
  get size(): number {
    return [...this].length;
  }
  *entries(): MapIterator<[string, V]> {
    for (const id of this.source.keys()) {
      const value = this.get(id);
      if (value !== undefined) yield [id, value];
    }
  }
  *keys(): MapIterator<string> {
    for (const [id] of this) yield id;
  }
  *values(): MapIterator<V> {
    for (const [, value] of this) yield value;
  }
  [Symbol.iterator](): MapIterator<[string, V]> {
    return this.entries();
  }
  forEach(
    each: (value: V, id: string, map: ReadonlyMap<string, V>) => void,
  ): void {
    for (const [id, value] of this) each(value, id, this);
  }
}

/**
 * What of `state` can support a gain with `limit`: for a permanent one, whose limit is unset, only what is held for
 * good, and for a temporary one everything but what is held only under `ANY_OPTION` (BUILD-058). While the graph
 * grants, read it at once: it can follow what `state` gains later.
 *
 * Rules: Starfinder Player Core › Classes › Envoy › Class Features › Adaptive Talent
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Android › Android Ancestry Feats › 1st Level › Memory Recovery
 * Modelling choice: a temporary gain without a printed limit supports nothing permanent either (RULING-085).
 *
 * Known limit: a sense, movement or language that a temporary effect gives first and a permanent one later keeps the
 * order of the first.
 */
export function supporting(
  state: State,
  limit: TemporaryLimit | undefined,
): State {
  return {
    ...state,
    granted: grantedWith(state, limit),
    choicePicks: keptIn(state.choicePicks, state.pickLimits, limit),
    trainings: keptOf(state.trainings, limit),
    gearTrainings: keptOf(state.gearTrainings ?? NONE, limit),
    weaponFamiliarity: keptOf(state.weaponFamiliarity ?? NONE, limit),
    armorFamiliarity: keptOf(state.armorFamiliarity ?? NONE, limit),
    mirrors: keptOf(state.mirrors ?? NONE, limit),
    sizes: keptOf(state.sizes ?? NONE, limit),
    hands: keptOf(state.hands ?? NONE, limit),
    grantedIds: keptIn(state.grantedIds, state.onlyTemporary, limit),
    selfTraits: keptTraits(state.selfTraits, state.selfTraitLimits, limit),
    featPoolTraits: keptTraits(
      state.featPoolTraits,
      state.featPoolLimits,
      limit,
    ),
  };
}

/** The entries of `held` that can support `limit`; `limits` has the limit of each key held only temporarily. */
const keptIn = <V>(
  held: ReadonlyMap<string, V>,
  limits: ReadonlyMap<string, TemporaryLimit> | undefined,
  limit: TemporaryLimit | undefined,
): ReadonlyMap<string, V> =>
  limits === undefined || limits.size === 0
    ? held
    : new MapView(held, (key, value) =>
        keeps(limits.get(key), limit) ? value : undefined,
      );

/** The `traits` that can support `limit`; `limits` has the limit of each one held only temporarily. */
const keptTraits = (
  traits: ReadonlySet<string>,
  limits: ReadonlyMap<string, TemporaryLimit> | undefined,
  limit: TemporaryLimit | undefined,
): ReadonlySet<string> =>
  limits === undefined || limits.size === 0
    ? traits
    : new Set([...traits].filter((trait) => keeps(limits.get(trait), limit)));

/** `state.granted` with only the entities that an instance that can support `limit` gives, each as the first gives it. */
function grantedWith(
  state: State,
  limit: TemporaryLimit | undefined,
): State["granted"] {
  if (state.instances === undefined) return state.granted;
  const { first, isEvery } = firstKept(state.instances, limit);
  if (isEvery) return state.granted;
  return new MapView(state.granted, (id, held) => {
    const by = first.get(id);
    if (by === undefined)
      return !first.has(id) || keeps(state.onlyTemporary?.get(id), limit)
        ? held
        : undefined;
    const { entity, grantor } = held;
    const { via } = by.owner;
    return {
      entity,
      order: by.order,
      ...(grantor === undefined ? {} : { grantor }),
      ...(via === undefined ? {} : { via }),
    };
  });
}
