// One graph run's owned items, and the sheet they make with what the run granted (BUILD-001, BUILD-033).
import { Activation } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { type AccessGrant, isUnverifiedItemPick } from "./access.ts";
import { activate, applyLoadout } from "./activate.ts";
import { attacks } from "./area.ts";
import { armorClass } from "./armor.ts";
import { type HandPart, handsAt } from "./body.ts";
import { carriedBulk } from "./bulk.ts";
import { wealth } from "./credits.ts";
import { type EffectiveItem, effectiveItems } from "./effective.ts";
import type { Gear } from "./gear.ts";
import type { GraphRun } from "./graph.ts";
import { itemChoices, withItemPicks } from "./item-choices.ts";
import { customProblems, summaryOf } from "./items.ts";
import { compareStrings, ownerChoiceKey } from "./keys.ts";
import { hands, limits } from "./limits.ts";
import { type Loadout, loadoutOf } from "./loadout.ts";
import {
  type Address,
  type CollectOptions,
  collectOwned,
  type GearNote,
  type Owned,
  ownerOf,
} from "./owned.ts";
import { computeSheet, isAlwaysOn, type ModifierSource } from "./pipeline.ts";
import {
  type FirstChoices,
  gearProblem,
  isActive,
  placeOwned,
  type PlacedItem,
} from "./place.ts";
import { evaluate, picksAt } from "./predicate.ts";
import { isSkillEntity, show } from "./slots.ts";
import { resolveSpellcasting } from "./spellcasting.ts";
import { instanceKey, type State } from "./state.ts";
import type {
  Attribute,
  AttributeValue,
  Build,
  BuildProblem,
  CharacterFile,
  Granted,
  Sheet,
} from "./types.ts";
import { removedItemBonuses } from "./variants.ts";
import { worship } from "./worship.ts";

/** What `build` works out before the sheet. */
export interface SheetInput {
  readonly file: CharacterFile;
  readonly entities: ReadonlyMap<string, Entity>;
  /** Every attribute after phase A. */
  readonly attributes: Readonly<Record<Attribute, AttributeValue>>;
  /** Whether the active variants leave the numbers as they are. */
  readonly reliable: boolean;
  readonly ancestry: Entity | undefined;
  readonly klass: Entity | undefined;
  /** The entities whose effects phase A read. */
  readonly phaseA: ReadonlySet<string>;
  /** Whether each instance of the run stands unverified. */
  readonly unverified: readonly boolean[];
}

/** The entities that only unverified instances give, and by `instanceKey` and by order the unverified instances. */
function doubtsOf(
  run: GraphRun,
  unverified: readonly boolean[],
): {
  readonly entities: Set<string>;
  readonly owners: Set<string>;
  readonly orders: Set<number>;
} {
  const doubted = run.instances.filter((_, i) => unverified[i]);
  const entities = new Set(doubted.map((i) => i.entity.id));
  if (doubted.length > 0)
    run.instances.forEach((inst, i) => {
      if (!unverified[i] && inst.skipped !== true)
        entities.delete(inst.entity.id);
    });
  return {
    entities,
    owners: new Set(doubted.map((i) => instanceKey(i.owner))),
    orders: new Set(doubted.map((i) => i.order)),
  };
}

/** The items of `run`: collected, chosen and placed. */
export function settleGear(
  run: GraphRun,
  how: {
    readonly file: CharacterFile;
    /** Whether each instance of the run stands unverified. */
    readonly unverified: readonly boolean[];
    /** Leave out what is unverified (BUILD-049). */
    readonly onlyVerified: boolean;
    /** What gives access to uncommon items, for both runs (BUILD-059). */
    readonly access: readonly AccessGrant[];
    /** What the placement takes from the first build's; unset for the order of the items (BUILD-049). */
    readonly first?: FirstChoices;
  },
): SettledItems {
  const sources: ModifierSource[] = [];
  run.instances.forEach((inst, i) => {
    if (inst.skipped === true) return;
    for (const effect of inst.entity.effects) {
      if (
        effect.activation !== Activation.PASSIVE &&
        effect.activation !== Activation.TOGGLED
      )
        continue;
      const truth =
        effect.when === undefined
          ? true
          : evaluate(effect.when, run.state, inst.order, inst.owner);
      sources.push({
        effect,
        source: inst.entity.id,
        truth,
        unverified: how.unverified[i] ?? false,
        order: inst.order,
        ...(effect.when === undefined ? {} : { when: effect.when }),
        ...(inst.owner.via === undefined ? {} : { via: inst.owner.via }),
      });
    }
  });
  return {
    sources,
    ...settleItems(
      how.file,
      run.state,
      sources,
      {
        unverifiedOwners: doubtsOf(run, how.unverified).owners,
        onlyVerified: how.onlyVerified,
        access: how.access,
      },
      how.first,
    ),
  };
}

