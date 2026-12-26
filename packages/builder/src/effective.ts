// Each item's statistics after every effect that changes it (BUILD-036).
import {
  clone,
  create,
  type DescMessage,
  equals,
  isFieldSet,
  type MessageShape,
} from "@bufbuild/protobuf";
import {
  ArmorCategory,
  type Bulk,
  BulkKind,
  BulkSchema,
  type Trait,
  WeaponCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  Activation,
  ArmorChangeSchema,
  type Effect,
  type ExtraDamage,
  ExtraDamageSchema,
  type ModifyItem,
  ModifyItemSchema,
  ShieldChangeSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import {
  type ItemBody,
  ItemBodySchema,
  type WeaponDamage,
  WeaponDamageSchema,
  type WeaponMode,
  WeaponModeSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/item_pb.js";
import {
  AreaShape,
  type AreaStats,
  AreaStatsSchema,
  ItemMatchSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import type { Expr } from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import type { Predicate } from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import { evalExpr, readsUnverified } from "./expr.ts";
import { compareStrings } from "./keys.ts";
import {
  configTraits,
  type EvalContext,
  type HandsRead,
  type Loadout,
  loadoutBefore,
  optionTraits,
  viewOf,
} from "./loadout.ts";
import {
  type AttackView,
  attackViews,
  itemMatches,
  type ItemView,
  type MatchContext,
  strikeRange,
  weaponMatches,
} from "./match.ts";
import { type Address, ownerOf } from "./owned.ts";
import type { ModifierSource } from "./pipeline.ts";
import { isActive, isWhile, type PlacedItem } from "./place.ts";
import { traitName as traitKey } from "./pools.ts";
import { evaluate, picksAt, type Truth } from "./predicate.ts";
import {
  capMessage,
  conditionProblem,
  expressionProblems,
  predicateError,
} from "./problems.ts";
import { dataProblem, show } from "./slots.ts";
import { instanceKey, instanceOrder, type Owner, type State } from "./state.ts";
import type { BuildProblem } from "./types.ts";

/** An area attack an effect adds beside a Strike, with the name of what gives it. */
export interface AddedArea {
  readonly area: AreaStats;
  readonly from: string;
  /** The entity whose effect it is. */
  readonly source: string;
  readonly effectId: string;
  /** What adds it, or the Strike it stands beside, is unverified (BUILD-026). */
  readonly unverified: boolean;
}

/** A condition of an effect that an attack decides, with what the effect's other parts read besides the attack. */
export interface EffectCondition {
  readonly effectId: string;
  readonly when: Predicate;
  readonly owner: Owner;
  readonly order: number;
  readonly hands: HandsRead;
}

/** What an effect that applies only in play would change. */
export interface ModeNote {
  /** Unset when it would change nothing but extra damage. */
  readonly text?: string;
  /** The effect's `when`, if the effect reaches the mode: an attack it can't be computed for doesn't have the note. */
  readonly condition?: EffectCondition;
}

/** A part of an effect that can't be computed for an attack. */
export interface Fault {
  readonly part: "when" | "value";
  readonly effectId: string;
  readonly problem: BuildProblem;
}

export interface EffectiveMode {
  /** The mode it comes from; unset for the weapon's base statistics. */
  readonly id?: string;
  readonly kind: "melee" | "ranged" | "thrown";
  /** The weapon's own area attack in this mode. It makes no Strike unless `allowsAreaStrike`. */
  readonly area?: AreaStats;
  /** The area attacks that effects add. */
  readonly areas: readonly AddedArea[];
  /** Whether the mode's `when` holds: true or situational, since a mode whose `when` is false is left out. */
  readonly truth: Truth;
  /** The mode's label, empty for the base statistics. */
  readonly label: string;
  readonly extraDamage: readonly EffectDamage[];
  readonly ignoresKickback: boolean;
  readonly allowsAreaStrike: boolean;
  readonly fullRangeAutoFire: boolean;
  /** An attack in the mode can be made only while the item's `strikeWhen` and all of these hold. */
  readonly strikeWhen: readonly EffectCondition[];
  readonly notes: readonly ModeNote[];
  /** Of the effects that would change the mode, but whose `when` can't be computed for an attack in it. */
  readonly faults: readonly Fault[];
  readonly damage?: WeaponDamage;
  /** The die in two hands, after the steps that change the weapon's own die. */
  readonly twoHandDie?: number;
  readonly groupId: string;
  /** The range increment in feet; unset on a melee Strike and on an area attack without one. */
  readonly range?: number;
  readonly traits: readonly Trait[];
  /** The item, or what changed this mode, is unverified (BUILD-026). Added areas and extra damage say it themselves. */
  readonly unverified: boolean;
}

/** Damage an effect adds to a Strike. */
export type EffectDamage = ExtraDamage & {
  /** The entity whose effect it is. */
  readonly source: string;
  /** With `source`, the instance whose choices `value` reads. */
  readonly via?: string;
  readonly effectId: string;
  readonly truth: Truth;
  /** What adds it, or a number of hands that `value` reads, is unverified (BUILD-026). */
  readonly unverified: boolean;
};

export interface EffectiveItem {
  readonly placed: PlacedItem;
  /** The changed statistics, whose modes are the ones the item has now, each with all of its own values. */
  readonly body: ItemBody;
  readonly traits: readonly Trait[];
  /** The weapon's Strikes and area attacks: at least one for a weapon. */
  readonly modes: readonly EffectiveMode[];
  /** The item's own condition, for an attack in any of its modes. Those that effects give are on the modes. */
  readonly strikeWhen: readonly Predicate[];
  /** What could change the item in play. */
  readonly notes: readonly string[];
  readonly view: ItemView;
  /** The item is unverified, or a statistic or trait differs from its verified one (BUILD-026). */
  readonly unverified: boolean;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };

/** A Strike as changed so far. */
interface Strike {
  /** Unset: the weapon's base statistics. */
  readonly mode?: WeaponMode;
  readonly truth: Truth;
  /** On a thrown Strike, the melee one of the same mode: it is there only while that one has the thrown trait. */
  readonly melee?: Strike;
  /** What a match judges; it has the group, the damage type and the traits. */
  readonly view: Mutable<AttackView>;
  damage?: WeaponDamage;
  readonly area?: AreaStats;
  readonly range?: number;
  rangeBonus: number;
  dieUp: boolean;
  readonly areas: AddedArea[];
  readonly extraDamage: EffectDamage[];
  ignoresKickback: boolean;
  allowsAreaStrike: boolean;
  fullRangeAutoFire: boolean;
  readonly strikeWhen: EffectCondition[];
  readonly faults: Fault[];
}

/** An item as changed so far. */
interface Work {
  readonly placed: PlacedItem;
  readonly body: ItemBody;
  /** What a match judges: the changed statistics with the printed Bulk (RULING-047). */
  readonly view: Mutable<ItemView>;
  /** The base statistics, unset for an item that is no weapon, then every mode that can be there. */
  readonly base?: Strike;
  readonly strikes: readonly Strike[];
  readonly modes: readonly WeaponMode[];
  /** The changes that apply only in play. */
  readonly pending: Reached[];
  readonly host?: ItemView;
}

/** An item after its changes, before what is unverified is worked out. */
type Finished = Omit<EffectiveItem, "unverified" | "modes"> & {
  readonly modes: readonly Omit<EffectiveMode, "unverified">[];
};

/** A `ModifyItem` that applies, or could apply in play. */
interface Change {
  readonly effect: Effect;
  readonly modify: ModifyItem;
  /** Its label, else the entity that has it, as the notes and added areas name it. */
  readonly name: string;
  readonly owner: Owner;
  readonly order: number;
  readonly truth: true | "situational";
  readonly addTraits: readonly Trait[];
  readonly extraDamage: readonly EffectDamage[];
  /** The loadout that its expressions read. */
  readonly loadout: Loadout;
  /** What has the effect is unverified (BUILD-026). */
  readonly unverified: boolean;
  /** It can change numbers that don't say so themselves. Extra damage does say it, and no other number rests on it. */
  readonly doubtsSheet: boolean;
  /** The address of the item the effect's own item is in. */
  readonly host?: Address;
}

/** A change with the Strikes of one item that it reaches. */
interface Reached {
  readonly change: Change;
  readonly strikes: readonly Strike[];
}

const THROWN = "thrown";

/**
 * The statistics of every item after the changes that `modifiers` and the items' own effects make, by address.
 *
 * Of `modifiers`, those that belong to an owned item are left out, since that item's effects are read here.
 * `isUnverified` says which items are. A change that applies only in play marks nothing but the damage it adds.
 * `sure` has the items as they are without unverified changes of grade, when there are such changes. `verified` is the
 * items after the verified changes alone, unset when the unverified ones change nothing but extra damage.
 */
export function effectiveItems(
  items: readonly PlacedItem[],
  modifiers: readonly ModifierSource[],
  state: State,
  loadout: Loadout,
  isUnverified: (address: Address) => boolean = () => false,
  sure?: Settled,
): {
  items: ReadonlyMap<Address, EffectiveItem>;
  verified?: ReadonlyMap<Address, EffectiveItem>;
  problems: readonly BuildProblem[];
} {
  const problems = new Map<string, BuildProblem>();
  const run = (
    from: Settled,
    changes: readonly Change[],
  ): ReadonlyMap<Address, Finished> =>
    changed(from.items, changes, from.state, from.loadout);
  const given = { items, state, loadout, isUnverified };
  const changes = changesIn(given, modifiers, problems);
  const now = run(given, changes);
  const verified =
    sure !== undefined || changes.some((c) => c.doubtsSheet)
      ? run(
          sure ?? given,
          (sure === undefined
            ? changes
            : changesIn(sure, modifiers, new Map())
          ).filter((c) => !c.unverified),
        )
      : undefined;
  return {
    items: new Map(
      [...now].map(([address, item]) => [
        address,
        compared(item, verified?.get(address), isUnverified(address)),
      ]),
    ),
    ...(verified && {
      verified: new Map(
        [...verified].map(([address, item]) => [
          address,
          compared(item, item, (sure ?? given).isUnverified(address)),
        ]),
      ),
    }),
    problems: [...problems.values()],
  };
}

/** The owned items in their places, with the state that has their picks. */
export interface Settled {
  readonly items: readonly PlacedItem[];
  readonly state: State;
  readonly loadout: Loadout;
  /** Whether the item at an address stands unverified. */
  readonly isUnverified: (address: Address) => boolean;
}

/** By the change, the attacks it can't be computed for, as places in `Work.strikes`, with what fails. */
type Failing = Map<Change, Map<number, readonly Fault[]>>;

/** Every item after `changes`. */
function changed(
  items: readonly PlacedItem[],
  changes: readonly Change[],
  state: State,
  loadout: Loadout,
): ReadonlyMap<Address, Finished> {
  const ctx: EvalContext = { loadout };
  const { entries } = loadout;
  const reach = hostReach(entries, state);
  const matches = changes.map((change) => ({
    change,
    match: matcher(change, state, reach),
  }));
  const after = (item: PlacedItem, failing: Failing): Finished[] =>
    startWork(item, state, ctx, entries).flatMap((work) => {
      const applied: Reached[] = [];
      // What is on a companion keeps its own statistics.
      for (const { change, match } of work.placed.notComputed ? [] : matches) {
        const found = match(work);
        if (found === undefined) continue;
        const failed = failing.get(change);
        const faultsOf = (strike: Strike): readonly Fault[] | undefined =>
          failed?.get(work.strikes.indexOf(strike));
        const kept =
          failed === undefined ? found : found.filter((s) => !faultsOf(s));
        if (change.truth === true) {
          apply(change, work, kept, new Set(found));
          applied.push({ change, strikes: kept });
        } else work.pending.push({ change, strikes: found });
        for (const strike of kept)
          strike.extraDamage.push(...change.extraDamage);
        if (failed !== undefined)
          for (const strike of found)
            strike.faults.push(...(faultsOf(strike) ?? []));
      }
      const finished = finish(work, state, entries);
      return addFailing(failing, work, finished, applied, state)
        ? after(item, failing)
        : [finished];
    });
  return new Map(
    items
      .flatMap((item) => after(item, new Map()))
      .map((item) => [item.placed.address, item]),
  );
}

/**
 * Adds to `failing` the first change of each attack whose `when` can't be computed for it, and says whether there is
 * one. What fails for the attack as changed may not fail once an earlier change is left out, so it is one at a time.
 *
 * Modelling choice: a change that makes its own condition fail is left out too, since nothing says it applies.
 */
function addFailing(
  failing: Failing,
  work: Work,
  item: Finished,
  applied: readonly Reached[],
  state: State,
): boolean {
  const judged = applied.filter(({ change }) => change.effect.when);
  if (judged.length === 0) return false;
  let added = false;
  for (const [i, strike] of listedOf(work).entries()) {
    const mode = item.modes[i];
    if (mode === undefined) continue;
    const attack = attackViewOf(item, mode);
    for (const { change, strikes } of judged) {
      if (!strikes.includes(strike)) continue;
      const faults = faultsWith(change, state, {
        loadout: change.loadout,
        ...(attack === undefined ? {} : { attack }),
        weaponDice: mode.damage?.dice ?? 0,
      });
      if (faults.length === 0) continue;
      const known = failing.get(change) ?? new Map<number, readonly Fault[]>();
      failing.set(change, known.set(work.strikes.indexOf(strike), faults));
      added = true;
      break;
    }
  }
  return added;
}

/** What of the change can't be computed for the attack in `ctx`; nothing when its `when` can. */
function faultsWith(
  { effect, owner, order, extraDamage }: Change,
  state: State,
  ctx: EvalContext,
): readonly Fault[] {
  const error = predicateError(effect.when, state, owner, order, ctx);
  if (error === undefined) return [];
  const { entityId } = owner;
  const { id: effectId } = effect;
  const value = extraDamage
    .map((extra) => valueError(extra.value, state, owner, order, ctx))
    .find((e) => e !== undefined);
  return [
    {
      part: "when",
      effectId,
      problem: conditionProblem(entityId, effectId, error),
    },
    ...(value === undefined
      ? []
      : [
          {
            part: "value" as const,
            effectId,
            problem: valueProblem(entityId, effectId, value),
          },
        ]),
  ];
}

/** What a match judges of an attack with the item in that mode; undefined when the item is no weapon. */
export function attackViewOf(
  { view, body: { weapon, hands } }: Pick<EffectiveItem, "view" | "body">,
  mode: Pick<EffectiveMode, "kind" | "groupId" | "damage" | "traits">,
): AttackView | undefined {
  if (weapon === undefined) return undefined;
  return {
    item: view,
    category: weapon.category,
    groupId: mode.groupId,
    damageTypeId: mode.damage?.damageTypeId ?? "",
    traits: mode.traits,
    // Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
    range: mode.kind === "melee" ? "melee" : "ranged",
    hands,
  };
}

// ---- What is unverified ------------------------------------------------------------------------------------------

/** `now` with what differs from `verified`, the same item without what is unverified, marked. */
function compared(
  now: Finished,
  verified: Finished | undefined,
  itself: boolean,
): EffectiveItem {
  const before = itself || verified === undefined ? now : verified;
  const modeBefore = (mode: Finished["modes"][number]) =>
    before === now
      ? mode
      : before.modes.find((m) => m.id === mode.id && m.kind === mode.kind);
  const modes = now.modes.map((mode) => {
    const sure = itself ? undefined : modeBefore(mode);
    const unverified = !sameMode(mode, sure);
    return {
      ...mode,
      areas: mode.areas.map((a) => ({
        ...a,
        unverified: a.unverified || unverified,
      })),
      unverified,
    };
  });
  return {
    ...now,
    modes,
    unverified:
      itself ||
      modes.some((m) => m.unverified) ||
      (before !== now &&
        !(
          equals(ItemBodySchema, now.body, before.body) &&
          sameTraits(now.traits, before.traits)
        )),
  };
}

const sameTraits = (a: readonly Trait[], b: readonly Trait[]): boolean =>
  a.length === b.length &&
  a.every(({ name, value }) =>
    b.some((t) => t.name === name && t.value === value),
  );

/** Whether two modes are worth the same in an attack. Their conditions say when there is one, not what it is worth. */
const sameMode = (
  a: Finished["modes"][number],
  b: Finished["modes"][number] | undefined,
): boolean =>
  b !== undefined &&
  a.groupId === b.groupId &&
  a.range === b.range &&
  a.twoHandDie === b.twoHandDie &&
  a.ignoresKickback === b.ignoresKickback &&
  a.allowsAreaStrike === b.allowsAreaStrike &&
  a.fullRangeAutoFire === b.fullRangeAutoFire &&
  sameTraits(a.traits, b.traits) &&
  same(WeaponDamageSchema, a.damage, b.damage) &&
  same(AreaStatsSchema, a.area, b.area);

const same = <D extends DescMessage>(
  schema: D,
  a: MessageShape<D> | undefined,
  b: MessageShape<D> | undefined,
): boolean =>
  a === b || (a !== undefined && b !== undefined && equals(schema, a, b));

// ---- Where an item starts ----------------------------------------------------------------------------------------

/** The item as its data prints it, with the traits its place gives it; nothing for one without statistics. */
function startWork(
  item: PlacedItem,
  state: State,
  ctx: EvalContext,
  entries: Loadout["entries"],
): Work[] {
  if (item.body === undefined) return [];
  const body = clone(ItemBodySchema, item.body);
  const placeTraits = item.hostSlot?.occupantTraits ?? [];
  const traits = withTraits(item.traits, placeTraits);
  const view: Mutable<ItemView> = {
    ...(entries.get(item.address)?.view ?? viewOf(item, [])),
    body: Object.assign(clone(ItemBodySchema, body), {
      armor: body.armor,
      bulk: body.bulk,
    }),
    traits,
  };
  const owner = ownerOf(item, state);
  const order = instanceOrder(state, owner);
  const { weapon } = body;
  const modes = (weapon?.modes ?? []).map((mode) => ({
    mode,
    truth:
      mode.when === undefined || evaluate(mode.when, state, order, owner, ctx),
  }));
  const strikes: Strike[] = [];
  const add = (truth: Truth, mode?: WeaponMode): Strike | undefined => {
    if (weapon === undefined) return undefined;
    const damage = mode?.damage ?? weapon.damage;
    const range = strikeRange(weapon, mode);
    const feet =
      mode !== undefined && isFieldSet(mode, WeaponModeSchema.field.range)
        ? mode.range
        : weapon.range;
    const area = mode?.area ?? weapon.area;
    const start = (melee?: Strike): Strike => ({
      ...(mode === undefined ? {} : { mode }),
      truth,
      ...(melee === undefined ? {} : { melee }),
      view: {
        item: view,
        category: weapon.category,
        groupId: mode?.groupId || weapon.groupId,
        damageTypeId: damage?.damageTypeId ?? "",
        traits:
          mode === undefined || mode.traits.length === 0
            ? traits
            : withTraits(mode.traits, placeTraits),
        range: melee === undefined ? range : "ranged",
        hands: body.hands,
      },
      ...(damage === undefined
        ? {}
        : { damage: clone(WeaponDamageSchema, damage) }),
      ...(area === undefined || melee !== undefined ? {} : { area }),
      ...(feet > 0 ? { range: feet } : {}),
      rangeBonus: 0,
      dieUp: false,
      areas: [],
      extraDamage: [],
      ignoresKickback: false,
      allowsAreaStrike: false,
      fullRangeAutoFire: false,
      strikeWhen: [],
      faults: [],
    });
    const strike = start();
    strikes.push(strike);
    if (range === "melee") strikes.push(start(strike));
    return strike;
  };
  const base = add(true);
  const there = modes.filter(({ truth }) => truth !== false);
  for (const { truth, mode } of there) add(truth, mode);
  const host =
    item.host === undefined ? undefined : entries.get(item.host)?.view;
  return [
    {
      placed: item,
      body,
      view,
      ...(base === undefined ? {} : { base }),
      strikes,
      modes: there.map(({ mode }) => mode),
      pending: [],
      ...(host === undefined ? {} : { host }),
    },
  ];
}

/** `traits` with those of `added` it lacks: a trait that is already there keeps its value. */
function withTraits(
  traits: readonly Trait[],
  added: readonly Trait[],
): readonly Trait[] {
  const out = [...traits];
  for (const trait of added) {
    if (!out.some((t) => t.name === trait.name)) out.push(trait);
  }
  return out;
}

// ---- Which changes apply -----------------------------------------------------------------------------------------

/**
 * The changes in application order: those of granted entities, then those of owned items by address.
 *
 * Modelling choice: the books give no order for effects that set the same statistic, so what the character always has
 * comes before their gear, and gear follows its address, which no unrelated item changes.
 *
 * A change that the grant graph applies reads the hands from before its own instance, as a modifier does; one that an
 * item's state decides reads the total. One whose condition or value can't be computed is left out whole. `problems`
 * takes those of the values; `activate.ts` reports the conditions.
 */
function changesIn(
  { items, state, loadout, isUnverified }: Settled,
  modifiers: readonly ModifierSource[],
  problems: Map<string, BuildProblem>,
): Change[] {
  const changes: Change[] = [];
  const before = new Map<number, Loadout>();
  const loadoutAt = (order: number): Loadout => {
    const known = before.get(order);
    if (known !== undefined) return known;
    const found = loadoutBefore(loadout, state, order);
    before.set(order, found);
    return found;
  };
  const add = (
    effect: Effect,
    effects: readonly Effect[],
    name: string,
    owner: Owner,
    order: number,
    loadout: Loadout,
    judged: Truth,
    unverified: boolean,
    host?: Address,
  ): void => {
    if (effect.kind.case !== "modifyItem" || judged === false) return;
    const entity = { id: owner.entityId, effects: [effect] };
    if (
      expressionProblems(state, [{ entity, owner }], [], { loadout }).length > 0
    )
      return;
    const truth =
      effect.activation === Activation.TOGGLED ? "situational" : judged;
    const modify = effect.kind.value;
    const given = { state, owner, order, loadout, truth, unverified, problems };
    const extra = extraDamageOf(modify, effect.id, given);
    if (extra === undefined) return;
    const { items, extraDamage } = modify;
    const onlyDamage = create(ModifyItemSchema, {
      extraDamage,
      ...(items === undefined ? {} : { items }),
    });
    changes.push({
      effect,
      modify,
      name: effect.label || name,
      owner,
      order,
      truth,
      loadout,
      extraDamage: extra,
      addTraits: [
        ...modify.addTraits,
        ...optionTraits(modify.traitsChoice, owner, effects, state),
      ],
      unverified,
      doubtsSheet: unverified && !equals(ModifyItemSchema, modify, onlyDamage),
      ...(host === undefined ? {} : { host }),
    });
  };
  const ofItems = new Set(
    items.map((item) => instanceKey(ownerOf(item, state))),
  );
  const granted = modifiers
    .filter(
      ({ effect, source, item, via }) =>
        effect.kind.case === "modifyItem" &&
        item === undefined &&
        !ofItems.has(instanceKey(ownerAt(source, via))),
    )
    .toSorted((a, b) => (a.order ?? 0) - (b.order ?? 0));
  for (const { effect, source, via, truth, ...rest } of granted) {
    const owner = ownerAt(source, via);
    const order = rest.order ?? instanceOrder(state, owner);
    const when = rest.when ?? effect.when;
    const seen = loadoutAt(order);
    const entity = state.entities.get(source);
    add(
      effect,
      entity?.effects ?? [],
      entity?.name || source,
      owner,
      order,
      seen,
      // The graph judged it before there was a loadout.
      when === undefined
        ? truth
        : evaluate(when, state, order, owner, { loadout: seen }),
      rest.unverified,
    );
  }
  const byAddress = items.toSorted((a, b) =>
    compareStrings(a.address, b.address),
  );
  for (const item of byAddress) {
    if (!item.placed || item.entity === undefined) continue;
    const owner = ownerOf(item, state);
    const order = instanceOrder(state, owner);
    for (const effect of item.effects) {
      if (
        effect.kind.case !== "modifyItem" ||
        !isActive(effect.activation, item)
      )
        continue;
      const seen =
        item.viaGraph && !isWhile(effect) ? loadoutAt(order) : loadout;
      add(
        effect,
        item.effects,
        item.entity.name || item.entity.id,
        owner,
        order,
        seen,
        effect.when === undefined ||
          evaluate(effect.when, state, order, owner, { loadout: seen }),
        isUnverified(item.address),
        item.host,
      );
    }
  }
  return changes;
}

const ownerAt = (entityId: string, via: string | undefined): Owner => ({
  entityId,
  ...(via === undefined ? {} : { via }),
});

/** The damage that an effect adds, undefined with a problem when a value of it cannot be computed. */
function extraDamageOf(
  { extraDamage }: ModifyItem,
  effectId: string,
  given: Pick<
    Change,
    "owner" | "order" | "loadout" | "truth" | "unverified"
  > & {
    readonly state: State;
    readonly problems: Map<string, BuildProblem>;
  },
): readonly EffectDamage[] | undefined {
  const { state, owner, order, loadout, truth, unverified, problems } = given;
  const out: EffectDamage[] = [];
  for (const extra of extraDamage) {
    const { value } = extra;
    const error = valueError(value, state, owner, order, { loadout });
    if (error !== undefined) {
      problems.set(
        JSON.stringify([owner.entityId, effectId]),
        valueProblem(owner.entityId, effectId, error),
      );
      return undefined;
    }
    out.push(
      Object.assign(clone(ExtraDamageSchema, extra), {
        source: owner.entityId,
        ...(owner.via === undefined ? {} : { via: owner.via }),
        effectId,
        truth,
        unverified:
          unverified ||
          (value !== undefined &&
            readsUnverified(value, state, owner, order, loadout)),
      }),
    );
  }
  return out;
}

/** Why `value` cannot be computed, undefined when it can. */
export function valueError(
  value: Expr | undefined,
  state: State,
  owner: Owner,
  order: number,
  ctx: EvalContext,
): string | undefined {
  if (value === undefined) return undefined;
  const r = evalExpr(value, state, owner, undefined, order, ctx);
  return "error" in r ? r.error : undefined;
}

export const valueProblem = (
  entityId: string,
  effectId: string,
  error: string,
): BuildProblem =>
  dataProblem(
    entityId,
    `Effect ${show(effectId)} of ${show(entityId)} cannot be computed: ${show(error)}.`,
  );

// ---- What a change reaches ---------------------------------------------------------------------------------------

/** By the address of a host, the items the upgrades in it affect besides it. */
export type HostReach = (host: Address) => ReadonlySet<Address>;

/** Reads `upgradesApplyTo` of a host once, on the printed statistics its upgrades were installed by. */
export function hostReach(
  entries: Loadout["entries"],
  state: State,
): HostReach {
  const cache = new Map<Address, ReadonlySet<Address>>();
  return (host) => {
    const known = cache.get(host);
    if (known !== undefined) return known;
    const entry = entries.get(host);
    const matches = entry?.view.body.upgradesApplyTo ?? [];
    const found = new Set<Address>();
    if (entry !== undefined && matches.length > 0) {
      const owner = ownerOf(entry.item, state);
      const context: MatchContext = {
        characterLevel: state.level,
        picks: (id) => picksAt(state, owner, id),
      };
      for (const [address, { view }] of entries)
        if (
          attackViews(view).some((a) =>
            (a.category === WeaponCategory.UNARMED ? asMelee(a) : [a]).some(
              (seen) => matches.some((m) => weaponMatches(m, seen, context)),
            ),
          )
        )
          found.add(address);
    }
    cache.set(host, found);
    return found;
  };
}

const BRAWLING = "weapon-group.brawling";

/**
 * An unarmed attack as a match of an upgrade that affects it sees it: without a category, or as an unarmed one.
 *
 * Rules: Starfinder Player Core › Equipment › Magic Items › Specific Magic Items › Hardlight Handwraps
 * Modelling choice: its category is left open, so a match that names none takes it, and one that does may name
 * unarmed attacks.
 */
export const asMelee = (attack: AttackView): readonly AttackView[] =>
  [WeaponCategory.UNSPECIFIED, WeaponCategory.UNARMED].map((category) => ({
    ...attack,
    category,
    groupId: BRAWLING,
    range: "melee",
  }));

const asLight = (view: ItemView): ItemView => ({
  ...view,
  body: withBulk(view.body, create(BulkSchema, { kind: BulkKind.LIGHT })),
});

const withBulk = (body: ItemBody, bulk: Bulk | undefined): ItemBody =>
  Object.assign(clone(ItemBodySchema, body), { bulk });

/**
 * Gives, for each item, the Strikes the change reaches: none when it is no weapon and reached as a whole, undefined
 * when it isn't reached. The traits and the weapon of a match are judged for each Strike, the rest for the item.
 *
 * Modelling choice: a thrown Strike is ranged, so a change for ranged weapons reaches it alone (RULING-030).
 */
function matcher(
  { modify, owner, host }: Change,
  state: State,
  reach: HostReach,
): (work: Work) => readonly Strike[] | undefined {
  const { items } = modify;
  if (items === undefined) return () => undefined;
  const { weapon } = items;
  const whole = clone(ItemMatchSchema, items);
  whole.weapon = [];
  whole.traits = [];
  const traits =
    items.traits.length === 0
      ? undefined
      : create(ItemMatchSchema, {
          traits: items.traits,
          traitsMatch: items.traitsMatch,
        });
  const asksHost = items.host || weapon.some((w) => w.host);
  const picks: MatchContext["picks"] = (id) => picksAt(state, owner, id);
  const ids = new Set(items.itemIds);
  return (work) => {
    const { itemId, baseItemId } = work.view;
    // Most changes name an item, so the rest of the match is judged only for an item they name.
    if (
      ids.size > 0 &&
      !ids.has(itemId) &&
      (baseItemId === undefined || !ids.has(baseItemId))
    )
      return undefined;
    const { address } = work.placed;
    const other =
      asksHost && host !== undefined && address !== host
        ? reach(host).has(address)
        : false;
    const context: MatchContext = {
      characterLevel: state.level,
      picks,
      self: other || (host !== undefined && address === host),
      ...(work.host === undefined ? {} : { host: work.host }),
    };
    const unarmed =
      other && work.base?.view.category === WeaponCategory.UNARMED;
    const light = unarmed ? asLight(work.view) : work.view;
    if (!itemMatches(whole, items.host ? light : work.view, context))
      return undefined;
    const hasTraits = (view: ItemView): boolean =>
      traits === undefined || itemMatches(traits, view, context);
    if (work.base === undefined)
      return weapon.length === 0 && hasTraits(work.view) ? [] : undefined;
    const reached = new Set<Strike>();
    for (const strike of work.strikes) {
      // A thrown Strike that isn't there yet takes what changes its melee one too, so it is right once it is.
      if (!isThere(strike) && !hasMelee(reached, strike)) continue;
      if (
        hasTraits({ ...work.view, traits: strike.view.traits }) &&
        (weapon.length === 0 ||
          weapon.some((w) =>
            (unarmed && (items.host || w.host)
              ? asMelee(strike.view)
              : [strike.view]
            ).some((a) => weaponMatches(w, a, context)),
          ))
      )
        reached.add(strike);
    }
    return reached.size === 0 ? undefined : [...reached];
  };
}

const hasTrait = ({ view }: Strike, name: string): boolean =>
  view.traits.some((t) => t.name === name);

/**
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 */
const isThere = ({ melee }: Strike): boolean =>
  melee === undefined || hasTrait(melee, THROWN);

/**
 * Whether the thrown Strike of a mode can be made: with an area attack, the mode has Strikes only by an effect.
 *
 * Modelling choice: the area attack is listed once, on the mode's other entry.
 */
const isStrike = ({ melee, allowsAreaStrike }: Strike): boolean =>
  melee?.area === undefined || allowsAreaStrike;

const hasMelee = (reached: ReadonlySet<Strike>, { melee }: Strike): boolean =>
  melee !== undefined && reached.has(melee);

// ---- What a change does ------------------------------------------------------------------------------------------

/**
 * Applies the change to the item and to `strikes`, those of `reached` it can be computed for, except for its extra
 * damage.
 *
 * Modelling choice: of several effects that set a statistic, the last in application order counts (RULING-014).
 */
function apply(
  change: Change,
  work: Work,
  strikes: readonly Strike[],
  reached: ReadonlySet<Strike>,
): void {
  const { modify } = change;
  const { body, view } = work;
  if (modify.bulk !== undefined) body.bulk = modify.bulk;
  changeArmor(modify, body);
  if (
    body.shield !== undefined &&
    modify.shield !== undefined &&
    isFieldSet(modify.shield, ShieldChangeSchema.field.coverAcBonus)
  )
    body.shield.coverAcBonus = modify.shield.coverAcBonus;
  for (const strike of strikes) changeStrike(change, strike, reached);
  if (work.base === undefined) view.traits = changedTraits(change, view.traits);
  else view.traits = work.base.view.traits;
}

/**
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Class
 */
function changeArmor({ armor: change }: ModifyItem, body: ItemBody): void {
  const { armor } = body;
  if (armor === undefined || change === undefined) return;
  const { field } = ArmorChangeSchema;
  armor.acBonus += change.acBonusIncrease;
  if (isFieldSet(change, field.category)) armor.category = change.category;
  if (isFieldSet(change, field.dexCap)) armor.dexCap = change.dexCap;
  if (isFieldSet(change, field.checkPenalty))
    armor.checkPenalty = change.checkPenalty;
  if (isFieldSet(change, field.speedPenalty))
    armor.speedPenalty = change.speedPenalty;
  if (isFieldSet(change, field.strengthRequirement))
    armor.strengthRequirement = change.strengthRequirement;
}

function changedTraits(
  { modify, addTraits }: Change,
  traits: readonly Trait[],
): readonly Trait[] {
  if (modify.removeTraits.length === 0 && addTraits.length === 0) return traits;
  return withTraits(
    traits.filter(
      (t) =>
        !modify.removeTraits.some(
          (r) => r.name === t.name && (r.value === "" || r.value === t.value),
        ),
    ),
    addTraits,
  );
}

function changeStrike(
  change: Change,
  strike: Strike,
  reached: ReadonlySet<Strike>,
): void {
  const { modify, name, owner } = change;
  const { damage, view } = strike;
  view.traits = changedTraits(change, view.traits);
  if (modify.groupId !== "") view.groupId = modify.groupId;
  if (damage !== undefined) {
    if (modify.damageTypeId !== "") setDamageType(strike, modify.damageTypeId);
    if (modify.die > 0) damage.die = modify.die;
    if (modify.dice > 0) damage.dice = modify.dice;
  }
  strike.dieUp ||= modify.dieSteps > 0;
  strike.rangeBonus += modify.rangeBonus;
  strike.ignoresKickback ||= modify.ignoreKickbackPenalty;
  strike.allowsAreaStrike ||= modify.allowAreaStrike;
  strike.fullRangeAutoFire ||= modify.fullRangeAutoFire;
  if (modify.strikeWhen !== undefined)
    strike.strikeWhen.push(conditionOf(change, modify.strikeWhen));
  // Modelling choice: the area attack stands beside the mode's Strikes, so a mode that is also thrown has it once.
  if (modify.area !== undefined && !hasMelee(reached, strike))
    strike.areas.push({
      area: modify.area,
      from: name,
      source: owner.entityId,
      effectId: change.effect.id,
      unverified: change.unverified,
    });
}

const conditionOf = (
  { effect, owner, order, loadout }: Change,
  when: Predicate,
): EffectCondition => ({
  effectId: effect.id,
  when,
  owner,
  order,
  hands: {
    hands: loadout.hands,
    handsUnverified: loadout.handsUnverified,
    ...(loadout.judged && { judged: loadout.judged }),
  },
});

function setDamageType({ damage, view }: Strike, id: string): void {
  if (damage === undefined) return;
  damage.damageTypeId = id;
  view.damageTypeId = id;
}

// ---- What a change would do --------------------------------------------------------------------------------------

const signed = (n: number): string => (n < 0 ? String(n) : `+${n}`);

const traitName = ({ name, value }: Trait): string =>
  show(value === "" ? name : `${name} ${value}`);

function bulkName({ kind, value }: Bulk): string {
  if (kind === BulkKind.LIGHT) return "light";
  return kind === BulkKind.NEGLIGIBLE ? "negligible" : String(value);
}

/**
 * The note of a change that applies only in play, with what it would do to the item and to the Strikes in `listed`;
 * undefined when that is nothing. Its extra damage isn't there, since the Strikes have that as situational.
 */
function noteOf(
  { change, strikes }: Reached,
  { base, body }: Work,
  listed: ReadonlySet<Strike>,
  state: State,
): string | undefined {
  const { modify, addTraits, name } = change;
  const reached = strikes.filter((s) => listed.has(s));
  const parts: string[] = [];
  const add = (has: boolean, part: () => string): void => {
    if (has) parts.push(part());
  };
  const entity = (id: string): string =>
    show(state.entities.get(id)?.name || id);
  // The base statistics have the item's own traits, also when its modes hide them.
  if (
    base === undefined ||
    strikes.some((s) => s === base) ||
    reached.length > 0
  ) {
    for (const trait of modify.removeTraits)
      parts.push(`without ${traitName(trait)}`);
    for (const trait of addTraits) parts.push(`with ${traitName(trait)}`);
  }
  if (reached.some((s) => s.damage !== undefined)) {
    add(modify.dice > 0, () => `${modify.dice} damage dice`);
    add(modify.die > 0, () => `damage die d${modify.die}`);
    add(modify.dieSteps > 0, () => "damage die one step higher");
    add(
      modify.damageTypeId !== "",
      () => `damage type ${entity(modify.damageTypeId)}`,
    );
  }
  if (reached.length > 0)
    add(modify.groupId !== "", () => `weapon group ${entity(modify.groupId)}`);
  if (reached.some((s) => rangeOf(s) !== undefined))
    add(
      modify.rangeBonus !== 0,
      () => `range ${signed(modify.rangeBonus)} feet`,
    );
  if (reached.length > 0) {
    const { area } = modify;
    if (area !== undefined) {
      const shape = (AreaShape[area.shape] ?? "").toLowerCase();
      parts.push(
        `an area attack (${shape}${area.size > 0 ? `, ${area.size} feet` : ""})`,
      );
    }
    add(modify.ignoreKickbackPenalty, () => "no kickback penalty");
    add(modify.allowAreaStrike, () => "Strikes with an area weapon");
    add(modify.fullRangeAutoFire, () => "automatic fire at full range");
    add(modify.strikeWhen !== undefined, () => "a condition for attacks");
  }
  if (body.armor !== undefined && modify.armor !== undefined) {
    const { armor } = modify;
    const { field } = ArmorChangeSchema;
    add(
      isFieldSet(armor, field.category),
      () =>
        `armor category ${(ArmorCategory[armor.category] ?? "").toLowerCase()}`,
    );
    add(
      armor.acBonusIncrease !== 0,
      () => `AC bonus ${signed(armor.acBonusIncrease)}`,
    );
    add(isFieldSet(armor, field.dexCap), () => `Dexterity cap ${armor.dexCap}`);
    add(
      isFieldSet(armor, field.checkPenalty),
      () => `check penalty ${armor.checkPenalty}`,
    );
    add(
      isFieldSet(armor, field.speedPenalty),
      () => `Speed penalty ${armor.speedPenalty} feet`,
    );
    add(
      isFieldSet(armor, field.strengthRequirement),
      () => `Strength ${armor.strengthRequirement}`,
    );
  }
  const { shield, bulk } = modify;
  if (
    body.shield !== undefined &&
    shield !== undefined &&
    isFieldSet(shield, ShieldChangeSchema.field.coverAcBonus)
  )
    parts.push(`bonus from cover ${shield.coverAcBonus}`);
  if (bulk !== undefined) parts.push(`Bulk ${bulkName(bulk)}`);
  if (parts.length === 0) return undefined;
  // A label says when its effect applies; the data of one without doesn't.
  const says =
    change.effect.label === ""
      ? `${show(name)} changes this only in some situations, so it isn't counted`
      : `Only while ${show(name)} applies, so not counted`;
  return capMessage(`${says}: ${parts.join(", ")}.`);
}

// ---- Where an item ends ------------------------------------------------------------------------------------------

/** The Strikes that become the item's modes, in their order. */
const listedOf = ({ strikes, modes }: Work): readonly Strike[] =>
  strikes.filter(
    (s) =>
      isThere(s) && isStrike(s) && (modes.length === 0 || s.mode !== undefined),
  );

/** The item after every change, with the choices of its `weaponConfig`. */
function finish(
  work: Work,
  state: State,
  entries: Loadout["entries"],
): Finished {
  const { placed, body, base, strikes, view } = work;
  const { grantor, weaponConfig } = placed;
  const pickedId = (choiceId: string | undefined): string | undefined =>
    grantor === undefined || choiceId === undefined
      ? undefined
      : picksAt(state, grantor, choiceId).find((p) => typeof p === "string");
  const damageType = pickedId(weaponConfig?.damageTypeChoice);
  const group = pickedId(weaponConfig?.groupChoice);
  const configured = configTraits(placed, state, entries);
  for (const strike of strikes) {
    if (damageType !== undefined) setDamageType(strike, damageType);
    if (group !== undefined) strike.view.groupId = group;
    strike.view.traits = withTraits(strike.view.traits, configured);
    if (strike.dieUp && strike.damage !== undefined)
      strike.damage.die = stepUp(strike.damage.die);
  }
  const traits = base?.view.traits ?? view.traits;
  const { weapon } = body;
  if (weapon !== undefined && base !== undefined) {
    weapon.groupId = base.view.groupId;
    if (base.damage !== undefined) weapon.damage = base.damage;
    if (base.range !== undefined) weapon.range = rangeOf(base) ?? 0;
    weapon.modes = [...work.modes];
    for (const { mode, melee, ...strike } of strikes) {
      if (mode === undefined || melee !== undefined) continue;
      mode.groupId = strike.view.groupId;
      mode.traits = [...strike.view.traits];
      if (strike.damage !== undefined) mode.damage = strike.damage;
      if (strike.range !== undefined) mode.range = rangeOf(strike) ?? 0;
    }
  }
  const modes = listedOf(work);
  const listed = new Set(modes);
  const noted = work.pending.map((pending) => ({
    ...pending,
    text: noteOf(pending, work, listed, state),
  }));
  return {
    placed,
    body,
    traits,
    modes: modes.map((strike) => ({
      ...modeOf(strike),
      notes: noted.map(({ change, strikes: reached, text }) => ({
        ...(text === undefined ? {} : { text }),
        ...(change.effect.when !== undefined &&
          reached.includes(strike) && {
            condition: conditionOf(change, change.effect.when),
          }),
      })),
    })),
    strikeWhen: body.strikeWhen === undefined ? [] : [body.strikeWhen],
    notes: [...new Set(noted.flatMap(({ text }) => text ?? []))],
    view: {
      ...view,
      body:
        body.bulk === view.body.bulk ? body : withBulk(body, view.body.bulk),
      traits,
    },
  };
}

function modeOf(strike: Strike): Omit<Finished["modes"][number], "notes"> {
  const { mode, area, damage, view } = strike;
  const range = rangeOf(strike);
  const twoHandDie = twoHandDieOf(strike);
  return {
    ...(mode === undefined ? {} : { id: mode.id }),
    kind:
      view.range === "ranged" && hasTrait(strike.melee ?? strike, THROWN)
        ? "thrown"
        : view.range,
    ...(area === undefined ? {} : { area }),
    areas: strike.areas,
    truth: strike.truth,
    label: mode?.label ?? "",
    extraDamage: strike.extraDamage,
    ignoresKickback: strike.ignoresKickback,
    allowsAreaStrike: strike.allowsAreaStrike,
    fullRangeAutoFire: strike.fullRangeAutoFire,
    strikeWhen: strike.strikeWhen,
    faults: strike.faults,
    ...(damage === undefined ? {} : { damage }),
    ...(twoHandDie === undefined ? {} : { twoHandDie }),
    groupId: view.groupId,
    ...(range === undefined ? {} : { range }),
    traits: thrownTraits(strike),
  };
}

/**
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 * Rules: Starfinder Player Core › Equipment › Weapons › Damage Dice › Increasing Die Size
 * Modelling choice: the trait changes the weapon's damage die, so a larger die is larger in two hands too. An effect
 * that sets the die says nothing of the trait's.
 */
function twoHandDieOf({ view, dieUp }: Strike): number | undefined {
  const value = view.traits.find((t) => traitKey(t.name) === "two-hand")?.value;
  const die = /^d([1-9]\d*)$/.exec(value ?? "")?.[1];
  if (die === undefined) return undefined;
  return dieUp ? stepUp(Number(die)) : Number(die);
}

/** A thrown Strike has the trait of its melee one, even when only that one was given it. */
const thrownTraits = ({ melee, view }: Strike): readonly Trait[] =>
  melee === undefined
    ? view.traits
    : withTraits(
        view.traits,
        melee.view.traits.filter((t) => t.name === THROWN),
      );

/**
 * The range increment with every bonus, undefined without one.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Statistics › Range
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 */
function rangeOf(
  strike: Pick<Strike, "melee" | "range" | "rangeBonus" | "view">,
): number | undefined {
  const { melee, rangeBonus } = strike;
  const feet =
    melee === undefined
      ? strike.range
      : Number.parseInt(
          thrownTraits(strike as Strike).find((t) => t.name === THROWN)
            ?.value ?? "",
          10,
        );
  return feet === undefined || Number.isNaN(feet)
    ? undefined
    : Math.max(0, feet + rangeBonus);
}

const DICE: readonly number[] = [4, 6, 8, 10, 12];

/**
 * The die one step up, never past d12.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Damage Dice › Increasing Die Size
 * Modelling choice: a die that isn't on the list, such as the 1 of a fixed number, has no step.
 */
function stepUp(die: number): number {
  const at = DICE.indexOf(die);
  return at === -1 ? die : (DICE[at + 1] ?? die);
}
