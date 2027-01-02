// What the gear matches select (BUILD-031): `WeaponMatch`, `ArmorMatch` and `ItemMatch` over views of an item or an
// attack. Pure, and the same for printed and modified statistics, since a view carries what it is judged by.
import { isFieldSet } from "@bufbuild/protobuf";
import {
  type Bulk,
  BulkKind,
  ItemGrade,
  type Trait,
  WeaponCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  type ItemBody,
  type WeaponMode,
  WeaponModeSchema,
  type WeaponStats,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/item_pb.js";
import {
  type ArmorMatch,
  ItemKind,
  type ItemMatch,
  ItemMatchSchema,
  SlotKind,
  TraitMode,
  type WeaponMatch,
  WeaponRange,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import type { Pick } from "./types.ts";

/** An item as a match sees it, with the statistics the caller judges it by (printed or modified). */
export interface ItemView {
  /** The address of the owned item it is (BUILD-033); unset for an item of the rules. */
  readonly address?: string;
  readonly itemId: string;
  readonly baseItemId?: string;
  readonly body: ItemBody;
  readonly traits: readonly Trait[];
  readonly level: number;
  /** Unset: the item has no grade. */
  readonly grade?: ItemGrade;
  readonly installedIds: readonly string[];
}

/** One Strike's configuration. A thrown Strike is ranged (RULING-030). */
export interface AttackView {
  readonly item: ItemView;
  readonly category: WeaponCategory;
  readonly groupId: string;
  readonly damageTypeId: string;
  readonly traits: readonly Trait[];
  readonly range: "melee" | "ranged";
  readonly hands: number;
}

export interface MatchContext {
  readonly characterLevel: number;
  /** The item the matched one is, or would be, installed in: what `levelAtMostHost` and `gradeAtMostHost` read. */
  readonly host?: ItemView;
  /** The matched item is the one the effect's own item is installed in: what a match's `host` asks. */
  readonly self?: boolean;
  /** The picks of a choice of the effect's owner. Without it, `fromChoice` matches nothing. */
  readonly picks?: (choiceId: string) => readonly Pick[];
  /** The owned item that carries the effect: in `itemIds`, its id names that copy only. */
  readonly carrier?: Carrier;
}

/** An owned item by its entity id and its address. */
export interface Carrier {
  readonly itemId: string;
  readonly address: string;
}

/**
 * Whether the Strike is one `m` selects.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Unarmed Attacks
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 * Modelling choice: an unarmed attack isn't a weapon, so a match that lists no category leaves it out unless it says
 * otherwise (RULING-029).
 */
export function weaponMatches(
  m: WeaponMatch,
  a: AttackView,
  ctx: MatchContext,
): boolean {
  if (
    m.categories.length > 0
      ? !m.categories.includes(a.category)
      : a.category === WeaponCategory.UNARMED && !m.includeUnarmed
  )
    return false;
  return (
    traitsMatch(m.traits, m.traitsMatch, a.traits) &&
    rangeMatches(m.range, a.range) &&
    (m.hands === 0 || m.hands === a.hands) &&
    anyOf(m.groupIds, a.groupId) &&
    anyOf(m.damageTypeIds, a.damageTypeId) &&
    (m.itemIds.length === 0 || isOneOf(m.itemIds, a.item, ctx.carrier)) &&
    (m.fromChoice === "" ||
      isPicked(ctx.picks?.(m.fromChoice) ?? [], a.item)) &&
    (!m.host || ctx.self === true)
  );
}

/** Whether `i` is armor that `m` selects; clothing of the unarmored category is armor here. */
export function armorMatches(
  m: ArmorMatch,
  i: ItemView,
  carrier?: Carrier,
): boolean {
  const { armor } = i.body;
  return (
    armor !== undefined &&
    anyOf(m.categories, armor.category) &&
    traitsMatch(m.traits, m.traitsMatch, i.traits) &&
    (m.itemIds.length === 0 || isOneOf(m.itemIds, i, carrier)) &&
    (!m.removable || !armor.exclusive)
  );
}

/** Whether `m` selects the item as a whole. A limit applies once it is set, so a set 0 is a limit of 0. */
export function itemMatches(
  m: ItemMatch,
  i: ItemView,
  ctx: MatchContext,
): boolean {
  const { host } = ctx;
  return (
    (m.kinds.length === 0 || intersects(m.kinds, itemKinds(i.body))) &&
    (m.installsOn.length === 0 || installsOn(m.installsOn, i.body)) &&
    (m.weapon.length === 0 ||
      attackViews(i).some((a) =>
        m.weapon.some((w) => weaponMatches(w, a, ctx)),
      )) &&
    (m.armor.length === 0 ||
      m.armor.some((a) => armorMatches(a, i, ctx.carrier))) &&
    traitsMatch(m.traits, m.traitsMatch, i.traits) &&
    (m.itemIds.length === 0 || isOneOf(m.itemIds, i, ctx.carrier)) &&
    (m.grades.length === 0 ||
      (i.grade !== undefined && m.grades.includes(i.grade))) &&
    (!isFieldSet(m, ItemMatchSchema.field.maxLevel) || i.level <= m.maxLevel) &&
    (m.minBulk === undefined || tenths(i.body.bulk) >= tenths(m.minBulk)) &&
    (m.maxBulk === undefined || tenths(i.body.bulk) <= tenths(m.maxBulk)) &&
    (!isFieldSet(m, ItemMatchSchema.field.maxPrice) ||
      costsAtMost(i.body, m.maxPrice)) &&
    (!m.levelAtMostCharacter || i.level <= ctx.characterLevel) &&
    (!m.levelAtMostHost || (host !== undefined && i.level <= host.level)) &&
    (!m.gradeAtMostHost ||
      (i.grade !== undefined &&
        host?.grade !== undefined &&
        i.grade <= host.grade)) &&
    (m.hasInstalledIds.length === 0 ||
      m.hasInstalledIds.some((id) => i.installedIds.includes(id))) &&
    (!m.host || ctx.self === true)
  );
}

/** Slots whose contents aren't upgrades of their holder: what is stored in it or mounted on it. */
const PLAIN_SLOTS: ReadonlySet<SlotKind> = new Set([
  SlotKind.UNSPECIFIED,
  SlotKind.STORAGE,
  SlotKind.WEAPON_MOUNT,
  SlotKind.SHIELD_MOUNT,
]);

/** The kinds an item is, from its statistics: several at once, or OTHER alone. */
export function itemKinds(body: ItemBody): ReadonlySet<ItemKind> {
  const kinds = new Set<ItemKind>();
  if (body.weapon !== undefined) kinds.add(ItemKind.WEAPON);
  if (body.armor !== undefined) kinds.add(ItemKind.ARMOR);
  if (body.shield !== undefined) kinds.add(ItemKind.SHIELD);
  if (body.augmentation) kinds.add(ItemKind.AUGMENTATION);
  if (body.installsInto.some((kind) => !PLAIN_SLOTS.has(kind)))
    kinds.add(ItemKind.UPGRADE);
  if (body.slots.some((slot) => slot.kind === SlotKind.STORAGE))
    kinds.add(ItemKind.CONTAINER);
  if (kinds.size === 0) kinds.add(ItemKind.OTHER);
  return kinds;
}

/**
 * The configurations of an item as a whole: its base statistics, then each mode's. Every one has the weapon's printed
 * type, so a thrown weapon is melee here, and so is a melee weapon's ranged mode. None for an item that is no weapon.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Statistics › Range
 * Modelling choice: area weapons stand among the ranged weapons and have no range of their own.
 */
export const attackViews = (i: ItemView): readonly AttackView[] =>
  configurations(i, printedRange);

/** The same configurations, each with the type its own Strike has: `strikeRange`. */
export const strikeViews = (i: ItemView): readonly AttackView[] =>
  configurations(i, strikeRange);

/**
 * The type of the Strike a weapon makes in `mode`, or with its base statistics. A mode's own `range` replaces the
 * weapon's, and 0 makes the mode melee.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Statistics › Range
 */
export function strikeRange(
  weapon: WeaponStats,
  mode?: WeaponMode,
): AttackView["range"] {
  if (mode === undefined || !isFieldSet(mode, WeaponModeSchema.field.range))
    return printedRange(weapon);
  return mode.range > 0 ? "ranged" : "melee";
}

function configurations(
  i: ItemView,
  rangeOf: typeof strikeRange,
): readonly AttackView[] {
  const { weapon } = i.body;
  if (weapon === undefined) return [];
  const base: AttackView = {
    item: i,
    category: weapon.category,
    groupId: weapon.groupId,
    damageTypeId: weapon.damage?.damageTypeId ?? "",
    traits: i.traits,
    range: rangeOf(weapon),
    hands: i.body.hands,
  };
  return [
    base,
    ...weapon.modes.map((mode) => ({
      ...base,
      groupId: mode.groupId === "" ? base.groupId : mode.groupId,
      damageTypeId: mode.damage?.damageTypeId ?? base.damageTypeId,
      traits: mode.traits.length === 0 ? base.traits : mode.traits,
      range: rangeOf(weapon, mode),
    })),
  ];
}

const printedRange = (weapon: WeaponStats): AttackView["range"] =>
  weapon.range > 0 || weapon.area !== undefined ? "ranged" : "melee";

/**
 * Whether the item goes into the upgrade slots of a host of one of the `wanted` kinds. Its `installHost` names them by
 * kind or by the statistics it asks of the host; an entry that does neither, or no entry at all, fits every kind.
 */
function installsOn(wanted: readonly ItemKind[], body: ItemBody): boolean {
  if (!body.installsInto.includes(SlotKind.UPGRADE)) return false;
  return (
    body.installHost.length === 0 ||
    body.installHost.some((host) => {
      const kinds = new Set(host.kinds);
      if (host.weapon.length > 0) kinds.add(ItemKind.WEAPON);
      if (host.armor.length > 0) kinds.add(ItemKind.ARMOR);
      return kinds.size === 0 || intersects(wanted, kinds);
    })
  );
}

const anyOf = <T>(wanted: readonly T[], value: T): boolean =>
  wanted.length === 0 || wanted.includes(value);

const intersects = <T>(wanted: readonly T[], has: ReadonlySet<T>): boolean =>
  wanted.some((value) => has.has(value));

/**
 * Whether one of `ids` names the item or the one it is based on.
 *
 * Modelling choice: each copy of an item carries its own effects, so the id of the `carrier` of an effect names that
 * copy only (BUILD-031).
 */
export const isOneOf = (
  ids: readonly string[],
  i: ItemView,
  carrier?: Carrier,
): boolean =>
  ids.some(
    (id) =>
      (id === i.itemId || id === i.baseItemId) &&
      (id !== carrier?.itemId || i.address === carrier.address),
  );

/** Whether one of `picks` is `i`: an entity pick is every copy of the item, an `{ owned }` pick that one only (BUILD-035). */
export const isPicked = (picks: readonly Pick[], i: ItemView): boolean =>
  picks.some((p) =>
    typeof p === "string"
      ? isOneOf([p], i)
      : "owned" in p && p.owned === i.address,
  );

const rangeMatches = (
  wanted: WeaponRange,
  range: AttackView["range"],
): boolean =>
  wanted === WeaponRange.UNSPECIFIED ||
  wanted === (range === "ranged" ? WeaponRange.RANGED : WeaponRange.MELEE);

function traitsMatch(
  wanted: readonly Trait[],
  mode: TraitMode,
  has: readonly Trait[],
): boolean {
  if (wanted.length === 0) return true;
  const found = (w: Trait): boolean =>
    has.some(
      (t) => t.name === w.name && (w.value === "" || t.value === w.value),
    );
  return mode === TraitMode.ALL ? wanted.every(found) : wanted.some(found);
}

/**
 * A Bulk in tenths, so light stands between negligible and 1; an unset one is negligible.
 *
 * Modelling choice: an item without a printed Bulk has none (RULING-047).
 */
function tenths(bulk: Bulk | undefined): number {
  if (bulk?.kind === BulkKind.VALUE) return 10 * bulk.value;
  return bulk?.kind === BulkKind.LIGHT ? 1 : 0;
}

/**
 * Whether the item is sold for at most `credits`. One that isn't for sale, has no price or costs UPBs has no price in
 * credits to compare.
 *
 * Rules: Starfinder Player Core › Equipment › Price
 */
function costsAtMost({ price }: ItemBody, credits: number): boolean {
  return (
    price !== undefined &&
    !price.notForSale &&
    price.upb === 0 &&
    price.credits <= credits
  );
}