/** The sheet of `run` with `items`, of which those at `unverified` stand unverified, and the items as the build lists them. */
export function sheetOf(
  run: GraphRun,
  items: SettledItems,
  unverified: ReadonlySet<Address>,
  how: SheetInput,
): {
  readonly sheet: Sheet;
  readonly items: Build["items"];
  readonly problems: readonly BuildProblem[];
} {
  const {
    entities: unverifiedEntities,
    owners: unverifiedOwners,
    orders,
  } = doubtsOf(run, how.unverified);
  const grantedIds = new Set(
    run.instances.flatMap((i) => (i.skipped === true ? [] : [i.entity.id])),
  );
  const { owned, itemState, placed, misgraded } = items;
  const isUnverified = (address: Address): boolean => unverified.has(address);
  /** Each of `given` marked when an unverified instance gives it. */
  const marked = <T extends { readonly order: number }>(
    given: readonly T[],
  ): readonly (T & { readonly unverified?: boolean })[] =>
    orders.size === 0
      ? given
      : given.map((g) =>
          orders.has(g.order) ? { ...g, unverified: true } : g,
        );
  const handParts = [...handsAt(itemState).parts, ...placed.hands].map(
    (p): HandPart => ({
      ...p,
      unverified:
        p.item === undefined ? orders.has(p.order) : unverified.has(p.item),
    }),
  );
  const loadout = loadoutOf(
    placed.items,
    handParts,
    how.file.hands,
    itemState,
    placed.worn,
  );
  const effective = effectiveItems(
    placed.items,
    items.sources,
    itemState,
    loadout,
    isUnverified,
  );
  const worn = withArmorCategory(loadout, effective.items);
  const opened = placed.items.map((item) => itemChoices(item, itemState));

  // What the items give and the sheet.
  const worshipped = worship(run.state);
  // What the graph read of an item applies only where the item is, but what the graph applied stays (BUILD-029).
  const itemOf = new Map(
    placed.items.map((i) => [instanceKey(ownerOf(i, itemState)), i]),
  );
  const stands = ({ effect, source, via }: GearNote): boolean => {
    const item = itemOf.get(
      instanceKey({
        entityId: source,
        ...(via === undefined ? {} : { via }),
      }),
    );
    return item === undefined || (item.placed && isActive(effect, item));
  };
  const fromGranted = applyLoadout(
    items.sources,
    itemState,
    worn,
    how.phaseA,
    stands,
  );
  const fromItems = activate(
    effective.items,
    itemState,
    worn,
    grantedIds,
    fromGranted.itemTrainings,
    unverified,
  );
  const sheetSources = [...fromGranted.sources, ...fromItems.sources].toSorted(
    (a, b) => a.order - b.order,
  );
  const gear: Gear = {
    file: how.file,
    items: effective.items,
    state: itemState,
    ranks: {
      ...itemState,
      trainings: [
        ...marked(itemState.trainings),
        ...fromGranted.itemTrainings,
        ...fromItems.itemTrainings,
      ],
      gearTrainings: [
        ...marked(itemState.gearTrainings ?? []),
        ...fromGranted.gearTrainings,
        ...fromItems.gearTrainings,
      ],
      mirrors: marked(itemState.mirrors ?? []),
    },
    sources: sheetSources,
    loadout: worn,
    unverifiedItems: unverified,
    unverified: unverifiedEntities,
  };
  const armor = armorClass(gear);
  const pieces = {
    wealth: wealth(gear),
    bulk: carriedBulk(gear),
    hands: hands(gear),
    limits: limits(gear),
    attacks: attacks(gear),
  };
  const spellcasting = resolveSpellcasting(
    sheetSources.filter(isAlwaysOn),
    itemState,
  );
  const character = computeSheet(itemState, sheetSources, {
    attributes: how.attributes,
    reliable: how.reliable,
    ...(how.ancestry === undefined ? {} : { ancestry: how.ancestry }),
    ...(how.klass === undefined ? {} : { class: how.klass }),
    skills: [...how.entities.values()]
      .filter(isSkillEntity)
      .toSorted((a, b) => compareStrings(a.id, b.id)),
    worship: worshipped.entities,
    ...(worshipped.patron === undefined
      ? {}
      : { patronDeity: worshipped.patron.id }),
    unverifiedEntities,
    ranks: gear.ranks,
    armor: armor.value,
    spellcasting,
  });
  const computed: Sheet = {
    ...character,
    notes: eachOnce([
      ...character.notes,
      ...[...owned.notes.filter(stands), ...placed.notes].map((n) =>
        gearNote(
          n,
          unverifiedOwners.has(
            instanceKey({
              entityId: n.source,
              ...(n.via === undefined ? {} : { via: n.via }),
            }),
          ) ||
            (n.via !== undefined && unverified.has(n.via)),
        ),
      ),
      ...pieces.attacks.notes,
    ]),
    wealth: pieces.wealth.value,
    bulk: pieces.bulk.value,
    hands: pieces.hands.value,
    limits: pieces.limits.value,
    strikes: pieces.attacks.strikes,
    areaAttacks: pieces.attacks.areaAttacks,
  };
  const removed = removedItemBonuses(computed, itemState);
  const sheet: Sheet = {
    ...computed,
    reliable: computed.reliable && removed.reliable,
  };
  const problems: readonly BuildProblem[] = [
    owned,
    ...opened,
    placed,
    placed.worn,
    effective,
    fromGranted,
    fromItems,
    armor,
    ...Object.values(pieces),
    spellcasting,
    removed,
    { problems: customProblems(placed.items) },
    { problems: misgraded },
  ].flatMap((stage) => stage.problems);

  return {
    sheet,
    problems,
    items: placed.items.map((item, i) =>
      summaryOf(
        item,
        opened[i]?.choices ?? [],
        effective.items.get(item.address)?.notes ?? [],
        isUnverified(item.address),
      ),
    ),
  };
}

