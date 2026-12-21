/** The Bulk the character carries and its limits (BUILD-044), in integer tenths of a Bulk. */
import { create, equals, isFieldSet } from "@bufbuild/protobuf";
import {
  type Bulk,
  BulkKind,
  BulkSchema,
  Size,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  Activation,
  type ArmorStrength,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import {
  type ArmorStats,
  ArmorStatsSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/item_pb.js";
import { SelectorTarget } from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import {
  type Slot,
  SlotKind,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import { sizeAt } from "./body.ts";
import {
  bulkMadeFor,
  countedBy,
  limitFactor,
  partOfBody,
  printedBulk,
  stowedBulk,
  tenthsOf,
} from "./bulk-size.ts";
import type { Gear } from "./gear.ts";
import { type Address, copiesOf, wholeOf } from "./owned.ts";
import { computeStat } from "./pipeline.ts";
import type { PlacedItem } from "./place.ts";
import { capMessage } from "./problems.ts";
import { attributePart } from "./stats.ts";
import type {
  BuildProblem,
  BulkLine,
  BulkSheet,
  ModifierLine,
  Stat,
} from "./types.ts";

/** A number of tenths as it is, and as it would be without what is unverified (BUILD-026). */
interface Amount {
  readonly now: number;
  readonly sure: number;
}

/** The address of the body, as a place and as the item of the line of its slots. */
const BODY = "body";

/** The tenths of one Bulk. */
const TENTHS = 10;

const NOTHING: Amount = { now: 0, sure: 0 };

const both = (a: Amount, b: Amount, f: (x: number, y: number) => number) => ({
  now: f(a.now, b.now),
  sure: f(a.sure, b.sure),
});
const plus = (a: Amount, b: Amount): Amount => both(a, b, (x, y) => x + y);
const minus = (a: Amount, b: Amount): Amount => both(a, b, (x, y) => x - y);
const differs = ({ now, sure }: Amount): boolean => now !== sure;

/** A slot and the sum of what is in it. */
interface Room {
  readonly slot: Slot;
  /**
   * How much of its contents doesn't count, infinite when none of it does: by what it prints, then with each of the
   * modifiers added in turn.
   */
  readonly ignores: readonly [Amount, ...Amount[]];
  content: Amount;
}

/** What one `CONTAINER_IGNORED_BULK` modifier adds, in Bulk. */
interface More {
  readonly source: string;
  readonly amount: Amount;
}

/**
 * Whether the item has Bulk of its own, however little.
 *
 * Modelling choice: the Bulk printed for an item has that of the parts it comes with.
 */
const hasBulk = (item: PlacedItem): boolean =>
  (item.body !== undefined || item.custom !== undefined) &&
  wholeOf(item) === undefined &&
  !partOfBody(item);

/** An item the character carries. */
interface Node {
  /** The item with its final statistics. */
  readonly item: PlacedItem;
  readonly own: Amount;
  readonly rooms: readonly Room[];
  /** The slot it is in, when that one sums up its contents. A built-in part is in the slot its host is in. */
  readonly inside?: Room;
}

/** The character's size, and whether an unverified source decides it and with it how Bulk counts. */
interface CharacterSize {
  readonly size: Size;
  readonly doubted: boolean;
  /** The entity that gives it. */
  readonly source?: string;
}

/**
 * The size the character's Bulk counts by.
 *
 * Rules: Starfinder Player Core › Equipment › Items and Sizes › Bulk Conversions for Different Sizes
 * Modelling choice: a character without a size counts as Medium, for which the rules print every number.
 */
function characterSize({ state, sources, unverified }: Gear): CharacterSize {
  const size = sizeAt(state) || Size.MEDIUM;
  const ancestry = [...state.granted.values()]
    .map((g) => g.entity)
    .find((e) => e.body.case === "ancestry");
  const printed =
    ancestry?.body.case === "ancestry" ? ancestry.body.value.size : undefined;
  const ancestryDoubted = ancestry !== undefined && unverified.has(ancestry.id);
  /** The entities whose change counts from the ancestry's size. */
  const relative = new Set(
    sources
      .filter(
        ({ effect: { kind } }) =>
          kind.case === "setSize" && kind.value.to.case === "steps",
      )
      .map((s) => s.source),
  );
  const changes = (state.sizes ?? []).toSorted((a, b) => a.order - b.order);
  const sure =
    changes.findLast(
      ({ source }) =>
        !unverified.has(source) && !(ancestryDoubted && relative.has(source)),
    )?.size ?? (ancestryDoubted ? undefined : printed);
  const source = changes.at(-1)?.source ?? ancestry?.id;
  return {
    size,
    doubted: limitFactor(size) !== limitFactor(sure ?? Size.MEDIUM),
    ...(source === undefined ? {} : { source }),
  };
}

/** The `CONTAINER_IGNORED_BULK` modifiers, those that are sure first, so that the others add only what they leave. */
function moreIgnored({ sources, state, unverified }: Gear): readonly More[] {
  const { CONTAINER_IGNORED_BULK } = SelectorTarget;
  const all = sources.filter(
    ({ effect: { kind } }) =>
      kind.case === "modifier" &&
      kind.value.selector?.target === CONTAINER_IGNORED_BULK,
  );
  const of = (from: Gear["sources"]): Stat =>
    computeStat(
      "container-ignored-bulk",
      [],
      from,
      state,
      ({ target }) => target === CONTAINER_IGNORED_BULK,
      [],
      unverified,
    );
  const added = ({ status, value }: ModifierLine): number =>
    status === "applied" ? value : 0;
  const sure = [...of(all.filter((s) => !of([s]).unverified)).modifiers];
  return of(all)
    .modifiers.map((line): More => {
      const { source, effectId } = line;
      const at = sure.findIndex(
        (l) => l.source === source && l.effectId === effectId,
      );
      const [same] = at === -1 ? [] : sure.splice(at, 1);
      return {
        source,
        amount: {
          now: added(line),
          sure: same === undefined ? 0 : added(same),
        },
      };
    })
    .toSorted((a, b) => Number(differs(a.amount)) - Number(differs(b.amount)));
}

/** The `ArmorStrength` effects that always apply. */
interface StrengthEffects {
  readonly strength: number;
  readonly now: readonly ArmorStrength[];
  readonly sure: readonly ArmorStrength[];
}

function strengthEffects({ sources, state }: Gear): StrengthEffects {
  const of = (from: Gear["sources"]): ArmorStrength[] =>
    from.flatMap(({ effect: { activation, kind }, truth }) =>
      kind.case === "armorStrength" &&
      truth === true &&
      activation !== Activation.TOGGLED
        ? [kind.value]
        : [],
    );
  return {
    strength: state.attributes.strength,
    now: of(sources),
    sure: of(sources.filter((s) => !s.unverified)),
  };
}

/**
 * How much less Bulk the armor has while it is worn.
 *
 * Rules: Starfinder Player Core › Classes › Soldier › Class Features › Walking Armory
 * Modelling choice: only the Strength modifier with the effects' bonuses meets the requirement here, and Constitution
 * doesn't (RULING-038, RULING-053).
 * Modelling choice: only a printed value can be met, so armor that prints none keeps its Bulk; +0 is a printed value.
 */
function lessWhenWorn(
  armor: ArmorStats,
  effects: readonly ArmorStrength[],
  strength: number,
): number {
  const total = (of: (e: ArmorStrength) => number): number =>
    effects.reduce((n, e) => n + of(e), 0);
  const meets =
    isFieldSet(armor, ArmorStatsSchema.field.strengthRequirement) &&
    strength + total((e) => e.bonus) >= armor.strengthRequirement;
  return meets ? total((e) => e.reduceWornBulk) : 0;
}

/** The Bulk of one such item while it is worn, before the change for its size. */
function wornBulk(
  item: PlacedItem,
  effects: readonly ArmorStrength[],
  strength: number,
): Bulk | undefined {
  const bulk = printedBulk(item);
  const armor = item.body?.armor;
  if (armor === undefined || bulk?.kind !== BulkKind.VALUE || bulk.value <= 1)
    return bulk;
  const less = lessWhenWorn(armor, effects, strength);
  return create(BulkSchema, {
    kind: BulkKind.VALUE,
    value: Math.max(1, bulk.value - less),
  });
}

/**
 * What all the units of `copies` of an item count for a creature of size `creature`, without its contents.
 *
 * Rules: Starfinder Player Core › Equipment › Carrying and Using Items › Bulk
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › Bulk
 */
function ownTenths(
  item: PlacedItem,
  copies: number,
  creature: Size,
  effects: readonly ArmorStrength[],
  strength: number,
): number {
  if (!hasBulk(item)) return 0;
  const made =
    item.effectiveState === "worn"
      ? bulkMadeFor(wornBulk(item, effects, strength), item.size)
      : stowedBulk(item);
  const units = copies * (item.body?.unitSize || 1);
  return units * tenthsOf(countedBy(made, creature));
}

/**
 * Whether nothing in the slot counts outside it.
 *
 * Rules: Starfinder Player Core › Equipment › Magic Items › Specific Magic Items › Null Space Chamber
 * Modelling choice: an extradimensional space ignores all that it holds, and what a slot includes in its owner's Bulk
 * counts with the owner (RULING-050, RULING-054).
 */
const hidesContents = ({
  bulkIncluded,
  capacityBulk,
  ignoredBulk,
}: Slot): boolean =>
  bulkIncluded ||
  (capacityBulk !== undefined &&
    ignoredBulk !== undefined &&
    equals(BulkSchema, capacityBulk, ignoredBulk));

/**
 * How many tenths of its contents a slot ignores, with `more` Bulk from modifiers, for a creature whose limits are
 * multiplied by `factor`.
 *
 * Rules: Starfinder Player Core › Equipment › Tech Gear › Adventuring Gear
 * Modelling choice: what a container ignores changes with the size of who carries it (RULING-046).
 */
function ignoredTenths(slot: Slot, more: number, factor: number): number {
  if (hidesContents(slot)) return Number.POSITIVE_INFINITY;
  const { ignoredBulk, kind, count } = slot;
  if (ignoredBulk === undefined) return 0;
  const tenths =
    ignoredBulk.kind === BulkKind.LIGHT
      ? Math.floor(factor) + Math.floor(more * factor) * TENTHS
      : Math.floor((ignoredBulk.value + more) * factor) * TENTHS;
  return Math.max(0, tenths) * (kind === SlotKind.STORAGE ? count || 1 : 1);
}

/** What the slot takes off its contents, by what it prints and then by each modifier. */
const takenBy = ({ content, ignores }: Room): Amount[] => {
  let before = NOTHING;
  return ignores.map((upTo) => {
    const so = both(content, upTo, Math.min);
    const part = minus(so, before);
    before = so;
    return part;
  });
};
const taken = (room: Room): Amount => takenBy(room).reduce(plus);

/** What the contents of the slots count outside them. */
const left = (rooms: readonly Room[]): Amount =>
  rooms.reduce((n, r) => plus(n, minus(r.content, taken(r))), NOTHING);

/**
 * Every item that counts, each after the one it is in, and the slots of the body that have something in them.
 * A slot that hides its contents hides them here, unless what gives the slot is unverified.
 */
function walk(
  gear: Gear,
  { size }: CharacterSize,
  more: readonly More[],
): { nodes: readonly Node[]; body: readonly Room[] } {
  const { loadout, unverifiedItems, items: effective } = gear;
  const factor = limitFactor(size);
  /** The modifiers' sum after none of them, after the first, and so on. */
  const sums: [Amount, ...Amount[]] = [NOTHING];
  for (const { amount } of more)
    sums.push(plus(sums.at(-1) ?? NOTHING, amount));
  const armor = strengthEffects(gear);
  /** The slots that an unverified source grants. */
  const doubted = new Set(
    gear.sources.flatMap(({ effect: { kind }, unverified }) =>
      unverified && kind.case === "grantSlot" ? [kind.value.slot] : [],
    ),
  );

  const byAddress = new Map<Address, PlacedItem>();
  const builtIn = new Map<Address, PlacedItem[]>();
  for (const item of loadout.items) {
    byAddress.set(item.address, item);
    const whole = wholeOf(item);
    if (whole === undefined) continue;
    const parts = builtIn.get(whole);
    if (parts === undefined) builtIn.set(whole, [item]);
    else parts.push(item);
  }

  /** What `changed`, which is `item` with its final statistics, counts. */
  const ownOf = (item: PlacedItem, changed: PlacedItem): Amount => {
    const copies = copiesOf(item, byAddress);
    const now = ownTenths(changed, copies, size, armor.now, armor.strength);
    if (unverifiedItems.has(item.address)) return { now, sure: 0 };
    return {
      now,
      sure: ownTenths(changed, copies, size, armor.sure, armor.strength),
    };
  };
  const roomOf = (slot: Slot, host?: PlacedItem): Room => {
    const inBody = host === undefined;
    const ignored = (from: Slot, n: number): number =>
      ignoredTenths(from, inBody ? 0 : n, inBody ? 1 : factor);
    const unsure =
      doubted.has(slot) ||
      (host !== undefined && unverifiedItems.has(host.address));
    const upTo = (added: Amount): Amount => ({
      now: ignored(slot, added.now),
      sure: unsure ? 0 : ignored(slot, added.sure),
    });
    const [none, ...rest] = sums;
    return {
      slot,
      ignores: [upTo(none), ...rest.map(upTo)],
      content: NOTHING,
    };
  };
  const hidden = ({ ignores }: Room): boolean =>
    ignores[0].sure === Number.POSITIVE_INFINITY;

  const nodes: Node[] = [];
  const add = (item: PlacedItem | undefined, inside?: Room): void => {
    if (
      item === undefined ||
      item.notComputed ||
      item.effectiveState === "elsewhere" ||
      (inside !== undefined && hidden(inside))
    )
      return;
    const found = effective.get(item.address);
    const changed = found === undefined ? item : { ...item, body: found.body };
    nodes.push({
      item: changed,
      own: ownOf(item, changed),
      rooms: item.slots.map((s) => roomOf(s.slot, item)),
      ...(inside === undefined ? {} : { inside }),
    });
  };

  const body = new Map<Slot, Room>();
  for (const item of loadout.items) {
    if (item.host === undefined) add(item);
    else if (item.host === BODY && item.hostSlot !== undefined) {
      const { hostSlot } = item;
      const room = body.get(hostSlot) ?? roomOf(hostSlot);
      body.set(hostSlot, room);
      add(item, room);
    }
  }
  // `nodes` grows while this goes through it, so nesting of any depth needs no recursion.
  for (const { item, rooms, inside } of nodes) {
    item.slots.forEach(({ occupants }, i) => {
      for (const address of occupants) add(byAddress.get(address), rooms[i]);
    });
    for (const part of builtIn.get(item.address) ?? []) add(part, inside);
  }
  return { nodes, body: [...body.values()] };
}

/**
 * One limit: the base and Strength with its modifiers, then the size.
 *
 * Rules: Starfinder Player Core › Equipment › Carrying and Using Items › Bulk › Bulk Limits
 * Rules: Starfinder Player Core › Equipment › Items and Sizes › Bulk Conversions for Different Sizes › Bulk Conversions
 * Modelling choice: the size multiplies the limit with everything that changes it, rounded down (RULING-051).
 */
function limit(
  id: "encumbered" | "maximum",
  base: number,
  { sources, state, unverified }: Gear,
  { size, doubted, source }: CharacterSize,
): Stat {
  const stat = computeStat(
    id,
    [{ label: "base", value: base }, attributePart(state, "strength")],
    sources,
    state,
    ({ target, key }) => target === SelectorTarget.BULK_LIMIT && key === id,
    [],
    unverified,
  );
  const factor = limitFactor(size);
  const total = Math.floor(stat.total * factor);
  return {
    ...stat,
    total,
    base:
      factor === 1
        ? stat.base
        : [
            ...stat.base,
            {
              label: "size",
              value: total - stat.total,
              ...(source === undefined ? {} : { source }),
            },
          ],
    unverified: stat.unverified || doubted,
  };
}

/**
 * The Bulk the character carries, line by line, with a warning for each limit it is over.
 *
 * Rules: Starfinder Player Core › Equipment › Carrying and Using Items › Bulk
 */
export function carriedBulk(gear: Gear): {
  value: BulkSheet;
  problems: readonly BuildProblem[];
} {
  const size = characterSize(gear);
  const more = moreIgnored(gear);
  const { nodes, body } = walk(gear, size, more);
  for (const { own, rooms, inside } of nodes.toReversed())
    if (inside !== undefined)
      inside.content = plus(inside.content, plus(own, left(rooms)));

  const byItem = new Map<Address, BulkLine>();
  let sum = 0;
  const addLine = (item: string, own: Amount, rooms: readonly Room[]): void => {
    const takes = rooms.map(takenBy);
    const unverified =
      differs(own) || rooms.some((room) => differs(taken(room)));
    const ignored = [undefined, ...more.map((m) => m.source)].flatMap(
      (source, i) => {
        const parts = takes.map((t) => t[i] ?? NOTHING);
        const { now } = parts.reduce(plus, NOTHING);
        return now === 0
          ? []
          : [
              {
                value: now / TENTHS,
                ...(source === undefined ? {} : { source }),
                unverified: parts.some(differs) || size.doubted,
              },
            ];
      },
    );
    sum += own.now - rooms.reduce((n, room) => n + taken(room).now, 0);
    if (unverified || own.now !== 0 || ignored.length > 0)
      byItem.set(item, {
        item,
        bulk: own.now / TENTHS,
        ignored,
        unverified: unverified || size.doubted,
      });
  };
  addLine(BODY, NOTHING, body);
  for (const { item, own, rooms } of nodes) addLine(item.address, own, rooms);
  const lines = [BODY, ...gear.loadout.items.map((i) => i.address)].flatMap(
    (address) => byItem.get(address) ?? [],
  );

  const carried = Math.floor(sum / TENTHS);
  const encumbered = limit("encumbered", 5, gear, size);
  const maximum = limit("maximum", 10, gear, size);
  const over = (
    kind: "encumbered" | "over-maximum",
    { total }: Stat,
    what: string,
  ): BuildProblem[] =>
    carried > Math.max(0, total)
      ? [
          {
            kind,
            severity: "warning",
            message: capMessage(
              `You carry ${carried} Bulk; more than ${total} ${what}.`,
            ),
          },
        ]
      : [];
  return {
    value: {
      carried,
      unverified:
        lines.some((l) => l.unverified) ||
        (size.doubted && nodes.some((n) => hasBulk(n.item))),
      encumbered,
      maximum,
      lines,
    },
    problems: [
      ...over("encumbered", encumbered, "makes you encumbered"),
      ...over("over-maximum", maximum, "is more than you can carry"),
    ],
  };
}
