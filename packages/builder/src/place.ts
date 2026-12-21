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
  Size,
  WeaponCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  Activation,
  type Effect,
  type GrantSlot,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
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
  type OwnedItem,
  ownerOf,
  wholeOf,
} from "./owned.ts";
import type { ModifierSource } from "./pipeline.ts";
import { evaluate, readsLoadout, type Truth } from "./predicate.ts";
import { capMessage } from "./problems.ts";
import { dataProblem, show } from "./slots.ts";
import {
  firstItemOrder,
  instanceKey,
  instanceOrder,
  type Owner,
  type State,
} from "./state.ts";
import type { BuildProblem } from "./types.ts";

/** An owned item with its place (BUILD-034). */
export interface PlacedItem extends OwnedItem {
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
  /** The hands that follow those of `handsAt(state)`. */
  readonly hands: readonly HandPart[];
  readonly problems: readonly BuildProblem[];
  readonly notes: readonly GearNote[];
}

type Picks = NonNullable<MatchContext["picks"]>;

/** A slot and what is in it. */
interface Room {
  slot: Slot;
  readonly host: Host;
  /** The picks of the instance that granted the slot. */
  picks: Picks | undefined;
  readonly occupants: Address[];
  /** The hosts whose `inside` is this slot. */
  readonly inner: Host[];
  /** How many items are in it, each stack counted in full. */
  count: number;
  /** The Bulk in it, and in what is in it, in tenths. */
  load: number;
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
}

/** A `GrantSlot` that applies, with the instance or item that has it. */
interface SlotGrant {
  readonly slot: Slot;
  readonly target: GrantSlot["target"];
  readonly picks: Picks;
  /** The address the granting item is in. */
  readonly from?: string;
}

/** Why an item has no place in its host. */
interface Refusal {
  readonly why: () => string;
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
};

/** Whether the effects of an item with this activation apply while the item is in `state`. */
export const isActive = (
  activation: Activation,
  state: ItemState,
  invested: boolean,
): boolean =>
  activation === Activation.WHILE_INVESTED
    ? invested && state !== "elsewhere"
    : STATES[activation]?.includes(state) === true;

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

/** A slot kind as a custom item's `installsInto` writes it. */
const kindSlug = (kind: SlotKind): string =>
  SlotKind[kind].toLowerCase().replaceAll("_", "-");

/**
 * Whether the slot is of a kind the item goes into.
 *
 * Modelling choice: an unspecified kind never takes anything, and a custom item has no statistics to check, so its own
 * kinds decide for a mount too.
 */
