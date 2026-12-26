// Build assembly (BUILD-001, BUILD-002): roots, phase A, phase B with the prerequisite fixed point, the sheet, the
// open choices and the problems.
import { activate, applyLoadout, whileProblems } from "./activate.ts";

import { Activation } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { type BoostSource, settleAttributes } from "./attributes.ts";
import { attacks } from "./area.ts";
import { armorClass } from "./armor.ts";
import { type HandPart, handsAt } from "./body.ts";
import { carriedBulk } from "./bulk.ts";
import { wealth } from "./credits.ts";
import { type EffectiveItem, effectiveItems } from "./effective.ts";
import { attributeName } from "./expr.ts";
import {
  choiceOf,
  type GraphInput,
  type GraphRun,
  type Instance,
  runGraph,
} from "./graph.ts";
import type { Gear } from "./gear.ts";
import { itemChoices, withItemPicks } from "./item-choices.ts";
import { customProblems, summaryOf } from "./items.ts";
import { choiceKey, compareStrings } from "./keys.ts";
import { checkPicks } from "./legality.ts";
import { hands, limits } from "./limits.ts";
import { type Loadout, loadoutOf } from "./loadout.ts";
import {
  type Address,
  type CollectOptions,
  collectOwned,
  type GearNote,
  type Owned,
  ownedEntries,
  ownerOf,
  skippedOriginals,
} from "./owned.ts";
import { computeSheet, type ModifierSource } from "./pipeline.ts";
import {
  gearProblem,
  isActive,
  placeOwned,
  type PlacedItem,
  wornArmor,
} from "./place.ts";
import { inFeatPool } from "./pools.ts";
import { evaluate } from "./predicate.ts";
import {
  type DropReason,
  fixedPoint,
  keepPlacement,
  nonMonotonePlacement,
  type Placement,
} from "./prerequisites.ts";
import {
  expressionProblems,
  gapProblems,
  missingIds,
  selectionProblems,
  sortProblems,
} from "./problems.ts";
import {
  CHARACTER,
  characterSlotProblems,
  characterSlots,
  dataProblem,
  entityDataProblems,
  isSkillEntity,
  show,
  toChoices,
} from "./slots.ts";
import { instanceKey, type State } from "./state.ts";
import type {
  Attribute,
  Build,
  BuildProblem,
  CharacterFile,
  Granted,
  OpenChoice,
  Pick,
  Ruleset,
  Sheet,
} from "./types.ts";
import { activeVariants, removedItemBonuses } from "./variants.ts";
import { markDifferences } from "./verified.ts";
import { worship } from "./worship.ts";

/** The fixed point's result over every round: the drops, and the last round's unverified and failed placements. */
interface FixedPointResult {
  readonly dropped: ReadonlyMap<Placement, DropReason>;
  readonly unverified: ReadonlySet<Placement>;
  readonly failedOnce: ReadonlySet<Placement>;
}

const ZERO: Readonly<Record<Attribute, number>> = {
  strength: 0,
  dexterity: 0,
  constitution: 0,
  intelligence: 0,
  wisdom: 0,
  charisma: 0,
};

/** The root slots, judged before phase A in this order: each may read the ones before it. */
const ROOTS = [
  "ancestry",
  "heritage",
  "background",
  "class",
  "deity",
  "patron-deity",
] as const;

