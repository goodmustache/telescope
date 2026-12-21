/** The character's hands, and how many items it can implant and invest (BUILD-040). */

import { isFieldSet } from "@bufbuild/protobuf";
import { ProgressionBodySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/bodies_pb.js";
import {
  type Bulk,
  Size,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import { SelectorTarget } from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import { type HandPart, handsAt } from "./body.ts";
import { bulkMadeFor, printedBulk, tenthsOf } from "./bulk-size.ts";
import type { Gear } from "./gear.ts";
import { loadoutOf } from "./loadout.ts";
import { type Address, copiesOf, ownerOf } from "./owned.ts";
import { computeStat } from "./pipeline.ts";
import type { PlacedItem } from "./place.ts";
import { evaluate, itemOf } from "./predicate.ts";
import { progressionOf } from "./slots.ts";
import type { State } from "./state.ts";
import type { BuildProblem, HandsSheet, Limits } from "./types.ts";

/** More hands than any gear takes, and few enough that every difference is exact. */
const MANY = 2 ** 52;

/**
 * The hands a character can have wielding at once.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Statistics › Hands
 */
const ACTIVE_HANDS = 2;

/** What the items take of any number of hands, as the loadout counts its free ones. */
const handsTaken = (items: readonly PlacedItem[], state: State): number =>
  MANY - loadoutOf(items, [], MANY, state).freeHands;

/**
 * The hands the character has and what the gear takes of them.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Statistics › Hands
 * Rules: Starfinder Player Core › Equipment › Items and Sizes › Wielding Items
 */
export function hands(gear: Gear): {
  value: HandsSheet;
  problems: readonly BuildProblem[];
} {
  const { loadout, state } = gear;
  const total = loadout.hands;
  const used = handsTaken(loadout.items, state);
  const parts = partsOf(gear);
  const message = overuse(used, inHand(gear), parts, total);
  return {
    value: { total, used, unverified: loadout.freeHandsUnverified, parts },
    problems:
      message === undefined
        ? []
        : [{ kind: "too-many-hands", severity: "warning", message }],
  };
}

/** The hands by source, which add up to the total. */
function partsOf({ file, loadout, state }: Gear): HandsSheet["parts"] {
  if (file.hands !== undefined)
    return [
      {
        label: "set in the character file",
        value: loadout.hands,
        unverified: false,
      },
    ];
  const from = loadout.handParts.findLastIndex((p) => p.set);
  const counted = loadout.handParts.slice(Math.max(0, from));
  const bare = handsAt({ ...state, hands: [] });
  const parts = [
    ...(from === -1 && bare.parts.length === 0
      ? [{ label: "base hands", value: bare.total, unverified: false }]
      : []),
    ...counted.map((part) => sheetPart(part, state)),
  ];
  const sum = parts.reduce((n, p) => n + p.value, 0);
  return sum === loadout.hands
    ? parts
    : [
        ...parts,
        {
          label: "never below 0",
          value: loadout.hands - sum,
          unverified: loadout.handsUnverified,
        },
      ];
}

const sheetPart = (
  { holdOnly, maxBulk, source, unverified, value }: HandPart,
  state: State,
): HandsSheet["parts"][number] => ({
  label: state.entities.get(source)?.name ?? source,
  value,
  source,
  unverified: unverified ?? false,
  ...(maxBulk === undefined ? {} : { maxBulk }),
  ...(holdOnly ? { holdOnly } : {}),
});

/** Hands that each take an item of that Bulk, in tenths. */
interface Load {
  readonly count: number;
  readonly tenths: number;
  /** Held, not wielded. */
  readonly held: boolean;
}

/** Hands that take only some items: those of at most `most` tenths of Bulk, and held ones when `holdOnly`. */
interface Pool {
  readonly count: number;
  readonly most: number;
  readonly holdOnly: boolean;
}

/**
 * What each item in hand takes.
 *
 * Rules: Starfinder Galaxy Guide › Ancestries › Contemplative › Ancestry Feats › 5th Level › Mind Over Matter
 * Modelling choice: an item has the Bulk printed for its grade, whatever size it is made for and whatever an effect
 * makes of it (RULING-047).
 */
function inHand({ loadout, state }: Gear): Load[] {
  return loadout.items.flatMap((item) => {
    const held = item.effectiveState === "held";
    if (!held && item.effectiveState !== "wielded") return [];
    // A trait picked where the item was granted can free the hand, and the loadout reads it from the grantor.
    const grantor =
      item.grantor && itemOf(item.grantor, state, loadout.entries)?.item;
    const count = handsTaken(
      grantor === undefined ? [item] : [item, { ...grantor, placed: false }],
      state,
    );
    return count > 0
      ? [{ count, tenths: tenthsPrinted(printedBulk(item)), held }]
      : [];
  });
}

/**
 * What is wrong with how the hands are used.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Statistics › Hands
 * Modelling choice: the two active hands are hands, not items, so a two-handed weapon takes both.
 */
function overuse(
  used: number,
  loads: readonly Load[],
  parts: HandsSheet["parts"],
  total: number,
): string | undefined {
  if (used > total)
    return `The gear in hand takes ${used} hands, and the character has ${total}.`;
  const wielding = sumOf(loads.filter((l) => !l.held));
  if (wielding > ACTIVE_HANDS)
    return `The wielded gear takes ${wielding} hands, and only ${ACTIVE_HANDS} can wield at a time.`;
  const pools = poolsOf(parts);
  return fits(loads, pools, total - sumOf(pools))
    ? undefined
    : "Some of the character's hands take only light or held gear, and the gear in hand does not fit them.";
}

/**
 * The restricted hands, those with the same restriction together.
 *
 * Modelling choice: a restricted part that takes hands away takes them from the hands with its own restriction, and
 * only what they lack from the ordinary ones.
 */
function poolsOf(parts: HandsSheet["parts"]): Pool[] {
  const pools = new Map<string, Pool>();
  for (const { holdOnly = false, maxBulk, value } of parts) {
    if (!holdOnly && maxBulk === undefined) continue;
    const most =
      maxBulk === undefined ? Number.POSITIVE_INFINITY : tenthsPrinted(maxBulk);
    const key = `${holdOnly} ${most}`;
    const count = value + (pools.get(key)?.count ?? 0);
    pools.set(key, { count, most, holdOnly });
  }
  return [...pools.values()].filter((p) => p.count > 0);
}

/** The tenths of a Bulk as it is printed, for a Small or Medium creature. */
const tenthsPrinted = (bulk: Bulk | undefined): number =>
  tenthsOf(bulkMadeFor(bulk, Size.MEDIUM));

const sumOf = (all: readonly { readonly count: number }[]): number =>
  all.reduce((n, { count }) => n + count, 0);

/**
 * Whether the loads fit into the pools and `rest` hands that take anything.
 *
 * Modelling choice: a hand's Bulk cap covers what it holds as well as what it wields (RULING-064).
 * Modelling choice: restricted hands fill first, and each of an item's hands has to bear its whole Bulk. Hands that
 * only hold go before the others, the weakest first, and each takes the heaviest it can, which leaves the lightest for
 * the hands that can wield: no other way fits more.
 */
export function fits(
  loads: readonly Load[],
  pools: readonly Pool[],
  rest: number,
): boolean {
  const left = loads
    .toSorted((a, b) => b.tenths - a.tenths)
    .map((l) => ({ ...l }));
  const order = pools.toSorted(
    (a, b) => Number(b.holdOnly) - Number(a.holdOnly) || a.most - b.most,
  );
  for (const { count, holdOnly, most } of order) {
    let free = count;
    for (const load of left) {
      if (load.tenths > most || (holdOnly && !load.held)) continue;
      const taken = Math.min(free, load.count);
      load.count -= taken;
      free -= taken;
    }
  }
  return sumOf(left) <= Math.max(0, rest);
}

/**
 * The implants and the invested items, each with its limit.
 *
 * Rules: Starfinder Player Core › Equipment › Augmentations › Implantation › Implant Limit
 * Rules: Starfinder Player Core › Equipment › Magic Items › Investing Magic Items
 */
export function limits(gear: Gear): {
  value: Limits;
  problems: readonly BuildProblem[];
} {
  const { loadout, sources, state, unverified, unverifiedItems } = gear;
  const progression = progressionOf(state);
  const body =
    progression?.body.case === "progression"
      ? progression.body.value
      : undefined;
  const { field } = ProgressionBodySchema;
  const implantLimit =
    body !== undefined && isFieldSet(body, field.implantLimit)
      ? body.implantLimit
      : undefined;
  const investedLimit =
    body !== undefined && isFieldSet(body, field.investedLimit)
      ? body.investedLimit
      : undefined;

  const max = computeStat(
    "implants",
    progression === undefined || implantLimit === undefined
      ? []
      : [
          {
            label: "implant limit",
            value: implantLimit,
            source: progression.id,
          },
        ],
    sources,
    state,
    (s) => s.target === SelectorTarget.AUGMENTATION_LIMIT,
    [],
    unverified,
  );
  const byAddress = new Map(loadout.items.map((i) => [i.address, i]));
  const implants = implantsOf(gear, byAddress);
  const invested = loadout.items.filter(
    (i) => i.invested && i.placed && i.effectiveState !== "elsewhere",
  );
  const investedUsed = countOf(invested, byAddress);

  const problems: BuildProblem[] = [];
  if (implantLimit !== undefined && implants.used > Math.max(0, max.total))
    problems.push({
      kind: "too-many-implants",
      severity: "warning",
      message: `The character has ${implants.used} implants that count against a limit of ${max.total}.`,
    });
  if (investedLimit !== undefined && investedUsed > investedLimit)
    problems.push({
      kind: "too-many-invested",
      severity: "warning",
      message: `The character has invested ${investedUsed} items, and the limit is ${investedLimit}.`,
    });
  return {
    value: {
      implants: { ...implants, max },
      invested: {
        used: investedUsed,
        max: investedLimit ?? 0,
        unverified: invested.some((i) => unverifiedItems.has(i.address)),
      },
    },
    problems,
  };
}

type ByAddress = ReadonlyMap<Address, PlacedItem>;

/** How many the items are together, each of a stack and the parts of each. */
const countOf = (items: readonly PlacedItem[], byAddress: ByAddress): number =>
  items.reduce((n, i) => n + copiesOf(i, byAddress), 0);

/**
 * The implants that count against the limit.
 *
 * Rules: Starfinder Player Core › Equipment › Augmentations › Implantation › Implant Limit
 * Modelling choice: an exemption for a number of copies covers the character's copies of that item together, whichever
 * they are.
 */
function implantsOf(
  { loadout, state, unverifiedItems }: Gear,
  byAddress: ByAddress,
): { used: number; unverified: boolean } {
  const counted: PlacedItem[] = [];
  const exempt = new Map<string, PlacedItem[]>();
  for (const item of loadout.items) {
    if (
      !item.placed ||
      item.effectiveState !== "implanted" ||
      !item.body?.augmentation ||
      item.implantExempt
    )
      continue;
    if (!isExempted(item, loadout, state)) {
      counted.push(item);
      continue;
    }
    const id = item.entity?.id ?? "";
    const same = exempt.get(id);
    if (same === undefined) exempt.set(id, [item]);
    else same.push(item);
  }
  let used = countOf(counted, byAddress);
  const doubted = (some: readonly PlacedItem[]) =>
    some.some((i) => unverifiedItems.has(i.address));
  let unverified = doubted(counted);
  for (const same of exempt.values()) {
    // An exemption without a number covers every copy; the schema refuses 0.
    const copies = same[0]?.body?.implantExemption?.copies || Infinity;
    const over = Math.max(0, countOf(same, byAddress) - copies);
    used += over;
    if (over > 0 && doubted(same)) unverified = true;
  }
  return { used, unverified };
}

/** Whether the item's own exemption covers one of its grade now. */
function isExempted(
  item: PlacedItem,
  loadout: Gear["loadout"],
  state: State,
): boolean {
  const exemption = item.body?.implantExemption;
  if (exemption === undefined) return false;
  const { grades, when } = exemption;
  return (
    (grades.length === 0 ||
      (item.grade !== undefined && grades.includes(item.grade))) &&
    (when === undefined ||
      evaluate(when, state, Number.POSITIVE_INFINITY, ownerOf(item, state), {
        loadout,
      }) === true)
  );
}