function kindFits(item: OwnedItem, slot: Slot): boolean {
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
    | (Pick<PlacedItem, "effectiveState" | "placed" | "host"> & {
        readonly room?: Room;
      })
    | undefined
  )[];
  /** The items not yet placed, by the address they go in. */
  private readonly waiting = new Map<string, Set<number>>();
  /** The hosts that changed, so that what waits for them is tried in the next round. */
  private dirty = new Map<Host, Change>();
  /** The replaced slots, whose capacity also limits what is in the items inside them. */
  private grown = new Set<Room>();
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

  run(sources: readonly ModifierSource[]): Placement {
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
    while (this.round() || this.findArmor());
    return {
      items: this.items.map((item, index) => this.placedItem(item, index)),
      hands: this.hands.toSorted((a, b) => a.order - b.order),
      problems: [...this.problems, ...this.itemProblems()],
      notes: this.notes,
    };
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

  /** Marks every host inside a replaced slot, each once. */
  private spread(): void {
    for (const room of this.grown)
      for (const host of room.inner) {
        this.changeOf(host).all = true;
        // A set visits what is added to it on the way, and nothing twice.
        for (const inner of host.rooms) this.grown.add(inner);
      }
    this.grown = new Set();
  }

  /** Tries what waits for a changed host; false when none changed. */
  private round(): boolean {
    this.spread();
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
    this.finishRound(
      tried.toSorted((a, b) => a - b).filter((index) => this.tryPlace(index)),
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
   * Modelling choice: it stays the same from then on, so an armor that only those slots make room for never takes them.
   */
  private findArmor(): boolean {
    if (this.armorKnown || this.armorGrants.length === 0) return false;
    this.armorKnown = true;
    const { armor } = wornArmor(
      this.items.map((item, index) => this.placedItem(item, index)),
    );
    this.armor = armor && this.hosts.get(armor.address);
    if (this.armor !== undefined)
      for (const grant of this.armorGrants) this.addRoom(this.armor, grant);
    return this.armor !== undefined;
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
    this.results[index] = {
      placed: true,
      effectiveState: this.stateIn(item, host, room?.slot),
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
    for (const slot of body.slots) this.addRoom(host, { slot });
    const count =
      (body.weapon?.upgradeSlots ?? 0) + (body.armor?.upgradeSlots ?? 0);
    if (count > 0)
      this.addRoom(host, {
        slot: create(SlotSchema, { kind: SlotKind.UPGRADE, count }),
      });
    return host;
  }

  private addRoom(
    host: Host,
    { slot, picks }: Pick<SlotGrant, "slot"> & Partial<SlotGrant>,
  ): void {
    if (host.item?.body?.shield !== undefined && slot.kind === SlotKind.UPGRADE)
      return;
    const { id } = slot;
    const same = host.byId.get(id);
    const change = this.changeOf(host);
    if (same === undefined) {
      const room = this.newRoom(host, slot, picks);
      host.rooms.push(room);
      if (id !== "") host.byId.set(id, room);
      change.rooms.add(room);
      return;
    }
    same.slot = slot;
    same.picks = picks;
    change.rooms.add(same);
    change.replaced = true;
    this.grown.add(same);
  }

  private readonly newRoom = (host: Host, slot: Slot, picks?: Picks): Room => ({
    slot,
    host,
    picks,
    occupants: [],
    inner: [],
    count: 0,
    load: 0,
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
        return { why: () => `it has no slot ${show(slot)}` };
      const why = this.misfit(item, room);
      return why === undefined ? room : { why: () => why };
    }
    let counted: Room | undefined;
    let listed: Room | undefined;
    for (const room of this.roomsFor(item, host)) {
      if (this.misfit(item, room) !== undefined) continue;
      if (room.slot.id === "") counted ??= room;
      else if (listed === undefined) listed = room;
      else
        return {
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
    { slot, host, picks }: Room,
  ): string | undefined {
    if (!kindFits(item, slot))
      return `${slotName(slot)} takes no item of its kind`;
    if (item.body === undefined) return undefined;
    const context: MatchContext = {
      characterLevel: this.state.level,
      ...(host.item === undefined
        ? {}
        : { host: viewOf(host.item, host.installedIds) }),
      ...(picks === undefined ? {} : { picks }),
    };
    const view = viewOf(item, this.hosts.get(item.address)?.installedIds ?? []);
    if (
      slot.accepts.length > 0 &&
      !slot.accepts.some((m) => itemMatches(m, view, context))
    )
      return `${slotName(slot)} doesn't accept it`;
    return HOLDS[slot.kind] !== undefined ||
      this.installsOn(item.body.installHost, host, slot)
      ? undefined
      : `it isn't made for ${slot.standsFor === ItemKind.UNSPECIFIED ? "such an item" : "every item of that kind"}`;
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
    if (wanted.length === 0) return true;
    if (host.item === undefined)
      return (
        slot.standsFor !== ItemKind.UNSPECIFIED &&
        wanted.some((m) => asksOnlyFor(m, slot.standsFor))
      );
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

  /** The slots whose capacity the item counts against in `room`, each with what it would then hold. */
  private loadsWith(
    item: OwnedItem,
    room: Room,
  ): readonly { readonly around: Room; readonly load: number }[] {
    const bulk = stowedBulk(item);
    const counts = !partOfBody({
      ...item,
      effectiveState: this.stateIn(item, room.host, room.slot),
    });
    return roomsAround(room).map((around) => ({
      around,
      load:
        around.load +
        (counts ? this.unitsIn(item, around.host) : 0) *
          tenthsOf(countedBy(bulk, around.host.size)),
    }));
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
      return { why: () => "it takes only one item like it" };
    const count = room.count + units;
    const short = !stored && count > (slot.count || 1);
    if (
      short ||
      (slot.maxItems !== 0 &&
        count > slot.maxItems * (stored ? slot.count || 1 : 1))
    )
      return { short, why: () => `${slotName(slot)} is full` };
    const full = this.loadsWith(item, room).find(
      ({ around, load }) => !holds(around, load),
    )?.around;
    return full === undefined
      ? undefined
      : {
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
    room.inner.push(own);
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
    const state = this.results[index]?.effectiveState ?? "carried";
    const owner = ownerOf(item, this.state);
    for (const effect of item.effects) {
      const { activation, kind, when } = effect;
      if (
        !isActive(activation, state, item.invested) ||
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
        () =>
          when === undefined ||
          evaluate(when, this.state, Number.POSITIVE_INFINITY, owner),
        {
          picks: (id) => this.picksOf(item, id),
          ...(item.in === undefined ? {} : { from: item.in }),
        },
        item.address,
      );
    }
  }

  private applyEffect(
    effect: Effect,
    owner: Owner,
    order: number,
    truthOf: () => Truth,
    by: Pick<SlotGrant, "picks" | "from">,
    item?: Address,
  ): void {
    const { kind } = effect;
    if (kind.case !== "grantSlot" && kind.case !== "grantHands") return;
    if (readsLoadout(effect.when)) {
      if (!this.faulty.has(effect))
        this.problems.push(
          dataProblem(
            owner.entityId,
            `${show(owner.entityId)} gives ${kind.case === "grantSlot" ? "a slot" : "hands"} depending on what is worn, wielded or held, which placement can't know yet; the effect is skipped.`,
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
        this.hands.push({ ...part, ...(item === undefined ? {} : { item }) });
      return;
    }
    const { slot, target } = kind.value;
    if (slot !== undefined) this.grantSlot({ slot, target, ...by });
  }

  private grantSlot(grant: SlotGrant): void {
    switch (grant.target.case) {
      case "body":
        this.addRoom(this.body, grant);
        return;
      case "wornArmor":
        this.armorGrants.push(grant);
        if (this.armor !== undefined) this.addRoom(this.armor, grant);
        return;
      case "items":
        this.itemGrants.push(grant);
        for (const host of this.hosts.values()) this.grantTo(host, grant);
        return;
      default:
        return;
    }
  }

  private grantTo(host: Host, grant: SlotGrant): void {
    const { item } = host;
    if (
      item?.body !== undefined &&
      grant.target.case === "items" &&
      !host.grants.has(grant) &&
      itemMatches(grant.target.value, viewOf(item, host.installedIds), {
        characterLevel: this.state.level,
        self: grant.from === item.address,
        picks: grant.picks,
      })
    ) {
      host.grants.add(grant);
      this.addRoom(host, grant);
    }
  }

  // ---- Results ---------------------------------------------------------------------------------------------------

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

  /** The unplaced items that are in themselves. Each item is walked once. */
  private inCycles(): ReadonlySet<number> {
    const cyclic = new Set<number>();
    const walkOf = new Map<number, number>();
    for (let start = 0; start < this.items.length; start++) {
      const path: number[] = [];
      let at: number | undefined = start;
      while (
        at !== undefined &&
        this.results[at] === undefined &&
        !walkOf.has(at)
      ) {
        walkOf.set(at, start);
        path.push(at);
        at = this.byAddress.get(this.items[at]?.in ?? "");
      }
      if (at !== undefined && walkOf.get(at) === start)
        for (const index of path.slice(path.indexOf(at))) cyclic.add(index);
    }
    return cyclic;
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
      default:
        return size !== this.size;
    }
  }
}

/**
 * The slot and every one around it that its contents count in, innermost first.
 *
 * Rules: Starfinder Player Core › Equipment › Magic Items › Specific Magic Items › Null Space Chamber
 * Modelling choice: what is in an extradimensional space counts only there, and what a slot includes in its owner's
 * Bulk counts with the owner (RULING-050, RULING-054).
 */
function roomsAround(room: Room): readonly Room[] {
  const path: Room[] = [];
  for (let at: Room | undefined = room; at !== undefined; at = at.host.inside) {
    path.push(at);
    const { bulkIncluded, capacityBulk, ignoredBulk } = at.slot;
    if (
      bulkIncluded ||
      (capacityBulk !== undefined &&
        ignoredBulk !== undefined &&
        equals(BulkSchema, capacityBulk, ignoredBulk))
    )
      break;
  }
  return path;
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

/**
 * Puts every owned item in its place. `state` is the one `withItemPicks` returns for these items: without it, an item
 * the graph doesn't have has no picks. `sources` are the passive and toggled effects of the graph's instances: those
 * that grant slots apply before the first round.
 */
export const placeOwned = (
  items: readonly OwnedItem[],
  state: State,
  sources: readonly ModifierSource[],
): Placement => new Placer(items, state).run(sources);

/**
 * The armor that counts for AC: the one that can't be removed, else the first worn one. `beside` is what is worn with
 * it.
 *
 * Rules: Starfinder Player Core › Equipment › Armor › Armor Class
 * Modelling choice: a character wears one armor, and what is worn over armor that can't be removed adds to it only
 * when that armor says so.
 */
export function wornArmor(items: readonly PlacedItem[]): {
  armor?: PlacedItem;
  beside: readonly PlacedItem[];
  problems: readonly BuildProblem[];
} {
  const worn = items.filter(
    (i) =>
      i.placed &&
      !i.notComputed &&
      i.effectiveState === "worn" &&
      i.body?.armor !== undefined,
  );
  const armor = worn.find((i) => i.body?.armor?.exclusive === true) ?? worn[0];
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
