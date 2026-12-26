// One graph run's owned items, and the sheet they make with what the run granted (BUILD-001, BUILD-033).
import { Activation } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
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
import { compareStrings } from "./keys.ts";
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
import { computeSheet, type ModifierSource } from "./pipeline.ts";
import {
  gearProblem,
  isActive,
  placeOwned,
  type PlacedItem,
  wornArmor,
} from "./place.ts";
import { evaluate } from "./predicate.ts";
import { isSkillEntity, show } from "./slots.ts";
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
import { markDifferences } from "./verified.ts";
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
  /** The items without the changes of grade that something unverified makes, when there are any. */
  readonly sure: SettledItems | undefined;
}

/** The entities, and by `instanceKey` the instances, that stand unverified. */
function doubtsOf(
  run: GraphRun,
  unverified: readonly boolean[],
): { readonly entities: Set<string>; readonly owners: Set<string> } {
  const doubted = run.instances.filter((_, i) => unverified[i]);
  return {
    entities: new Set(doubted.map((i) => i.entity.id)),
    owners: new Set(doubted.map((i) => instanceKey(i.owner))),
  };
}

/** The items of `run`: collected, chosen and placed. */
export function settleGear(
  run: GraphRun,
  how: {
    readonly file: CharacterFile;
    /** Whether each instance of the run stands unverified. */
    readonly unverified: readonly boolean[];
    /** Leave out the changes of grade that something unverified makes. */
    readonly onlyVerified: boolean;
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
    ...settleItems(how.file, run.state, sources, {
      unverifiedOwners: doubtsOf(run, how.unverified).owners,
      onlyVerified: how.onlyVerified,
    }),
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
  const { entities: unverifiedEntities, owners: unverifiedOwners } = doubtsOf(
    run,
    how.unverified,
  );
  const grantedIds = new Set(
    run.instances.flatMap((i) => (i.skipped === true ? [] : [i.entity.id])),
  );
  const { owned, itemState, placed, misgraded } = items;
  const sureItems = how.sure;
  // An address can be one item in the first and another in the second, so each has its own unverified ones.
  const unverifiedAt =
    (at: SettledItems) =>
    (address: Address): boolean =>
      at.owned.unverified.has(address);
  const isUnverified = unverifiedAt(items);
  /** `parts`, each marked by the item or the entity that gives it. */
  const marked = (parts: readonly HandPart[], at: SettledItems): HandPart[] =>
    parts.map((p) => ({
      ...p,
      unverified:
        p.item === undefined
          ? unverifiedEntities.has(p.source)
          : at.owned.unverified.has(p.item),
    }));
  const loadoutAt = (at: SettledItems): Loadout =>
    loadoutOf(
      at.placed.items,
      marked([...handsAt(at.itemState).parts, ...at.placed.hands], at),
      how.file.hands,
      at.itemState,
      unverifiedAt(at),
    );
  const loadout = loadoutAt(items);
  const sureLoadout =
    sureItems === undefined
      ? undefined
      : { ...loadoutAt(sureItems), judged: loadout };
  const effective = effectiveItems(
    placed.items,
    items.sources,
    itemState,
    loadout,
    isUnverified,
    sureItems === undefined || sureLoadout === undefined
      ? undefined
      : {
          items: sureItems.placed.items,
          state: sureItems.itemState,
          loadout: sureLoadout,
          isUnverified: unverifiedAt(sureItems),
        },
  );
  const opened = placed.items.map((item) => itemChoices(item, itemState));

  // What the items give and the sheet.
  const worshipped = worship(run.state);
  const computedAt = (
    at: SettledItems,
    effectives: ReadonlyMap<Address, EffectiveItem>,
    worn: Loadout,
  ) => {
    // What the graph read of an item applies only where the item is, but what the graph applied stays (BUILD-029).
    const itemOf = new Map(
      at.placed.items.map((i) => [instanceKey(ownerOf(i, at.itemState)), i]),
    );
    const stands = ({ effect, source, via }: GearNote): boolean => {
      const item = itemOf.get(
        instanceKey({
          entityId: source,
          ...(via === undefined ? {} : { via }),
        }),
      );
      return (
        item === undefined || (item.placed && isActive(effect.activation, item))
      );
    };
    const fromGranted = applyLoadout(
      items.sources,
      at.itemState,
      worn,
      how.phaseA,
      stands,
    );
    const fromItems = activate(
      effectives,
      at.itemState,
      worn,
      grantedIds,
      fromGranted.itemTrainings,
    );
    const sheetSources = [
      ...fromGranted.sources,
      ...fromItems.sources.map((s) => ({
        ...s,
        unverified: s.item !== undefined && at.owned.unverified.has(s.item),
      })),
    ].toSorted((a, b) => a.order - b.order);
    const gear: Gear = {
      file: how.file,
      items: effectives,
      state: at.itemState,
      ranks: {
        ...at.itemState,
        trainings: [
          ...at.itemState.trainings,
          ...fromGranted.itemTrainings,
          ...fromItems.itemTrainings,
        ],
        gearTrainings: [
          ...(at.itemState.gearTrainings ?? []),
          ...fromGranted.gearTrainings,
          ...fromItems.gearTrainings,
        ],
      },
      sources: sheetSources,
      loadout: worn,
      unverifiedItems: at.owned.unverified,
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
    const character = computeSheet(at.itemState, sheetSources, {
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
    });
    const sheet: Sheet = {
      ...character,
      notes: [
        ...character.notes,
        ...[...at.owned.notes.filter(stands), ...at.placed.notes].map((n) =>
          gearNote(
            n,
            unverifiedOwners.has(
              instanceKey({
                entityId: n.source,
                ...(n.via === undefined ? {} : { via: n.via }),
              }),
            ) ||
              (n.via !== undefined && at.owned.unverified.has(n.via)),
          ),
        ),
        ...pieces.attacks.notes,
      ],
      wealth: pieces.wealth.value,
      bulk: pieces.bulk.value,
      hands: pieces.hands.value,
      limits: pieces.limits.value,
      strikes: pieces.attacks.strikes,
      areaAttacks: pieces.attacks.areaAttacks,
    };
    return {
      sheet,
      stages: [fromGranted, fromItems, armor, ...Object.values(pieces)],
    };
  };
  const worn = withArmorCategory(loadout, effective.items);
  const sure =
    effective.verified === undefined
      ? undefined
      : computedAt(sureItems ?? items, effective.verified, {
          ...withArmorCategory(sureLoadout ?? loadout, effective.verified),
          judged: worn,
        });
  const { sheet: computed, stages } = computedAt(items, effective.items, worn);
  const complete =
    sure === undefined ? computed : markDifferences(computed, sure.sheet);
  const removed = removedItemBonuses(complete, itemState);
  const sheet: Sheet = {
    ...complete,
    reliable: complete.reliable && removed.reliable,
  };
  const problems: readonly BuildProblem[] = [
    owned,
    ...opened,
    placed,
    wornArmor(placed.items),
    effective,
    ...stages,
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
 * `now` with more items that stand unverified: the parts that a host has only by an unverified change of grade, so that
 * `sure` lacks them, and what is built into these (BUILD-033).
 */
export function withDoubtedParts(
  now: SettledItems,
  sure: SettledItems,
): SettledItems {
  const known = new Map(sure.owned.items.map((i) => [i.address, i.entity?.id]));
  const unverified = new Set(now.owned.unverified);
  for (const { address, origin, entity } of now.owned.items)
    if (
      origin === "built-in" &&
      (known.get(address) !== entity?.id ||
        unverified.has(address.slice(0, address.lastIndexOf("+"))))
    )
      unverified.add(address);
  return { ...now, owned: { ...now.owned, unverified } };
}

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
 * outside every extradimensional space, and may itself give or take places, so everything is worked out again without
 * the changes of the items that lose their place (BUILD-048): without those that have none even when none of these
 * changes counts, or without all when there are no such items or after `SEARCHED_ROUNDS`. An item left out once stays
 * out, so this ends.
 */
function settleItems(
  file: CharacterFile,
  state: State,
  sources: readonly ModifierSource[],
  options: Omit<CollectOptions, "without">,
): Omit<SettledItems, "sources"> {
  const settle = (without: ReadonlySet<Address>) => {
    const owned = collectOwned(file, state, { ...options, without });
    const itemState = withItemPicks(owned.items, state);
    return {
      owned,
      itemState,
      placed: placeOwned(owned.items, itemState, sources),
    };
  };
  /** Whether the item was in an extradimensional space when it was left out, by its address. */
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
              `${show(address)} ${without.get(address) === true ? "is in an extradimensional space" : "has no place"} once grades change, so the changes of grade it makes don't count.`,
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