/** An effect that the player has to judge, as a note of the sheet (BUILD-038). */
const gearNote = (
  { effect, source }: GearNote,
  unverified: boolean,
): Granted => ({
  id: `${show(effect.label || effect.id)} applies only sometimes, so it isn't counted.`,
  source,
  unverified,
});

/** The first of the notes with the same text from one source; the second build decides which are unverified (BUILD-049). */
function eachOnce(notes: readonly Granted[]): readonly Granted[] {
  const first = new Map<string, Granted>();
  for (const note of notes) {
    const key = JSON.stringify([note.id, note.source]);
    if (!first.has(key)) first.set(key, note);
  }
  return [...first.values()];
}

/** `loadout` with the category that its armor has after every change (BUILD-036). */
function withArmorCategory(
  loadout: Loadout,
  items: ReadonlyMap<Address, EffectiveItem>,
): Loadout {
  const suit =
    loadout.armor === undefined
      ? undefined
      : items.get(loadout.armor.address)?.body.armor;
  return suit === undefined
    ? loadout
    : { ...loadout, armorCategory: suit.category };
}

/**
 * The addresses at which `sure` has no item or another entity; none without `sure` (BUILD-033, BUILD-049). An item that
 * `sure` has at the address that `moved` gives must have everything else in common with that one.
 */
export function doubtedItems(
  now: SettledItems,
  sure: SettledItems | undefined,
  moved: ReadonlyMap<Address, Address>,
): ReadonlySet<Address> {
  const doubted = new Set<Address>();
  if (sure === undefined) return doubted;
  const known = new Map(sure.owned.items.map((i) => [i.address, i.entity?.id]));
  const alike = moved.size === 0 ? undefined : alikeMoved(now, sure, moved);
  // A part comes after its host.
  for (const { address, origin, entity } of now.owned.items)
    if (
      !(known.has(address)
        ? known.get(address) === entity?.id
        : alike?.has(address)) ||
      (origin === "built-in" &&
        doubted.has(address.slice(0, address.lastIndexOf("+"))))
    )
      doubted.add(address);
  return doubted;
}

/** The addresses in `now` of the items that `sure` has where `moved` says and that differ in nothing else. */
function alikeMoved(
  now: SettledItems,
  sure: SettledItems,
  moved: ReadonlyMap<Address, Address>,
): ReadonlySet<Address> {
  /** Where an item of `now` or a part of it is in `sure`. */
  const at = (address: Address): Address => {
    const end = address.indexOf("+");
    const root = end === -1 ? address : address.slice(0, end);
    return (moved.get(root) ?? root) + address.slice(root.length);
  };
  const said = (
    item: PlacedItem,
    { itemState }: SettledItems,
    where: (address: Address) => Address,
  ): string => {
    const choices = ownerChoiceKey(ownerOf(item, itemState), "").slice(0, -2);
    const picks = [...itemState.choicePicks]
      .filter(([key]) => key.startsWith(choices))
      .map(([key, picked]) => [key.slice(choices.length), picked]);
    // Its `weaponConfig` names choices of the grantor, whose picks make the weapon what it is.
    const { grantor, weaponConfig: config } = item;
    const configured = [
      config?.damageTypeChoice,
      config?.groupChoice,
      config?.traitsChoice,
    ].map((id) =>
      grantor === undefined || id === undefined || id === ""
        ? []
        : picksAt(itemState, grantor, id),
    );
    return JSON.stringify([item, picks, configured], (key, value: unknown) =>
      key === "grantor"
        ? undefined
        : typeof value === "string"
          ? where(value)
          : value,
    );
  };
  const there = new Map(sure.placed.items.map((i) => [i.address, i]));
  return new Set(
    now.placed.items.flatMap((item) => {
      const other = there.get(at(item.address));
      return other !== undefined &&
        at(item.address) !== item.address &&
        said(item, now, at) === said(other, sure, (address) => address)
        ? [item.address]
        : [];
    }),
  );
}

