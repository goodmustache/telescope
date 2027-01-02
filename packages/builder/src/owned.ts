// What the character owns (BUILD-033): the items the graph granted, the inventory and the parts built into either, as
// one list. Placement, item options, Bulk, AC and Strikes read it.
import { clone, isFieldSet } from "@bufbuild/protobuf";
import {
  ItemGrade,
  ItemGradeSchema,
  Size,
  SizeSchema,
  type Trait,
  WeaponCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  Activation,
  type ChoicePreset,
  type Effect,
  type GrantEntity,
  ItemCharge,
  type WeaponConfig,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import {
  type ItemBody,
  ItemBodySchema,
  type ItemVariant,
  ItemVariantSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/item_pb.js";
import {
  type ItemMatch,
  ItemState as SchemaState,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import type {
  Acquired,
  CharacterFile,
  Choice,
  CustomItem,
  GrantedGearEntry,
  InventoryEntry,
  ItemState,
} from "@telescope/character";
import { type AccessGrant, isDoubtedItem } from "./access.ts";
import { sizeAt } from "./body.ts";
import { withItemPicks } from "./item-choices.ts";
import { compareStrings, ownerChoiceKey } from "./keys.ts";
import { type Carrier, type ItemView, itemMatches } from "./match.ts";
import { evaluate, readsLoadout } from "./predicate.ts";
import { dataProblem, ofEffect, show } from "./slots.ts";
import {
  type GrantedCopy,
  instanceKey,
  standingInstances,
  type OwnedEntry,
  type Owner,
  type State,
} from "./state.ts";
import { hasBadGearTerm } from "./training.ts";
import type { BuildProblem, Pick } from "./types.ts";

/**
 * An inventory entry's `id`, `granted:<item id>`, `granted:<item id>@<via>`, or a host's address followed by
 * `+<part id>`, any number of times. The `via` is the grant's, or its grantor's id, or the copy's own, which ends in
 * `<grantor>/<effect id>@1`, or `<grantor>/<effect id>-<n>@1` for a further one. Character files store addresses
 * (CHAR-014), so each must be one a file can hold and must not depend on unrelated data.
 */
export type Address = string;

/** One thing the character owns (BUILD-033). */
export interface OwnedItem {
  readonly address: Address;
  readonly origin: "inventory" | "granted" | "built-in";
  /** Unset for a custom item, and for an entry whose item the ruleset lacks. */
  readonly entity?: Entity;
  readonly custom?: CustomItem;
  /** The item's data with its grade's replacements; on a granted item `ModifyItem.grade` replaces statistics only. */
  readonly body?: ItemBody;
  /** The effects of its grade, whether or not they apply. */
  readonly effects: readonly Effect[];
  /** The traits of its grade. */
  readonly traits: readonly Trait[];

  /** The graph applied its passive effects and opened its choices. */
  readonly viaGraph: boolean;
  /** Unset: the place gives it. */
  readonly state?: ItemState;
  readonly invested: boolean;
  /** Its printed traits have the invested trait, whatever an effect makes of them. */
  readonly needsInvesting: boolean;
  readonly quantity: number;
  readonly shoddy: boolean;
  /** Unset: the item has no grade. */
  readonly grade?: ItemGrade;
  /** The size it is made for. */
  readonly size: Size;
  /** It is on a companion, itself or through what it is in. */
  readonly notComputed: boolean;
  /** Its grade or material has statistics the builder does not compute, so it has the base numbers. */
  readonly baseNumbers?: true;
  /** What it is placed in: an address, `body` or `companion:<id>`. */
  readonly in?: string;
  readonly slot?: string;
  /** Whose choices its `fromChoice` presets read: what granted it, or the item a part is built into. */
  readonly grantor?: Owner;
  /** `UNSPECIFIED` for what no grant gave. */
  readonly charge: ItemCharge;
  readonly implantExempt: boolean;
  /** The item before a `grantedGear` upgrade. */
  readonly original?: { readonly entity: Entity; readonly grade?: ItemGrade };
  readonly weaponConfig?: WeaponConfig;
  readonly acquired: Acquired;
  /** The presets of the grant or the built-in part; empty once the item is replaced. */
  readonly presets: readonly ChoicePreset[];
  readonly choices: readonly Choice[];
}

/** The item that this one came with and is still part of, not in one of its slots, though neither has a place. */
export function wholeOf(item: OwnedItem): Address | undefined {
  const whole = item.address.slice(0, item.address.lastIndexOf("+"));
  return item.origin === "built-in" &&
    item.slot === undefined &&
    item.in === whole
    ? whole
    : undefined;
}

/** The item the part at the address is built into. */
export const hostOf = <T extends OwnedItem>(
  address: Address,
  byAddress: ReadonlyMap<Address, T>,
): T | undefined =>
  byAddress.get(address.slice(0, Math.max(0, address.lastIndexOf("+"))));

/**
 * How many of the item there are.
 *
 * Modelling choice: each of a stack has the parts built into it, so a part that is moved out, replaced, implanted or
 * invested is so in each.
 */
export function copiesOf(
  item: OwnedItem,
  byAddress: ReadonlyMap<Address, OwnedItem>,
): number {
  const host =
    item.origin === "built-in" ? hostOf(item.address, byAddress) : undefined;
  return item.quantity * (host === undefined ? 1 : copiesOf(host, byAddress));
}

/**
 * What carries the effects and choices of `item`: the graph's copy when the graph applied it, else the item at its
 * address. A copy the graph skipped, because the file replaces it or its grade has its own effects, carries nothing.
 */
export function ownerOf(
  item: {
    readonly address: Address;
    readonly entity?: Entity;
    readonly viaGraph: boolean;
  },
  state: State,
): Owner {
  const copy = item.viaGraph ? state.copies?.get(item.address) : undefined;
  return copy?.owner ?? { entityId: item.entity?.id ?? "", via: item.address };
}

/** An effect the player has to judge: `source` is the entity that has it, `via` its instance or its item's address. */
export interface GearNote {
  readonly effect: Effect;
  readonly source: string;
  readonly via?: string;
}

export interface Owned {
  readonly items: readonly OwnedItem[];
  /** The addresses of the items that stand unverified by themselves, whatever grades there are. */
  readonly unverified: ReadonlySet<Address>;
  /** The addresses of the items that change the grade of others. */
  readonly regraders: ReadonlySet<Address>;
  readonly problems: readonly BuildProblem[];
  readonly notes: readonly GearNote[];
}

type ItemEntity = Entity & {
  body: { case: "item"; value: ItemBody };
};

const isItem = (e: Entity | undefined): e is ItemEntity =>
  e?.body.case === "item";

/** `{ [key]: value }`, or nothing for an undefined value. */
const opt = <K extends string, V>(
  key: K,
  value: V | undefined,
): { readonly [P in K]?: V } =>
  value === undefined ? {} : ({ [key]: value } as { readonly [P in K]: V });

const distinct = <T>(values: readonly T[], key: (value: T) => string): T[] => [
  ...new Map(values.map((v) => [key(v), v])).values(),
];

const gearByAddress = (
  file: CharacterFile,
): ReadonlyMap<Address, GrantedGearEntry> => {
  const entries = new Set(file.inventory.map((e) => e.id));
  return new Map(
    file.grantedGear.filter((g) => !entries.has(g.of)).map((g) => [g.of, g]),
  );
};

// ---- Grades ----------------------------------------------------------------------------------------------------

const GRADES: ReadonlyMap<string, ItemGrade> = new Map(
  ItemGradeSchema.values
    .filter((v) => v.number !== 0)
    .map((v) => [v.localName.toLowerCase(), v.number]),
);

const SIZES: ReadonlyMap<string, Size> = new Map(
  SizeSchema.values
    .filter((v) => v.number !== 0)
    .map((v) => [v.localName.toLowerCase(), v.number]),
);

const setGrade = (grade: ItemGrade | undefined): ItemGrade | undefined =>
  grade === ItemGrade.UNSPECIFIED ? undefined : grade;

const variantOf = (
  body: ItemBody,
  grade: ItemGrade | undefined,
): ItemVariant | undefined => body.variants.find((v) => v.grade === grade);

/**
 * The grade of an item nothing gives one: the lowest it lists, else its base grade, else commercial for a weapon,
 * armor or shield.
 *
 * Rules: Starfinder Player Core › Equipment › Improving Equipment › Grades of Equipment
 * Rules: Starfinder Tech Core › Tech Gear › Weapons
 */
function defaultGrade(body: ItemBody): ItemGrade | undefined {
  const listed = body.variants
    .map((v) => v.grade)
    .filter((g) => g !== ItemGrade.UNSPECIFIED);
  if (listed.length > 0) return Math.min(...listed);
  if (body.baseGrade !== ItemGrade.UNSPECIFIED) return body.baseGrade;
  return body.weapon !== undefined ||
    body.armor !== undefined ||
    body.shield !== undefined
    ? ItemGrade.COMMERCIAL
    : undefined;
}

/** Whether the book doesn't print the item's statistics at `grade`. */
const isUnprinted = (
  body: ItemBody | undefined,
  grade: ItemGrade | undefined,
): boolean =>
  body !== undefined &&
  grade !== undefined &&
  variantOf(body, grade) === undefined &&
  grade !== body.baseGrade &&
  grade !== defaultGrade(body);

/** By the item's data, then by both grades: the copy is the costly part of a pass over the items. */
const gradedBodies = new WeakMap<ItemBody, Map<string, ItemBody>>();

/** `regradedBody`, worked out once for each item of the ruleset and pair of grades. Callers must not change it. */
function gradedBody(
  body: ItemBody,
  grade: ItemGrade | undefined,
  listGrade: ItemGrade | undefined,
): ItemBody {
  const known = gradedBodies.get(body) ?? new Map<string, ItemBody>();
  gradedBodies.set(body, known);
  const key = `${grade ?? ""}/${listGrade ?? ""}`;
  const graded = known.get(key) ?? regradedBody(body, grade, listGrade);
  known.set(key, graded);
  return graded;
}

/**
 * The item's data with what its grades replace: the statistics of `grade`, and the slots and parts of `listGrade`.
 * Whatever a variant sets replaces the item's whole.
 *
 * Rules: Starfinder Player Core › Equipment › Improving Equipment › Grades of Equipment
 */
function regradedBody(
  body: ItemBody,
  grade: ItemGrade | undefined,
  listGrade: ItemGrade | undefined,
): ItemBody {
  const out = clone(ItemBodySchema, body);
  const stats = variantOf(body, grade);
  if (stats !== undefined) {
    if (isFieldSet(stats, ItemVariantSchema.field.level))
      out.level = stats.level;
    if (stats.price !== undefined) out.price = stats.price;
    if (stats.weapon !== undefined) out.weapon = stats.weapon;
    if (stats.armor !== undefined) out.armor = stats.armor;
    if (stats.shield !== undefined) out.shield = stats.shield;
    if (stats.bulk !== undefined) out.bulk = stats.bulk;
  }
  const lists = variantOf(body, listGrade);
  if (lists !== undefined) {
    if (lists.slots.length > 0) out.slots = lists.slots;
    if (lists.builtIn.length > 0) out.builtIn = lists.builtIn;
  }
  return out;
}

const gradedList = <T>(
  own: readonly T[],
  variant: readonly T[] | undefined,
): readonly T[] =>
  variant === undefined || variant.length === 0 ? own : variant;

/** An item as a match reads it: the statistics of `grade`, the lists of `listGrade` (`gradedBody`). */
const viewOf = (
  { id, traits, body: { value: body } }: ItemEntity,
  grade: ItemGrade | undefined,
  listGrade: ItemGrade | undefined,
): ItemView => {
  const graded = gradedBody(body, grade, listGrade);
  return {
    itemId: id,
    ...(body.baseItemId === "" ? {} : { baseItemId: body.baseItemId }),
    body: graded,
    traits: gradedList(traits, variantOf(body, listGrade)?.traits),
    level: graded.level,
    ...opt("grade", grade),
    installedIds: [],
  };
};

/**
 * An item of the rules as a choice's filter reads it: at its default grade (BUILD-016), or at the one a grant gives it.
 * Undefined for a non-item.
 */
export function listedView(
  entity: Entity,
  given?: ItemGrade,
): ItemView | undefined {
  if (!isItem(entity)) return undefined;
  const grade = setGrade(given) ?? defaultGrade(entity.body.value);
  return viewOf(entity, grade, grade);
}

/**
 * The inventory as a choice of owned items reads it (BUILD-016), by entry id.
 *
 * Modelling choice: the graph can't wait for the items the character ends up with, so an entry has the grade the file
 * gives it and holds what the file puts in it and the parts it is sold with.
 */
export function ownedEntries(
  file: CharacterFile,
  entities: ReadonlyMap<string, Entity>,
): ReadonlyMap<string, OwnedEntry> {
  const inside = Map.groupBy(file.inventory, (e) => e.in);
  return new Map(
    file.inventory.map((entry): [string, OwnedEntry] => {
      if (entry.item === undefined) return [entry.id, "custom"];
      const entity = entities.get(entry.item);
      if (!isItem(entity)) return [entry.id, "missing"];
      const grade =
        GRADES.get(entry.grade ?? "") ?? defaultGrade(entity.body.value);
      const view = viewOf(entity, grade, grade);
      return [
        entry.id,
        {
          ...view,
          address: entry.id,
          installedIds: [
            ...view.body.builtIn.map((part) => part.itemId),
            ...(inside.get(entry.id) ?? []).flatMap((e) => e.item ?? []),
          ],
        },
      ];
    }),
  );
}

// ---- Places ----------------------------------------------------------------------------------------------------

const STATES: ReadonlyMap<SchemaState, ItemState> = new Map([
  [SchemaState.WORN, "worn"],
  [SchemaState.HELD, "held"],
  [SchemaState.WIELDED, "wielded"],
  [SchemaState.CARRIED, "carried"],
  [SchemaState.IMPLANTED, "implanted"],
  [SchemaState.ELSEWHERE, "elsewhere"],
]);

/** Where an item is. With `in`, an unset state is the place's; without it, the item's default. */
interface Where {
  readonly in?: string;
  readonly slot?: string;
  readonly state?: ItemState;
}

const COMPANION = "companion:";
const INVESTED = "invested";

function grantWhere(grant: GrantEntity | undefined): Where {
  if (grant === undefined) return {};
  const { place } = grant;
  const host =
    place?.host.case === "itemId"
      ? `granted:${place.host.value}`
      : place?.host.case === "body" && place.host.value
        ? "body"
        : undefined;
  return {
    ...opt("state", STATES.get(grant.state)),
    ...(host === undefined ? {} : { in: host }),
    ...(host === undefined || place === undefined || place.slot === ""
      ? {}
      : { slot: place.slot }),
  };
}

const entryWhere = (entry: InventoryEntry): Where =>
  entry.in === undefined || entry.in === "none"
    ? { state: entry.state ?? "carried" }
    : {
        in: entry.in,
        ...opt("slot", entry.slot),
        ...opt("state", entry.state),
      };

/** `base` with what the file's `grantedGear` entry says. A place it gives leaves nothing of the old one. */
function upgradedWhere(base: Where, gear: GrantedGearEntry | undefined): Where {
  if (gear === undefined) return base;
  if (gear.in === "none") return { state: gear.state ?? "carried" };
  if (gear.in !== undefined)
    return {
      in: gear.in,
      ...opt("slot", gear.slot),
      ...opt("state", gear.state),
    };
  return {
    ...opt("in", base.in),
    ...opt(
      "slot",
      base.in === undefined ? undefined : (gear.slot ?? base.slot),
    ),
    ...opt("state", gear.state ?? base.state),
  };
}

/** An item or a part with the grade it is listed with; `exact` when no feat can change its built-in parts. */
interface Host {
  readonly item: string;
  readonly grade?: ItemGrade;
  readonly exact: boolean;
}

/**
 * Whether an address names a built-in part, at any depth, of an item the file or a grant gives.
 *
 * A feat may still change the grade of a bought item or of a part, and with it the parts it has, which only the final
 * graph tells. So the parts of each grade such an item lists count.
 */
function partReader(
  copies: ReadonlyMap<Address, GrantedCopy>,
  entities: ReadonlyMap<string, Entity>,
  entries: ReadonlyMap<Address, InventoryEntry>,
  gear: ReadonlyMap<Address, GrantedGearEntry>,
): (address: Address) => boolean {
  const upgraded = (host: Host, address: Address): Host => {
    const entry = gear.get(address);
    const grade = GRADES.get(entry?.grade ?? "");
    const item = entry?.item;
    return {
      ...host,
      ...(item !== undefined && isItem(entities.get(item)) ? { item } : {}),
      ...(grade === undefined ? {} : { grade, exact: true }),
    };
  };
  const partsOf = (host: Host, id: string): Host[] => {
    const entity = entities.get(host.item);
    if (!isItem(entity)) return [];
    const body = entity.body.value;
    const grades = [
      host.grade ?? defaultGrade(body),
      ...(host.exact ? [] : body.variants.map((v) => v.grade)),
    ];
    return grades.flatMap((grade) => {
      const part = gradedList(
        body.builtIn,
        variantOf(body, grade)?.builtIn,
      ).find((p) => p.id === id);
      return part !== undefined && isItem(entities.get(part.itemId))
        ? [
            {
              item: part.itemId,
              ...opt("grade", setGrade(part.grade)),
              exact: false,
            },
          ]
        : [];
    });
  };
  const rootAt = (address: Address): Host | undefined => {
    const item = entries.get(address)?.item;
    if (item !== undefined)
      return {
        item,
        ...opt("grade", GRADES.get(entries.get(address)?.grade ?? "")),
        exact: false,
      };
    const copy = copies.get(address);
    return (
      copy &&
      upgraded(
        {
          item: copy.entity.id,
          ...opt("grade", setGrade(copy.grant?.grade)),
          exact: true,
        },
        address,
      )
    );
  };
  return (address) => {
    const [first = "", ...ids] = address.split("+");
    const root = rootAt(first);
    let at = first;
    let hosts = root === undefined ? [] : [root];
    for (const id of ids) {
      at += `+${id}`;
      const parts = hosts.flatMap((host) => partsOf(host, id));
      hosts = distinct(
        parts.map((part) => upgraded(part, at)),
        (h) => JSON.stringify([h.item, h.grade, h.exact]),
      );
      if (hosts.length === 0) return false;
    }
    return ids.length > 0;
  };
}

type Away = "companion" | "elsewhere" | undefined;

/**
 * Whether the item at an address is not with the character: on a companion or elsewhere, itself or through what it is
 * placed in. It reads the file, the grants and the ruleset alone, so the graph can ask before any item is placed. An unknown host
 * and a loop of hosts are not away: placement reports them.
 */
function awayReader(
  file: CharacterFile,
  copies: ReadonlyMap<Address, GrantedCopy>,
  entities: ReadonlyMap<string, Entity>,
): (address: Address) => Away {
  const gear = gearByAddress(file);
  const entries = new Map(file.inventory.map((e) => [e.id, e]));
  const whereAt = (address: Address): Where => {
    const entry = entries.get(address);
    if (entry !== undefined) return entryWhere(entry);
    const copy = copies.get(address);
    const base =
      copy === undefined
        ? { in: address.slice(0, address.lastIndexOf("+")) }
        : grantWhere(copy.grant);
    return upgradedWhere(base, gear.get(address));
  };
  const isPart = partReader(copies, entities, entries, gear);
  // A `grantedGear` entry says nothing of an item that isn't there.
  const exists = (address: Address): boolean =>
    entries.has(address) || copies.has(address) || isPart(address);
  // Every address on a walk ends where the walk ends, so a deep chain is walked once, not once for each item in it.
  const known = new Map<Address, Away>();
  const walk = (start: Address): Away => {
    const seen = new Set<Address>();
    let address = start;
    while (!seen.has(address)) {
      if (known.has(address)) return known.get(address);
      if (address.startsWith(COMPANION)) return "companion";
      if (!exists(address)) return undefined;
      seen.add(address);
      const where = whereAt(address);
      if (where.in === undefined)
        return where.state === "elsewhere" ? "elsewhere" : undefined;
      address = where.in;
    }
    return undefined;
  };
  return (start) => {
    const away = walk(start);
    let address: Address | undefined = start;
    while (
      address !== undefined &&
      !address.startsWith(COMPANION) &&
      !known.has(address)
    ) {
      known.set(address, away);
      address = exists(address) ? whereAt(address).in : undefined;
    }
    return away;
  };
}

/**
 * The granted items whose effects and choices the graph must skip (BUILD-002), as a function of the copies granted so
 * far: those the file replaces, whose grade in the file, in the grant or by default has its own effects, or that are
 * away. Their effects apply with the other owned items' instead.
 */
export function skippedOriginals(
  file: CharacterFile,
  entities: ReadonlyMap<string, Entity>,
): (copies: ReadonlyMap<Address, GrantedCopy>) => ReadonlySet<Address> {
  const gear = gearByAddress(file);
  return (copies) => {
    const away = awayReader(file, copies, entities);
    const skipped = new Set<Address>();
    for (const { address, entity, grant } of copies.values()) {
      if (!isItem(entity)) continue;
      const entry = gear.get(address);
      const body = entity.body.value;
      const grade =
        GRADES.get(entry?.grade ?? "") ??
        setGrade(grant?.grade) ??
        defaultGrade(body);
      if (
        (entry?.item !== undefined &&
          entry.item !== entity.id &&
          isItem(entities.get(entry.item))) ||
        (variantOf(body, grade)?.effects.length ?? 0) > 0 ||
        away(address) !== undefined
      )
        skipped.add(address);
    }
    return skipped;
  };
}

// ---- Grade changes ---------------------------------------------------------------------------------------------

/** A `ModifyItem.grade` that applies. */
interface GradeChange {
  readonly items: ItemMatch;
  readonly grade: ItemGrade;
  readonly picks: (choiceId: string) => readonly Pick[];
  /** What has it is unverified. */
  readonly unverified: boolean;
  /** The owned item that carries it. */
  readonly carrier?: Carrier;
}

const changesGrade = (effect: Effect): boolean =>
  effect.kind.case === "modifyItem" &&
  effect.kind.value.grade !== ItemGrade.UNSPECIFIED &&
  effect.kind.value.items !== undefined;

/**
 * The grade changes of one entity's or item's effects that apply.
 *
 * Modelling choice: a grade decides which items, parts and effects there are, so its `when` reads only the final
 * graph, and one that needs the loadout is a data fault instead of a fixed point.
 */
function gradeChanges(
  effects: readonly Effect[],
  owner: Owner,
  state: State,
  picks: GradeChange["picks"],
  unverified: boolean,
  address: Address | undefined,
): { changes: GradeChange[]; problems: BuildProblem[]; notes: GearNote[] } {
  const changes: GradeChange[] = [];
  const problems: BuildProblem[] = [];
  const notes: GearNote[] = [];
  const carrier =
    address === undefined ? undefined : { itemId: owner.entityId, address };
  for (const effect of effects) {
    if (effect.kind.case !== "modifyItem" || !changesGrade(effect)) continue;
    const { items, grade } = effect.kind.value;
    if (items === undefined) continue;
    const { activation, when } = effect;
    const always =
      activation === Activation.PASSIVE || activation === Activation.TOGGLED;
    // Nothing but an item is worn or held, which `build` reports for the whole entity (BUILD-029).
    if (!always && state.entities.get(owner.entityId)?.body.case !== "item")
      continue;
    if (!always || readsLoadout(when)) {
      problems.push(
        ofEffect(
          effect,
          dataProblem(
            owner.entityId,
            `${show(owner.entityId)} changes the grade of items depending on how gear is worn, held or placed, which a grade can't; the change is skipped.`,
          ),
        ),
      );
      continue;
    }
    const truth =
      when === undefined ||
      evaluate(when, state, Number.POSITIVE_INFINITY, owner);
    if (truth === false) continue;
    if (activation === Activation.TOGGLED || truth === "situational")
      notes.push({
        effect,
        source: owner.entityId,
        ...opt("via", owner.via),
      });
    else
      changes.push({
        items,
        grade,
        picks,
        unverified,
        ...opt("carrier", carrier),
      });
  }
  return { changes, problems, notes };
}

/** The grade changes of the granted entities whose effects the graph applied, in application order. */
function grantedGradeChanges(
  state: State,
  {
    without,
    unverifiedOwners,
  }: globalThis.Pick<Required<CollectOptions>, "without" | "unverifiedOwners">,
): ReturnType<typeof gradeChanges> & { regraders: Address[] } {
  const copies = new Map(
    [...(state.copies?.values() ?? [])].map((c) => [instanceKey(c.owner), c]),
  );
  const regraders: Address[] = [];
  const all = standingInstances(state)
    .filter(({ owner }) => copies.get(instanceKey(owner))?.skipped !== true)
    .toSorted((a, b) => a.order - b.order)
    .map(({ owner }) => {
      const key = instanceKey(owner);
      const address = copies.get(key)?.address;
      const found = gradeChanges(
        state.entities.get(owner.entityId)?.effects ?? [],
        owner,
        state,
        (id) => state.choicePicks.get(ownerChoiceKey(owner, id)) ?? [],
        unverifiedOwners.has(key),
        address,
      );
      if (address === undefined) return found;
      if (without.has(address)) return { ...found, changes: [], notes: [] };
      if (found.changes.length > 0) regraders.push(address);
      return found;
    });
  return {
    changes: all.flatMap((r) => r.changes),
    problems: all.flatMap((r) => r.problems),
    notes: all.flatMap((r) => r.notes),
    regraders,
  };
}

// ---- The list --------------------------------------------------------------------------------------------------

/** An item before its `grantedGear` entry, its grade and its parts are worked out. */
interface Seed extends Where {
  readonly address: Address;
  readonly origin: OwnedItem["origin"];
  readonly entity?: Entity;
  readonly custom?: CustomItem;
  readonly grade?: ItemGrade;
  readonly size: Size;
  readonly entry?: InventoryEntry;
  readonly copy?: GrantedCopy;
  readonly grantor?: Owner;
  readonly presets: readonly ChoicePreset[];
  /** The ids of the items it is built into, outermost first. */
  readonly hosts: readonly string[];
}

const defaultState = (body: ItemBody | undefined): ItemState => {
  if (body?.augmentation === true) return "implanted";
  if (body?.armor !== undefined) return "worn";
  return body?.weapon?.category === WeaponCategory.UNARMED
    ? "wielded"
    : "carried";
};

const itemProblem = (
  kind: "data" | "not-computed" | "orphaned-pick",
  item: Address,
  message: string,
): BuildProblem => ({
  kind,
  severity: kind === "not-computed" ? "warning" : "error",
  item,
  message,
});

/** A problem, or an address with no item because of a fault, which is a problem too unless the ruleset reports it. */
interface Fault {
  readonly problem?: BuildProblem;
  readonly cut?: Address;
}

/** What the grade of an owned item doesn't change. */
interface Fixed {
  readonly seed: Seed;
  readonly gear: GrantedGearEntry | undefined;
  readonly entity: Entity | undefined;
  /** Another item, which the file names, stands in for the granted one. */
  readonly replaced: boolean;
  /** The grade before any change. */
  readonly listed: ItemGrade | undefined;
  /** The granted item, when the file upgrades it. */
  readonly original: OwnedItem["original"];
  /**
   * It stands unverified by itself (BUILD-033): an uncommon or rarer item that was bought or stands in for a granted
   * one, one granted by something unverified, or what is built into any of them.
   */
  readonly doubted: boolean;
  readonly faults: readonly Fault[];
}

/** An owned item, with the faults of its grade and its built-in parts in the order they were found. */
interface Node extends Fixed {
  item: OwnedItem;
  contents: (Fault | Node)[];
}

/** The changes of grade so far, in order, by the items they name. */
class ChangeIndex {
  private count = 0;
  private readonly named = new Map<string, [number, GradeChange][]>();
  /** Those that only describe the items they change. */
  private readonly others: [number, GradeChange][] = [];

  add(change: GradeChange): void {
    const numbered: [number, GradeChange] = [this.count++, change];
    const { itemIds } = change.items;
    if (itemIds.length === 0) this.others.push(numbered);
    for (const id of itemIds) {
      const known = this.named.get(id);
      if (known === undefined) this.named.set(id, [numbered]);
      else known.push(numbered);
    }
  }

  /** The changes that may match an item with these `ids`. One that names both is there twice in a row. */
  of(ids: readonly string[]): GradeChange[] {
    if (this.count === 0) return [];
    return [this.others, ...ids.map((id) => this.named.get(id) ?? [])]
      .flat()
      .toSorted(([a], [b]) => a - b)
      .map(([, change]) => change);
  }
}

/** The ids by which a match's `item_ids` finds an item. */
const idsOf = ({ id, body }: ItemEntity): string[] =>
  body.value.baseItemId === "" ? [id] : [id, body.value.baseItemId];

/** Everything owned, with the grade changes known so far. */
class Collection {
  private readonly roots: Node[] = [];
  private readonly nodes = new Map<Address, Node>();
  /** The nodes whose grade can change. */
  private readonly changeable = new Set<Node>();
  /** The same nodes by `idsOf`. */
  private readonly byId = new Map<string, Set<Node>>();
  private readonly changes = new ChangeIndex();
  private readonly gear: ReadonlyMap<Address, GrantedGearEntry>;
  private readonly characterSize: Size;

  constructor(
    private readonly file: CharacterFile,
    private readonly state: State,
    private readonly away: (address: Address) => Away,
    private readonly unverifiedOwners: ReadonlySet<string>,
    changes: readonly GradeChange[],
    /** Leaves out the items that are unverified by themselves, with what is built into them. */
    private readonly onlyVerified: boolean,
    private readonly access: readonly AccessGrant[],
  ) {
    this.gear = gearByAddress(file);
    // Modelling choice: a character without a size has gear made for a Medium creature, as most is.
    this.characterSize = sizeAt(state) || Size.MEDIUM;
    for (const change of changes) this.changes.add(change);
    for (const copy of state.copies?.values() ?? []) this.addCopy(copy);
    for (const entry of file.inventory) this.addEntry(entry);
  }

  at(address: Address): Node | undefined {
    return this.nodes.get(address);
  }

  /** The nodes, each followed by those of its built-in parts. */
  all(from: readonly (Fault | Node)[] = this.roots, into: Node[] = []): Node[] {
    for (const found of from)
      if ("seed" in found) {
        into.push(found);
        this.all(found.contents, into);
      }
    return into;
  }

  items(): OwnedItem[] {
    return this.all().map((node) => node.item);
  }

  problems(): BuildProblem[] {
    const faultsOf = (found: Fault | Node): readonly Fault[] =>
      "seed" in found
        ? [...found.faults, ...found.contents.flatMap(faultsOf)]
        : [found];
    const faults = this.roots.flatMap(faultsOf);
    return [
      ...faults.flatMap(({ problem }) => problem ?? []),
      ...this.orphans(faults.flatMap(({ cut }) => cut ?? [])),
    ];
  }

  /**
   * Makes further changes, after those so far, and builds again only the items whose grade they change, with their
   * built-in parts. Returns the addresses of what it built.
   */
  regrade(changes: readonly GradeChange[]): readonly Address[] {
    const reached = new Map<Node, GradeChange[]>();
    for (const change of changes) {
      this.changes.add(change);
      const { itemIds } = change.items;
      const found =
        itemIds.length === 0
          ? [this.changeable]
          : itemIds.map((id) => this.byId.get(id) ?? []);
      for (const nodes of found)
        for (const node of nodes) {
          const known = reached.get(node);
          if (known === undefined) reached.set(node, [change]);
          else known.push(change);
        }
    }
    const rebuilt: Node[] = [];
    for (const [node, further] of reached) {
      // The part of a host that was built again is gone, and every change was made to the one in its place.
      if (!this.changeable.has(node)) continue;
      const grade = this.changedGrade(node, node.item.grade, further);
      if (grade === node.item.grade) continue;
      for (const part of this.all(node.contents)) this.drop(part);
      node.item = this.itemOf(node, grade);
      this.fill(node);
      rebuilt.push(node);
    }
    return this.all(rebuilt).map((node) => node.seed.address);
  }

  private drop(node: Node): void {
    this.nodes.delete(node.seed.address);
    this.changeable.delete(node);
    if (isItem(node.entity))
      for (const id of idsOf(node.entity)) this.byId.get(id)?.delete(node);
  }

  private keep(into: (Fault | Node)[], node: Node | undefined): void {
    if (node !== undefined) into.push(node);
  }

  private addCopy(copy: GrantedCopy): void {
    this.keep(
      this.roots,
      this.place({
        address: copy.address,
        origin: "granted",
        entity: copy.entity,
        ...opt("grade", setGrade(copy.grant?.grade)),
        size: this.characterSize,
        ...grantWhere(copy.grant),
        copy,
        presets: copy.grant?.presets ?? [],
        hosts: [],
      }),
    );
  }

  private addEntry(entry: InventoryEntry): void {
    const { id, custom } = entry;
    const faults: Fault[] = [];
    const entity =
      entry.item === undefined
        ? undefined
        : this.find(
            entry.item,
            id,
            itemProblem(
              "data",
              id,
              `The inventory has ${show(entry.item)}, which is not an item of the ruleset.`,
            ),
            faults,
          );
    const seed: Seed = {
      address: id,
      origin: "inventory",
      ...opt("entity", entity),
      ...opt("custom", custom),
      ...opt("grade", this.named(GRADES, "grade", entry.grade, id, faults)),
      size:
        this.named(SIZES, "size", entry.size, id, faults) ?? this.characterSize,
      ...entryWhere(entry),
      entry,
      presets: [],
      hosts: [],
    };
    this.keep(this.roots, this.place(seed, { faults }));
  }

  /** The item entity `id` at `address`. One that is missing is `problem`, unless the ruleset already reports it. */
  private find(
    id: string,
    address: Address,
    problem: BuildProblem,
    faults: (Fault | Node)[],
  ): ItemEntity | undefined {
    const entity = this.state.entities.get(id);
    if (isItem(entity)) return entity;
    faults.push({
      cut: address,
      ...(this.state.gaps?.has(id) === true ? {} : { problem }),
    });
    return undefined;
  }

  private named<T>(
    values: ReadonlyMap<string, T>,
    what: "grade" | "size",
    name: string | undefined,
    item: Address,
    faults: Fault[],
  ): T | undefined {
    if (name === undefined) return undefined;
    const value = values.get(name);
    if (value === undefined)
      faults.push({
        problem: itemProblem(
          "data",
          item,
          `${show(name)} is not an item ${what} the ruleset has; it is ignored.`,
        ),
      });
    return value;
  }

  /**
   * The item of `seed` and its built-in parts, at the grades that every change so far leaves them; undefined when it is
   * left out as unverified.
   */
  private place(
    seed: Seed,
    {
      host,
      faults = [],
    }: { readonly host?: Node; readonly faults?: Fault[] } = {},
  ): Node | undefined {
    const { address, origin, copy, entry } = seed;
    const gear = entry === undefined ? this.gear.get(address) : undefined;
    const replacement =
      gear?.item === undefined || gear.item === seed.entity?.id
        ? undefined
        : this.find(
            gear.item,
            address,
            itemProblem(
              "data",
              address,
              `${show(gear.item)} is to replace ${show(address)}, but it is not an item of the ruleset.`,
            ),
            faults,
          );
    const entity = replacement ?? seed.entity;
    const gearGrade = this.named(GRADES, "grade", gear?.grade, address, faults);
    const listed =
      gearGrade ??
      seed.grade ??
      (isItem(entity) ? defaultGrade(entity.body.value) : undefined);
    const original =
      isItem(seed.entity) &&
      (replacement !== undefined || gearGrade !== undefined)
        ? {
            entity: seed.entity,
            ...opt("grade", seed.grade ?? defaultGrade(seed.entity.body.value)),
          }
        : undefined;
    // Modelling choice: a granted item needs no access beyond its grant (RULING-012).
    const isChosen =
      origin === "inventory" ||
      (original !== undefined && original.entity.id !== entity?.id);
    const fixed: Fixed = {
      seed,
      gear,
      entity,
      replaced: replacement !== undefined,
      listed,
      original,
      doubted:
        host?.doubted === true ||
        (copy !== undefined &&
          this.unverifiedOwners.has(instanceKey(copy.owner))) ||
        (isChosen &&
          entity !== undefined &&
          isDoubtedItem(
            entity,
            // Not at a grade that an effect gives it, as an unverified item's own effects are among those that do.
            isItem(entity) ? viewOf(entity, listed, listed) : undefined,
            this.access,
          )),
      faults,
    };
    if (this.onlyVerified && fixed.doubted) return undefined;
    // Nothing changes the grade that the file gives in `grantedGear`.
    const ids = gearGrade === undefined && isItem(entity) ? idsOf(entity) : [];
    const grade =
      ids.length === 0
        ? listed
        : this.changedGrade(fixed, listed, this.changes.of(ids));
    const node = { ...fixed, item: this.itemOf(fixed, grade), contents: [] };
    this.nodes.set(address, node);
    if (ids.length > 0) this.changeable.add(node);
    for (const id of ids) {
      const known = this.byId.get(id);
      if (known === undefined) this.byId.set(id, new Set([node]));
      else known.add(node);
    }
    this.fill(node);
    return node;
  }

  private itemOf(
    { seed, gear, entity, replaced, listed, original }: Fixed,
    grade: ItemGrade | undefined,
  ): OwnedItem {
    const { address, origin, copy, entry } = seed;
    const body = isItem(entity) ? entity.body.value : undefined;
    const listGrade = origin === "granted" ? listed : grade;
    const variant = body === undefined ? undefined : variantOf(body, listGrade);
    const graded =
      body === undefined ? undefined : gradedBody(body, grade, listGrade);
    const traits = gradedList(entity?.traits ?? [], variant?.traits);
    const where = upgradedWhere(seed, gear);
    const state =
      where.state ??
      (where.in === undefined ? defaultState(graded) : undefined);
    const hasBaseNumbers =
      isUnprinted(body, grade) || (entry ?? gear)?.material !== undefined;
    return {
      address,
      origin,
      ...opt("entity", entity),
      ...opt("custom", seed.custom),
      ...opt("body", graded),
      effects: gradedList(entity?.effects ?? [], variant?.effects),
      traits,
      ...opt("grade", grade),
      viaGraph: copy !== undefined && !copy.skipped,
      ...opt("state", state),
      invested: (entry ?? gear)?.invested ?? copy?.grant?.invested ?? false,
      needsInvesting: traits.some((t) => t.name === INVESTED),
      quantity: entry?.quantity ?? 1,
      shoddy: entry?.shoddy ?? false,
      size: seed.size,
      notComputed: this.away(address) === "companion",
      ...(hasBaseNumbers ? { baseNumbers: true } : {}),
      ...opt("in", where.in),
      ...opt("slot", where.slot),
      ...opt("grantor", copy?.grantor ?? seed.grantor),
      charge:
        copy === undefined
          ? ItemCharge.UNSPECIFIED
          : copy.grant?.charge || ItemCharge.FREE,
      implantExempt: copy?.grant?.implantExempt ?? false,
      ...opt("original", original),
      ...opt("weaponConfig", copy?.grant?.weaponConfig),
      acquired: (entry ?? gear)?.acquired ?? "bought",
      presets: replaced ? [] : seed.presets,
      choices: [
        ...((entry ?? gear)?.choices ?? []),
        ...(replaced ? [] : this.keptChoices(copy, gear)),
      ],
    };
  }

  /** Finds the contents of `node` at its item's grade, in place of any it had. */
  private fill(node: Node): void {
    const { seed, gear, entity, replaced, item } = node;
    const { address, entry } = seed;
    node.contents = [];
    const notComputed = (message: string): void => {
      node.contents.push({
        problem: itemProblem("not-computed", address, message),
      });
    };
    // The graph checks the entities it granted; this checks the items it never saw (BUILD-020).
    if (
      entity !== undefined &&
      !this.state.granted.has(entity.id) &&
      hasBadGearTerm(entity)
    )
      node.contents.push({
        problem: dataProblem(
          entity.id,
          `${show(entity.id)} has a weapon or armor proficiency condition that does not name only categories or only items, so it is never met.`,
        ),
      });
    const ownPlace = entry === undefined ? gear?.in : entry.in;
    if (ownPlace?.startsWith(COMPANION) === true)
      notComputed(
        `${show(address)} is on a companion, whose gear is not computed.`,
      );
    const { grade } = item;
    if (
      !item.notComputed &&
      grade !== undefined &&
      isUnprinted(isItem(entity) ? entity.body.value : undefined, grade)
    )
      notComputed(
        `${show(entity?.id)} has no printed statistics for the ${ItemGrade[grade].toLowerCase()} grade; its base numbers are used.`,
      );
    const material = (entry ?? gear)?.material;
    if (!item.notComputed && material !== undefined)
      notComputed(
        `The material ${show(material.id)} of ${show(address)} is not computed.`,
      );
    if (entity !== undefined && item.body !== undefined)
      this.addParts(
        node,
        ownerOf({ address, entity, viaGraph: item.viaGraph }, this.state),
        item.body,
        replaced ? [entity.id] : [...seed.hosts, entity.id],
      );
  }

  /**
   * `grade` after `changes`, each of which matches the item as the ones before it left it: a granted item with the
   * lists of the grade it was listed with, any other with those of its new one.
   */
  private changedGrade(
    { seed: { address, origin }, entity, listed }: Fixed,
    grade: ItemGrade | undefined,
    changes: readonly GradeChange[],
  ): ItemGrade | undefined {
    if (!isItem(entity)) return grade;
    return changes.reduce((current, change) => {
      if (change.grade === current) return current;
      const lists = origin === "granted" ? listed : current;
      const view: ItemView = { ...viewOf(entity, current, lists), address };
      return itemMatches(change.items, view, {
        characterLevel: this.state.level,
        picks: change.picks,
        ...opt("carrier", change.carrier),
      })
        ? change.grade
        : current;
    }, grade);
  }

  /** The stored picks of a copy the graph skipped, as the picks of the item itself. */
  private keptChoices(
    copy: GrantedCopy | undefined,
    gear: GrantedGearEntry | undefined,
  ): Choice[] {
    if (copy?.skipped !== true) return [];
    const { entityId, via } = copy.owner;
    const own = new Set(gear?.choices?.map((c) => c.slot));
    return this.file.choices
      .filter(
        (c) =>
          c.level === 1 &&
          c.via === via &&
          c.slot.startsWith(`${entityId}/`) &&
          !own.has(c.slot),
      )
      .map((c) => ({ slot: c.slot, level: 0, picks: c.picks }));
  }

  /** The parts built into an item, at any depth. A part that is one of its own hosts ends the chain. */
  private addParts(
    host: Node,
    owner: Owner,
    body: ItemBody,
    hosts: readonly string[],
  ): void {
    const { seed, contents } = host;
    const hostId = owner.entityId;
    const ids = new Set<string>();
    for (const part of body.builtIn) {
      const address = `${seed.address}+${part.id}`;
      if (ids.has(part.id)) {
        contents.push({
          problem: {
            ...dataProblem(
              hostId,
              `${show(hostId)} has two built-in parts with the id ${show(part.id)}; only the first is used.`,
            ),
            part: "part-id",
          },
        });
        continue;
      }
      ids.add(part.id);
      const replacement = this.gear.get(address)?.item;
      const replaced =
        replacement !== undefined &&
        replacement !== part.itemId &&
        isItem(this.state.entities.get(replacement));
      const at = replaced ? -1 : hosts.indexOf(part.itemId);
      if (at >= 0) {
        contents.push({
          cut: address,
          problem: cycleProblem(hosts.slice(at)),
        });
        continue;
      }
      const entity = this.find(
        part.itemId,
        address,
        {
          ...dataProblem(
            hostId,
            `${show(hostId)} has the built-in part ${show(part.itemId)}, which is not an item of the ruleset.`,
          ),
          part: "part-item",
        },
        contents,
      );
      if (entity === undefined) continue;
      this.keep(
        contents,
        this.place(
          {
            address,
            origin: "built-in",
            entity,
            ...opt("grade", setGrade(part.grade)),
            size: seed.size,
            in: seed.address,
            grantor: owner,
            presets: part.presets,
            hosts,
          },
          { host },
        ),
      );
    }
  }

  /** The `grantedGear` entries that name no granted item and no part, unless a fault already says why. */
  private orphans(cut: readonly Address[]): BuildProblem[] {
    const upgradable = new Set(
      this.items()
        .filter((i) => i.origin !== "inventory")
        .map((i) => i.address),
    );
    const missing = [
      ...cut,
      ...[...(this.state.gaps ?? [])].map((id) => `granted:${id}`),
    ];
    return this.file.grantedGear
      .filter(
        ({ of }) =>
          !upgradable.has(of) &&
          !missing.some(
            (a) =>
              of === a ||
              of.startsWith(`${a}+`) ||
              (a.startsWith("granted:") && of.startsWith(`${a}@`)),
          ),
      )
      .map(({ of }) =>
        itemProblem(
          "orphaned-pick",
          of,
          `${show(of)} in the granted gear names no item the character is granted and no built-in part.`,
        ),
      );
  }
}

/** The same problem for one cycle wherever it is entered. `cycle` has each member once, in order. */
function cycleProblem(cycle: readonly string[]): BuildProblem {
  const first = cycle.toSorted(compareStrings)[0] ?? "";
  const at = cycle.indexOf(first);
  const path = [...cycle.slice(at), ...cycle.slice(0, at), first];
  return dataProblem(
    first,
    `${show(first)} is built into itself: ${path.map(show).join(", ")}.`,
  );
}

/** What `collectOwned` takes from the rest of the build. */
export interface CollectOptions {
  /** The instances, by `instanceKey`, that are unverified. */
  readonly unverifiedOwners?: ReadonlySet<string>;
  /** The addresses of the items whose changes of grade don't count. */
  readonly without?: ReadonlySet<Address>;
  /**
   * Leave out bought and replacement items that are unverified, with their parts and changes of grade, and every
   * uncommon pick in an owned item's choices (BUILD-049).
   */
  readonly onlyVerified?: boolean;
  /** What gives access to uncommon items (BUILD-059). */
  readonly access?: readonly AccessGrant[];
}

/** Whether a change of grade depends on what its item's choice picked. */
const readsPicks = (effect: Effect): boolean =>
  effect.kind.case === "modifyItem" &&
  changesGrade(effect) &&
  effect.kind.value.items?.weapon.some((w) => w.fromChoice !== "") === true;

/** Addresses in order. */
class AddressQueue {
  /** The last is the next. */
  private readonly waiting: Address[] = [];

  add(address: Address): void {
    let low = 0;
    let high = this.waiting.length;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (compareStrings(this.waiting[middle] ?? "", address) > 0)
        low = middle + 1;
      else high = middle;
    }
    this.waiting.splice(low, 0, address);
  }

  take(): Address | undefined {
    return this.waiting.pop();
  }
}

/**
 * Everything the character owns (BUILD-033): the granted items in application order, then the inventory in file order,
 * each followed by its built-in parts.
 *
 * A grade change may come from an owned item, and may itself change which parts and effects there are, so the changes
 * of one item are made before those of the next are read, in address order. Every item is read once, so it ends.
 */
export function collectOwned(
  file: CharacterFile,
  state: State,
  {
    unverifiedOwners = new Set(),
    without = new Set(),
    onlyVerified = false,
    access = [],
  }: CollectOptions = {},
): Owned {
  const away = awayReader(file, state.copies ?? new Map(), state.entities);
  const granted = grantedGradeChanges(state, { unverifiedOwners, without });
  const { changes, problems, notes } = granted;
  const regraders = new Set(granted.regraders);
  const list = new Collection(
    file,
    state,
    away,
    unverifiedOwners,
    changes,
    onlyVerified,
    access,
  );
  const read = new Set<Address>();
  const queue = new AddressQueue();
  const unread = (address: Address): Node | undefined => {
    const node = list.at(address);
    return node !== undefined &&
      !node.item.viaGraph &&
      !read.has(address) &&
      node.item.effects.some(changesGrade) &&
      away(address) === undefined
      ? node
      : undefined;
  };
  const enqueue = (addresses: readonly Address[]): void => {
    for (const address of addresses)
      if (unread(address) !== undefined) queue.add(address);
  };
  enqueue(list.items().map((i) => i.address));
  for (
    let address = queue.take();
    address !== undefined;
    address = queue.take()
  ) {
    // It may be read already, and its part or its effect may be gone since it was queued.
    const node = unread(address);
    if (node === undefined) continue;
    read.add(address);
    const { effects, entity } = node.item;
    const owner = { entityId: entity?.id ?? address, via: address };
    // Judging every item's picks is the costly part, and `regrade` changes the items they are judged by.
    const picks = effects.some(readsPicks)
      ? withItemPicks(list.items(), state, onlyVerified, access).choicePicks
      : undefined;
    const found = gradeChanges(
      effects,
      owner,
      state,
      (id) => picks?.get(ownerChoiceKey(owner, id)) ?? [],
      node.doubted,
      address,
    );
    problems.push(...found.problems);
    if (without.has(address)) continue;
    if (found.changes.length > 0) regraders.add(address);
    notes.push(...found.notes);
    enqueue(list.regrade(found.changes));
  }
  const nodes = list.all();
  return {
    items: nodes.map((node) => node.item),
    unverified: new Set(
      nodes.filter((node) => node.doubted).map((node) => node.seed.address),
    ),
    regraders,
    problems: distinct([...problems, ...list.problems()], (p) =>
      JSON.stringify(p),
    ),
    notes,
  };
}
