// Where each owned item is (BUILD-034): the slot it is in, its effective state, and the slots and hands it gives.
// Every filter here reads base items, before any ModifyItem.
import {
  clearField,
  clone,
  create,
  equals,
  isFieldSet,
} from "@bufbuild/protobuf";
import {
  BulkKind,
  BulkSchema,
  ItemGradeSchema,
  Size,
  WeaponCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  Activation,
  type Effect,
  type GrantEntity,
  type GrantSlot,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import {
  type ItemBody,
  ItemBodySchema,
  WeaponModeSchema,
  WeaponStatsSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/item_pb.js";
import {
  ArmorMatchSchema,
  ItemKind,
  type ItemMatch,
  ItemMatchSchema,
  type Slot,
  SlotContents,
  SlotKind,
  SlotSchema,
  WeaponMatchSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import type { ItemState } from "@telescope/character";
import { type HandPart, handPart, sizeAt } from "./body.ts";
import {
  countedBy,
  limitFactor,
  partOfBody,
  stowedBulk,
  tenthsOf,
} from "./bulk-size.ts";
import { compareStrings, ownerChoiceKey } from "./keys.ts";
import {
  armorMatches,
  attackViews,
  itemMatches,
  type ItemView,
  type MatchContext,
  weaponMatches,
} from "./match.ts";
import {
  type Address,
  type GearNote,
  listedView,
  type OwnedItem,
  ownerOf,
  wholeOf,
} from "./owned.ts";
import type { ModifierSource } from "./pipeline.ts";
import { evaluate, readsLoadout, type Truth } from "./predicate.ts";
import { capMessage } from "./problems.ts";
import { dataProblem, ofEffect, show } from "./slots.ts";
import {
  firstItemOrder,
  instanceKey,
  instanceOrder,
  type Owner,
  type State,
} from "./state.ts";
import type { BuildProblem } from "./types.ts";

/**
 * What an item in a storage slot is (BUILD-029). `sealed`: nothing of the item works, as in an extradimensional slot of
 * an item, at any depth. That can be in a slot of any kind, by its `contentsWork` (BUILD-060).
 */
export type Stowed = "stowed" | "sealed";

/** What the slots that an item is in, one inside another, make of its effects (BUILD-029, BUILD-060). */
interface Surroundings {
  /** Unset on one that isn't in a storage slot at any depth and isn't sealed, or is elsewhere. */
  readonly stowed?: Stowed;
  /** The slot it is in keeps its effects on, as if it were used the way they ask. */
  readonly keptOn?: true;
  /** One of the slots stops its toggled effects. */
  readonly constantOnly?: true;
}

/** An owned item with its place (BUILD-034). */
export interface PlacedItem extends OwnedItem, Surroundings {
  readonly effectiveState: ItemState;
  /** False: it has no place (`bad-placement`), so it counts as `carried` and gives nothing but its Bulk. */
  readonly placed: boolean;
  /** The address of the item it is in, or `body`. */
  readonly host?: string;
  /** Unset on a built-in part, which is always in its host. */
  readonly hostSlot?: Slot;
  /** Its slots, those a grant added included. The upgrade slots its statistics count are one with the id "". */
  readonly slots: readonly {
    readonly slot: Slot;
    readonly occupants: readonly Address[];
  }[];
}

export interface Placement {
  readonly items: readonly PlacedItem[];
  readonly worn: WornArmor;
  /** The hands that follow those of `handsAt(state)`. */
  readonly hands: readonly HandPart[];
  readonly problems: readonly BuildProblem[];
  readonly notes: readonly GearNote[];
}

type Picks = NonNullable<MatchContext["picks"]>;

/** What the second build takes from the placement of the first (BUILD-049). */
export interface FirstChoices {
  /** The items that the first build placed. */
  readonly placed: ReadonlySet<Address>;
  /** The armor that counts for AC in the first build. */
  readonly armor?: Address;
}

/** The armor that counts for AC and what is worn with it. */
export interface WornArmor {
  readonly armor?: PlacedItem;
  /** The other worn armors that the one that counts allows. */
  readonly beside: readonly PlacedItem[];
  readonly problems: readonly BuildProblem[];
}

/** A slot and what is in it. */
interface Room {
  /** Stays the same once something is in it. */
  slot: Slot;
  readonly host: Host;
  /** What gave the slot; unset for one the host has by itself. */
  grant: SlotGrant | undefined;
  readonly occupants: Address[];
  /** How many items are in it, each stack counted in full. */
  count: number;
  /** The Bulk in it, and in what is in it, in tenths. Only kept for a slot with a capacity. */
  load: number;
  /** The next slot outwards that its contents count in and that has a capacity. `limitsAround` sets it, and `sizes`. */
  outer: Room | undefined;
  /** The sizes its contents are counted for: of its host and those outwards, where the slot has a capacity. */
  sizes: ReadonlySet<Size>;
}

/** The body, or an item that can hold others. */
interface Host {
  /** Unset for the body. */
  readonly item?: OwnedItem;
  /** The creature its contents are counted for. */
  readonly size: Size;
  readonly rooms: Room[];
  /** The slots that have an id, by it. */
  readonly byId: Map<string, Room>;
  /** The exclusive groups it already has an item of. */
  readonly groups: Set<string>;
  /** The grants for items that gave it a slot, so that each gives one once. */
  readonly grants: Set<SlotGrant>;
  /** The ids of the items installed in it, as the current round sees them. */
  installedIds: readonly string[];
  placed: boolean;
  /** The slot it is in itself; a built-in part's is its host's. */
  inside?: Room;
  /** What `inside` and the slots around it do to the effects of what is in them. */
  around?: Limits;
}

/** What slots, one inside another, do to the effects of what is in the innermost. */
interface Limits {
  /** One of them is a storage slot. */
  readonly storage: boolean;
  /** In one of them nothing works. */
  readonly nothing: boolean;
  /** In one of them only constant effects work. */
  readonly constant: boolean;
}

/** A `GrantSlot` that applies, with the instance or item that has it. */
interface SlotGrant {
  readonly slot: Slot;
  readonly target: GrantSlot["target"];
  readonly picks: Picks;
  /** The address the granting item is in. */
  readonly from?: string;
  /** The instance's place in the application order; past every instance for an item the graph doesn't have. */
  readonly order: number;
  /** Tells apart what has the same `order`: the item's address, or the instance's key. */
  readonly maker: string;
  readonly effectId: string;
  readonly entityId: string;
  /** The granting item, if one grants it. */
  readonly item?: Address;
}

type Giver = Pick<SlotGrant, "picks" | "from" | "order" | "maker" | "item">;

/** A grant and the host whose slot of the same id it replaces. */
interface Replacement {
  readonly grant: SlotGrant;
  readonly host: Host;
}

/** A slot that an item names and its host doesn't have. */
interface MissingSlot {
  readonly host: Host;
  readonly slotId: string;
}

type Against = readonly (Room | MissingSlot)[];

/** What a run of the rounds takes from the runs before it. */
interface Restart {
  /** By `slotKey`: the replacement that stands from the moment the host has the slot. */
  readonly forced: ReadonlyMap<string, Replacement>;
  /** By `replacementKey`: the replacements that don't count, since nothing gives them once they stand. */
  readonly undone: ReadonlySet<string>;
  /** The armor that counts, found before the slots it gets existed. */
  readonly armor?: Address | undefined;
}

/** Why an item has no place in its host. */
interface Refusal {
  readonly why: () => string;
  /** The slots that refuse it; another one in place of any of them could take it. */
  readonly by: () => readonly Room[];
  /** No slot takes the item, or the ones that do hold too few items: another slot could help. */
  readonly short?: boolean;
  readonly notComputed?: boolean;
}

/** What changed for the items that wait for a place in a host. */
interface Change {
  /** Any of them may have a place now. */
  all: boolean;
  /** Something was installed in the host. */
  installed: boolean;
  /** The slots that are new or replaced another. */
  readonly rooms: Set<Room>;
  /** One of the `rooms` took the place of another, so one that no longer takes an item counts too. */
  replaced: boolean;
}

const slotGrant = (
  { id, kind }: Effect,
  entityId: string,
  by: Giver,
): SlotGrant | undefined => {
  if (kind.case !== "grantSlot") return undefined;
  const { slot, target } = kind.value;
  return slot && { slot, target, effectId: id, entityId, ...by };
};

const hostKey = (host: Host): string => host.item?.address ?? "body";

const slotKey = (host: Host, slotId: string): string =>
  JSON.stringify([hostKey(host), slotId]);

const replacementKey = ({ grant, host }: Replacement): string =>
  JSON.stringify([hostKey(host), grant.slot.id, grant.maker, grant.effectId]);

const compareMakers = (a: SlotGrant, b: SlotGrant): number =>
  a.order - b.order || compareStrings(a.maker, b.maker);

/** Whether `a` counts over `b` for one slot; unset for the slot the host has by itself, the last of which counts. */
const outranks = (
  a: SlotGrant | undefined,
  b: SlotGrant | undefined,
): boolean =>
  b === undefined ||
  (a !== undefined &&
    (compareMakers(a, b) || compareStrings(a.effectId, b.effectId)) > 0);

/** Sorts replacements of any slots, the lowest in rank first. */
const compareReplacements = (a: Replacement, b: Replacement): number =>
  compareMakers(a.grant, b.grant) ||
  compareStrings(hostKey(a.host), hostKey(b.host)) ||
  compareStrings(a.grant.slot.id, b.grant.slot.id) ||
  compareStrings(a.grant.effectId, b.grant.effectId);

/** The circles that following `next` from any of `all` leads into. Each value is walked once. */
function circlesOf<T>(
  all: Iterable<T>,
  next: (value: T) => T | undefined,
): readonly (readonly T[])[] {
  const circles: T[][] = [];
  const walkOf = new Map<T, T>();
  for (const start of all) {
    const path: T[] = [];
    let at: T | undefined = start;
    while (at !== undefined && !walkOf.has(at)) {
      walkOf.set(at, start);
      path.push(at);
      at = next(at);
    }
    if (at !== undefined && walkOf.get(at) === start)
      circles.push(path.slice(path.indexOf(at)));
  }
  return circles;
}

/** The states of an item the character has with them. */
const WITH_THEM: readonly ItemState[] = [
  "worn",
  "held",
  "wielded",
  "carried",
  "implanted",
];
const STATES: Partial<Record<Activation, readonly ItemState[]>> = {
  [Activation.PASSIVE]: WITH_THEM,
  [Activation.TOGGLED]: WITH_THEM,
  [Activation.WHILE_EQUIPPED]: WITH_THEM,
  [Activation.WHILE_HELD]: ["held", "wielded"],
  [Activation.WHILE_WIELDED]: ["wielded"],
  [Activation.WHILE_INVESTED]: ["worn", "held", "wielded", "implanted"],
};

/**
 * Whether an effect of an item applies where the item is (BUILD-029, BUILD-060).
 *
 * Rules: Starfinder Player Core › Equipment › Magic Items › Investing Magic Items
 * Rules: Starfinder Player Core › Equipment › Magic Items › Activating Items › Activating Invested Items
 * Rules: Starfinder Player Core › Equipment › Magic Items › Specific Magic Items › Programmer’s Plushie
 * Modelling choice: what is in a storage slot is neither worn nor held, so only its passive effects apply, and none do
 * in an extradimensional space, unless the effect or the slot says otherwise (RULING-021).
 */
export const isActive = (
  {
    activation,
    whileStowed,
  }: Pick<Effect, "activation"> & Partial<Pick<Effect, "whileStowed">>,
  {
    effectiveState,
    invested,
    needsInvesting,
    stowed,
    keptOn,
    constantOnly,
  }: Pick<PlacedItem, "effectiveState" | "invested" | "needsInvesting"> &
    Surroundings,
): boolean => {
  const rule =
    activation === Activation.TOGGLED && needsInvesting
      ? Activation.WHILE_INVESTED
      : activation;
  const states = STATES[rule];
  if (
    states === undefined ||
    stowed === "sealed" ||
    (rule === Activation.WHILE_INVESTED && !invested) ||
    (constantOnly && activation === Activation.TOGGLED)
  )
    return false;
  // What is stowed is carried.
  if (keptOn || (whileStowed && effectiveState === "carried")) return true;
  return (
    states.includes(effectiveState) &&
    (stowed === undefined || rule === Activation.PASSIVE)
  );
};

/** Whether the slot is a space of its own: the Bulk it ignores is all that it holds (RULING-050). */
const isExtradimensional = ({ capacityBulk, ignoredBulk }: Slot): boolean =>
  capacityBulk !== undefined &&
  ignoredBulk !== undefined &&
  equals(BulkSchema, capacityBulk, ignoredBulk);

/**
 * Whether nothing in the slot counts outside it.
 *
 * Rules: Starfinder Player Core › Equipment › Magic Items › Specific Magic Items › Null Space Chamber
 * Modelling choice: an extradimensional space ignores all that it holds, and what a slot includes in its owner's Bulk
 * counts with the owner (RULING-050, RULING-054).
 */
export const hidesContents = (slot: Slot): boolean =>
  slot.bulkIncluded || isExtradimensional(slot);

/** Whether nothing in the slot works, at any depth. */
const stopsAll = ({ slot, host }: Room): boolean =>
  slot.contentsWork === SlotContents.UNSPECIFIED
    ? slot.kind === SlotKind.STORAGE &&
      host.item !== undefined &&
      isExtradimensional(slot)
    : slot.contentsWork === SlotContents.NOTHING;

/** Whether the slot keeps the effects of the items right in it on, wherever its host is. */
const keepsOn = ({ slot }: Pick<Room, "slot">): boolean =>
  slot.contentsWork === SlotContents.CONSTANT_EFFECTS ||
  slot.contentsWork === SlotContents.EVERYTHING;

/** What the slot does to effects, with what those around it do: `around`. */
const limitsOf = (room: Room, around?: Limits): Limits => ({
  storage: room.slot.kind === SlotKind.STORAGE || around?.storage === true,
  nothing: stopsAll(room) || around?.nothing === true,
  constant:
    room.slot.contentsWork === SlotContents.CONSTANT_EFFECTS ||
    around?.constant === true,
});

/**
 * What the slots around an item make of it. `keptOn`: the slot it is right in keeps its effects on, which one further out
 * can't do.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 * Rules: Starfinder Player Core › Equipment › Magic Items › Specific Magic Items › Null Space Chamber
 * Rules: Starfinder Tech Core › Tech Ancestries › Living Hologram › Traits
 * Modelling choice: where nothing works, a slot inside that keeps effects on doesn't change that (RULING-021).
 */
function surroundingsIn(
  { body, invested }: Pick<OwnedItem, "body" | "invested">,
  { storage, nothing, constant }: Limits,
  keptOn: boolean,
): Surroundings {
  if (nothing || (constant && !invested && body?.augmentation !== true))
    return { stowed: "sealed" };
  return {
    ...(storage ? { stowed: "stowed" } : {}),
    ...(keptOn ? { keptOn } : {}),
    ...(constant ? { constantOnly: constant } : {}),
  };
}

/** Whether the effect applies only while an item is worn, wielded, held or invested. */
export const isWhile = ({ activation }: Effect): boolean =>
  activation !== Activation.UNSPECIFIED &&
  activation !== Activation.PASSIVE &&
  activation !== Activation.TOGGLED;

export const gearProblem = (
  kind: "bad-placement" | "not-computed" | "bad-state" | "two-armors",
  item: Address,
  message: string,
): BuildProblem => ({
  kind,
  severity: "warning",
  item,
  message: capMessage(message),
});

/** What nothing knows about: an entry whose item the ruleset lacks is already a `data` problem. */
const isMissing = (item: OwnedItem): boolean =>
  item.body === undefined && item.custom === undefined;

/**
 * Whether the item is used as a weapon.
 *
 * Rules: Starfinder Player Core › Equipment › Shields › Attacking with a Shield
 * Modelling choice: a shield's weapon statistics are those of its bash, so it stays a shield.
 */
const isWeapon = (body: ItemBody | undefined): boolean =>
  body?.weapon !== undefined && body.shield === undefined;

const slotName = (slot: Slot): string =>
  slot.id === ""
    ? `its ${SlotKind[slot.kind].toLowerCase()} slot`
    : `its slot ${show(slot.id)}`;

const hostName = (host: Host): string =>
  host.item === undefined ? "the body" : show(host.item.address);

/** The base item as a match sees it. */
function viewOf(item: OwnedItem, installedIds: readonly string[]): ItemView {
  const body = item.body ?? create(ItemBodySchema);
  return {
    address: item.address,
    itemId: item.entity?.id ?? "",
    ...(body.baseItemId === "" ? {} : { baseItemId: body.baseItemId }),
    body,
    traits: item.traits,
    level: body.level,
    ...(item.grade === undefined ? {} : { grade: item.grade }),
    installedIds,
  };
}

// ---- What fits ---------------------------------------------------------------------------------------------------

/** Slots that hold an item as it is, so only `accepts` limits them. */
const HOLDS: Partial<Record<SlotKind, ItemKind>> = {
  [SlotKind.STORAGE]: ItemKind.UNSPECIFIED,
  [SlotKind.WEAPON_MOUNT]: ItemKind.WEAPON,
  [SlotKind.SHIELD_MOUNT]: ItemKind.SHIELD,
};

/** The slot every item has for a charm. */
const CHARM_SLOT = create(SlotSchema, { kind: SlotKind.CHARM, count: 1 });

/** What decides whether an item fits: one the character owns, or one that a choice offers. */
type Fitted = Pick<OwnedItem, "body" | "custom">;

/** A slot kind as a custom item's `installsInto` writes it. */
const kindSlug = (kind: SlotKind): string =>
  SlotKind[kind].toLowerCase().replaceAll("_", "-");

/**
 * Whether the slot is of a kind the item goes into.
 *
 * Modelling choice: an unspecified kind never takes anything, and a custom item has no statistics to check, so its own
 * kinds decide for a mount too.
 */
function kindFits(item: Fitted, slot: Slot): boolean {
  if (slot.kind === SlotKind.STORAGE) return true;
  if (item.custom !== undefined)
    return item.custom.installsInto?.includes(kindSlug(slot.kind)) === true;
  const held = HOLDS[slot.kind];
  if (held === undefined)
    return (
      slot.kind !== SlotKind.UNSPECIFIED &&
      item.body?.installsInto.includes(slot.kind) === true
    );
  if (slot.accepts.length > 0) return true;
  return held === ItemKind.WEAPON
    ? isWeapon(item.body)
    : item.body?.shield !== undefined;
}

/**
 * Whether `match`, one of an item's `installHost`, asks for an item of `kind` and nothing more.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Android › Android Heritages › Mod Fanatic Android
 */
function asksOnlyFor(match: ItemMatch, kind: ItemKind): boolean {
  if (match.kinds.length > 0 && !match.kinds.includes(kind)) return false;
  if (match.weapon.length > 0 && kind !== ItemKind.WEAPON) return false;
  if (match.armor.length > 0 && kind !== ItemKind.ARMOR) return false;
  const rest = clone(ItemMatchSchema, match);
  rest.kinds = [];
  rest.weapon = [];
  rest.armor = [];
  return (
    equals(ItemMatchSchema, rest, create(ItemMatchSchema)) &&
    // Any one entry is enough, as in a match.
    (match.weapon.length === 0 ||
      match.weapon.some((m) =>
        equals(WeaponMatchSchema, m, create(WeaponMatchSchema)),
      )) &&
    (match.armor.length === 0 ||
      match.armor.some((m) =>
        equals(ArmorMatchSchema, m, create(ArmorMatchSchema)),
      ))
  );
}

/**
 * Why the slot doesn't take the item; undefined when it does, with or without room. `context` is for the slot's
 * `accepts`, and `installs` says whether one of the item's `installHost` takes the host.
 */
function misfitIn(
  slot: Slot,
  item: Fitted,
  view: () => ItemView,
  context: () => MatchContext,
  installs: (wanted: readonly ItemMatch[]) => boolean,
): string | undefined {
  if (!kindFits(item, slot))
    return `${slotName(slot)} takes no item of its kind`;
  if (item.body === undefined) return undefined;
  if (slot.accepts.length > 0) {
    const [v, ctx] = [view(), context()];
    if (!slot.accepts.some((m) => itemMatches(m, v, ctx)))
      return `${slotName(slot)} doesn't accept it`;
  }
  const { installHost } = item.body;
  return HOLDS[slot.kind] !== undefined ||
    installHost.length === 0 ||
    installs(installHost)
    ? undefined
    : `it isn't made for ${slot.standsFor === ItemKind.UNSPECIFIED ? "such an item" : "every item of that kind"}`;
}

/** Whether one of an item's `installHost` takes the body, in this slot of it. */
const installsInBody = (wanted: readonly ItemMatch[], slot: Slot): boolean =>
  slot.standsFor !== ItemKind.UNSPECIFIED &&
  wanted.some((m) => asksOnlyFor(m, slot.standsFor));

const slotsOfBody = new WeakMap<State["entities"], readonly Slot[]>();

/** Every slot that an entity of the ruleset can give the body. */
function bodySlots({ entities }: State): readonly Slot[] {
  const known = slotsOfBody.get(entities);
  if (known !== undefined) return known;
  const slots = [...entities.values()]
    .flatMap(({ effects, body }) =>
      body.case === "item"
        ? [...effects, ...body.value.variants.flatMap((v) => v.effects)]
        : effects,
    )
    .flatMap(({ kind }) =>
      kind.case === "grantSlot" &&
      kind.value.target.case === "body" &&
      kind.value.slot !== undefined
        ? [kind.value.slot]
        : [],
    );
  slotsOfBody.set(entities, slots);
  return slots;
}

/**
 * Whether the item `entity` can never go where `grant` puts it on the body, whatever its grade and whatever else the
 * character has (BUILD-016): the place has a slot, and none that it can mean takes the item.
 *
 * Modelling choice: a place in an item is left to placement, as the file can replace that item or change its grade, and
 * so is a place without a slot, which is a fault of the data (RULING-091).
 */
export function neverFits(
  entity: Entity,
  { place }: GrantEntity,
  state: State,
): boolean {
  if (place?.host.case !== "body") return false;
  const slots = bodySlots(state).filter(
    ({ id }) => place.slot === "" || id === place.slot,
  );
  // The file can give the item any grade, listed or not.
  const views = ItemGradeSchema.values.flatMap(
    ({ number }) => listedView(entity, number) ?? [],
  );
  const context = {
    characterLevel: state.level,
    picks: () => [entity.id],
  };
  return (
    slots.length > 0 &&
    !slots.some((slot) =>
      views.some(
        (view) =>
          misfitIn(
            slot,
            view,
            () => view,
            () => context,
            (wanted) => installsInBody(wanted, slot),
          ) === undefined,
      ),
    )
  );
}

/** The weapon group an unarmed attack counts as while an upgrade for it is checked. */
const BRAWLING = "weapon-group.brawling";

/**
 * An item that an upgrade in another one affects, as `installHost` sees it.
 *
 * Rules: Starfinder Player Core › Equipment › Magic Items › Specific Magic Items › Hardlight Handwraps
 * Modelling choice: its category is left open, so a match that names none takes it, and one that does may name
 * unarmed attacks.
 */
function affectedViews(view: ItemView): readonly ItemView[] {
  if (view.body.weapon?.category !== WeaponCategory.UNARMED) return [view];
  const body = clone(ItemBodySchema, view.body);
  body.bulk = create(BulkSchema, { kind: BulkKind.LIGHT });
  const { weapon } = body;
  if (weapon === undefined) return [view];
  weapon.groupId = BRAWLING;
  clearField(weapon, WeaponStatsSchema.field.range);
  clearField(weapon, WeaponStatsSchema.field.area);
  for (const mode of weapon.modes) {
    clearField(mode, WeaponModeSchema.field.groupId);
  }
  const open = clone(ItemBodySchema, body);
  if (open.weapon !== undefined)
    open.weapon.category = WeaponCategory.UNSPECIFIED;
  return [
    { ...view, body: open },
    { ...view, body },
  ];
}

// ---- Rounds ------------------------------------------------------------------------------------------------------

class Placer {
  private readonly body: Host;
  private readonly hosts = new Map<Address, Host>();
  private readonly byAddress = new Map<Address, number>();
  private readonly results: (
    | (Pick<PlacedItem, "effectiveState" | "placed" | "host"> &
        Surroundings & { readonly room?: Room })
    | undefined
  )[];
  /** The items not yet placed, by the address they go in. */
  private readonly waiting = new Map<string, Set<number>>();
  /** The hosts that changed, so that what waits for them is tried in the next round. */
  private dirty = new Map<Host, Change>();
  /** The grants that would replace a slot with something in it. */
  private readonly pending: Replacement[] = [];
  /** By `replacementKey`: the grants that this run came to, and those of them that are undone. */
  private readonly reached = new Set<string>();
  private readonly refused: Replacement[] = [];
  /** By `slotKey`: what `againstSlot` found, and `possibleGrants` once it is read. */
  private readonly slotAgainst = new Map<string, Against>();
  private grantsById: ReadonlyMap<string, readonly SlotGrant[]> | undefined;
  private readonly itemGrants: SlotGrant[] = [];
  private readonly armorGrants: SlotGrant[] = [];
  private armor: Host | undefined;
  private armorKnown = false;
  private readonly hands: HandPart[] = [];
  private readonly problems: BuildProblem[] = [];
  private readonly notes: GearNote[] = [];
  private readonly faulty = new Set<Effect>();
  private readonly affected = new Map<Host, readonly ItemView[]>();
  private readonly size: Size;
  /** The order of the first item's hands: past every instance of the graph. */
  private readonly firstOrder: number;

  constructor(
    private readonly items: readonly OwnedItem[],
    private readonly state: State,
    private readonly restart: Restart,
    /** The turn of each item in a round; without it they go in their own order. */
    private readonly turns: readonly number[] | undefined,
    private readonly first: FirstChoices | undefined,
  ) {
    this.size = sizeAt(state) || Size.MEDIUM;
    this.results = items.map(() => undefined);
    this.firstOrder = firstItemOrder(state);
    this.body = this.newHost(this.size);
    this.body.placed = true;
    items.forEach((item, index) => {
      this.byAddress.set(item.address, index);
      if (!item.notComputed && !isMissing(item))
        this.hosts.set(item.address, this.itemHost(item));
    });
  }

  /** Places what has a place. Returns what to start again with when a filled slot isn't the one that counts. */
  run(sources: readonly ModifierSource[]): Restart | undefined {
    for (const source of sources) this.applySource(source);
    const first: number[] = [];
    this.items.forEach((item, index) => {
      if (item.notComputed || isMissing(item)) return;
      if (item.in === undefined) {
        this.settle(index, undefined, undefined);
        first.push(index);
        return;
      }
      const waiting = this.waiting.get(item.in) ?? new Set<number>();
      this.waiting.set(item.in, waiting.add(index));
    });
    this.finishRound(first);
    while (this.pending.length === 0 && (this.round() || this.findArmor()));
    return this.nextRestart();
  }

  /**
   * Lets the highest pending replacement of each slot stand. Without any, undoes replacements that nothing gave, but not
   * one that only waits for another of them to be undone.
   */
  private nextRestart(): Restart | undefined {
    const forced = new Map(this.restart.forced);
    const armor = this.restart.armor ?? this.armor?.item?.address;
    if (this.pending.length > 0) {
      for (const r of this.pending.toSorted(compareReplacements))
        forced.set(slotKey(r.host, r.grant.slot.id), r);
      return { ...this.restart, forced, armor };
    }
    const missing = [...forced.values()]
      .filter((r) => !this.reached.has(replacementKey(r)))
      .toSorted(compareReplacements);
    if (missing.length === 0) return undefined;
    const blockers = new Map(missing.map((r) => [r, this.blockerOf(r)]));
    const circles = circlesOf(missing, (r) => {
      const blocker = blockers.get(r);
      return blocker !== undefined && blockers.has(blocker)
        ? blocker
        : undefined;
    });
    const undone = new Set(this.restart.undone);
    for (const r of circles.length > 0
      ? circles.flatMap((c) => c.toSorted(compareReplacements)[0] ?? [])
      : missing.filter((m) => {
          const blocker = blockers.get(m);
          return blocker === undefined || !blockers.has(blocker);
        })) {
      forced.delete(slotKey(r.host, r.grant.slot.id));
      undone.add(replacementKey(r));
    }
    // The armor that counts can hang on what is undone, and a slot that it got must not decide it: with one, all is found
    // again.
    return armor === undefined
      ? { forced, undone }
      : { forced: new Map(), undone };
  }

  /** The replacement in place because of which nothing gives this one, if there is one: the highest in rank of several. */
  private blockerOf({ grant, host }: Replacement): Replacement | undefined {
    const standing = new Set<Replacement>();
    const missing = new Map<string, MissingSlot>();
    const add = (against: Against) => {
      for (const a of against)
        if ("slotId" in a) missing.set(slotKey(a.host, a.slotId), a);
        else {
          const replacement = this.standing(a);
          if (replacement !== undefined) standing.add(replacement);
        }
    };
    add(this.against(grant, hostKey(host)));
    // Goes on through what it adds, and through each slot once.
    for (const slot of missing.values()) add(this.againstSlot(slot));
    return [...standing].toSorted(compareReplacements).at(-1);
  }

  /** What keeps each grant that could give the missing slot from giving it. */
  private againstSlot({ host, slotId }: MissingSlot): Against {
    const key = slotKey(host, slotId);
    let against = this.slotAgainst.get(key);
    if (against === undefined) {
      against = (this.possibleGrants.get(slotId) ?? [])
        .filter(
          (grant) =>
            !this.restart.undone.has(replacementKey({ grant, host })) &&
            this.isFor(grant, host),
        )
        .flatMap((grant) => this.against(grant, hostKey(host)));
      this.slotAgainst.set(key, against);
    }
    return against;
  }

  /** By slot id: what the owned items grant, wherever they are, and what the graph's instances grant items. */
  private get possibleGrants(): ReadonlyMap<string, readonly SlotGrant[]> {
    this.grantsById ??= Map.groupBy(
      [
        ...this.itemGrants.filter((grant) => grant.item === undefined),
        ...this.items.flatMap((item) =>
          item.effects.flatMap((effect) =>
            effect.activation === Activation.TOGGLED ||
            (effect.activation === Activation.WHILE_INVESTED &&
              !item.invested) ||
            readsLoadout(effect.when) ||
            this.truthFor(item, effect) !== true
              ? []
              : (slotGrant(effect, item.entity?.id ?? "", this.givenBy(item)) ??
                []),
          ),
        ),
      ],
      (grant) => grant.slot.id,
    );
    return this.grantsById;
  }

  /** Whether the grant gives the host its slot once an item that its target names is installed there. */
  private isFor(grant: SlotGrant, host: Host): boolean {
    switch (grant.target.case) {
      case "body":
        return host === this.body;
      case "wornArmor":
        return host === this.acArmor();
      case "items":
        return this.targets(grant, host, grant.target.value.hasInstalledIds);
      case undefined:
      default:
        return false;
    }
  }

  /** The replacement that an earlier run put in place for the slot, if it is the one there. */
  private standing({ slot, host, grant }: Room): Replacement | undefined {
    const forced = this.restart.forced.get(slotKey(host, slot.id));
    return forced !== undefined &&
      grant !== undefined &&
      replacementKey(forced) === replacementKey({ grant, host })
      ? forced
      : undefined;
  }

  /** The slots, in place or missing, because of which `grant` gives the item or body at `address` nothing. */
  private against(grant: SlotGrant, address: string): Against {
    const maker = this.byAddress.get(grant.item ?? "");
    const item = this.items[maker ?? -1];
    const effect = item?.effects.find((e) => e.id === grant.effectId);
    let silencing: Against = [];
    if (maker !== undefined && item !== undefined && effect !== undefined) {
      const result = this.results[maker];
      if (result === undefined)
        return this.refusing(maker).filter(
          ({ host }) => this.silencing(effect, item, host) !== undefined,
        );
      if (!isActive(effect, { ...item, ...result })) {
        const host = this.hosts.get(item.address);
        const innermost = host && this.silencing(effect, item, host)?.[0];
        if (innermost === undefined) return [];
        silencing = [innermost];
      }
    }
    const ids =
      grant.target.case === "items" ? grant.target.value.hasInstalledIds : [];
    const installed = this.hosts.get(address)?.installedIds ?? [];
    if (!ids.some((id) => installed.includes(id))) {
      const against = this.items.flatMap((item, index) =>
        item.in === address &&
        ids.includes(item.entity?.id ?? "") &&
        this.results[index] === undefined
          ? this.refusing(index)
          : [],
      );
      if (against.length > 0) return against;
    }
    return silencing;
  }

  /**
   * The replacements around `host` that keep `effect` of the item, which is the host or in it, from applying, innermost
   * first; undefined if it can't apply there whatever replaces what.
   */
  private silencing(
    effect: Effect,
    item: OwnedItem,
    host: Host,
  ): readonly Room[] | undefined {
    const { address, invested, needsInvesting } = item;
    const outer = host.item && this.stateOf(host.item.address);
    // What is in something elsewhere is elsewhere too.
    if (outer === "elsewhere") return undefined;
    const found: Room[] = [];
    // Whatever slot around it only stows the item, its own keeps its effects on.
    const own = host.item?.address === address ? host.inside : undefined;
    let keptOn = own !== undefined && keepsOn(own);
    const carried = {
      effectiveState: "carried",
      invested,
      needsInvesting,
    } as const;
    for (let room = host.inside; room !== undefined; room = room.host.inside) {
      const around = surroundingsIn(item, limitsOf(room), keptOn);
      const there = { ...carried, ...around };
      if (isActive(effect, there)) continue;
      if (this.standing(room) !== undefined) {
        found.push(room);
        // Without the replacement, the slot that the host has by itself decides what those further out do.
        if (room === own) {
          const printed = room.host.item?.body?.slots.findLast(
            ({ id }) => id === room.slot.id,
          );
          keptOn = printed !== undefined && keepsOn({ slot: printed });
        }
      } else if (around.stowed !== undefined) return undefined;
    }
    // What is in something carried is only carried.
    return found.length === 0 &&
      outer === "carried" &&
      !isActive(effect, { ...carried, ...(keptOn ? { keptOn } : {}) })
      ? undefined
      : found;
  }

  /**
   * The slots that refuse the item without a place, or the outermost one without a place that it is in; the slot that
   * it names if its host doesn't have it.
   */
  private refusing(index: number): Against {
    const seen = new Set<number>();
    let at: number | undefined = index;
    while (at !== undefined && !seen.has(at)) {
      seen.add(at);
      const item: OwnedItem | undefined = this.items[at];
      if (item?.in === undefined) return [];
      const host = item.in === "body" ? this.body : this.hosts.get(item.in);
      if (host?.placed === true) {
        if (item.slot !== undefined && !host.byId.has(item.slot))
          return [{ host, slotId: item.slot }];
        const refusal = this.choose(item, host);
        return "why" in refusal ? refusal.by() : [];
      }
      at = this.byAddress.get(item.in);
    }
    return [];
  }

  /** Where everything is after `run`. */
  placement(): Placement {
    const items = this.placedItems();
    return {
      items,
      worn: wornArmor(items, this.first, this.armor?.item?.address),
      hands: this.hands.toSorted((a, b) => a.order - b.order),
      problems: [
        ...this.problems,
        ...this.itemProblems(),
        ...this.undoneProblems(),
      ],
      notes: this.notes,
    };
  }

  private placedItems(): readonly PlacedItem[] {
    return this.items.map((item, index) => this.placedItem(item, index));
  }

  private changeOf(host: Host): Change {
    let change = this.dirty.get(host);
    if (change === undefined) {
      change = {
        all: false,
        installed: false,
        rooms: new Set(),
        replaced: false,
      };
      this.dirty.set(host, change);
    }
    return change;
  }

  /** Tries what waits for a changed host; false when none changed. */
  private round(): boolean {
    if (this.dirty.size === 0) return false;
    const tried: number[] = [];
    for (const [host, change] of this.dirty) {
      if (!host.placed) continue;
      for (const index of this.waiting.get(host.item?.address ?? "body") ??
        []) {
        const item = this.items[index];
        if (item !== undefined && this.concerns(item, host, change))
          tried.push(index);
      }
    }
    this.dirty = new Map();
    const turn = (index: number) => this.turns?.[index] ?? index;
    // The turns decide who gets the room; what the placed items change still applies in the items' order.
    this.finishRound(
      tried
        .toSorted((a, b) => turn(a) - turn(b))
        .filter((index) => this.tryPlace(index))
        .toSorted((a, b) => a - b),
    );
    return true;
  }

  /** Whether the change could give the waiting item a place that it was refused. */
  private concerns(item: OwnedItem, host: Host, change: Change): boolean {
    if (change.all) return true;
    if (
      change.installed &&
      item.body?.installHost.some((m) => m.hasInstalledIds.length > 0) === true
    )
      return true;
    if (item.slot !== undefined) {
      const room = host.byId.get(item.slot);
      return room !== undefined && change.rooms.has(room);
    }
    return (
      change.replaced ||
      [...change.rooms].some((room) => this.misfit(item, room) === undefined)
    );
  }

  /** Makes what the round placed count: as hosts, as installed items, and with the slots and hands they grant. */
  private finishRound(placed: readonly number[]): void {
    const installed = new Map<Host, string[]>();
    for (const index of placed) {
      const item = this.items[index];
      const result = this.results[index];
      if (item === undefined || result === undefined) continue;
      const host = this.hosts.get(item.address);
      if (host === undefined) continue;
      host.placed = true;
      this.changeOf(host).all = true;
      const holder = result.room?.host;
      if (
        holder?.item !== undefined &&
        result.room?.slot.kind !== SlotKind.STORAGE &&
        item.entity !== undefined
      ) {
        const ids = installed.get(holder) ?? [];
        ids.push(item.entity.id);
        installed.set(holder, ids);
      }
    }
    for (const [host, ids] of installed) {
      host.installedIds = [...host.installedIds, ...ids];
      this.changeOf(host).installed = true;
      for (const grant of this.itemGrants)
        if (
          grant.target.case === "items" &&
          grant.target.value.hasInstalledIds.length > 0
        )
          this.grantTo(host, grant);
    }
    for (const index of placed) this.applyItem(index);
  }

  /**
   * Once nothing else can be placed, finds the armor that counts for AC and gives it its slots.
   *
   * Modelling choice: it stays the same from then on, also when placement starts again with one of those slots, so an
   * armor that only they make room for never takes them. Once a replacement is undone, it is found again without them.
   */
  private findArmor(): boolean {
    if (this.armorKnown || this.armorGrants.length === 0) return false;
    const armor = this.acArmor();
    if (armor !== undefined)
      for (const grant of this.armorGrants)
        this.addRoom(armor, grant.slot, grant);
    return armor !== undefined;
  }

  /** The armor that counts for AC, as found before the slots it gets existed. */
  private acArmor(): Host | undefined {
    if (!this.armorKnown) {
      this.armorKnown = true;
      const { armor } = wornArmor(
        this.placedItems(),
        this.first,
        this.restart.armor,
      );
      this.armor = armor && this.hosts.get(armor.address);
    }
    return this.armor;
  }

  private tryPlace(index: number): boolean {
    const item = this.items[index];
    if (item?.in === undefined) return false;
    const host = item.in === "body" ? this.body : this.hosts.get(item.in);
    if (host?.placed !== true) return false;
    if (wholeOf(item) !== undefined) {
      if (host.inside !== undefined) this.putInside(item, host.inside);
      this.settle(index, host, undefined);
    } else {
      const found = this.choose(item, host);
      if ("why" in found) return false;
      this.enter(item, found);
      this.settle(index, host, found);
    }
    this.waiting.get(item.in)?.delete(index);
    return true;
  }

  private settle(
    index: number,
    host: Host | undefined,
    room: Room | undefined,
  ): void {
    const item = this.items[index];
    if (item === undefined) return;
    const effectiveState = this.stateIn(item, host, room?.slot);
    // A built-in part has no slot of its own, so it is where its host is.
    const own = room ?? host?.inside;
    const around = room ? limitsOf(room, room.host.around) : host?.around;
    this.results[index] = {
      placed: true,
      effectiveState,
      ...(effectiveState === "elsewhere" || !own || !around
        ? {}
        : surroundingsIn(item, around, keepsOn(own))),
      ...(host === undefined ? {} : { host: host.item?.address ?? "body" }),
      ...(room === undefined ? {} : { room }),
    };
  }

  /**
   * The state the item has in its place.
   *
   * Rules: Starfinder Tech Core › Tech Ancestries › SRO › SRO Ancestry Feats › 1st Level › Weapon Mount
   * Modelling choice: an installed item is used with its host, so it has the host's state; a deployed weapon in a slot
   * with `wieldHands`, 0 included, is wielded while its host is in hand (RULING-043).
   */
  private stateIn(
    item: OwnedItem,
    host: Host | undefined,
    slot: Slot | undefined,
  ): ItemState {
    if (host === undefined) return item.state ?? "carried";
    if (host.item === undefined) {
      if (slot?.kind === SlotKind.STORAGE) return "carried";
      if (item.body?.augmentation === true) return "implanted";
      return isWeapon(item.body) ||
        (item.custom !== undefined && slot?.kind === SlotKind.WEAPON_MOUNT)
        ? "wielded"
        : "worn";
    }
    const outer = this.stateOf(host.item.address);
    if (outer === "elsewhere") return outer;
    if (slot?.kind === SlotKind.STORAGE) return "carried";
    if (slot !== undefined && isFieldSet(slot, SlotSchema.field.wieldHands))
      return item.state === "wielded" &&
        (outer === "held" || outer === "wielded")
        ? "wielded"
        : "carried";
    return outer;
  }

  private stateOf(address: Address): ItemState {
    const index = this.byAddress.get(address);
    return (
      (index === undefined ? undefined : this.results[index]?.effectiveState) ??
      "carried"
    );
  }

  // ---- Slots -----------------------------------------------------------------------------------------------------

  private newHost(size: Size, item?: OwnedItem): Host {
    return {
      ...(item === undefined ? {} : { item }),
      size,
      rooms: [],
      byId: new Map(),
      groups: new Set(),
      grants: new Set(),
      installedIds: [],
      placed: false,
    };
  }

  /**
   * The item with the slots it has by itself: those it lists, and the upgrade slots its statistics count.
   *
   * Modelling choice: a shield takes no armor or weapon upgrades (RULING-059).
   */
  private itemHost(item: OwnedItem): Host {
    const host = this.newHost(item.size, item);
    const { body } = item;
    if (body === undefined) return host;
    for (const slot of body.slots) this.addRoom(host, slot);
    const count =
      (body.weapon?.upgradeSlots ?? 0) + (body.armor?.upgradeSlots ?? 0);
    if (count > 0)
      this.addRoom(host, create(SlotSchema, { kind: SlotKind.UPGRADE, count }));
    return host;
  }

  /**
   * Gives the host the slot, or the one that counts for its id. A slot with something in it stays as it is: a grant that
   * outranks it is pending instead.
   */
  private addRoom(host: Host, slot: Slot, grant?: SlotGrant): void {
    if (host.item?.body?.shield !== undefined && slot.kind === SlotKind.UPGRADE)
      return;
    if (grant !== undefined && this.isUndone({ grant, host })) return;
    const { id } = slot;
    const room = host.byId.get(id);
    if (room === undefined) {
      const added = this.newRoom(host, slot, grant);
      const forced = this.forcedFor(host, id);
      if (forced !== undefined && outranks(forced, grant)) {
        added.slot = forced.slot;
        added.grant = forced;
      }
      host.rooms.push(added);
      if (id !== "") host.byId.set(id, added);
      this.changeOf(host).rooms.add(added);
      return;
    }
    if (!outranks(grant, room.grant)) return;
    if (grant !== undefined && room.occupants.length > 0) {
      this.pending.push({ grant, host });
      return;
    }
    room.slot = slot;
    room.grant = grant;
    const change = this.changeOf(host);
    change.rooms.add(room);
    change.replaced = true;
  }

  /** Whether the grant doesn't count for the host. Notes that the run came to it. */
  private isUndone(replacement: Replacement): boolean {
    const { forced, undone } = this.restart;
    if (forced.size === 0 && undone.size === 0) return false;
    const key = replacementKey(replacement);
    this.reached.add(key);
    if (!undone.has(key)) return false;
    this.refused.push(replacement);
    return true;
  }

  private forcedFor(host: Host, slotId: string): SlotGrant | undefined {
    const { forced } = this.restart;
    return forced.size === 0 || slotId === ""
      ? undefined
      : forced.get(slotKey(host, slotId))?.grant;
  }

  private readonly newRoom = (
    host: Host,
    slot: Slot,
    grant?: SlotGrant,
  ): Room => ({
    slot,
    host,
    grant,
    occupants: [],
    count: 0,
    load: 0,
    outer: undefined,
    sizes: new Set(),
  });

  /**
   * The slot the item goes into, or why there is none.
   *
   * Modelling choice: another grade, or a material, can change only how many upgrade slots a weapon or armor counts, so
   * nothing else that such an item lacks is left open.
   */
  private choose(item: OwnedItem, host: Host): Room | Refusal {
    const found = this.findRoom(item, host);
    const refusal = "why" in found ? found : this.noRoom(item, found);
    if (refusal === undefined) return found;
    const { body, baseNumbers } = host.item ?? {};
    if (
      refusal.short !== true ||
      item.slot !== undefined ||
      baseNumbers !== true ||
      body?.shield !== undefined ||
      (body?.weapon === undefined && body?.armor === undefined)
    )
      return refusal;
    const more = this.newRoom(
      host,
      create(SlotSchema, {
        kind: SlotKind.UPGRADE,
        count: this.unitsIn(item, host),
      }),
    );
    return this.misfit(item, more) === undefined &&
      this.noRoom(item, more) === undefined
      ? {
          ...refusal,
          notComputed: true,
          why: () =>
            "it needs more upgrade slots than are there before the grade and material, whose statistics are not computed",
        }
      : refusal;
  }

  /** The slot the item goes into, before its room is checked, or why there is none. */
  private findRoom(item: OwnedItem, host: Host): Room | Refusal {
    if (item.slot !== undefined) {
      const { slot } = item;
      const room = host.byId.get(slot);
      if (room === undefined)
        return { by: () => [], why: () => `it has no slot ${show(slot)}` };
      const why = this.misfit(item, room);
      return why === undefined ? room : { by: () => [room], why: () => why };
    }
    let counted: Room | undefined;
    let listed: Room | undefined;
    for (const room of this.roomsFor(item, host)) {
      if (this.misfit(item, room) !== undefined) continue;
      if (room.slot.id === "") counted ??= room;
      else if (listed === undefined) listed = room;
      else
        return {
          by: () =>
            host.rooms.filter((r) => this.misfit(item, r) === undefined),
          why: () =>
            `more than one slot takes it, and it names none of ${host.rooms
              .filter(
                (r) => r.slot.id !== "" && this.misfit(item, r) === undefined,
              )
              .map((r) => r.slot.id)
              .toSorted(compareStrings)
              .map(show)
              .join(", ")}`,
        };
    }
    if (
      counted !== undefined &&
      (listed === undefined ||
        counted.count + this.unitsIn(item, host) <= (counted.slot.count || 1))
    )
      return counted;
    return (
      listed ?? {
        short: true,
        by: () => host.rooms,
        why: () =>
          this.roomsFor(item, host)
            .flatMap((room) => this.misfit(item, room) ?? [])
            .toSorted(compareStrings)[0] ?? "it has no slot",
      }
    );
  }

  /** The host's slots of the kinds the item goes into; every item has one for a charm. */
  private roomsFor(item: OwnedItem, host: Host): readonly Room[] {
    const rooms = host.rooms.filter((r) => kindFits(item, r.slot));
    return host.item === undefined ||
      !kindFits(item, CHARM_SLOT) ||
      host.rooms.some((r) => r.slot.kind === SlotKind.CHARM)
      ? rooms
      : [...rooms, this.newRoom(host, CHARM_SLOT)];
  }

  /** Why the slot doesn't take the item; undefined when it does, with or without room. */
  private misfit(
    item: OwnedItem,
    { slot, host, grant }: Room,
  ): string | undefined {
    return misfitIn(
      slot,
      item,
      () => viewOf(item, this.hosts.get(item.address)?.installedIds ?? []),
      () => ({
        characterLevel: this.state.level,
        ...(host.item === undefined
          ? {}
          : { host: viewOf(host.item, host.installedIds) }),
        ...(grant === undefined ? {} : { picks: grant.picks }),
      }),
      (wanted) => this.installsOn(wanted, host, slot),
    );
  }

  /**
   * Whether one of an item's `installHost` takes the host.
   *
   * Rules: Starfinder Player Core › Equipment › Armor Upgrades
   * Rules: Starfinder Player Core › Equipment › Weapon Upgrades
   */
  private installsOn(
    wanted: readonly ItemMatch[],
    host: Host,
    slot: Slot,
  ): boolean {
    if (host.item === undefined) return installsInBody(wanted, slot);
    const context = { characterLevel: this.state.level };
    const { body } = host.item;
    const views =
      body !== undefined &&
      body.upgradesApplyTo.length > 0 &&
      body.weapon === undefined &&
      body.armor === undefined &&
      body.shield === undefined
        ? this.affectedBy(host)
        : [viewOf(host.item, host.installedIds)];
    return views.some((view) =>
      wanted.some((m) => itemMatches(m, view, context)),
    );
  }

  /** The owned items the upgrades in `host` affect. */
  private affectedBy(host: Host): readonly ItemView[] {
    const known = this.affected.get(host);
    if (known !== undefined) return known;
    const { item } = host;
    const context: MatchContext = {
      characterLevel: this.state.level,
      picks: (id) => (item === undefined ? [] : this.picksOf(item, id)),
    };
    const views = [...this.hosts.values()].flatMap(({ item: other }) => {
      if (other?.body?.weapon === undefined) return [];
      const view = viewOf(other, []);
      return attackViews(view).some((a) =>
        item?.body?.upgradesApplyTo.some((m) => weaponMatches(m, a, context)),
      )
        ? affectedViews(view)
        : [];
    });
    this.affected.set(host, views);
    return views;
  }

  /** The groups the item is one of in the slot, of which a host holds one item each. */
  private readonly groupsIn = (
    item: OwnedItem,
    { slot }: Room,
  ): readonly string[] =>
    slot.kind === SlotKind.STORAGE
      ? []
      : [
          ...(item.body?.exclusiveGroups ?? []),
          ...(slot.kind === SlotKind.CHARM ? ["\0charm"] : []),
        ];

  /**
   * How many of the item `host` holds: of a part that each of a stack had, as many as there were in the stack, unless
   * the host is also in each of them.
   */
  private unitsIn(item: OwnedItem, host: Host): number {
    let units = item.quantity * (item.body?.unitSize || 1);
    let { address, origin } = item;
    while (origin === "built-in") {
      address = address.slice(0, address.lastIndexOf("+"));
      const whole = this.items[this.byAddress.get(address) ?? -1];
      if (
        whole === undefined ||
        `${host.item?.address ?? ""}+`.startsWith(`${address}+`)
      )
        break;
      units *= whole.quantity;
      ({ origin } = whole);
    }
    return units;
  }

  /**
   * The slots whose capacity the item counts against in `room`, innermost first, each with what it would then hold;
   * only `room` if it adds nothing to any.
   */
  private loadsWith(
    item: OwnedItem,
    room: Room,
  ): readonly { readonly around: Room; readonly load: number }[] {
    const bulk = stowedBulk(item);
    const tenthsFor = (size: Size) => tenthsOf(countedBy(bulk, size));
    const { first, sizes } = limitsAround(room);
    // A slot of negative capacity takes nothing, not even that. The slots around `room` have something in them, so they
    // hold it.
    if (
      [...sizes].every((size) => tenthsFor(size) === 0) ||
      partOfBody({
        ...item,
        effectiveState: this.stateIn(item, room.host, room.slot),
      })
    )
      return [{ around: room, load: room.load }];
    const loads: { around: Room; load: number }[] = [];
    for (let at = first; at !== undefined; at = at.outer)
      loads.push({
        around: at,
        load: at.load + this.unitsIn(item, at.host) * tenthsFor(at.host.size),
      });
    return loads;
  }

  /**
   * Why the slot, which takes the item, has no room for it.
   *
   * Rules: Starfinder Player Core › Equipment › Weapon Upgrades › Weapon Upgrades › Silencer
   * Rules: Starfinder Player Core › Equipment › Tech Gear › Adventuring Gear
   */
  private noRoom(item: OwnedItem, room: Room): Refusal | undefined {
    const { slot, host } = room;
    const units = this.unitsIn(item, host);
    const stored = slot.kind === SlotKind.STORAGE;
    const groups = this.groupsIn(item, room);
    if (
      groups.length > 0 &&
      (units > 1 || groups.some((group) => host.groups.has(group)))
    )
      return { by: () => [room], why: () => "it takes only one item like it" };
    const count = room.count + units;
    const short = !stored && count > (slot.count || 1);
    if (
      short ||
      (slot.maxItems !== 0 &&
        count > slot.maxItems * (stored ? slot.count || 1 : 1))
    )
      return {
        short,
        by: () => [room],
        why: () => `${slotName(slot)} is full`,
      };
    const full = this.loadsWith(item, room).find(
      ({ around, load }) => !holds(around, load),
    )?.around;
    return full === undefined
      ? undefined
      : {
          by: () => [full],
          why: () =>
            `${slotName(full.slot)}${full === room ? "" : ` in ${hostName(full.host)}, around it,`} has no room for its Bulk`,
        };
  }

  /** Puts the item in the slot, which has room for it. */
  private enter(item: OwnedItem, room: Room): void {
    const { slot, host } = room;
    for (const { around, load } of this.loadsWith(item, room))
      around.load = load;
    for (const group of this.groupsIn(item, room)) host.groups.add(group);
    room.count += this.unitsIn(item, host);
    room.occupants.push(item.address);
    if (slot.id === "" && !host.rooms.includes(room)) host.rooms.push(room);
    this.putInside(item, room);
  }

  private putInside(item: OwnedItem, room: Room): void {
    const own = this.hosts.get(item.address);
    if (own === undefined) return;
    own.inside = room;
    own.around = limitsOf(room, room.host.around);
  }

  // ---- What effects grant ----------------------------------------------------------------------------------------

  /** The effects of the graph's instances that give slots or hands here. */
  private applySource({ effect, source, truth, via }: ModifierSource): void {
    const owner: Owner = {
      entityId: source,
      ...(via === undefined ? {} : { via }),
    };
    const { activation, kind, when } = effect;
    // The graph gave the passive hands, except those whose `when` it can't read.
    if (
      kind.case !== "grantSlot" && activation === Activation.PASSIVE
        ? !readsLoadout(when)
        : this.graphItems.has(instanceKey(owner))
    )
      return;
    this.applyEffect(effect, owner, this.firstOrder - 1, () => truth, {
      picks: (id) =>
        this.state.choicePicks.get(ownerChoiceKey(owner, id)) ?? [],
      order: instanceOrder(this.state, owner),
      maker: instanceKey(owner),
    });
  }

  /** The instances of owned items, whose own effects `applyItem` reads, with the item's state. */
  private get graphItems(): ReadonlySet<string> {
    this.graphKeys ??= new Set(
      this.items
        .filter((i) => i.viaGraph)
        .flatMap((i) => {
          const copy = this.state.copies?.get(i.address);
          return copy === undefined ? [] : [instanceKey(copy.owner)];
        }),
    );
    return this.graphKeys;
  }
  private graphKeys: ReadonlySet<string> | undefined;

  /** The picks that apply in choice `id` of `item`. */
  private picksOf(item: OwnedItem, id: string): ReturnType<Picks> {
    if (item.entity === undefined) return [];
    const owner = ownerOf(item, this.state);
    return this.state.choicePicks.get(ownerChoiceKey(owner, id)) ?? [];
  }

  private applyItem(index: number): void {
    const item = this.items[index];
    if (item?.entity === undefined) return;
    const place = {
      effectiveState: "carried" as const,
      ...item,
      ...this.results[index],
    };
    const owner = ownerOf(item, this.state);
    for (const effect of item.effects) {
      const { activation, kind } = effect;
      if (
        !isActive(effect, place) ||
        (item.viaGraph &&
          kind.case === "grantHands" &&
          activation === Activation.PASSIVE)
      )
        continue;
      this.applyEffect(
        effect,
        owner,
        // The graph gave a granted item its place in the order (BUILD-037).
        item.viaGraph
          ? instanceOrder(this.state, owner)
          : this.firstOrder + index,
        () => this.truthFor(item, effect),
        this.givenBy(item),
      );
    }
  }

  private truthFor(item: OwnedItem, { when }: Effect): Truth {
    return (
      when === undefined ||
      evaluate(
        when,
        this.state,
        Number.POSITIVE_INFINITY,
        ownerOf(item, this.state),
      )
    );
  }

  /** What a slot that the item gives has from it. */
  private givenBy(item: OwnedItem): Giver {
    return {
      picks: (id) => this.picksOf(item, id),
      ...(item.in === undefined ? {} : { from: item.in }),
      // The file order, which the hands follow, says nothing about which slot counts.
      order: item.viaGraph
        ? instanceOrder(this.state, ownerOf(item, this.state))
        : this.firstOrder,
      maker: item.address,
      item: item.address,
    };
  }

  private applyEffect(
    effect: Effect,
    owner: Owner,
    order: number,
    truthOf: () => Truth,
    by: Giver,
  ): void {
    const { kind } = effect;
    if (kind.case !== "grantSlot" && kind.case !== "grantHands") return;
    if (readsLoadout(effect.when)) {
      if (!this.faulty.has(effect))
        this.problems.push(
          ofEffect(
            effect,
            dataProblem(
              owner.entityId,
              `${show(owner.entityId)} gives ${kind.case === "grantSlot" ? "a slot" : "hands"} depending on what is worn, wielded or held, which placement can't know yet; the effect is skipped.`,
            ),
          ),
        );
      this.faulty.add(effect);
      return;
    }
    const truth = truthOf();
    if (truth === false) return;
    if (truth === "situational" || effect.activation === Activation.TOGGLED) {
      this.notes.push({
        effect,
        source: owner.entityId,
        ...(owner.via === undefined ? {} : { via: owner.via }),
      });
      return;
    }
    if (kind.case === "grantHands") {
      const part = handPart(kind.value, owner.entityId, order);
      if (part !== undefined)
        this.hands.push({
          ...part,
          ...(by.item === undefined ? {} : { item: by.item }),
        });
      return;
    }
    const grant = slotGrant(effect, owner.entityId, by);
    if (grant !== undefined) this.grantSlot(grant);
  }

  private grantSlot(grant: SlotGrant): void {
    switch (grant.target.case) {
      case "body":
        this.addRoom(this.body, grant.slot, grant);
        return;
      case "wornArmor":
        this.armorGrants.push(grant);
        if (this.armor !== undefined)
          this.addRoom(this.armor, grant.slot, grant);
        return;
      case "items":
        this.itemGrants.push(grant);
        for (const host of this.hostsLike(grant.target.value, grant.from))
          this.grantTo(host, grant);
        return;
      case undefined:
      default:
        return;
    }
  }

  /**
   * The hosts that the match could select: only the one the giver is in (`from`) if it asks for that, else those of the
   * items it names, if it names any.
   */
  private hostsLike(
    { host, weapon, itemIds }: ItemMatch,
    from: string | undefined,
  ): Iterable<Host> {
    if (host || (weapon.length > 0 && weapon.every((w) => w.host))) {
      const own = this.hosts.get(from ?? "");
      return own === undefined ? [] : [own];
    }
    if (itemIds.length === 0) return this.hosts.values();
    const byItem = (this.hostsByItem ??= this.indexHosts());
    return new Set(itemIds.flatMap((id) => byItem.get(id) ?? []));
  }
  private hostsByItem: ReadonlyMap<string, readonly Host[]> | undefined;

  /** The hosts by the id of their item, and by that of the item it is a variant of. */
  private indexHosts(): ReadonlyMap<string, readonly Host[]> {
    const byItem = new Map<string, Host[]>();
    for (const host of this.hosts.values())
      for (const id of [host.item?.entity?.id, host.item?.body?.baseItemId]) {
        if (id === undefined || id === "") continue;
        const known = byItem.get(id);
        if (known === undefined) byItem.set(id, [host]);
        else known.push(host);
      }
    return byItem;
  }

  private grantTo(host: Host, grant: SlotGrant): void {
    if (
      !host.grants.has(grant) &&
      this.targets(grant, host, host.installedIds)
    ) {
      host.grants.add(grant);
      this.addRoom(host, grant.slot, grant);
    }
  }

  /** Whether a grant for items is for the host with those items installed in it. */
  private targets(
    { target, from, picks }: SlotGrant,
    { item }: Host,
    installedIds: readonly string[],
  ): boolean {
    return (
      item?.body !== undefined &&
      target.case === "items" &&
      itemMatches(target.value, viewOf(item, installedIds), {
        characterLevel: this.state.level,
        self: from === item.address,
        picks,
      })
    );
  }

  // ---- Results ---------------------------------------------------------------------------------------------------

  /**
   * The item as the build shows it.
   *
   * Known limit: slots that other owned items give this one are listed in the order they were added to it, so the order
   * of those items in the file can change the order of the slots. It takes two owned items that give different slots to
   * the same item.
   */
  private placedItem(item: OwnedItem, index: number): PlacedItem {
    const result = this.results[index];
    if (result === undefined)
      return {
        ...item,
        effectiveState: item.notComputed
          ? (item.state ?? "carried")
          : "carried",
        placed: false,
        slots: [],
      };
    const { room, ...place } = result;
    return {
      ...item,
      ...place,
      ...(room === undefined ? {} : { hostSlot: room.slot }),
      slots: (this.hosts.get(item.address)?.rooms ?? []).map(
        ({ slot, occupants }) => ({ slot, occupants: [...occupants] }),
      ),
    };
  }

  private itemProblems(): readonly BuildProblem[] {
    const cyclic = this.inCycles();
    return this.items.flatMap((item, index) => {
      const { address } = item;
      if (item.notComputed || isMissing(item)) return [];
      if (this.results[index] !== undefined) {
        const why = this.badState(item, index);
        return why === undefined
          ? []
          : [gearProblem("bad-state", address, why)];
      }
      const host =
        item.in === "body" ? this.body : this.hosts.get(item.in ?? "");
      const refusal = host?.placed === true && this.choose(item, host);
      if (host !== undefined && refusal && "why" in refusal)
        return [
          gearProblem(
            refusal.notComputed === true ? "not-computed" : "bad-placement",
            address,
            `${show(address)} can't be in ${hostName(host)}: ${refusal.why()}.`,
          ),
        ];
      if (cyclic.has(index))
        return [
          gearProblem(
            "bad-placement",
            address,
            `${show(address)} is in itself, through what it is in.`,
          ),
        ];
      return this.byAddress.has(item.in ?? "")
        ? []
        : [
            gearProblem(
              "bad-placement",
              address,
              `${show(address)} is in ${show(item.in)}, which the character doesn't have.`,
            ),
          ];
    });
  }

  /** One for each giver and slot whose undone replacement would count, however many of its effects give the slot. */
  private undoneProblems(): readonly BuildProblem[] {
    const byGiver = new Map(
      this.refused
        .filter(({ grant, host }) =>
          outranks(grant, host.byId.get(grant.slot.id)?.grant),
        )
        .toSorted(compareReplacements)
        .map((r) => [
          JSON.stringify([r.grant.maker, slotKey(r.host, r.grant.slot.id)]),
          r,
        ]),
    );
    return [...byGiver.values()].map(
      ({ grant: { slot, item, entityId }, host }) => ({
        kind: "bad-placement",
        severity: "warning",
        ...(item === undefined ? { entityId } : { item }),
        message: capMessage(
          `${show(item ?? entityId)} can't replace the slot ${show(slot.id)} of ${hostName(host)}: no way was found to keep the new slot with the items where they are.`,
        ),
      }),
    );
  }

  /** The unplaced items that are in themselves. */
  private inCycles(): ReadonlySet<number> {
    const unplaced = [...this.items.keys()].filter(
      (index) => this.results[index] === undefined,
    );
    return new Set(
      circlesOf(unplaced, (index) => {
        const around = this.byAddress.get(this.items[index]?.in ?? "");
        return around !== undefined && this.results[around] === undefined
          ? around
          : undefined;
      }).flat(),
    );
  }

  /** Why the item can't be in the state it has. */
  private badState(item: OwnedItem, index: number): string | undefined {
    const result = this.results[index];
    if (result === undefined) return undefined;
    const fault = this.stateFault(item, result);
    if (fault !== undefined) return fault;
    if (!this.wrongSize(item, result)) return undefined;
    // One problem is enough for a host and what is in it.
    const around = this.byAddress.get(item.in ?? "") ?? -1;
    const host = this.items[around];
    const hosts = this.results[around];
    if (
      host?.size === item.size &&
      hosts !== undefined &&
      this.wrongSize(host, hosts) &&
      this.stateFault(host, hosts) === undefined
    )
      return undefined;
    return `${show(item.address)} is made for a ${Size[item.size].toLowerCase()} creature, so a ${Size[this.size].toLowerCase()} one can't use it.`;
  }

  /** Why the item can't have the state its entry gives. */
  private stateFault(
    { state, body, address, in: place }: OwnedItem,
    { effectiveState }: Pick<PlacedItem, "effectiveState">,
  ): string | undefined {
    if (place === undefined)
      return state === "implanted" && body !== undefined && !body.augmentation
        ? `${show(address)} is implanted, but it is no augmentation.`
        : undefined;
    return state === undefined || state === "wielded" || state === "carried"
      ? undefined
      : `${show(address)} is ${state}, but it has a place, which gives it the state ${effectiveState}.`;
  }

  /**
   * Whether the character wears or wields an item of a size it can't.
   *
   * Rules: Starfinder Player Core › Equipment › Items and Sizes
   * Modelling choice: an unarmed attack and armor that can't be removed are of the character's own size.
   */
  private wrongSize(
    { body, size }: OwnedItem,
    { effectiveState }: Pick<PlacedItem, "effectiveState">,
  ): boolean {
    const worn = effectiveState === "worn";
    const wielded = effectiveState === "wielded";
    if (
      (!worn && !wielded) ||
      body?.weapon?.category === WeaponCategory.UNARMED ||
      body?.armor?.exclusive === true
    )
      return false;
    switch (this.size) {
      case Size.SMALL:
      case Size.MEDIUM:
        return (
          (worn && body?.armor !== undefined && size >= Size.LARGE) ||
          (wielded && isWeapon(body) && size >= Size.HUGE)
        );
      case Size.LARGE:
        return false;
      case Size.UNSPECIFIED:
      case Size.TINY:
      case Size.HUGE:
      case Size.GARGANTUAN:
      default:
        return size !== this.size;
    }
  }
}

/**
 * The first slot with a capacity that the contents of `room` count in, itself or around it, and the sizes they are
 * counted for. `outer` leads on from there.
 *
 * Once something is in a slot, neither the slot nor the place of its host changes, so what is around it is kept.
 *
 * Rules: Starfinder Player Core › Equipment › Magic Items › Specific Magic Items › Null Space Chamber
 * Modelling choice: what is in an extradimensional space counts only there, and what a slot includes in its owner's
 * Bulk counts with the owner (RULING-050, RULING-054).
 */
function limitsAround(room: Room): {
  readonly first: Room | undefined;
  readonly sizes: ReadonlySet<Size>;
} {
  const { slot, host, occupants } = room;
  const limited = slot.capacityBulk !== undefined;
  if (occupants.length === 0) {
    const next =
      host.inside === undefined || hidesContents(slot)
        ? undefined
        : limitsAround(host.inside);
    room.outer = next?.first;
    const sizes = next?.sizes ?? new Set();
    room.sizes =
      !limited || sizes.has(host.size) ? sizes : new Set([...sizes, host.size]);
  }
  return { first: limited ? room : room.outer, sizes: room.sizes };
}

/**
 * Whether the slot holds `load` tenths of a Bulk.
 *
 * Rules: Starfinder Player Core › Equipment › Carrying and Using Items
 * Modelling choice: a container's capacity follows the size it is made for, a slot in the body keeps its own
 * (RULING-046), and the sum is rounded down (RULING-051).
 */
function holds({ slot, host }: Room, load: number): boolean {
  const { capacityBulk } = slot;
  if (capacityBulk === undefined) return true;
  const times =
    (host.item === undefined ? 1 : limitFactor(host.size)) *
    (slot.kind === SlotKind.STORAGE ? slot.count || 1 : 1);
  if (capacityBulk.kind === BulkKind.VALUE)
    return Math.floor(load / 10) <= capacityBulk.value * times;
  return load <= (capacityBulk.kind === BulkKind.LIGHT ? times : 0);
}

/** The turn of each item in a round when those in `first` go first, then the others, each group by address (BUILD-049). */
function turnsOf(
  items: readonly OwnedItem[],
  first: FirstChoices["placed"],
): readonly number[] {
  const turns = items.map(() => 0);
  items
    .map(({ address }, index) => ({ address, index }))
    .toSorted(
      (a, b) =>
        Number(first.has(b.address)) - Number(first.has(a.address)) ||
        compareStrings(a.address, b.address),
    )
    .forEach(({ index }, turn) => {
      turns[index] = turn;
    });
  return turns;
}

/**
 * Puts every owned item in its place. `state` is the one `withItemPicks` returns for these items: without it, an item
 * the graph doesn't have has no picks. `sources` are the passive and toggled effects of the graph's instances: those
 * that grant slots apply before the first round. With `first`, the items that the first build placed go first in every
 * round, then the others, each group by address; without it, the items go in the order given.
 *
 * Modelling choice: of the slots given for one id of one host, the highest in rank counts from the start, unless nothing
 * would give it then. So placement starts again whenever a filled slot turns out not to be that one.
 *
 * This ends: a replacement that is undone stays so, and between two of those each start only raises the rank of what
 * stands for a slot. Of those that nothing gives, at least one is undone: each names at most one other, so without a
 * circle some name none.
 */
export const placeOwned = (
  items: readonly OwnedItem[],
  state: State,
  sources: readonly ModifierSource[],
  first?: FirstChoices,
): Placement => {
  const turns = first && turnsOf(items, first.placed);
  let restart: Restart = { forced: new Map(), undone: new Set() };
  for (;;) {
    const placer = new Placer(items, state, restart, turns, first);
    const next = placer.run(sources);
    if (next === undefined) return placer.placement();
    restart = next;
  }
};

/**
 * The armor that counts for AC: the one that can't be removed, else the first worn one. With `first`, the worn ones go
 * by address, after the one that the first build chose (BUILD-049). `found`, the armor that placement gave the slots
 * meant for it, comes before every other: one that only those slots make room for never counts.
 *
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Class
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Vesk › Vesk Heritages › Plated Vesk
 * Modelling choice: a character wears one armor, and armor that can't be removed counts over what it lets be worn with
 * it (RULING-040).
 */
export function wornArmor(
  items: readonly PlacedItem[],
  first?: FirstChoices,
  found?: Address,
): WornArmor {
  const worn = items.filter(
    (i) =>
      i.placed &&
      !i.notComputed &&
      i.effectiveState === "worn" &&
      i.body?.armor !== undefined,
  );
  const chosen = (i: PlacedItem): number => Number(i.address === first?.armor);
  const ranked =
    first === undefined
      ? worn
      : worn.toSorted(
          (a, b) =>
            chosen(b) - chosen(a) || compareStrings(a.address, b.address),
        );
  const armor =
    ranked.find((i) => i.address === found) ??
    ranked.find((i) => i.body?.armor?.exclusive === true) ??
    ranked[0];
  if (armor === undefined) return { beside: [], problems: [] };
  const others = worn.filter((i) => i !== armor);
  const isBeside = (i: PlacedItem): boolean =>
    armor.body?.armor?.allowedBeside !== undefined &&
    armorMatches(armor.body.armor.allowedBeside, viewOf(i, []));
  return {
    armor,
    beside: others.filter(isBeside),
    problems: others
      .filter((i) => !isBeside(i))
      .map((i) =>
        gearProblem(
          "two-armors",
          i.address,
          `${show(i.address)} is worn with ${show(armor.address)}, which is the armor that counts.`,
        ),
      ),
  };
}