/**
 * Whether a choice of an owned item has a pick of an uncommon or rarer entity that neither `access` nor the effect of
 * the choice covers.
 */
export const picksUncommon = (
  { itemState }: SettledItems,
  access: readonly AccessGrant[],
): boolean =>
  [...(itemState.itemAddresses?.keys() ?? [])].some((key) =>
    itemState.choicePicks
      .get(key)
      ?.some((p) =>
        isUnverifiedItemPick(
          itemState,
          access,
          p,
          itemState.openDefs?.get(key),
        ),
      ),
  );

/** One graph run's items, chosen and placed. */
export interface SettledItems {
  /** The effects that the graph granted, in application order. */
  readonly sources: readonly ModifierSource[];
  readonly owned: Owned;
  readonly itemState: State;
  readonly placed: ReturnType<typeof placeOwned>;
  /** The items left out that have a place without their changes. */
  readonly misgraded: readonly BuildProblem[];
}

/**
 * How many rounds with lost items look for those that are lost whatever the others change.
 *
 * Modelling choice: each such round can cost two runs over all items, and a chain of items that take away each other's
 * places needs one round per two items. So a long chain, which only a contrived file has, ends in one go (BUILD-048).
 */
const SEARCHED_ROUNDS = 8;

/**
 * The owned items in their places (BUILD-033). A change of grade counts only while the item that makes it has a place
 * where its effects can work, and may itself give or take places, so everything is worked out again without
 * the changes of the items that lose such a place (BUILD-048): without those that have none even when none of these
 * changes counts, or without all when there are no such items or after `SEARCHED_ROUNDS`. An item left out once stays
 * out, so this ends.
 */
function settleItems(
  file: CharacterFile,
  state: State,
  sources: readonly ModifierSource[],
  options: Omit<CollectOptions, "without">,
  first: FirstChoices | undefined,
): Omit<SettledItems, "sources"> {
  const settle = (without: ReadonlySet<Address>) => {
    const owned = collectOwned(file, state, { ...options, without });
    const itemState = withItemPicks(
      owned.items,
      state,
      options.onlyVerified,
      options.access,
    );
    return {
      owned,
      itemState,
      placed: placeOwned(owned.items, itemState, sources, first),
    };
  };
  /** Whether the item was in a slot where nothing of it works when it was left out, by its address. */
  const without = new Map<Address, boolean>();
  for (let run = settle(new Set()), round = 1; ; round++) {
    const { owned, placed } = run;
    const lost = placed.items.filter(
      (i) => owned.regraders.has(i.address) && !hasWorkingPlace(i),
    );
    if (lost.length === 0)
      return {
        ...run,
        misgraded: placed.items
          .filter((i) => without.has(i.address) && hasWorkingPlace(i))
          .map(({ address }) =>
            gearProblem(
              "bad-placement",
              address,
              `${show(address)} ${without.get(address) === true ? "is in a slot where its effects don't work" : "has no place"} once grades change, so the changes of grade it makes don't count.`,
            ),
          ),
      };
    const none = settle(
      new Set([...without.keys(), ...lost.map((i) => i.address)]),
    );
    const working = new Set(
      none.placed.items.filter(hasWorkingPlace).map((i) => i.address),
    );
    const still =
      round > SEARCHED_ROUNDS
        ? lost
        : lost.filter((i) => !working.has(i.address));
    const out = still.length === 0 ? lost : still;
    for (const { address, stowed } of out)
      without.set(address, stowed === "sealed");
    run = out.length === lost.length ? none : settle(new Set(without.keys()));
  }
}

/** Whether the item has a place where something works (BUILD-029). */
const hasWorkingPlace = ({ placed, stowed }: PlacedItem): boolean =>
  placed && stowed !== "sealed";