/** Turns a character file and a resolved ruleset into open choices, problems and a computed sheet. */
export const build = (file: CharacterFile, ruleset: Ruleset): Build => {
  const entities = new Map<string, Entity>(
    [...ruleset.entities].map(([id, r]) => [id, r.entity] as const),
  );
  const problems: BuildProblem[] = [];
  if (file.level !== 1) {
    problems.push({
      kind: "unsupported-level",
      severity: "error",
      message: `The builder builds 1st level only; the character is level ${show(file.level)}, so the sheet is computed at 1st level.`,
    });
  }
  problems.push(
    ...selectionProblems(ruleset.selection),
    ...gapProblems(ruleset.gaps),
  );
  const gaps = missingIds(ruleset.gaps);

  const progressions = [...entities.values()]
    .filter((e) => e.body.case === "progression")
    .toSorted((a, b) => compareStrings(a.id, b.id));
  const progression = progressions.length === 1 ? progressions[0] : undefined;
  if (progressions.length !== 1) {
    problems.push(
      dataProblem(
        progressions[0]?.id ?? "progression",
        `The ruleset has ${progressions.length} progression entities (${show(progressions.map((p) => p.id))}); it needs exactly one.`,
      ),
    );
  }

  const stored = new Map<string, readonly Pick[]>();
  for (const c of file.choices) stored.set(choiceKey(c), c.picks);

  // Roots, then phase A from the picked entities.
  const roots = judgeRoots(entities, stored);
  problems.push(...roots.problems);
  const rootEntity = (name: string): Entity | undefined => {
    const p = roots.picks.get(`${CHARACTER}/${name}@1`)?.[0];
    return typeof p === "string" ? entities.get(p) : undefined;
  };
  const patron = worship(roots.state).patron;
  const sources: BoostSource[] = [];
  for (const role of ["ancestry", "heritage", "background", "class"] as const) {
    const e = rootEntity(role);
    if (e !== undefined) sources.push({ role, entity: e });
  }
  if (patron !== undefined)
    sources.push({ role: "patron-deity", entity: patron });
  const phaseAPicks = new Map<string, readonly Pick[]>();
  for (const [key, picks] of stored) {
    if (!key.includes(">") && key.endsWith("@1"))
      phaseAPicks.set(key.slice(0, -2), picks);
  }
  const prog =
    progression?.body.case === "progression"
      ? progression.body.value
      : undefined;
  const settled = settleAttributes({
    sources,
    level1FreeBoosts: prog?.level1FreeBoosts ?? 0,
    alternateAncestryFreeBoosts: prog?.alternateAncestryFreeBoosts ?? 0,
    picks: phaseAPicks,
  });
  problems.push(...settled.problems);
  const attributes = Object.fromEntries(
    Object.entries(settled.values).map(([a, v]) => [a, v.modifier]),
  ) as Record<Attribute, number>;
  const klass = rootEntity("class");
  const keyAttribute = keyAttributeOf(klass, settled.values);

  const variants = activeVariants(file.ruleset.variants, entities);
  problems.push(...variants.problems);

  const input: GraphInput = {
    entities,
    attributes,
    ...(keyAttribute === undefined ? {} : { keyAttribute }),
    stored,
    rootPicks: roots.picks,
    ...(progression === undefined ? {} : { progression }),
    variants: variants.variants,
    phaseA: new Set(sources.map((s) => s.entity.id)),
    gaps,
    owned: ownedEntries(file, entities),
    skipped: skippedOriginals(file, entities),
    ...(file.hands === undefined ? {} : { fileHands: file.hands }),
  };

  // Phase B inside the prerequisite fixed point (BUILD-019).
  const runs = new Map<string, GraphRun>();
  const byState = new WeakMap<State, GraphRun>();
  const known = new Map<
    Placement,
    { featId?: string; key?: string; reason: string }
  >();
  const run = (dropped: ReadonlySet<Placement>): GraphRun => {
    const id = [...dropped].toSorted(compareStrings).join("\n");
    let r = runs.get(id);
    if (r === undefined) {
      r = runGraph(input, dropped);
      runs.set(id, r);
      byState.set(r.state, r);
      for (const [p, info] of r.placements) {
        if (!known.has(p)) {
          known.set(p, {
            ...(info.featId === undefined ? {} : { featId: info.featId }),
            ...(info.key === undefined ? {} : { key: info.key }),
            reason: info.check.reason,
          });
        }
      }
    }
    return r;
  };
  // A drop can unmask placements the earlier runs never reached: a pick or a later fixed grant that was a duplicate of
  // the dropped feat (a dropped grant holds nothing), a grant whose `when` the dropped feat made false. The fixed point
  // then runs again over every placement reached so far, with the drops so far kept out for good. This ends: placements
  // are finite, every round adds at least one, and a drop only removes, so no placement is ever let back in.
  const dropped = new Map<Placement, DropReason>();
  const reached = new Set<Placement>(run(new Set()).placements.keys());
  let fp: FixedPointResult;
  let final: GraphRun;
  for (;;) {
    const placements = [...reached].filter((p) => !dropped.has(p));
    const runWithout = (kept: ReadonlySet<Placement>): GraphRun =>
      run(
        new Set([...dropped.keys(), ...placements.filter((p) => !kept.has(p))]),
      );
    const round = fixedPoint(
      placements,
      (kept) => runWithout(kept).state,
      (p) => {
        const info = known.get(p);
        return placements.filter((q) => {
          const other = known.get(q);
          if (info?.featId !== undefined) return other?.featId === info.featId;
          return other?.reason === "when" && other.key === info?.key;
        });
      },
      // A placement the state does not reach has lost its grantor or slot: it is not judged, so a drop never cascades.
      (p, state) => {
        const info = byState.get(state)?.placements.get(p);
        return info === undefined
          ? true
          : keepPlacement(info.check, state, inFeatPool);
      },
      (p, state) => {
        const info = byState.get(state)?.placements.get(p);
        return info === undefined
          ? true
          : nonMonotonePlacement(info.check, state);
      },
    );
    for (const [p, reason] of round.dropped) dropped.set(p, reason);
    final = run(new Set(dropped.keys()));
    fp = {
      dropped,
      unverified: round.unverified,
      failedOnce: round.failedOnce,
    };
    const unseen = [...final.placements.keys()].filter((p) => !reached.has(p));
    if (unseen.length === 0) break;
    for (const p of unseen) reached.add(p);
  }
  const state = final.state;
  problems.push(...final.problems);
  problems.push(...placementProblems(final, fp));

  // Data problems of the granted entities, once per entity.
  const applied = final.instances.filter((i) => i.skipped !== true);
  const grantedIds = [...new Set(applied.map((i) => i.entity.id))];
  for (const id of grantedIds) {
    problems.push(...entityDataProblems(id, state));
    const entity = entities.get(id);
    if (entity !== undefined) problems.push(...whileProblems(entity));
  }
  problems.push(...characterSlotProblems(state));
  // The effects that apply once the loadout is known are judged with it, by `applyLoadout` and `activate`.
  problems.push(
    ...expressionProblems(
      state,
      applied.map(({ entity, owner }) => ({
        entity: {
          id: entity.id,
          effects: entity.effects.filter(
            (e) => e.activation === Activation.UNSPECIFIED,
          ),
        },
        owner,
      })),
      [...final.placements.values()].flatMap((info) =>
        info.check.predicate === undefined || fp.dropped.has(placementOf(info))
          ? []
          : [
              {
                featId: info.featId ?? info.check.owner.entityId,
                predicate: info.check.predicate,
                owner: info.check.owner,
              },
            ],
      ),
    ),
  );

  // The sheet.
  const unverified = unverifiedInstances(final.instances, fp.unverified);
  const grantedSources: ModifierSource[] = [];
  final.instances.forEach((inst, i) => {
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
          : evaluate(effect.when, state, inst.order, inst.owner);
      grantedSources.push({
        effect,
        source: inst.entity.id,
        truth,
        unverified: unverified[i] ?? false,
        order: inst.order,
        ...(effect.when === undefined ? {} : { when: effect.when }),
        ...(inst.owner.via === undefined ? {} : { via: inst.owner.via }),
      });
    }
  });
  const unverifiedEntities = new Set<string>();
  const unverifiedOwners = new Set<string>();
  final.instances.forEach((inst, i) => {
    if (unverified[i] !== true) return;
    unverifiedEntities.add(inst.entity.id);
    unverifiedOwners.add(instanceKey(inst.owner));
  });

  // The owned items: collect, choose, place. When something unverified changes a grade, the same without it.
  const settle = (onlyVerified: boolean): SettledItems =>
    settleItems(file, state, grantedSources, {
      unverifiedOwners,
      onlyVerified,
    });
  const collected = settle(false);
  const sureItems = collected.owned.isDoubtful ? settle(true) : undefined;
  const items =
    sureItems === undefined
      ? collected
      : withDoubtedParts(collected, sureItems);
  const { owned, itemState, placed, misgraded } = items;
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
      file.hands,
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
    grantedSources,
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
  const worshipped = worship(state);
  const ancestry = rootEntity("ancestry");
  const sheetOf = (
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
      grantedSources,
      at.itemState,
      worn,
      input.phaseA,
      stands,
    );
    const fromItems = activate(
      effectives,
      at.itemState,
      worn,
      new Set(grantedIds),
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
      file,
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
      attributes: settled.values,
      reliable: variants.reliable,
      ...(ancestry === undefined ? {} : { ancestry }),
      ...(klass === undefined ? {} : { class: klass }),
      skills: [...entities.values()]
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
      : sheetOf(sureItems ?? items, effective.verified, {
          ...withArmorCategory(sureLoadout ?? loadout, effective.verified),
          judged: worn,
        });
  const { sheet: computed, stages } = sheetOf(items, effective.items, worn);
  const complete =
    sure === undefined ? computed : markDifferences(computed, sure.sheet);
  const removed = removedItemBonuses(complete, itemState);
  const sheet: Sheet = {
    ...complete,
    reliable: complete.reliable && removed.reliable,
  };
  const gearProblems: readonly BuildProblem[] = [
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

  // The open choices, by key.
  const choices = new Map<string, OpenChoice>();
  for (const c of settled.choices) choices.set(c.key, c);
  for (const c of toChoices(characterSlots(state).defs, state))
    choices.set(c.key, c);
  for (const c of toChoices(final.defs, state)) choices.set(c.key, c);

  // Stored choices the graph does not open.
  // Phase A reports its own stored slots, such as the ancestry's boosts that alternate boosts replace.
  const reported = new Set(settled.problems.map((p) => p.key));
  const openSlots = new Set([...choices.values()].map((c) => c.slot));
  // A choice under a pick that is already a problem is that problem's consequence, so it is not reported again.
  const refused = [
    ...new Set(
      problems.flatMap((p) =>
        p.pick === undefined || p.key === undefined ? [] : [p.key],
      ),
    ),
  ];
  const underRefused = (via: string | undefined): boolean =>
    via !== undefined &&
    refused.some((k) => via === k || via.startsWith(`${k}>`));
  // Above level 1, a choice of a higher level, or one under it, is a consequence of the one unsupported-level problem.
  const aboveLevel1 = (c: CharacterFile["choices"][number]): boolean =>
    file.level !== 1 &&
    (c.level > 1 || (c.via ?? "").split(">").some((k) => !k.endsWith("@1")));
  // The stored picks of an item whose choice sets the graph skips stay with the owned item (BUILD-033).
  const kept = [...(state.copies?.values() ?? [])]
    .filter((copy) => copy.skipped)
    .map(
      ({ owner }) =>
        `${owner.via === undefined ? "" : `${owner.via}>`}${owner.entityId}/`,
    );
  for (const c of file.choices) {
    const key = choiceKey(c);
    if (
      choices.has(key) ||
      kept.some((prefix) => key.startsWith(prefix)) ||
      reported.has(key) ||
      c.picks.length === 0 ||
      underRefused(c.via) ||
      aboveLevel1(c)
    )
      continue;
    if (
      (c.via !== undefined && !choices.has(c.via)) ||
      (c.level === 1 && openSlots.has(c.slot))
    ) {
      problems.push({
        kind: "bad-via",
        severity: "error",
        key,
        message: `The stored choice ${show(key)} names ${c.via === undefined ? "no via" : `the via ${show(c.via)}`}, which is not the choice that granted its slot ${show(c.slot)}.`,
      });
    } else {
      problems.push({
        kind: "orphaned-pick",
        severity: "error",
        key,
        message: `The picks of ${show(key)} do not apply: the character has no such slot.`,
      });
    }
  }

  return {
    choices: [...choices.values()].toSorted((a, b) =>
      compareStrings(a.key, b.key),
    ),
    problems: sortProblems([...problems, ...gearProblems]),
    items: placed.items.map((item, i) =>
      summaryOf(
        item,
        opened[i]?.choices ?? [],
        effective.items.get(item.address)?.notes ?? [],
        isUnverified(item.address),
      ),
    ),
    sheet,
  };
};

/** An effect that the player has to judge, as a note of the sheet (BUILD-038). */
const gearNote = (
  { effect, source }: GearNote,
  unverified: boolean,
): Granted => ({
  id: `${show(effect.label || effect.id)} applies only sometimes, so it isn't counted.`,
  source,
  unverified,
});

/** Judges the root slots' stored picks in `ROOTS` order, each on the picks before it. */
function judgeRoots(
  entities: ReadonlyMap<string, Entity>,
  stored: ReadonlyMap<string, readonly Pick[]>,
): {
  picks: Map<string, readonly Pick[]>;
  problems: BuildProblem[];
  state: State;
} {
  const picks = new Map<string, readonly Pick[]>();
  const state: State = {
    level: 1,
    entities,
    attributes: ZERO,
    granted: new Map(),
    trainings: [],
    choicePicks: picks,
    grantedIds: new Map(),
    selfTraits: new Set(),
    featPoolTraits: new Set(),
  };
  const problems: BuildProblem[] = [];
  for (const name of ROOTS) {
    const key = `${CHARACTER}/${name}@1`;
    const def = characterSlots(state).defs.find((d) => d.key === key);
    if (def === undefined) continue;
    const r = checkPicks(choiceOf(def), stored.get(key) ?? [], state);
    picks.set(key, r.legal);
    problems.push(...r.problems);
  }
  return { picks, problems, state };
}

/**
 * The key attribute: the class's only one, or the one of its key attributes that the class's own boost raised, since
 * a class that offers a choice gives its boost to the key attribute chosen (BUILD-009).
 *
 * Rules: Starfinder Player Core › Classes › Reading Class Entries › Key Attribute
 */
function keyAttributeOf(
  klass: Entity | undefined,
  values: Readonly<
    Record<
      Attribute,
      { readonly parts: readonly { source?: string; value: number }[] }
    >
  >,
): Attribute | undefined {
  if (klass?.body.case !== "class") return undefined;
  const keys = klass.body.value.keyAttributes.flatMap(
    (a) => attributeName(a) ?? [],
  );
  if (keys.length === 1) return keys[0];
  return keys.find((a) =>
    values[a].parts.some((p) => p.source === klass.id && p.value >= 0),
  );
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
 * `now` with more items that stand unverified: the parts that a host has only by an unverified change of grade, so that
 * `sure` lacks them, and what is built into these (BUILD-033).
 */
function withDoubtedParts(now: SettledItems, sure: SettledItems): SettledItems {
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

interface SettledItems {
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
): SettledItems {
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

const placementOf = (info: { key?: string; pick?: number }): string =>
  info.key === undefined ? "" : `${info.key}#${info.pick ?? 0}`;

/**
 * The fixed point's problems, for the placements the final run reaches: a drop or a failed non-monotone check is one
 * problem on its choice key and pick (a granted feat has neither, only its entity id).
 */
function placementProblems(
  final: GraphRun,
  fp: FixedPointResult,
): BuildProblem[] {
  const out: BuildProblem[] = [];
  const report = (
    p: Placement,
    reason: "pool" | "prerequisite" | "when",
    kept: boolean,
  ): void => {
    const info = final.placements.get(p);
    if (info === undefined) return;
    const where = {
      ...(info.key === undefined ? {} : { key: info.key }),
      ...(info.pick === undefined ? {} : { pick: info.pick }),
      ...(info.featId === undefined ? {} : { entityId: info.featId }),
    };
    const tail = kept ? "" : ", so it does not apply";
    if (reason === "pool") {
      out.push({
        ...where,
        kind: "illegal-pick",
        severity: "error",
        message: `Feat ${show(info.featId)} is not in the character's ancestry feat pool${tail}.`,
      });
    } else if (reason === "prerequisite") {
      out.push({
        ...where,
        kind: "prerequisite-not-met",
        severity: "error",
        message: `The prerequisites of feat ${show(info.featId)} are not met${tail}.`,
      });
    } else {
      out.push({
        ...where,
        kind: "illegal-pick",
        severity: "error",
        message: `The condition of option pick ${(info.pick ?? 0) + 1} of ${show(info.key)} is not met${tail}.`,
      });
    }
  };
  for (const [p, reason] of fp.dropped) report(p, reason, false);
  for (const p of fp.failedOnce) {
    const info = final.placements.get(p);
    if (info !== undefined) report(p, info.check.reason, true);
  }
  return out;
}

/**
 * Which instances stand unverified: an uncommon or rarer pick (RULING-012), a placement whose prerequisite or
 * condition could not be settled, and everything such an instance granted.
 *
 * Modelling choice: uncommon access is not checked, so such picks stand, flagged unverified (RULING-012).
 */
function unverifiedInstances(
  instances: readonly Instance[],
  placements: ReadonlySet<Placement>,
): boolean[] {
  const memo = new Map<Instance, boolean>();
  const of = (inst: Instance): boolean => {
    const known = memo.get(inst);
    if (known !== undefined) return known;
    const v =
      inst.uncommonPick ||
      (inst.placement !== undefined && placements.has(inst.placement)) ||
      (inst.parent !== undefined && of(inst.parent));
    memo.set(inst, v);
    return v;
  };
  return instances.map(of);
}
