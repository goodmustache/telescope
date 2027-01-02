// Weapon and armor proficiency, keyed by what an item is (BUILD-031): the rank with an attack or an armor from the
// trainings, familiarity and mirrors the state holds, and the gear side of `PROFICIENCY_AT_LEAST` (BUILD-020).
import { create, type JsonValue, toJson } from "@bufbuild/protobuf";
import {
  ArmorCategory,
  WeaponCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import { TemporaryLimit } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import {
  type ItemBody,
  ItemBodySchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/item_pb.js";
import {
  type ArmorMatch,
  ArmorMatchSchema,
  TraitMode,
  type WeaponMatch,
  WeaponMatchSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import {
  type Term,
  TermKind,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import {
  type Selector,
  SelectorTarget,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import { loreTopicKey, ownerChoiceKey, trainingKey } from "./keys.ts";
import {
  armorMatches,
  type AttackView,
  type ItemView,
  type MatchContext,
  strikeViews,
  weaponMatches,
} from "./match.ts";
import {
  instanceKey,
  type Owner,
  type State,
  stricter,
  limitedTo,
  type Training,
} from "./state.ts";
import type { Pick as Picked } from "./types.ts";

/**
 * A granted rank with the weapons or the armor `match` selects. `rank`, `source`, `order` and `effect` are as in
 * `Training`.
 */
export interface GearTraining {
  readonly target: "weapon" | "armor";
  readonly match: WeaponMatch | ArmorMatch;
  readonly rank: number;
  readonly source: string;
  readonly order: number;
  readonly effect?: string;
  /** The instance whose choices `match.fromChoice` names; without it, such a match selects nothing. */
  readonly owner?: Owner;
  /** What gives it is unverified (BUILD-049). */
  readonly unverified?: boolean;
  /** What gives it is temporary, with this limit (BUILD-058). */
  readonly temporary?: TemporaryLimit;
}

interface Familiarity<M> {
  /** Any of them selects the item, at its printed category. */
  readonly matches: readonly M[];
  readonly source: string;
  readonly order: number;
  /** As in `Training`. */
  readonly effect?: string;
  readonly owner: Owner;
  /** What gives it is temporary, with this limit (BUILD-058). */
  readonly temporary?: TemporaryLimit;
}

export type WeaponFamiliarityEntry = Familiarity<WeaponMatch>;
export type ArmorFamiliarityEntry = Familiarity<ArmorMatch>;

/** A `MirrorProficiency` that applies. `minRank` counts ranks as `Training` does. */
export interface Mirror {
  readonly from: Selector;
  readonly to: Selector;
  readonly minRank: number;
  readonly classFeaturesOnly: boolean;
  readonly source: string;
  readonly order: number;
  /** As in `Training`. */
  readonly effect?: string;
  readonly owner: Owner;
  /** What gives it is unverified (BUILD-049). */
  readonly unverified?: boolean;
  /** What gives it is temporary, with this limit (BUILD-058). */
  readonly temporary?: TemporaryLimit;
}

/** A rank and the entity that gave it; `source` is unset when untrained. */
export interface RankWith {
  readonly rank: number;
  readonly source?: string;
  /** What gives it is unverified (BUILD-049). */
  readonly unverified?: true;
}

type Given = Pick<
  Training,
  "rank" | "source" | "order" | "unverified" | "temporary"
>;

/** The training that the pick of a replacement slot gives, by the slot's key. */
interface PickTraining {
  readonly choice: string;
  readonly selector: string;
}

/** What ranks are read from: the entries before one point of the application order. */
interface Pool {
  readonly state: State;
  readonly before: number;
  readonly gear: readonly GearTraining[];
  /** The trainings of one skill, Lore or other string key. */
  readonly keyed: (key: string) => readonly Training[];
}

/** The match of a weapon or armor proficiency selector: its own, or its `key` as one category. */
export function gearSelector(
  selector: Selector,
): Pick<GearTraining, "target" | "match"> | undefined {
  if (selector.target === SelectorTarget.WEAPON_PROFICIENCY) {
    const category = categoryOf(
      WeaponCategory,
      "WEAPON_CATEGORY_",
      selector.key,
    );
    const match =
      selector.weapon ??
      (category === undefined
        ? undefined
        : create(WeaponMatchSchema, { categories: [category] }));
    return match === undefined ? undefined : { target: "weapon", match };
  }
  if (selector.target === SelectorTarget.ARMOR_PROFICIENCY) {
    const category = categoryOf(ArmorCategory, "ARMOR_CATEGORY_", selector.key);
    const match =
      selector.armor ??
      (category === undefined
        ? undefined
        : create(ArmorMatchSchema, { categories: [category] }));
    return match === undefined ? undefined : { target: "armor", match };
  }
  return undefined;
}

const isGear = ({ target }: Selector): boolean =>
  target === SelectorTarget.WEAPON_PROFICIENCY ||
  target === SelectorTarget.ARMOR_PROFICIENCY;

/** The category a schema enum name spells; undefined for an unspecified or unknown one. */
function categoryOf<T extends number>(
  categories: Readonly<Record<string, T | string>>,
  prefix: string,
  key: string,
): T | undefined {
  if (!key.startsWith(prefix)) return undefined;
  const name = key.slice(prefix.length);
  const value = Object.hasOwn(categories, name) ? categories[name] : undefined;
  return typeof value === "number" && value !== 0 ? value : undefined;
}

/**
 * The rank with an attack, from the trainings, familiarity and mirrors whose order is below `before`.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Shirren › Shirren Ancestry Feats › 1st Level › Unconventional Weaponry
 * Rules: Starfinder Tech Core › Tech Gear › Weapons › Martial Ranged Weapons › Injection Shotgun
 */
export function weaponRank(
  state: State,
  a: AttackView,
  before = Number.POSITIVE_INFINITY,
): RankWith {
  return rankWith(attackRank(withMirrors(state, before), a));
}

/**
 * The rank with worn `armor`; undefined is unarmored defense.
 *
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Class
 * Rules: Starfinder Absalom Station: Center of the Galaxy › Factions › Stewards › Peacekeeper › Peacekeeper Adornments
 */
export function armorRank(
  state: State,
  armor: ItemView | undefined,
  before = Number.POSITIVE_INFINITY,
): RankWith {
  return rankWith(wornRank(withMirrors(state, before), armor ?? UNARMORED));
}

/**
 * The character's rank with the weapon or armor `view`, the best of its Strikes; undefined for any other item. An
 * unarmed attack is a weapon here only `withUnarmed` (RULING-029).
 */
export function gearRank(
  state: State,
  view: ItemView,
  withUnarmed: boolean,
): number | undefined {
  const ranks = strikeViews(view)
    .filter((a) => withUnarmed || a.category !== WeaponCategory.UNARMED)
    .map((a) => weaponRank(state, a).rank);
  if (view.body.armor !== undefined) ranks.push(armorRank(state, view).rank);
  return ranks.length === 0 ? undefined : Math.max(...ranks);
}

/** `state` without the proficiency that instance `owner` gives through its choice `choiceId` (BUILD-016). */
export function withoutChoice(
  state: State,
  owner: Owner,
  choiceId: string,
): State {
  const own = instanceKey(owner);
  const reads = (from: Owner | undefined, match: unknown): boolean =>
    from !== undefined &&
    instanceKey(from) === own &&
    (match as Partial<WeaponMatch> | undefined)?.fromChoice === choiceId;
  return {
    ...state,
    gearTrainings: (state.gearTrainings ?? []).filter(
      (t) => !reads(t.owner, t.match),
    ),
    weaponFamiliarity: (state.weaponFamiliarity ?? []).map((f) => ({
      ...f,
      matches: f.matches.filter((m) => !reads(f.owner, m)),
    })),
    mirrors: (state.mirrors ?? []).filter(
      (m) => !reads(m.owner, m.from.weapon) && !reads(m.owner, m.to.weapon),
    ),
  };
}

/**
 * The trainings a string key selects, and those mirrors give, whose order is below `before`. Nothing the graph does
 * while it grants reads them all: `State.asked` hears only of `trainingsOf`.
 */
export function keyedTrainings(
  state: State,
  before = Number.POSITIVE_INFINITY,
): readonly Training[] {
  const pool = direct(state, before);
  const mirrored = mirrorsBefore(state, before).flatMap((mirror) => {
    const selector = mirroredKey(mirror);
    return selector === undefined
      ? []
      : follow(pool, mirror).map((given) => ({ selector, ...given }));
  });
  return [...state.trainings.filter((t) => t.order < before), ...mirrored];
}

/**
 * The trainings of the one string key `key`, and those mirrors give it, whose order is below `before`. `by` is the
 * slot whose own judgement asks (`State.asked`), and `without` a pick's training to read past.
 */
export function trainingsOf(
  state: State,
  key: string,
  {
    before = Number.POSITIVE_INFINITY,
    by,
    without,
  }: {
    readonly before?: number;
    readonly by?: string;
    readonly without?: PickTraining | undefined;
  } = {},
): readonly Training[] {
  const given = directOf(state, key, before, without, by);
  const mirrors = mirrorsBefore(state, before).filter(
    (m) => mirroredKey(m) === key,
  );
  if (mirrors.length === 0) return given;
  const pool = direct(state, before, without);
  return [
    ...given,
    ...mirrors.flatMap((mirror) =>
      follow(pool, mirror).map((followed) => ({ selector: key, ...followed })),
    ),
  ];
}

/** The rank that `given` gives. */
export const rankWith = (given: Given | undefined): RankWith =>
  given === undefined
    ? { rank: 0 }
    : {
        rank: given.rank,
        source: given.source,
        ...(given.unverified === true ? { unverified: true } : {}),
      };

const UNARMORED: ItemView = {
  itemId: "",
  body: create(ItemBodySchema, {
    armor: { category: ArmorCategory.UNARMORED },
  }),
  traits: [],
  level: 0,
  installedIds: [],
};

/**
 * Whether `a` counts instead of `b`: the higher rank, then a verified one (BUILD-049), then the earlier in application
 * order.
 */
export const isBetter = (a: Given, b: Given): boolean => {
  if (a.rank !== b.rank) return a.rank > b.rank;
  const isDoubted = a.unverified === true;
  return isDoubted === (b.unverified === true) ? a.order < b.order : !isDoubted;
};

/** The one that counts of those with a rank, by `isBetter`. */
function best<T extends Given>(given: Iterable<T | undefined>): T | undefined {
  let top: T | undefined;
  for (const g of given) {
    if (
      g !== undefined &&
      g.rank > 0 &&
      (top === undefined || isBetter(g, top))
    )
      top = g;
  }
  return top;
}

const LOWER_WEAPON: ReadonlyMap<WeaponCategory, WeaponCategory> = new Map([
  [WeaponCategory.ADVANCED, WeaponCategory.MARTIAL],
  [WeaponCategory.MARTIAL, WeaponCategory.SIMPLE],
]);

const LOWER_ARMOR: ReadonlyMap<ArmorCategory, ArmorCategory> = new Map([
  [ArmorCategory.HEAVY, ArmorCategory.MEDIUM],
  [ArmorCategory.MEDIUM, ArmorCategory.LIGHT],
]);

/**
 * Modelling choice: familiarity and the professional trait each read the category one step lower, never two, and only
 * the professional trait's rank is capped (RULING-032).
 */
function attackRank(pool: Pool, a: AttackView): Given | undefined {
  const at = (view: AttackView): Given | undefined =>
    best(
      pool.gear.filter(
        ({ match, owner }) =>
          isWeaponMatch(match) &&
          weaponMatches(match, view, context(pool.state, owner)),
      ),
    );
  const printed = at(a);
  const category = LOWER_WEAPON.get(a.category);
  if (category === undefined) return printed;
  const familiar = (pool.state.weaponFamiliarity ?? []).some(
    (f) =>
      f.order < pool.before &&
      f.matches.some((m) => weaponMatches(m, a, context(pool.state, f.owner))),
  );
  const cap = professionalCap(pool, a);
  if (!familiar && cap === 0) return printed;
  const lowered = at({ ...a, category });
  return best([
    printed,
    familiar ? lowered : undefined,
    lowered && { ...lowered, rank: Math.min(lowered.rank, cap) },
  ]);
}

function wornRank(pool: Pool, i: ItemView): Given | undefined {
  const at = (view: ItemView): Given | undefined =>
    best(
      pool.gear.filter(
        ({ match }) => !isWeaponMatch(match) && armorMatches(match, view),
      ),
    );
  const printed = at(i);
  const { armor } = i.body;
  const category = armor && LOWER_ARMOR.get(armor.category);
  if (
    armor === undefined ||
    category === undefined ||
    !(pool.state.armorFamiliarity ?? []).some(
      (f) => f.order < pool.before && f.matches.some((m) => armorMatches(m, i)),
    )
  )
    return printed;
  return best([
    printed,
    at({ ...i, body: { ...i.body, armor: { ...armor, category } } }),
  ]);
}

/**
 * The best rank in a skill or Lore that a `professional` trait of the weapon names, 0 without one.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 */
function professionalCap(pool: Pool, a: AttackView): number {
  const keys = new Set<string>();
  for (const { name, value } of a.traits) {
    if (name !== "professional" || value === "") continue;
    const topic = loreTopicKey(value).trim();
    keys.add(`skill.${topic.replaceAll(/\s+/g, "-")}`);
    keys.add(`lore.${topic.replace(/\s+lore$/, "")}`);
  }
  return best([...keys].flatMap((key) => pool.keyed(key)))?.rank ?? 0;
}

interface BySelector {
  /** How many trainings the index holds. */
  read: number;
  readonly trainings: Map<string, Training[]>;
}

const indexes = new WeakMap<readonly Training[], BySelector>();

/** The entries of `trainings`, a list that only grows, that have the selector `key`. */
function withSelector(
  trainings: readonly Training[],
  key: string,
): readonly Training[] {
  let index = indexes.get(trainings);
  if (index === undefined) {
    index = { read: 0, trainings: new Map() };
    indexes.set(trainings, index);
  }
  for (; index.read < trainings.length; index.read++) {
    const training = trainings[index.read];
    if (training === undefined) continue;
    const known = index.trainings.get(training.selector);
    if (known === undefined) index.trainings.set(training.selector, [training]);
    else known.push(training);
  }
  return index.trainings.get(key) ?? [];
}

/** The direct trainings of `key` before `before`, but for `without`. */
function directOf(
  state: State,
  key: string,
  before: number,
  without?: PickTraining,
  by?: string,
): readonly Training[] {
  state.asked?.(key, by);
  return withSelector(state.trainings, key).filter(
    (t) =>
      t.order < before &&
      (without === undefined ||
        key !== without.selector ||
        t.choice !== without.choice),
  );
}

/** Only the direct trainings before `before`, but for `without`. */
const direct = (
  state: State,
  before: number,
  without?: PickTraining,
): Pool => ({
  state,
  before,
  gear: (state.gearTrainings ?? []).filter((t) => t.order < before),
  keyed: (key) => directOf(state, key, before, without),
});

const mirrorsBefore = (state: State, before: number): readonly Mirror[] =>
  (state.mirrors ?? []).filter((m) => m.order < before);

/** The string key whose rank `mirror` sets; undefined when it sets the rank with weapons or armor. */
const mirroredKey = ({ to }: Mirror): string | undefined =>
  isGear(to) ? undefined : trainingKey(to);

/** `pool` without the gains whose limit is stricter than `limit`, unset to keep only the permanent ones. */
function upTo(pool: Pool, limit: TemporaryLimit | undefined): Pool {
  const holds = (t: { readonly temporary?: TemporaryLimit }): boolean =>
    stricter(t.temporary, limit) === limit;
  const { weaponFamiliarity = [], armorFamiliarity = [] } = pool.state;
  return {
    ...pool,
    state: {
      ...pool.state,
      weaponFamiliarity: weaponFamiliarity.filter(holds),
      armorFamiliarity: armorFamiliarity.filter(holds),
    },
    gear: pool.gear.filter(holds),
    keyed: (key) => pool.keyed(key).filter(holds),
  };
}

/**
 * What `mirror` gives where `pool` brings its `from` to its minimum rank: what the permanent gains bring, and each
 * better one that only temporary gains bring, with their limit (BUILD-058).
 */
function follow(pool: Pool, mirror: Mirror): readonly Given[] {
  const followed: Given[] = [];
  let top: Given | undefined;
  for (const limit of [
    undefined,
    TemporaryLimit.PERMANENT_OPTIONS,
    TemporaryLimit.ANY_OPTION,
  ]) {
    const from = mirroredRank(upTo(pool, limit), mirror);
    if (
      from === undefined ||
      from.rank < mirror.minRank ||
      (top !== undefined && !isBetter(from, top))
    )
      continue;
    top = from;
    followed.push({
      rank: from.rank,
      source: mirror.source,
      order: Math.max(mirror.order, from.order),
      ...(mirror.unverified === true || from.unverified === true
        ? { unverified: true }
        : {}),
      ...limitedTo(stricter(mirror.temporary, limit)),
    });
  }
  return followed;
}

/**
 * The direct trainings, and what each mirror gives whose `from` they bring to its minimum rank. A mirror reads only
 * direct ranks, so mirrors never chain.
 *
 * Rules: Starfinder Player Core › Classes › Solarian › Solarian Feats › 2nd Level › Solar Rampart
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Shirren › Shirren Ancestry Feats › 13th Level › Unconventional Expertise
 */
function withMirrors(state: State, before: number): Pool {
  const pool = direct(state, before);
  const mirrored = mirrorsBefore(state, before).flatMap((mirror) => {
    const to = gearSelector(mirror.to);
    return to === undefined
      ? []
      : follow(pool, mirror).map((given) => ({
          ...to,
          ...given,
          owner: mirror.owner,
        }));
  });
  return {
    ...pool,
    gear: [...pool.gear, ...mirrored],
    keyed: (key) => trainingsOf(state, key, { before }),
  };
}

function mirroredRank(all: Pool, mirror: Mirror): Given | undefined {
  const counts = ({ source }: Given): boolean => {
    if (!mirror.classFeaturesOnly) return true;
    const kind = all.state.entities.get(source)?.body.case;
    return kind === "class" || kind === "classFeature";
  };
  const from = gearSelector(mirror.from);
  if (from === undefined) {
    if (isGear(mirror.from)) return undefined;
    const key = trainingKey(mirror.from);
    return key === undefined ? undefined : best(all.keyed(key).filter(counts));
  }
  const pool = { ...all, gear: all.gear.filter(counts) };
  const { match, target } = from;
  const ctx = context(all.state, mirror.owner);
  const picked: Picked[] = [...match.itemIds];
  if (isWeaponMatch(match) && match.fromChoice !== "")
    picked.push(...(ctx.picks?.(match.fromChoice) ?? []));
  else if (picked.length === 0)
    return best(pool.gear.filter((t) => meetsFrom(t, match)));
  return best(picked.map((p) => itemRank(pool, target, p, { match, ctx })));
}

/** The item a pick names: one of the rules, or the inventory entry of an `{ owned }` pick (BUILD-035). */
function pickedView(state: State, pick: Picked): ItemView | undefined {
  if (typeof pick === "string") {
    const entity = state.entities.get(pick);
    return entity?.body.case === "item"
      ? printedView(entity, entity.body.value)
      : undefined;
  }
  const entry = "owned" in pick ? state.owned?.get(pick.owned) : undefined;
  return typeof entry === "object" ? entry : undefined;
}

/**
 * Whether a training counts toward a mirror's `from` that names no items.
 *
 * Modelling choice: a `from` that sets nothing asks for a rank in any weapon, or in any armor.
 */
function meetsFrom(t: GearTraining, from: WeaponMatch | ArmorMatch): boolean {
  if (isWeaponMatch(from) !== isWeaponMatch(t.match)) return false;
  if (from.categories.length === 0 && restrictions(from).size === 0)
    return (
      !isWeaponMatch(t.match) ||
      !isWeaponMatch(from) ||
      from.includeUnarmed ||
      t.match.categories.length === 0 ||
      t.match.categories.some((c) => c !== WeaponCategory.UNARMED)
    );
  return isWeaponMatch(from)
    ? weaponCategories(from).some((c) =>
        covers(t, { ...from, categories: [c] }),
      )
    : armorCategories(from).some((c) =>
        covers(t, { ...from, categories: [c] }),
      );
}

/**
 * Whether a training reaches everything `term` selects: every category the term has, with no condition the term
 * doesn't set the same.
 */
export function covers(
  t: GearTraining,
  term: WeaponMatch | ArmorMatch,
): boolean {
  const { match } = t;
  if (isWeaponMatch(match)) {
    if (!isWeaponMatch(term) || match.fromChoice !== "") return false;
    const has = weaponCategories(match);
    if (!weaponCategories(term).every((c) => has.includes(c))) return false;
  } else {
    if (isWeaponMatch(term)) return false;
    const has = armorCategories(match);
    if (!armorCategories(term).every((c) => has.includes(c))) return false;
  }
  const asked = restrictions(term);
  return [...restrictions(match)].every(
    ([field, value]) => asked.get(field) === value,
  );
}

const ARMOR_CATEGORIES: readonly ArmorCategory[] = [
  ArmorCategory.UNARMORED,
  ArmorCategory.LIGHT,
  ArmorCategory.MEDIUM,
  ArmorCategory.HEAVY,
];

const WEAPON_CATEGORIES: readonly WeaponCategory[] = [
  WeaponCategory.SIMPLE,
  WeaponCategory.MARTIAL,
  WeaponCategory.ADVANCED,
];

/**
 * Modelling choice: a match that lists no category leaves unarmed attacks out unless it says otherwise (RULING-029).
 */
function weaponCategories(m: WeaponMatch): readonly WeaponCategory[] {
  if (m.categories.length > 0) return m.categories;
  return m.includeUnarmed
    ? [...WEAPON_CATEGORIES, WeaponCategory.UNARMED]
    : WEAPON_CATEGORIES;
}

const armorCategories = (m: ArmorMatch): readonly ArmorCategory[] =>
  m.categories.length > 0 ? m.categories : ARMOR_CATEGORIES;

/**
 * The fields that restrict a match beside its categories, each in a form that compares equal whatever its list order.
 * A scalar of a match at its zero value restricts nothing, and neither does how fewer than two traits combine.
 */
function restrictions(
  m: WeaponMatch | ArmorMatch,
): ReadonlyMap<string, string> {
  const options = { enumAsInteger: true };
  const json: JsonValue = isWeaponMatch(m)
    ? toJson(WeaponMatchSchema, m, options)
    : toJson(ArmorMatchSchema, m, options);
  const text = (value: JsonValue): string =>
    JSON.stringify(value, (_, v: JsonValue) => (v === "" ? undefined : v));
  return new Map(
    Object.entries(json ?? {})
      .filter(([field, value]: [string, JsonValue]) => {
        if (field === "categories" || field === "includeUnarmed") return false;
        if (field === "traitsMatch")
          return value === TraitMode.ALL && m.traits.length > 1;
        return value !== 0 && value !== false && value !== "";
      })
      .map(([field, value]: [string, JsonValue]) => [
        field,
        text(Array.isArray(value) ? value.map(text).toSorted() : value),
      ]),
  );
}

/**
 * Whether a `PROFICIENCY_AT_LEAST` term on weapon or armor proficiency is met at `wanted` (1 trained … 4 legendary);
 * undefined for a selector of another kind. A term BUILD-020 rejects is not met.
 *
 * Rules: Starfinder Tech Core › Tech Gear › Weapons › Martial Ranged Weapons › Injection Shotgun
 */
export function gearProficiencyAtLeast(
  state: State,
  selector: Selector,
  wanted: number,
  before: number,
): boolean | undefined {
  if (!isGear(selector)) return undefined;
  const term = termMatch(selector);
  if (term === undefined) return false;
  const pool = withMirrors(state, before);
  const { itemIds } = term.match;
  if (itemIds.length === 0)
    return pool.gear.some((t) => t.rank >= wanted && covers(t, term.match));
  return itemIds.every(
    (id) => (itemRank(pool, term.target, id)?.rank ?? 0) >= wanted,
  );
}

/** The match of a proficiency term that names only categories or only item ids; undefined for any other. */
function termMatch(selector: Selector): ReturnType<typeof gearSelector> {
  const gear = gearSelector(selector);
  if (gear === undefined) return undefined;
  const { match } = gear;
  if (isWeaponMatch(match) && match.includeUnarmed) return undefined;
  const set = restrictions(match);
  const valid =
    match.categories.length > 0
      ? set.size === 0
      : set.size === 1 && match.itemIds.length > 0;
  return valid ? gear : undefined;
}

/** Whether a message of the schema holds, at any depth, a proficiency term on weapons or armor BUILD-020 rejects. */
export function hasBadGearTerm(message: Entity): boolean {
  const search = (value: unknown): boolean => {
    if (typeof value !== "object" || value === null) return false;
    if (isBadTerm(value)) return true;
    return Object.values(value).some(search);
  };
  return search(message);
}

const isTerm = (value: object): value is Term =>
  "$typeName" in value && value.$typeName === "sf2e.v1.Term";

function isBadTerm(value: object): boolean {
  if (!isTerm(value)) return false;
  const { kind, selector } = value;
  return (
    kind === TermKind.PROFICIENCY_AT_LEAST &&
    selector !== undefined &&
    isGear(selector) &&
    termMatch(selector) === undefined
  );
}

/**
 * The rank with an item of the ruleset by its printed statistics, at its best profile: for a weapon, its base
 * statistics or a mode, each as its own Strike. With `only`, the best of the profiles that match selects.
 */
function itemRank(
  pool: Pool,
  target: GearTraining["target"],
  pick: Picked,
  only?: {
    readonly match: WeaponMatch | ArmorMatch;
    readonly ctx: MatchContext;
  },
): Given | undefined {
  const view = pickedView(pool.state, pick);
  if (view === undefined) return undefined;
  if (target === "weapon")
    return best(
      strikeViews(view)
        .filter(
          (a) =>
            only === undefined ||
            (isWeaponMatch(only.match) &&
              weaponMatches(only.match, a, only.ctx)),
        )
        .map((a) => attackRank(pool, a)),
    );
  if (
    view.body.armor === undefined ||
    (only !== undefined &&
      (isWeaponMatch(only.match) || !armorMatches(only.match, view)))
  )
    return undefined;
  return wornRank(pool, view);
}

const printedView = (entity: Entity, body: ItemBody): ItemView => ({
  itemId: entity.id,
  ...(body.baseItemId === "" ? {} : { baseItemId: body.baseItemId }),
  body,
  traits: entity.traits,
  level: body.level,
  installedIds: [],
});

const isWeaponMatch = (m: WeaponMatch | ArmorMatch): m is WeaponMatch =>
  m.$typeName === "sf2e.v1.WeaponMatch";

function context(state: State, owner: Owner | undefined): MatchContext {
  return {
    characterLevel: state.level,
    ...(owner === undefined
      ? {}
      : {
          picks: (choiceId: string) =>
            state.choicePicks.get(ownerChoiceKey(owner, choiceId)) ?? [],
        }),
  };
}
