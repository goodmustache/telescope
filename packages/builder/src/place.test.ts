import { fromJson, type JsonObject } from "@bufbuild/protobuf";
import { Activation } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import {
  type Entity,
  EntitySchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { SlotKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import type { CharacterFile, InventoryEntry } from "@telescope/character";
import { describe, expect, it, vi } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import { play, statOf } from "../test/fixtures/activate.ts";
import {
  choose,
  feat,
  grantFixed,
  grantPicks,
  modifier,
  PASSIVE,
  whileStowed,
} from "../test/fixtures/build.ts";
import {
  entity,
  fixtureCharacter,
  fixtureRuleset,
  progression,
} from "../test/fixtures/index.ts";
import { contentsWork } from "../test/fixtures/gear.ts";
import { runGraph } from "./graph.ts";
import { withItemPicks } from "./item-choices.ts";
import { choiceKey } from "./keys.ts";
import { collectOwned, ownedEntries, skippedOriginals } from "./owned.ts";
import type { ModifierSource } from "./pipeline.ts";
import { type PlacedItem, placeOwned, wornArmor } from "./place.ts";
import { evaluate } from "./predicate.ts";
import type { BuildProblem, Pick } from "./types.ts";

type Entry = Omit<InventoryEntry, "id" | "item">;

const item = (
  name: string,
  body: JsonObject = {},
  top: JsonObject = {},
): JsonObject => entity(`item.${name}`, { item: body, ...top });

/** Inventory entry `<name>-1`, or with any id, of `item.<name>`. */
const entry = (id: string, rest: Entry = {}): InventoryEntry => ({
  id,
  item: `item.${id.split("-")[0]}`,
  ...rest,
});

const bulk = (value: number): JsonObject => ({
  kind: "BULK_KIND_VALUE",
  value,
});
const LIGHT: JsonObject = { kind: "BULK_KIND_LIGHT" };
const WEAPON: JsonObject = { category: "WEAPON_CATEGORY_SIMPLE" };
const ARMOR: JsonObject = { category: "ARMOR_CATEGORY_LIGHT" };
const slot = (
  id: string,
  kind: string,
  extra: JsonObject = {},
): JsonObject & { id: string } => ({ id, kind: `SLOT_KIND_${kind}`, ...extra });
const storage = (
  capacity?: number,
  extra: JsonObject = {},
  id = "main",
): JsonObject & { id: string } =>
  slot(id, "STORAGE", {
    ...(capacity === undefined ? {} : { capacityBulk: bulk(capacity) }),
    ...extra,
  });

const origin = (...effects: JsonObject[]): JsonObject =>
  entity("background.gear", { background: {}, effects });
const ancestry = (size: string): JsonObject =>
  entity("ancestry.sized", { ancestry: { size: `SIZE_${size}` } });

const givesSlot = (
  granted: JsonObject & { id: string },
  target: JsonObject = { body: true },
  extra: JsonObject = {},
): JsonObject => ({
  id: `gives-${granted.id}`,
  activation: PASSIVE,
  grantSlot: { slot: granted, ...target },
  ...extra,
});

/** A pack of the capacity, 1 Bulk itself. */
const pack = (capacity?: number, extra: JsonObject = {}): JsonObject =>
  item("pack", { bulk: bulk(1), slots: [storage(capacity, extra)] });
const brick = (value = 1): JsonObject => item("brick", { bulk: bulk(value) });
const gun = (extra: JsonObject = {}): JsonObject =>
  item("gun", {
    weapon: {
      category: "WEAPON_CATEGORY_SIMPLE",
      range: 60,
      groupId: "weapon-group.beam",
      upgradeSlots: 1,
    },
    ...extra,
  });
/** An upgrade for hosts that `installHost` matches. */
const chip = (extra: JsonObject = {}, name = "chip"): JsonObject =>
  item(name, { installsInto: ["SLOT_KIND_UPGRADE"], ...extra });

interface Gear {
  readonly inventory?: CharacterFile["inventory"];
  readonly grantedGear?: CharacterFile["grantedGear"];
  readonly choices?: CharacterFile["choices"];
}

/** The placed items of a character whose background, ancestry and feat are the ones in `jsons`. */
function place(jsons: readonly JsonObject[], gear: Gear = {}) {
  const entities = new Map<string, Entity>(
    jsons.map((json) => {
      const e = fromJson(EntitySchema, json);
      return [e.id, e];
    }),
  );
  const file: CharacterFile = {
    ...fixtureCharacter(fixtureRuleset(), {
      choices: gear.choices ?? [],
    }),
    inventory: gear.inventory ?? [],
    grantedGear: gear.grantedGear ?? [],
  };
  const root = (id: string, key: string): [string, Pick[]][] =>
    entities.has(id) ? [[key, [id]]] : [];
  const prog = entities.get("progression.fixture");
  const run = runGraph(
    {
      entities,
      attributes: {
        strength: 0,
        dexterity: 0,
        constitution: 0,
        intelligence: 0,
        wisdom: 0,
        charisma: 0,
      },
      stored: new Map(file.choices.map((c) => [choiceKey(c), c.picks])),
      rootPicks: new Map([
        ...root("ancestry.sized", "character/ancestry@1"),
        ...root("background.gear", "character/background@1"),
      ]),
      ...(prog === undefined ? {} : { progression: prog }),
      variants: [],
      phaseA: new Set(),
      gaps: new Set(),
      skipped: skippedOriginals(file, entities),
      owned: ownedEntries(file, entities),
    },
    new Set(),
  );
  const sources: ModifierSource[] = run.instances
    .filter((i) => i.skipped !== true)
    .flatMap((inst) =>
      inst.entity.effects
        .filter(
          (e) =>
            e.activation === Activation.PASSIVE ||
            e.activation === Activation.TOGGLED,
        )
        .map((effect) => ({
          effect,
          source: inst.entity.id,
          truth:
            effect.when === undefined ||
            evaluate(effect.when, run.state, inst.order, inst.owner),
          unverified: false,
          order: inst.order,
          ...(inst.owner.via === undefined ? {} : { via: inst.owner.via }),
        })),
    );
  const owned = collectOwned(file, run.state);
  const state = withItemPicks(owned.items, run.state);
  const placed = placeOwned(owned.items, state, sources);
  const get = (address: string): PlacedItem => {
    const found = placed.items.find((i) => i.address === address);
    if (found === undefined)
      throw new Error(
        `no ${address} in ${placed.items.map((i) => i.address).join(", ")}`,
      );
    return found;
  };
  const isPlaced = (address: string | undefined) =>
    address === "body" ||
    placed.items.some((i) => i.address === address && i.placed);
  // What is left out of a host that is there has a problem, so no item can be forgotten.
  expect(
    placed.items
      .filter(
        (i) =>
          !i.placed &&
          !i.notComputed &&
          (i.entity !== undefined || i.custom !== undefined) &&
          isPlaced(i.in) &&
          !placed.problems.some((p) => p.item === i.address),
      )
      .map((i) => i.address),
  ).toEqual([]);
  return {
    ...placed,
    /** Places the same items again. */
    again: () => placeOwned(owned.items, state, sources),
    get,
    run,
    brief: placed.problems.map((p) => [p.kind, p.item ?? p.entityId]),
    states: Object.fromEntries(
      placed.items.map((i) => [i.address, i.effectiveState]),
    ),
    /** The address and slot each placed item is in. */
    at: (address: string) => {
      const i = get(address);
      return i.placed ? [i.host, i.hostSlot?.id] : "unplaced";
    },
  };
}

const bad = (...addresses: string[]) =>
  addresses.map((a) => ["bad-placement", a]);

/** Expects exactly one problem, a `bad-placement` of `address`, and the item to have no place. */
function refused(r: ReturnType<typeof place>, address: string): void {
  expect(r.brief).toEqual(bad(address));
  expect(r.problems[0]).toMatchObject({ severity: "warning" });
  const i = r.get(address);
  expect(i).toMatchObject({
    placed: false,
    effectiveState: "carried",
    slots: [],
  });
  expect(i.host).toBeUndefined();
  expect(i.hostSlot).toBeUndefined();
}

const messages = (problems: readonly BuildProblem[]) =>
  problems.map((p) => p.message);

describe("placement: capacity", () => {
  const bricks = (quantity: number, size = "medium") => ({
    inventory: [
      entry("pack-1", { state: "worn", size: "large" }),
      entry("brick-1", { in: "pack-1", quantity, size }),
    ],
  });

  it("[BUILD-034][BUILD-032] a Large pack of 4 Bulk takes 89 Medium items of 1 Bulk and refuses the 90th", () => {
    const r = place([pack(4), brick()], bricks(89));
    expect(r.brief).toEqual([]);
    expect(r.at("brick-1")).toEqual(["pack-1", "main"]);
    refused(place([pack(4), brick()], bricks(90)), "brick-1");
  });

  it("[BUILD-034] each entry of a full slot counts, in item order", () => {
    const r = place([pack(2), brick()], {
      inventory: [
        entry("pack-1"),
        ...["brick-1", "brick-2", "brick-3"].map((id) =>
          entry(id, { in: "pack-1" }),
        ),
      ],
    });
    refused(r, "brick-3");
    expect(r.get("pack-1").slots).toMatchObject([
      { slot: { id: "main" }, occupants: ["brick-1", "brick-2"] },
    ]);
  });

  it("[BUILD-034] the sum is exact and then rounded down", () => {
    const twig = item("twig", { bulk: LIGHT });
    const r = (quantity: number) =>
      place([pack(1), twig], {
        inventory: [
          entry("pack-1"),
          entry("twig-1", { in: "pack-1", quantity }),
        ],
      });
    expect(r(19).brief).toEqual([]);
    refused(r(20), "twig-1");
  });

  it("[BUILD-034][BUILD-032] a capacity of light Bulk takes one light item, and of negligible Bulk none", () => {
    const twig = item("twig", { bulk: LIGHT });
    const dust = item("dust");
    const r = (kind: string, name: string, quantity = 1) =>
      place(
        [
          item("pouch", {
            slots: [storage(undefined, { capacityBulk: { kind } })],
          }),
          twig,
          dust,
        ],
        {
          inventory: [
            entry("pouch-1"),
            entry(`${name}-1`, { in: "pouch-1", quantity }),
          ],
        },
      );
    expect(r("BULK_KIND_LIGHT", "twig").brief).toEqual([]);
    refused(r("BULK_KIND_LIGHT", "twig", 2), "twig-1");
    expect(r("BULK_KIND_NEGLIGIBLE", "dust", 9).brief).toEqual([]);
    refused(r("BULK_KIND_NEGLIGIBLE", "twig"), "twig-1");
  });

  it("[BUILD-034][BUILD-032] a light capacity made for a Large creature takes two light items", () => {
    const r = (quantity: number) =>
      place(
        [
          item("pouch", {
            slots: [storage(undefined, { capacityBulk: LIGHT })],
          }),
          brick(),
        ],
        {
          inventory: [
            entry("pouch-1", { size: "large" }),
            entry("brick-1", { in: "pouch-1", quantity }),
          ],
        },
      );
    expect(r(2).brief).toEqual([]);
    refused(r(3), "brick-1");
  });

  it("[BUILD-034] every one of a stack and its unit counts, and a stowed suit counts 1 more", () => {
    const r = (quantity: number) =>
      place([pack(4), item("box", { bulk: bulk(1), unitSize: 2 })], {
        inventory: [
          entry("pack-1"),
          entry("box-1", { in: "pack-1", quantity }),
        ],
      });
    expect(r(2).brief).toEqual([]);
    refused(r(3), "box-1");
    const suit = (capacity: number) =>
      place([pack(capacity), item("suit", { armor: ARMOR, bulk: bulk(2) })], {
        inventory: [entry("pack-1"), entry("suit-1", { in: "pack-1" })],
      });
    expect(suit(3).brief).toEqual([]);
    refused(suit(2), "suit-1");
  });

  it("[BUILD-034][BUILD-032] a slot of the body keeps its printed capacity for a Tiny character, who counts 2 Bulk as 2", () => {
    const r = (value: number) =>
      place(
        [
          ancestry("TINY"),
          origin(givesSlot(storage(2, {}, "gut"))),
          brick(value),
        ],
        { inventory: [entry("brick-1", { in: "body", size: "small" })] },
      );
    expect(r(2).brief).toEqual([]);
    expect(r(2).get("brick-1")).toMatchObject({
      host: "body",
      effectiveState: "carried",
    });
    refused(r(3), "brick-1");
  });

  it("[BUILD-034][BUILD-032] the body's slots count for the character's size", () => {
    const r = place(
      [ancestry("LARGE"), origin(givesSlot(storage(2, {}, "gut"))), brick()],
      {
        inventory: [
          entry("brick-1", { in: "body", quantity: 29, size: "medium" }),
        ],
      },
    );
    expect(r.brief).toEqual([]);
  });

  it("[BUILD-034] an inner pack fills the outer one, whatever it ignores and for any character", () => {
    for (const extra of [
      [],
      [ancestry("LARGE")],
      [origin(modifier("deep", "CONTAINER_IGNORED_BULK", 2))],
    ]) {
      const r = place([...extra, pack(4, { ignoredBulk: bulk(2) }), brick()], {
        inventory: [
          entry("pack-1"),
          entry("pack-2", { in: "pack-1" }),
          entry("pack-3", { in: "pack-1" }),
          entry("brick-2", { in: "pack-2", quantity: 4 }),
          entry("brick-3", { in: "pack-3", quantity: 4 }),
        ],
      });
      expect(r.brief).toEqual(bad("brick-2", "brick-3"));
    }
  });

  it("[BUILD-034] a full outer container refuses what goes in the inner one", () => {
    const r = (quantity: number) =>
      place([pack(9), item("chest", { slots: [storage(3)] }), brick()], {
        inventory: [
          entry("chest-1"),
          entry("pack-1", { in: "chest-1" }),
          entry("brick-1", { in: "pack-1", quantity }),
        ],
      });
    expect(r(2).brief).toEqual([]);
    refused(r(3), "brick-1");
    expect(messages(r(3).problems)[0]).toContain('"chest-1"');
  });

  it("[BUILD-034] what is in an extradimensional slot or in one whose Bulk is included stays out of the outer one", () => {
    const r = (extra: JsonObject) =>
      place(
        [
          item("chest", { slots: [storage(1)] }),
          item("void", { slots: [storage(50, extra)] }),
          brick(),
        ],
        {
          inventory: [
            entry("chest-1"),
            entry("void-1", { in: "chest-1" }),
            entry("brick-1", { in: "void-1", quantity: 50 }),
          ],
        },
      );
    expect(r({ ignoredBulk: bulk(50) }).brief).toEqual([]);
    expect(r({ bulkIncluded: true }).brief).toEqual([]);
    refused(r({ ignoredBulk: bulk(49) }), "brick-1");
    refused(r({}), "brick-1");
  });

  it("[BUILD-034] an installed item counts in the container its host is in", () => {
    const r = (capacity: number) =>
      place([pack(capacity), gun({ bulk: bulk(1) }), chip({ bulk: bulk(1) })], {
        inventory: [
          entry("pack-1"),
          entry("gun-1", { in: "pack-1" }),
          entry("chip-1", { in: "gun-1" }),
        ],
      });
    expect(r(2).brief).toEqual([]);
    refused(r(1), "chip-1");
  });

  it("[BUILD-034] what is in a built-in part counts in the container of its host", () => {
    const r = (capacity: number) =>
      place(
        [
          pack(capacity),
          item("belt", { builtIn: [{ id: "pouch", itemId: "item.pouch" }] }),
          item("pouch", { slots: [storage()] }),
          brick(),
        ],
        {
          inventory: [
            entry("pack-1"),
            entry("belt-1", { in: "pack-1" }),
            entry("brick-1", { in: "belt-1+pouch", quantity: 2 }),
          ],
        },
      );
    expect(r(2).brief).toEqual([]);
    refused(r(1), "brick-1");
  });

  it("[BUILD-034] a part of the body adds no Bulk", () => {
    const r = place(
      [
        ancestry("TINY"),
        origin(
          givesSlot(
            slot("eye", "UPGRADE", {
              count: 20,
              capacityBulk: { kind: "BULK_KIND_NEGLIGIBLE" },
            }),
          ),
        ),
        chip({ augmentation: true }),
      ],
      { inventory: [entry("chip-1", { in: "body", size: "tiny" })] },
    );
    expect(r.brief).toEqual([]);
  });

  it("[BUILD-034] a storage slot with a count holds that many times its capacity and its items", () => {
    const r = (quantity: number, extra: JsonObject) =>
      place([pack(undefined, { count: 3, ...extra }), brick()], {
        inventory: [
          entry("pack-1"),
          entry("brick-1", { in: "pack-1", quantity }),
        ],
      });
    expect(r(6, { capacityBulk: bulk(2) }).brief).toEqual([]);
    refused(r(7, { capacityBulk: bulk(2) }), "brick-1");
    expect(r(3, { maxItems: 1 }).brief).toEqual([]);
    refused(r(4, { maxItems: 1 }), "brick-1");
    expect(r(99, {}).brief).toEqual([]);
  });

  it("[BUILD-034] a grade's slots replace the item's", () => {
    const chamber = item("chamber", {
      slots: [storage(25)],
      variants: [
        { grade: "ITEM_GRADE_COMMERCIAL" },
        { grade: "ITEM_GRADE_TACTICAL", slots: [storage(50)] },
      ],
    });
    const r = (grade: string, quantity: number) =>
      place([chamber, brick()], {
        inventory: [
          entry("chamber-1", { grade }),
          entry("brick-1", { in: "chamber-1", quantity }),
        ],
      });
    expect(r("tactical", 50).brief).toEqual([]);
    refused(r("tactical", 51), "brick-1");
    refused(r("commercial", 50), "brick-1");
  });
});

describe("placement: what fits", () => {
  /** A chip in a gun, each with the fields given. */
  const install = (
    chipBody: JsonObject,
    hostBody: JsonObject = {},
    more: JsonObject[] = [],
    rest: Entry = {},
    host: Entry = {},
  ) =>
    place([chip(chipBody), gun(hostBody), ...more], {
      inventory: [
        entry("gun-1", { state: "held", ...host }),
        entry("chip-1", { in: "gun-1", ...rest }),
      ],
    });

  it("[BUILD-034] an upgrade takes one of the slots its weapon or armor counts", () => {
    const r = install({ installHost: [{ weapon: [{}] }] });
    expect(r.brief).toEqual([]);
    expect(r.get("chip-1")).toMatchObject({
      placed: true,
      host: "gun-1",
      hostSlot: { id: "", count: 1 },
      effectiveState: "held",
    });
    expect(r.get("gun-1").slots).toMatchObject([
      { slot: { id: "", count: 1 }, occupants: ["chip-1"] },
    ]);
    const suit = place(
      [chip(), item("suit", { armor: { ...ARMOR, upgradeSlots: 2 } })],
      {
        inventory: [
          entry("suit-1", { state: "worn" }),
          entry("chip-1", { in: "suit-1" }),
          entry("chip-2", { in: "suit-1" }),
          entry("chip-3", { in: "suit-1" }),
        ],
      },
    );
    refused(suit, "chip-3");
  });

  it("[BUILD-034] refuses an item whose kinds leave the slot's out", () => {
    refused(install({ installsInto: ["SLOT_KIND_STONE"] }), "chip-1");
    refused(install({ installsInto: [] }), "chip-1");
    expect(messages(install({ installsInto: [] }).problems)).toEqual([
      '"chip-1" can\'t be in "gun-1": it has no slot.',
    ]);
    const named = place(
      [
        chip({ installsInto: [] }),
        item("rig", { slots: [slot("a", "STONE")] }),
      ],
      {
        inventory: [
          entry("rig-1"),
          entry("chip-1", { in: "rig-1", slot: "a" }),
        ],
      },
    );
    refused(named, "chip-1");
  });

  it("[BUILD-034] refuses a host that no installHost matches", () => {
    refused(install({ installHost: [{ armor: [{}] }] }), "chip-1");
    expect(
      install({ installHost: [{ armor: [{}] }, { weapon: [{}] }] }).brief,
    ).toEqual([]);
  });

  it("[BUILD-034] a refusal says why none of the slots takes the item", () => {
    const why = (wanted: JsonObject, granted: JsonObject) =>
      messages(
        place(
          [
            chip({ installHost: [wanted] }),
            origin(givesSlot(slot("eye", "UPGRADE", granted))),
          ],
          { inventory: [entry("chip-1", { in: "body" })] },
        ).problems,
      )[0];
    expect(why({ armor: [{}] }, {})).toMatch(/made for such an item\.$/);
    expect(why({ weapon: [{}] }, { standsFor: "ITEM_KIND_ARMOR" })).toMatch(
      /made for every item of that kind\.$/,
    );
    expect(why({}, { accepts: [{ itemIds: ["item.other"] }] })).toMatch(
      /its slot "eye" doesn't accept it\.$/,
    );
    expect(
      messages(install({ installHost: [{ armor: [{}] }] }).problems)[0],
    ).toMatch(/made for such an item\.$/);
    const bare = place([chip()], {
      inventory: [entry("chip-1", { in: "body" })],
    });
    expect(messages(bare.problems)).toEqual([
      '"chip-1" can\'t be in the body: it has no slot.',
    ]);
  });

  it("[BUILD-034] a match reads the base item of another one", () => {
    const copy = item("copy", {
      weapon: { ...WEAPON, upgradeSlots: 1 },
      baseItemId: "item.base",
    });
    const r = (wanted: string) =>
      place([chip({ installHost: [{ itemIds: [wanted] }] }), copy], {
        inventory: [entry("copy-1"), entry("chip-1", { in: "copy-1" })],
      });
    expect(r("item.base").brief).toEqual([]);
    refused(r("item.other"), "chip-1");
  });

  it("[BUILD-034] an upgrade waits for another one that its host must have", () => {
    const r = place(
      [
        chip(),
        chip({ installHost: [{ hasInstalledIds: ["item.chip"] }] }, "boost"),
        gun({ weapon: { ...WEAPON, upgradeSlots: 2 } }),
      ],
      {
        inventory: [
          entry("boost-1", { in: "gun-1" }),
          entry("chip-1", { in: "gun-1" }),
          entry("gun-1"),
        ],
      },
    );
    expect(r.brief).toEqual([]);
  });

  it("[BUILD-034] an item waits for another one that its host must have, beside it in a named slot", () => {
    const boost = (...installHost: JsonObject[]) =>
      item("boost", { installsInto: ["SLOT_KIND_CHARM"], installHost });
    const r = (...installHost: JsonObject[]) =>
      place(
        [
          item("pebble", { installsInto: ["SLOT_KIND_STONE"] }),
          boost(...installHost),
          item("pack", {
            slots: [slot("one", "STONE"), slot("two", "CHARM")],
          }),
        ],
        {
          inventory: [
            entry("boost-1", { in: "pack-1", slot: "two" }),
            entry("pebble-1", { in: "pack-1", slot: "one" }),
            entry("pack-1"),
          ],
        },
      );
    const stone = { hasInstalledIds: ["item.pebble"] };
    expect(r(stone).brief).toEqual([]);
    expect(r({ itemIds: ["item.other"] }, stone).brief).toEqual([]);
    refused(r({ hasInstalledIds: ["item.other"] }), "boost-1");
  });

  it("[BUILD-034] refuses an item that no accepts matches", () => {
    const r = (accepts: JsonObject[]) =>
      place(
        [chip(), item("rig", { slots: [slot("a", "UPGRADE", { accepts })] })],
        { inventory: [entry("rig-1"), entry("chip-1", { in: "rig-1" })] },
      );
    refused(r([{ itemIds: ["item.other"] }]), "chip-1");
    expect(
      r([{ itemIds: ["item.other"] }, { itemIds: ["item.chip"] }]).brief,
    ).toEqual([]);
  });

  it("[BUILD-034] refuses what is over the slot's count, a stack included", () => {
    const r = (ids: string[], quantity = 1) =>
      place(
        [chip(), item("rig", { slots: [slot("a", "UPGRADE", { count: 2 })] })],
        {
          inventory: [
            entry("rig-1"),
            ...ids.map((id) => entry(id, { in: "rig-1", quantity })),
          ],
        },
      );
    expect(r(["chip-1", "chip-2"]).brief).toEqual([]);
    refused(r(["chip-1", "chip-2", "chip-3"]), "chip-3");
    expect(r(["chip-1"], 2).brief).toEqual([]);
    refused(r(["chip-1"], 3), "chip-1");
  });

  it("[BUILD-034] a slot without a count takes one, and maxItems limits a storage slot", () => {
    const one = place(
      [chip(), item("rig", { slots: [slot("a", "UPGRADE")] })],
      {
        inventory: [
          entry("rig-1"),
          entry("chip-1", { in: "rig-1" }),
          entry("chip-2", { in: "rig-1" }),
        ],
      },
    );
    refused(one, "chip-2");
    const two = place([pack(undefined, { maxItems: 2 }), brick()], {
      inventory: [
        entry("pack-1"),
        entry("brick-1", { in: "pack-1", quantity: 3 }),
      ],
    });
    refused(two, "brick-1");
  });

  it("[BUILD-034] an item over the count of a host with base numbers is not computed", () => {
    for (const host of [
      { grade: "elite" },
      { material: { id: "material.shiny", grade: "low" } },
    ] satisfies Entry[]) {
      const r = place([chip(), gun()], {
        inventory: [
          entry("gun-1", host),
          entry("chip-1", { in: "gun-1" }),
          entry("chip-2", { in: "gun-1" }),
        ],
      });
      expect(r.brief).toEqual([["not-computed", "chip-2"]]);
      expect(r.at("chip-2")).toBe("unplaced");
    }
  });

  describe("an upgrade for a host whose grade or material has statistics of its own", () => {
    const plain = (extra: JsonObject = {}, weapon: JsonObject = {}) =>
      item("gun", { weapon: { ...WEAPON, ...weapon }, ...extra });
    const r = (
      jsons: readonly JsonObject[],
      rest: Entry = {},
      host: Entry = { grade: "elite" },
    ) =>
      place(jsons, {
        inventory: [
          entry("gun-1", host),
          entry("chip-1", { in: "gun-1", ...rest }),
        ],
      });
    const uncomputed = (placed: ReturnType<typeof place>, address: string) => {
      expect(placed.brief).toEqual([["not-computed", address]]);
      expect(placed.at(address)).toBe("unplaced");
    };

    it("[BUILD-034] is not computed when the base item has no slot, or too few", () => {
      uncomputed(r([chip(), plain()]), "chip-1");
      uncomputed(
        r([chip(), plain()], {}, { material: { id: "x", grade: "low" } }),
        "chip-1",
      );
      uncomputed(r([chip(), item("gun", { armor: ARMOR })]), "chip-1");
      uncomputed(r([chip(), plain()], { quantity: 2 }), "chip-1");
      // The listed slot takes others only.
      const rail = slot("rail", "UPGRADE", {
        accepts: [{ itemIds: ["item.chop"] }],
      });
      uncomputed(r([chip(), plain({ slots: [rail] })]), "chip-1");
      expect(messages(r([chip(), plain()]).problems)[0]).toContain(
        "more upgrade slots",
      );
    });

    it("[BUILD-034] is not computed when its listed slot is full too, unless it names that slot", () => {
      const full = (rest: Entry) =>
        place([chip(), plain({ slots: [slot("rail", "UPGRADE")] })], {
          inventory: [
            entry("gun-1", { grade: "elite" }),
            entry("chip-1", { in: "gun-1" }),
            entry("chip-2", { in: "gun-1", ...rest }),
          ],
        });
      uncomputed(full({}), "chip-2");
      refused(full({ slot: "rail" }), "chip-2");
    });

    it("[BUILD-034] is a bad placement when more slots would not help", () => {
      refused(r([chip(), plain()], { slot: "gone" }), "chip-1");
      refused(r([chip({ installHost: [{ armor: [{}] }] }), plain()]), "chip-1");
      refused(
        r([chip({ installsInto: ["SLOT_KIND_STONE"] }), plain()]),
        "chip-1",
      );
      refused(
        r([chip({ exclusiveGroups: ["q"] }), plain()], { quantity: 2 }),
        "chip-1",
      );
      // Two listed slots take it, so it has to name one.
      refused(
        r([
          chip(),
          plain({ slots: [slot("a", "UPGRADE"), slot("b", "UPGRADE")] }),
        ]),
        "chip-1",
      );
      // A shield has no upgrade slot, whatever its grade.
      refused(r([chip(), plain({ shield: {} })]), "chip-1");
      // Neither does an item without such statistics.
      refused(r([chip(), item("gun")]), "chip-1");
      // The host has the numbers of its grade.
      refused(r([chip(), plain()], {}, {}), "chip-1");
    });

    it("[BUILD-034] is a bad placement when it has no room for its Bulk, in a full slot too", () => {
      const heavy = chip({ bulk: bulk(3) });
      const inPack = (weapon: JsonObject, capacity: number) =>
        place([pack(capacity), heavy, chip({}, "chop"), plain({}, weapon)], {
          inventory: [
            entry("pack-1"),
            entry("gun-1", { in: "pack-1", grade: "elite" }),
            entry("chop-1", { in: "gun-1" }),
            entry("chip-1", { in: "gun-1" }),
          ],
        });
      refused(inPack({ upgradeSlots: 1 }, 2), "chip-1");
      uncomputed(inPack({ upgradeSlots: 1 }, 3), "chip-1");
    });

    it("[BUILD-034] other limits of such a host are bad placements", () => {
      const limited = (slots: JsonObject[], rest: Entry = {}) =>
        r(
          [
            item("chip", {
              installsInto: ["SLOT_KIND_STONE", "SLOT_KIND_CHARM"],
              bulk: bulk(1),
            }),
            plain({ slots }, { upgradeSlots: 1 }),
          ],
          { quantity: 2, ...rest },
        );
      refused(limited([storage(undefined, { maxItems: 1 })]), "chip-1");
      refused(limited([storage(1)]), "chip-1");
      refused(limited([slot("eye", "STONE")], { slot: "eye" }), "chip-1");
      refused(limited([]), "chip-1");
    });
  });

  describe("charms", () => {
    const charm = (extra: JsonObject = {}, name = "charm") =>
      chip({ installsInto: ["SLOT_KIND_CHARM"], ...extra }, name);

    it("[BUILD-034] every item takes one charm, beside its other slots", () => {
      const r = place([charm(), charm({}, "bell"), gun(), chip()], {
        inventory: [
          entry("gun-1", { state: "wielded" }),
          entry("chip-1", { in: "gun-1" }),
          entry("charm-1", { in: "gun-1" }),
          entry("bell-1", { in: "gun-1" }),
        ],
      });
      refused(r, "bell-1");
      expect(r.get("charm-1")).toMatchObject({
        hostSlot: { id: "" },
        effectiveState: "wielded",
      });
      expect(r.get("gun-1").slots.map((s) => s.occupants)).toEqual([
        ["chip-1"],
        ["charm-1"],
      ]);
      const stack = place([charm(), gun()], {
        inventory: [
          entry("gun-1"),
          entry("charm-1", { in: "gun-1", quantity: 2 }),
        ],
      });
      refused(stack, "charm-1");
    });

    it("[BUILD-034] a listed charm slot replaces the one every item has, and the limit stays one", () => {
      const r = place(
        [
          charm(),
          item("rig", {
            slots: [slot("a", "CHARM", { count: 2 }), slot("b", "CHARM")],
          }),
        ],
        {
          inventory: [
            entry("rig-1"),
            entry("charm-1", { in: "rig-1", slot: "a" }),
            entry("charm-2", { in: "rig-1", slot: "b" }),
          ],
        },
      );
      expect(r.at("charm-1")).toEqual(["rig-1", "a"]);
      refused(r, "charm-2");
    });

    it("[BUILD-034] an unnamed charm goes in the listed charm slot, beside other slots", () => {
      const rig = item("rig", {
        slots: [slot("a", "CHARM"), slot("b", "UPGRADE")],
      });
      const r = place([charm(), rig], {
        inventory: [entry("rig-1"), entry("charm-1", { in: "rig-1" })],
      });
      expect(r.brief).toEqual([]);
      expect(r.at("charm-1")).toEqual(["rig-1", "a"]);
      expect(r.get("rig-1").slots).toHaveLength(2);
    });

    it("[BUILD-034] a charm asks its host, and the body has no charm slot", () => {
      const onArmor = charm({ installHost: [{ armor: [{}] }] });
      refused(
        place([onArmor, gun()], {
          inventory: [entry("gun-1"), entry("charm-1", { in: "gun-1" })],
        }),
        "charm-1",
      );
      refused(
        place([charm()], { inventory: [entry("charm-1", { in: "body" })] }),
        "charm-1",
      );
    });
  });

  it("[BUILD-034] one item of each exclusive group goes in a host, whatever its slot, but any number in storage", () => {
    const quiet = { exclusiveGroups: ["silencer"] };
    const rig = item("rig", {
      slots: [
        slot("a", "UPGRADE"),
        slot("b", "UPGRADE"),
        storage(undefined, {}, "bag"),
      ],
    });
    const r = (one: string, two: string, body: JsonObject = quiet) =>
      place([chip(quiet), chip(body, "chop"), rig], {
        inventory: [
          entry("rig-1"),
          entry("chip-1", { in: "rig-1", slot: one }),
          entry("chop-1", { in: "rig-1", slot: two }),
        ],
      });
    refused(r("a", "b"), "chop-1");
    refused(r("a", "b", { exclusiveGroups: ["other", "silencer"] }), "chop-1");
    expect(r("a", "b", { exclusiveGroups: ["other"] }).brief).toEqual([]);
    expect(r("a", "bag").brief).toEqual([]);
    expect(r("bag", "bag").brief).toEqual([]);
    const stack = place(
      [
        chip(quiet),
        item("rig", { slots: [slot("a", "UPGRADE", { count: 2 })] }),
      ],
      {
        inventory: [
          entry("rig-1"),
          entry("chip-1", { in: "rig-1", quantity: 2 }),
        ],
      },
    );
    refused(stack, "chip-1");
  });

  it("[BUILD-034] an entry names its slot when more than one listed slot takes it", () => {
    const rig = item("rig", {
      slots: [
        slot("a", "UPGRADE"),
        slot("b", "UPGRADE"),
        slot("c", "UPGRADE", { accepts: [{ itemIds: ["item.chop"] }] }),
      ],
    });
    const r = (rest: Entry) =>
      place([chip(), rig], {
        inventory: [entry("rig-1"), entry("chip-1", { in: "rig-1", ...rest })],
      });
    refused(r({}), "chip-1");
    expect(messages(r({}).problems)[0]).toMatch(/"a", "b"\.$/);
    expect(r({ slot: "b" }).at("chip-1")).toEqual(["rig-1", "b"]);
    refused(r({ slot: "c" }), "chip-1");
    refused(r({ slot: "z" }), "chip-1");
    // The choice is asked for even when one of them is full.
    const full = place([chip(), rig], {
      inventory: [
        entry("rig-1"),
        entry("chip-1", { in: "rig-1", slot: "a" }),
        entry("chip-2", { in: "rig-1" }),
      ],
    });
    refused(full, "chip-2");
  });

  it("[BUILD-034] a refusal names the slots in the same order, whatever gave them first", () => {
    const giver = (id: string, accepts: JsonObject[] = []) =>
      item(
        id,
        {},
        {
          effects: [
            {
              ...givesSlot(slot(id, "STONE", { accepts })),
              activation: PASSIVE,
            },
          ],
        },
      );
    const message = (jsons: JsonObject[], ids: string[]) =>
      messages(
        place([item("gem", { installsInto: ["SLOT_KIND_STONE"] }), ...jsons], {
          inventory: [
            ...ids.map((id) => entry(`${id}-1`)),
            entry("gem-1", { in: "body" }),
          ],
        }).problems,
      );
    const open = [giver("st"), giver("gut"), giver("hid")];
    expect(message(open, ["st", "gut", "hid"])[0]).toMatch(
      /"gut", "hid", "st"\.$/,
    );
    const others = [{ itemIds: ["item.none"] }];
    const closed = [giver("st", others), giver("gut", others)];
    expect(message(closed, ["st", "gut"])).toHaveLength(1);
    expect(message(closed, ["st", "gut"])).toEqual(
      message(closed, ["gut", "st"]),
    );
  });

  it("[BUILD-034] an unnamed slot is a counted one while there is room, then the listed one", () => {
    const r = place([chip(), gun({ slots: [slot("rail", "UPGRADE")] })], {
      inventory: [
        entry("gun-1"),
        entry("chip-1", { in: "gun-1" }),
        entry("chip-2", { in: "gun-1" }),
        entry("chip-3", { in: "gun-1" }),
      ],
    });
    expect(r.at("chip-1")).toEqual(["gun-1", ""]);
    expect(r.at("chip-2")).toEqual(["gun-1", "rail"]);
    refused(r, "chip-3");
  });

  it("[BUILD-034] a shield has no upgrade slot, counted, listed or granted", () => {
    breaksRule("item_body.shield_upgrade_slot");
    const shield = item("shield", {
      shield: {},
      weapon: { ...WEAPON, upgradeSlots: 2 },
      slots: [slot("a", "UPGRADE"), slot("stone", "STONE")],
    });
    const r = place(
      [
        origin(
          givesSlot(slot("b", "UPGRADE"), {
            items: { itemIds: ["item.shield"] },
          }),
        ),
        chip(),
        shield,
      ],
      { inventory: [entry("shield-1"), entry("chip-1", { in: "shield-1" })] },
    );
    refused(r, "chip-1");
    expect(r.get("shield-1").slots.map((s) => s.slot.id)).toEqual(["stone"]);
  });

  it("[BUILD-034] storage takes anything, and a mount a weapon or a shield unless it says what it accepts", () => {
    const rig = item("rig", {
      slots: [
        storage(undefined, {}, "bag"),
        slot("gun", "WEAPON_MOUNT"),
        slot("wall", "SHIELD_MOUNT"),
        slot("odd", "WEAPON_MOUNT", { accepts: [{ itemIds: ["item.brick"] }] }),
      ],
    });
    const wall = item("wall", { shield: {} });
    const r = (name: string, id: string) =>
      place([rig, wall, gun(), brick()], {
        inventory: [
          entry("rig-1"),
          entry(`${name}-1`, { in: "rig-1", slot: id }),
        ],
      });
    for (const [name, id] of [
      ["brick", "bag"],
      ["gun", "gun"],
      ["wall", "wall"],
      ["brick", "odd"],
    ] as const)
      expect(r(name, id).at(`${name}-1`)).toEqual(["rig-1", id]);
    for (const [name, id] of [
      ["brick", "gun"],
      ["wall", "gun"],
      ["gun", "wall"],
      ["gun", "odd"],
    ] as const)
      refused(r(name, id), `${name}-1`);
  });

  it("[BUILD-034] a shield with statistics for its bash is no weapon in a mount", () => {
    const wall = item("wall", { shield: {}, weapon: WEAPON });
    const r = (kind: string) =>
      place([item("rig", { slots: [slot("m", kind)] }), wall], {
        inventory: [entry("rig-1"), entry("wall-1", { in: "rig-1" })],
      });
    refused(r("WEAPON_MOUNT"), "wall-1");
    expect(r("SHIELD_MOUNT").brief).toEqual([]);
  });

  it("[BUILD-034] storage and mounts ask nothing of an upgrade's own host", () => {
    const r = place([chip({ installHost: [{ armor: [{}] }] }), pack()], {
      inventory: [entry("pack-1"), entry("chip-1", { in: "pack-1" })],
    });
    expect(r.brief).toEqual([]);
  });

  it("[BUILD-034] a mount for ranged weapons refuses a thrown melee weapon", () => {
    const rig = item("rig", {
      slots: [
        slot("m", "WEAPON_MOUNT", {
          accepts: [{ weapon: [{ range: "WEAPON_RANGE_RANGED" }] }],
        }),
      ],
    });
    const knife = item(
      "knife",
      { weapon: { category: "WEAPON_CATEGORY_SIMPLE" } },
      { traits: [{ name: "thrown", value: "20" }] },
    );
    const r = (name: string) =>
      place([rig, knife, gun()], {
        inventory: [entry("rig-1"), entry(`${name}-1`, { in: "rig-1" })],
      });
    refused(r("knife"), "knife-1");
    expect(r("gun").brief).toEqual([]);
  });

  it("[BUILD-034] a trait that only a ModifyItem adds doesn't count", () => {
    const sharp = { installHost: [{ traits: [{ name: "sharp" }] }] };
    const modify = origin({
      id: "hone",
      activation: PASSIVE,
      modifyItem: {
        items: { itemIds: ["item.gun"] },
        addTraits: [{ name: "sharp" }],
      },
    });
    refused(install(sharp, {}, [modify]), "chip-1");
    const printed = place(
      [
        chip(sharp),
        item(
          "gun",
          { weapon: { ...WEAPON, upgradeSlots: 1 } },
          { traits: [{ name: "sharp" }] },
        ),
      ],
      { inventory: [entry("gun-1"), entry("chip-1", { in: "gun-1" })] },
    );
    expect(printed.brief).toEqual([]);
  });

  it("[BUILD-034] gradeAtMostHost and levelAtMostHost read the host", () => {
    const grades = {
      variants: ["COMMERCIAL", "TACTICAL", "ADVANCED"].map((g) => ({
        grade: `ITEM_GRADE_${g}`,
      })),
    };
    const rig = (body: JsonObject, accepts: JsonObject) =>
      item("rig", {
        ...body,
        slots: [slot("a", "UPGRADE", { accepts: [accepts] })],
      });
    const r = (
      chipBody: JsonObject,
      rigBody: JsonObject,
      chipGrade?: string,
      rigGrade?: string,
    ) =>
      place([chip(chipBody), rig(rigBody, { gradeAtMostHost: true })], {
        inventory: [
          entry("rig-1", rigGrade === undefined ? {} : { grade: rigGrade }),
          entry("chip-1", {
            in: "rig-1",
            ...(chipGrade === undefined ? {} : { grade: chipGrade }),
          }),
        ],
      });
    expect(r(grades, grades, "tactical", "tactical").brief).toEqual([]);
    refused(r(grades, grades, "advanced", "tactical"), "chip-1");
    refused(r({}, grades, undefined, "advanced"), "chip-1");
    refused(r(grades, {}, "commercial"), "chip-1");
    const level = (n: number) =>
      place(
        [chip({ level: n }), rig({ level: 3 }, { levelAtMostHost: true })],
        {
          inventory: [entry("rig-1"), entry("chip-1", { in: "rig-1" })],
        },
      );
    expect(level(3).brief).toEqual([]);
    refused(level(4), "chip-1");
  });

  it("[BUILD-034] accepts reads the character's level", () => {
    const r = (level: number) =>
      place(
        [
          chip({ level }),
          item("rig", {
            slots: [
              slot("a", "UPGRADE", {
                accepts: [{ levelAtMostCharacter: true }],
              }),
            ],
          }),
        ],
        { inventory: [entry("rig-1"), entry("chip-1", { in: "rig-1" })] },
      );
    expect(r(0).brief).toEqual([]);
    refused(r(19), "chip-1");
  });

  it("[BUILD-034] a weapon of several modes takes an upgrade for any of them", () => {
    const modes = ["fire", "cold"].map((type) => ({
      id: type,
      label: type,
      damage: { dice: 1, die: 6, damageTypeId: `damage-type.${type}` },
    }));
    const r = (type: string) =>
      install(
        {
          installHost: [
            { weapon: [{ damageTypeIds: [`damage-type.${type}`] }] },
          ],
        },
        { weapon: { ...WEAPON, upgradeSlots: 1, modes } },
      );
    expect(r("fire").brief).toEqual([]);
    expect(r("cold").brief).toEqual([]);
    refused(r("acid"), "chip-1");
  });

  describe("a host whose upgrades affect other items", () => {
    const wraps = item("wraps", {
      upgradesApplyTo: [{ categories: ["WEAPON_CATEGORY_UNARMED"] }],
      slots: [slot("a", "UPGRADE")],
    });
    const fist = (weapon: JsonObject = {}, extra: JsonObject = {}) =>
      item("fist", {
        hands: 1,
        weapon: {
          category: "WEAPON_CATEGORY_UNARMED",
          groupId: "weapon-group.claws",
          damage: { dice: 1, die: 4, damageTypeId: "damage-type.slashing" },
          ...weapon,
        },
        ...extra,
      });
    const r = (wanted: JsonObject, attack = fist(), more: JsonObject[] = []) =>
      place(
        [
          progression({ unarmedAttackIds: ["item.fist"] }),
          attack,
          wraps,
          chip({ installHost: [wanted] }),
          ...more,
        ],
        {
          inventory: [
            entry("wraps-1", { state: "worn" }),
            entry("chip-1", { in: "wraps-1" }),
            ...more.map(() => entry("gun-1", { state: "held" })),
          ],
        },
      );
    const melee = { range: "WEAPON_RANGE_MELEE" };
    const ranged = { range: "WEAPON_RANGE_RANGED" };

    it.each([
      ["melee", { weapon: [melee] }],
      ["brawling", { weapon: [{ groupIds: ["weapon-group.brawling"] }] }],
      ["one hand", { weapon: [{ hands: 1 }] }],
      ["light Bulk", { weapon: [{}], minBulk: LIGHT, maxBulk: LIGHT }],
      ["its damage", { weapon: [{ damageTypeIds: ["damage-type.slashing"] }] }],
      ["unarmed", { weapon: [{ categories: ["WEAPON_CATEGORY_UNARMED"] }] }],
    ])(
      "[BUILD-034] checks an unarmed attack as a weapon: %s",
      (_name, wanted) => {
        const placed = r(wanted);
        expect(placed.brief).toEqual([]);
        expect(placed.at("chip-1")).toEqual(["wraps-1", "a"]);
      },
    );

    it.each([
      ["ranged", { weapon: [ranged] }],
      ["its own group", { weapon: [{ groupIds: ["weapon-group.claws"] }] }],
      ["two hands", { weapon: [{ hands: 2 }] }],
      ["1 Bulk", { minBulk: bulk(1) }],
      ["armor", { armor: [{}] }],
    ])("[BUILD-034] refuses an upgrade for %s", (_name, wanted) => {
      refused(r(wanted), "chip-1");
    });

    it.each<[string, Entry]>([
      ["worn and invested", { state: "worn", invested: true }],
      ["worn and not invested", { state: "worn" }],
      ["only carried", {}],
    ])(
      "[BUILD-034] checks an upgrade for a host with the invested trait alike: %s",
      (_name, where) => {
        const at = (wanted: JsonObject) =>
          place(
            [
              progression({ unarmedAttackIds: ["item.fist"] }),
              fist(),
              { ...wraps, traits: [{ name: "invested" }] },
              chip({ installHost: [{ weapon: [wanted] }] }),
            ],
            {
              inventory: [
                entry("wraps-1", where),
                entry("chip-1", { in: "wraps-1" }),
              ],
            },
          );
        expect(at(melee).brief).toEqual([]);
        expect(at(melee).at("chip-1")).toEqual(["wraps-1", "a"]);
        refused(at(ranged), "chip-1");
      },
    );

    it("[BUILD-034] doesn't count a weapon on a companion", () => {
      const r2 = (where: string | undefined) =>
        place(
          [
            item("rig", {
              upgradesApplyTo: [{ categories: ["WEAPON_CATEGORY_SIMPLE"] }],
              slots: [slot("a", "UPGRADE")],
            }),
            gun(),
            chip({ installHost: [{ weapon: [{}] }] }),
          ],
          {
            inventory: [
              entry("rig-1", { state: "worn" }),
              entry("chip-1", { in: "rig-1" }),
              entry("gun-1", where === undefined ? {} : { in: where }),
            ],
          },
        );
      expect(r2(undefined).brief).toEqual([]);
      refused(r2("companion:rex"), "chip-1");
    });

    it("[BUILD-034] counts a ranged unarmed attack, of any mode, as melee and brawling", () => {
      const mode = {
        id: "spit",
        label: "Spit",
        range: 30,
        groupId: "weapon-group.beam",
        area: { shape: "AREA_SHAPE_CONE", size: 15 },
      };
      for (const weapon of [
        { range: 30 },
        { area: { shape: "AREA_SHAPE_CONE", size: 15 } },
        { modes: [mode] },
      ]) {
        refused(r({ weapon: [ranged] }, fist(weapon)), "chip-1");
        expect(r({ weapon: [melee] }, fist(weapon)).brief).toEqual([]);
        refused(
          r({ weapon: [{ groupIds: ["weapon-group.beam"] }] }, fist(weapon)),
          "chip-1",
        );
      }
    });

    it("[BUILD-034] only the items the matches take count, each other one as it is", () => {
      refused(r({ weapon: [ranged] }, fist(), [gun()]), "chip-1");
      const rig = item("rig", {
        upgradesApplyTo: [{ ...ranged }],
        slots: [slot("a", "UPGRADE")],
      });
      const turret = (wanted: JsonObject, guns: string[]) =>
        place([rig, gun(), chip({ installHost: [{ weapon: [wanted] }] })], {
          inventory: [
            entry("rig-1"),
            entry("chip-1", { in: "rig-1" }),
            ...guns.map((id) => entry(id)),
          ],
        });
      const beam = { groupIds: ["weapon-group.beam"] };
      expect(turret(beam, ["gun-1"]).brief).toEqual([]);
      refused(turret(beam, []), "chip-1");
      refused(turret(melee, ["gun-1"]), "chip-1");
    });

    it("[BUILD-034] an item counts once any of its modes and any of the matches take it", () => {
      const r2 = (upgradesApplyTo: JsonObject[], extra: Entry = {}) =>
        place(
          [
            item(
              "rig",
              { upgradesApplyTo, slots: [slot("a", "UPGRADE")] },
              { effects: [choose("mine", "ITEM")] },
            ),
            gun({
              weapon: {
                ...WEAPON,
                modes: [
                  { id: "x", label: "X", groupId: "weapon-group.beam" },
                  { id: "y", label: "Y", groupId: "weapon-group.arc" },
                ],
              },
            }),
            chip({ installHost: [{ weapon: [{}] }] }),
          ],
          {
            inventory: [
              entry("rig-1", extra),
              entry("chip-1", { in: "rig-1" }),
              entry("gun-1"),
            ],
          },
        );
      const arc = { groupIds: ["weapon-group.arc"] };
      const ice = { groupIds: ["weapon-group.ice"] };
      expect(r2([arc]).brief).toEqual([]);
      expect(r2([ice, arc]).brief).toEqual([]);
      refused(r2([ice]), "chip-1");
      const picked = (...picks: string[]) =>
        r2([{ fromChoice: "mine" }], {
          choices: [{ slot: "item.rig/mine", level: 0, picks }],
        });
      expect(picked("item.gun").brief).toEqual([]);
      refused(picked(), "chip-1");
    });

    it("[BUILD-034] a host that affects no others is checked itself", () => {
      const r2 = (wanted: string) =>
        place(
          [
            item("rig", { slots: [slot("a", "UPGRADE")] }),
            chip({ installHost: [{ itemIds: [wanted] }] }),
          ],
          { inventory: [entry("rig-1"), entry("chip-1", { in: "rig-1" })] },
        );
      expect(r2("item.rig").brief).toEqual([]);
      refused(r2("item.gun"), "chip-1");
    });

    it("[BUILD-034] a host with statistics of its own is checked itself", () => {
      const r2 = place(
        [
          progression({ unarmedAttackIds: ["item.fist"] }),
          fist(),
          item("gauntlet", {
            armor: { ...ARMOR, upgradeSlots: 1 },
            upgradesApplyTo: [{ categories: ["WEAPON_CATEGORY_UNARMED"] }],
          }),
          chip({ installHost: [{ weapon: [{}] }] }),
        ],
        {
          inventory: [
            entry("gauntlet-1"),
            entry("chip-1", { in: "gauntlet-1" }),
          ],
        },
      );
      refused(r2, "chip-1");
    });
  });

  describe("a body slot that stands for a kind", () => {
    const r = (installHost: JsonObject[], standsFor = "ITEM_KIND_ARMOR") =>
      place(
        [
          origin(givesSlot(slot("skin", "UPGRADE", { standsFor }))),
          chip({ installHost }),
        ],
        { inventory: [entry("chip-1", { in: "body" })] },
      );

    it("[BUILD-034] takes an upgrade for any such item, which is worn", () => {
      for (const wanted of [
        [{ armor: [{}] }],
        [{ kinds: ["ITEM_KIND_ARMOR"] }],
        [{ kinds: ["ITEM_KIND_WEAPON", "ITEM_KIND_ARMOR"] }],
        [{ weapon: [{}] }, { armor: [{}] }],
        [{ armor: [{ categories: ["ARMOR_CATEGORY_LIGHT"] }, {}] }],
        [],
      ]) {
        const placed = r(wanted);
        expect(placed.brief).toEqual([]);
        expect(placed.get("chip-1")).toMatchObject({
          host: "body",
          hostSlot: { id: "skin" },
          effectiveState: "worn",
        });
      }
      expect(
        r([{ weapon: [{ hands: 1 }, {}] }], "ITEM_KIND_WEAPON").brief,
      ).toEqual([]);
    });

    it("[BUILD-034] refuses one that asks for more, or for another kind", () => {
      breaksRule("enum.not_in");
      for (const wanted of [
        [{ weapon: [{}] }],
        [{ kinds: ["ITEM_KIND_WEAPON"] }],
        [{ armor: [{ categories: ["ARMOR_CATEGORY_LIGHT"] }] }],
        [{ armor: [{}], traits: [{ name: "sharp" }] }],
        [{ armor: [{}], weapon: [{}] }],
        [{ kinds: ["ITEM_KIND_ARMOR"], minBulk: bulk(1) }],
      ])
        refused(r(wanted), "chip-1");
      refused(r([{ armor: [{}] }], "ITEM_KIND_WEAPON"), "chip-1");
      refused(r([{ weapon: [{ hands: 1 }] }], "ITEM_KIND_WEAPON"), "chip-1");
      refused(r([{ armor: [{}] }], "ITEM_KIND_UNSPECIFIED"), "chip-1");
    });
  });

  describe("custom items", () => {
    const r = (installsInto: string[] | undefined, id: string) =>
      place(
        [
          item("rig", {
            slots: [
              storage(1, {}, "bag"),
              slot("gun", "WEAPON_MOUNT"),
              slot("a", "UPGRADE", { accepts: [{ itemIds: ["item.chop"] }] }),
            ],
          }),
        ],
        {
          inventory: [
            entry("rig-1", { state: "held" }),
            {
              id: "odd",
              custom: {
                name: "Oddity",
                bulk: 1,
                ...(installsInto === undefined ? {} : { installsInto }),
              },
              in: "rig-1",
              slot: id,
            },
          ],
        },
      );

    it("[BUILD-034] are judged by their kinds alone", () => {
      expect(r(["weapon-mount"], "gun").brief).toEqual([]);
      expect(r(["upgrade"], "a").brief).toEqual([]);
      expect(r(undefined, "bag").brief).toEqual([]);
      refused(r(undefined, "gun"), "odd");
      refused(r(["upgrade"], "gun"), "odd");
    });

    it("[BUILD-034] have Bulk, a charm slot and the weapon state in a body mount", () => {
      const two = place([pack(1)], {
        inventory: [
          entry("pack-1"),
          { id: "odd", custom: { name: "Odd", bulk: 2 }, in: "pack-1" },
        ],
      });
      refused(two, "odd");
      const charm = place([gun()], {
        inventory: [
          entry("gun-1"),
          {
            id: "odd",
            custom: { name: "Odd", installsInto: ["charm"] },
            in: "gun-1",
          },
        ],
      });
      expect(charm.brief).toEqual([]);
      const mounted = place([origin(givesSlot(slot("arm", "WEAPON_MOUNT")))], {
        inventory: [
          {
            id: "odd",
            custom: { name: "Odd", installsInto: ["weapon-mount"] },
            in: "body",
          },
        ],
      });
      expect(mounted.states).toEqual({ odd: "wielded" });
      const set = place([origin(givesSlot(slot("eye", "STONE")))], {
        inventory: [
          {
            id: "odd",
            custom: { name: "Odd", installsInto: ["stone"] },
            in: "body",
          },
        ],
      });
      expect(set.states).toEqual({ odd: "worn" });
    });
  });
});

describe("placement: rounds", () => {
  const nest = (count: number, last?: string) => ({
    inventory: Array.from({ length: count }, (_, i) =>
      entry(`pack-${i}`, {
        ...(i + 1 < count
          ? { in: `pack-${i + 1}` }
          : last === undefined
            ? { state: "worn" as const }
            : { in: last }),
      }),
    ),
  });

  it("[BUILD-034] places a chain 50 deep, whatever its order", () => {
    const gear = nest(50);
    for (const inventory of [gear.inventory, gear.inventory.toReversed()]) {
      const r = place([pack()], { inventory });
      expect(r.brief).toEqual([]);
      expect(r.items.every((i) => i.placed)).toBe(true);
      expect(r.at("pack-0")).toEqual(["pack-1", "main"]);
    }
  });

  it("[BUILD-034] a chain or a cycle of thousands is neither slow nor deep", () => {
    const started = Date.now();
    expect(place([pack()], nest(2000)).brief).toEqual([]);
    expect(place([pack()], nest(2000, "pack-0")).brief).toHaveLength(2000);
    expect(Date.now() - started).toBeLessThan(10_000);
  });

  /** `count` items in `host`, each of which gives it the slot of the next, and a last one with `effect`. */
  const fuse = (host: string, count: number, effect: JsonObject) => {
    const links = Array.from({ length: count }, (_, i) =>
      item(
        `link${i}`,
        { installsInto: ["SLOT_KIND_STONE"] },
        {
          effects: [
            i + 1 === count
              ? effect
              : givesSlot(slot(`link${i + 1}`, "STONE"), {
                  items: { itemIds: [`item.${host}`] },
                }),
          ],
        },
      ),
    );
    return {
      links,
      entries: links.map((_, i) =>
        entry(`link${i}-1`, { in: `${host}-1`, slot: `link${i}` }),
      ),
    };
  };

  it("[BUILD-034] an item is tried again when a slot around its host grows, at any depth", () => {
    const { links, entries } = fuse(
      "pack",
      5,
      givesSlot(storage(6), { items: { itemIds: ["item.pack"] } }),
    );
    const r = place(
      [
        item("pack", { slots: [storage(1), slot("link0", "STONE")] }),
        item("box", {
          slots: [storage()],
          builtIn: [{ id: "pouch", itemId: "item.pouch" }],
        }),
        item("pouch", { slots: [storage()] }),
        ...links,
        brick(),
      ],
      {
        inventory: [
          entry("pack-1"),
          entry("box-1", { in: "pack-1", slot: "main" }),
          entry("pouch-1", { in: "box-1" }),
          entry("brick-1", { in: "box-1", quantity: 2 }),
          entry("brick-2", { in: "box-1+pouch", quantity: 2 }),
          entry("brick-3", { in: "pouch-1" }),
          entry("brick-4", { in: "pack-1", slot: "main" }),
          ...entries,
        ],
      },
    );
    expect(r.brief).toEqual([]);
    expect(r.get("pack-1").slots[0]?.slot.capacityBulk?.value).toBe(6);
  });

  it("[BUILD-034] an item is tried again when its host gets or loses a slot that takes it", () => {
    const pebble = item("pebble", { installsInto: ["SLOT_KIND_STONE"] });
    const toPack = { items: { itemIds: ["item.pack"] } };
    const r = (slots: JsonObject[], ...effects: JsonObject[]) =>
      place(
        [
          item("pack", { slots }),
          pebble,
          item(
            "giver",
            { installsInto: ["SLOT_KIND_ORBITAL_CRYSTAL"] },
            { effects },
          ),
        ],
        {
          inventory: [
            entry("pack-1"),
            entry("pebble-1", { in: "pack-1" }),
            entry("giver-1", { in: "pack-1", slot: "main" }),
          ],
        },
      );
    const gets = r(
      [slot("main", "ORBITAL_CRYSTAL")],
      givesSlot(slot("charm", "CHARM"), toPack),
      givesSlot(slot("one", "STONE"), toPack),
    );
    expect(gets.at("pebble-1")).toEqual(["pack-1", "one"]);
    const loses = r(
      [
        slot("main", "ORBITAL_CRYSTAL"),
        slot("one", "STONE"),
        slot("two", "STONE"),
      ],
      givesSlot(slot("two", "CHARM"), toPack),
    );
    expect(loses.at("pebble-1")).toEqual(["pack-1", "one"]);
  });

  it("[BUILD-034] an item that was refused gives no slot", () => {
    const r = place(
      [
        item("pack", { slots: [slot("one", "STONE")] }),
        item(
          "giver",
          { installsInto: ["SLOT_KIND_CHARM"] },
          { effects: [givesSlot(slot("two", "STONE"))] },
        ),
        item("pebble", { installsInto: ["SLOT_KIND_STONE"] }),
      ],
      {
        inventory: [
          entry("pack-1"),
          entry("giver-1", { in: "pack-1", slot: "one" }),
          entry("pebble-1", { in: "body", slot: "two" }),
        ],
      },
    );
    expect(r.brief).toEqual(bad("giver-1", "pebble-1"));
  });

  it("[BUILD-034] the upgrade slots the statistics count are filled before a listed one", () => {
    const r = place(
      [
        chip(),
        gun({
          weapon: { ...WEAPON, upgradeSlots: 2 },
          slots: [slot("extra", "UPGRADE")],
        }),
      ],
      {
        inventory: [
          entry("gun-1"),
          ...["chip-1", "chip-2", "chip-3"].map((id) =>
            entry(id, { in: "gun-1" }),
          ),
        ],
      },
    );
    expect(["chip-1", "chip-2", "chip-3"].map(r.at)).toEqual([
      ["gun-1", ""],
      ["gun-1", ""],
      ["gun-1", "extra"],
    ]);
  });

  it("[BUILD-034] items in two containers of one pack take its room in file order", () => {
    const r = (first: string, second: string) =>
      place([pack(1), item("box", { slots: [storage()] }), brick()], {
        inventory: [
          entry("pack-1"),
          entry("box-1", { in: "pack-1" }),
          entry("box-2", { in: "pack-1" }),
          entry("brick-1", { in: first }),
          entry("brick-2", { in: second }),
        ],
      });
    refused(r("box-1", "box-2"), "brick-2");
    refused(r("box-2", "box-1"), "brick-2");
  });

  describe("the work", () => {
    /** How often a slot is read, or a set or map added to, while `count` items of each kind are placed. */
    const work = ([jsons, gear]: readonly [JsonObject[], Gear]): number => {
      const { again, items } = place(jsons, gear);
      let count = 0;
      for (const { kind } of new Set(items.flatMap((i) => i.effects))) {
        if (kind.case !== "grantSlot" || kind.value.slot === undefined)
          continue;
        const granted = kind.value.slot;
        for (const key of ["id", "kind"] as const) {
          const value = granted[key];
          Object.defineProperty(granted, key, {
            get: () => {
              count++;
              return value;
            },
          });
        }
      }
      const add = vi.spyOn(Set.prototype, "add");
      const set = vi.spyOn(Map.prototype, "set");
      try {
        const { problems } = again();
        count += add.mock.calls.length + set.mock.calls.length;
        expect(problems).toEqual([]);
      } finally {
        add.mockRestore();
        set.mockRestore();
      }
      return count;
    };
    const times = <T>(count: number, make: (i: number) => T): T[] =>
      Array.from({ length: count }, (_, i) => make(i));

    it.each<[string, (count: number) => readonly [JsonObject[], Gear]]>([
      [
        "of items that replace one slot of every weapon",
        (count) => [
          [
            gun(),
            ...times(count, (i) =>
              item(
                `rig${i}`,
                {},
                {
                  effects: [
                    givesSlot(slot("eye", "STONE"), {
                      items: { itemIds: ["item.gun"] },
                    }),
                  ],
                },
              ),
            ),
          ],
          {
            inventory: [
              ...times(count, (i) => entry(`rig${i}-1`)),
              ...times(count, (i) => entry(`gun-${i}`)),
            ],
          },
        ],
      ],
      ...[true, false].map(
        (named): [string, (count: number) => readonly [JsonObject[], Gear]] => [
          `of items that each give the next its body slot, ${named ? "named" : "unnamed"}`,
          (count) => [
            [
              origin(
                givesSlot(
                  slot("s0", "STONE", {
                    accepts: [{ itemIds: ["item.link0"] }],
                  }),
                ),
              ),
              ...times(count, (i) =>
                item(
                  `link${i}`,
                  { installsInto: ["SLOT_KIND_STONE"] },
                  {
                    effects: [
                      givesSlot(
                        slot(`s${i + 1}`, "STONE", {
                          accepts: [{ itemIds: [`item.link${i + 1}`] }],
                        }),
                      ),
                    ],
                  },
                ),
              ),
            ],
            {
              inventory: times(count, (i) =>
                entry(`link${i}-1`, {
                  in: "body",
                  ...(named ? { slot: `s${i}` } : {}),
                }),
              ).toReversed(),
            },
          ],
        ],
      ),
    ])("[BUILD-034] %s grows no faster than the square", (_, make) => {
      // Twice as many items are 4 times the pairs, and 8 times the triples.
      expect(work(make(80))).toBeLessThan(5 * work(make(40)));
    });
  });

  it("[BUILD-034] each item of a cycle is one problem, and what is in them none", () => {
    const r = place([pack(), brick()], {
      inventory: [
        entry("pack-1", { in: "pack-2" }),
        entry("pack-2", { in: "pack-1" }),
        entry("brick-1", { in: "pack-1" }),
        entry("pack-3", { in: "pack-3" }),
      ],
    });
    expect(r.brief).toEqual(bad("pack-1", "pack-2", "pack-3"));
    expect(r.at("brick-1")).toBe("unplaced");
    expect(r.states["brick-1"]).toBe("carried");
  });

  it("[BUILD-034] an item in one the character lacks is one problem, and what is in it none", () => {
    const r = place([pack(), brick()], {
      inventory: [
        entry("brick-1", { in: "pack-1" }),
        entry("pack-1", { in: "gone-1" }),
      ],
    });
    refused(r, "pack-1");
    expect(r.at("brick-1")).toBe("unplaced");
  });

  it("[BUILD-034] an entry whose item the ruleset lacks, and what is in it, adds no problem", () => {
    const r = place([brick(), pack()], {
      inventory: [
        entry("gone-1", { state: "worn" }),
        entry("gone-2", { in: "pack-1" }),
        entry("pack-1"),
        entry("brick-1", { in: "gone-1" }),
      ],
    });
    expect(r.problems).toEqual([]);
    expect(r.at("gone-1")).toBe("unplaced");
    expect(r.states["gone-1"]).toBe("carried");
    expect(r.at("gone-2")).toBe("unplaced");
    expect(r.at("brick-1")).toBe("unplaced");
  });

  it("[BUILD-034] one the ruleset lacks stays without a problem wherever it is", () => {
    const r = place(
      [
        pack(),
        item("belt", { builtIn: [{ id: "lamp", itemId: "item.gone" }] }),
      ],
      {
        inventory: [
          entry("gone-1", { in: "nowhere-1" }),
          entry("gone-2", { in: "gone-2" }),
          entry("gone-3", { in: "body", state: "worn" }),
          entry("belt-1"),
        ],
      },
    );
    expect(r.problems).toEqual([]);
    expect(r.items.filter((i) => i.placed).map((i) => i.address)).toEqual([
      "belt-1",
    ]);
  });

  it("[BUILD-034] an item on a companion adds no problem, and nothing it gives counts", () => {
    const r = place(
      [
        item("rig", {}, { effects: [givesSlot(slot("eye", "UPGRADE"))] }),
        brick(),
      ],
      {
        inventory: [
          entry("rig-1", { in: "companion:rex" }),
          entry("brick-1", { in: "rig-1" }),
        ],
      },
    );
    expect(r.problems).toEqual([]);
    expect(r.items.map((i) => i.placed)).toEqual([false, false]);
  });

  it("[BUILD-034] an item is placed in a slot that a later entry gives", () => {
    const giver = (id: string, given: string): JsonObject =>
      item(
        id,
        {
          installsInto: ["SLOT_KIND_STONE"],
          slots: [],
        },
        { effects: [givesSlot(slot(given, "STONE"))] },
      );
    const inventory = [
      entry("third-1", { in: "body", slot: "two" }),
      entry("second-1", { in: "body", slot: "one" }),
      entry("first-1", { state: "worn" }),
    ];
    const jsons = [
      giver("first", "one"),
      giver("second", "two"),
      giver("third", "three"),
    ];
    for (const list of [inventory, inventory.toReversed()])
      expect(place(jsons, { inventory: list }).brief).toEqual([]);
    refused(
      place(jsons, {
        inventory: [entry("third-1", { in: "body", slot: "three" })],
      }),
      "third-1",
    );
  });

  it("[BUILD-034] an orbital crystal goes in the slot that a placed potency crystal gives its host", () => {
    const orbital = givesSlot(
      slot("orbit", "ORBITAL_CRYSTAL"),
      { items: { hasInstalledIds: ["item.potency"] } },
      { activation: "ACTIVATION_WHILE_EQUIPPED" },
    );
    const jsons = [
      item("blade", {
        weapon: WEAPON,
        slots: [slot("core", "POTENCY_CRYSTAL"), storage()],
      }),
      item(
        "potency",
        { installsInto: ["SLOT_KIND_POTENCY_CRYSTAL"] },
        { effects: [orbital] },
      ),
      item("orbiter", { installsInto: ["SLOT_KIND_ORBITAL_CRYSTAL"] }),
    ];
    const r = (where: string) =>
      place(jsons, {
        inventory: [
          entry("orbiter-1", { in: "blade-1", slot: "orbit" }),
          entry("potency-1", { in: "blade-1", slot: where }),
          entry("blade-1", { state: "held" }),
        ],
      });
    expect(r("core").brief).toEqual([]);
    expect(r("core").at("orbiter-1")).toEqual(["blade-1", "orbit"]);
    // A crystal in the weapon's storage isn't installed.
    refused(r("main"), "orbiter-1");
  });

  it("[BUILD-034] a slot for a host counts what is installed there later, by any item", () => {
    const r = place(
      [
        origin(
          givesSlot(slot("extra", "STONE"), {
            items: { hasInstalledIds: ["item.chip"] },
          }),
        ),
        chip(),
        gun(),
        item("pebble", { installsInto: ["SLOT_KIND_STONE"] }),
      ],
      {
        inventory: [
          entry("pebble-1", { in: "gun-1" }),
          entry("chip-1", { in: "gun-1" }),
          entry("gun-1"),
          entry("gun-2"),
        ],
      },
    );
    expect(r.brief).toEqual([]);
    expect(r.at("pebble-1")).toEqual(["gun-1", "extra"]);
    expect(r.get("gun-2").slots.map((s) => s.slot.id)).toEqual([""]);
  });

  it("[BUILD-034] reversing unrelated entries changes nothing", () => {
    const jsons = [
      pack(2),
      brick(),
      gun(),
      chip(),
      origin(givesSlot(storage(3, {}, "gut"))),
    ];
    const inventory = [
      entry("pack-1", { state: "worn" }),
      entry("brick-1", { in: "pack-1" }),
      entry("gun-1", { state: "held" }),
      entry("chip-1", { in: "gun-1" }),
      entry("pack-2", { in: "pack-9" }),
      entry("brick-2", { in: "body" }),
      entry("brick-3", { in: "brick-3" }),
    ];
    const shape = (list: InventoryEntry[]) => {
      const r = place(jsons, { inventory: list });
      const sorted = r.items.toSorted((a, b) =>
        a.address < b.address ? -1 : 1,
      );
      return {
        items: sorted.map((i) => [
          i.address,
          i.placed,
          i.host,
          i.hostSlot?.id,
          i.effectiveState,
          i.slots.map((s) => s.occupants),
        ]),
        problems: r.problems
          .toSorted((a, b) => ((a.item ?? "") < (b.item ?? "") ? -1 : 1))
          .map((p) => [p.kind, p.item, p.message]),
      };
    };
    expect(shape(inventory.toReversed())).toEqual(shape(inventory));
  });

  it("[BUILD-034] granted items come before bought ones for the room there is", () => {
    const r = place(
      [
        origin(grantFixed("a", "item.brick"), givesSlot(storage(1, {}, "gut"))),
        brick(),
      ],
      {
        inventory: [entry("brick-1", { in: "body" })],
        grantedGear: [{ of: "granted:item.brick", in: "body" }],
      },
    );
    refused(r, "brick-1");
    expect(r.at("granted:item.brick")).toEqual(["body", "gut"]);
  });
});

describe("placement: grants of slots and hands", () => {
  const stone = item("stone", { installsInto: ["SLOT_KIND_STONE"] });
  const rig = (effect: JsonObject): JsonObject =>
    item("rig", {}, { effects: [effect] });
  const given = (activation: string, entryOf: Entry, extra: JsonObject = {}) =>
    place(
      [
        rig(
          givesSlot(
            slot("eye", "STONE"),
            { body: true },
            { activation: `ACTIVATION_${activation}`, ...extra },
          ),
        ),
        stone,
      ],
      {
        inventory: [entry("rig-1", entryOf), entry("stone-1", { in: "body" })],
      },
    );

  it.each([
    ["PASSIVE", "carried", true],
    ["PASSIVE", "elsewhere", false],
    ["WHILE_EQUIPPED", "carried", true],
    ["WHILE_EQUIPPED", "elsewhere", false],
    ["WHILE_HELD", "held", true],
    ["WHILE_HELD", "wielded", true],
    ["WHILE_HELD", "worn", false],
    ["WHILE_WIELDED", "wielded", true],
    ["WHILE_WIELDED", "held", false],
    ["WHILE_INVESTED", "worn", false],
  ] as const)(
    "[BUILD-034] a %s slot of an item that is %s: %s",
    (activation, state, applies) => {
      const r = given(activation, { state });
      expect(r.brief).toEqual(applies ? [] : bad("stone-1"));
    },
  );

  it("[BUILD-034] an invested item gives its slots unless it is only carried or elsewhere", () => {
    expect(
      given("WHILE_INVESTED", { state: "worn", invested: true }).brief,
    ).toEqual([]);
    for (const state of ["carried", "elsewhere"] as const)
      refused(given("WHILE_INVESTED", { state, invested: true }), "stone-1");
  });

  describe("by a stowed item", () => {
    const VOID = { ignoredBulk: bulk(9) };
    const hosts = [
      item("pouch", { slots: [storage(9)] }),
      item("void", { slots: [storage(9, VOID)] }),
    ];
    const within = (host: string, effect: JsonObject) =>
      place([...hosts, rig(effect), stone], {
        inventory: [
          entry(host, { state: "worn" }),
          entry("rig-1", { in: host, invested: true }),
          entry("stone-1", { in: "body" }),
        ],
      });

    it.each([
      ["PASSIVE", "pouch-1", true],
      ["WHILE_EQUIPPED", "pouch-1", false],
      ["WHILE_INVESTED", "pouch-1", false],
      ["PASSIVE", "void-1", false],
      ["WHILE_EQUIPPED", "void-1", false],
    ])(
      "[BUILD-029][BUILD-034] a %s slot or hand of an item in %s: %s",
      (name, host, applies) => {
        const activation = `ACTIVATION_${name}`;
        const r = within(
          host,
          givesSlot(slot("eye", "STONE"), { body: true }, { activation }),
        );
        // The stone has no slot then, and what gives none has no problem for that.
        expect(r.brief).toEqual(applies ? [] : bad("stone-1"));
        const hands = within(host, {
          id: "h",
          activation,
          grantHands: { add: 1 },
        }).hands;
        expect(hands).toHaveLength(applies ? 1 : 0);
      },
    );

    it.each([
      ["with `whileStowed`", "pouch-1", true],
      ["with `whileStowed`", "void-1", false],
      ["", "constant-1", true],
      ["", "everything-1", true],
      ["", "nothing-1", false],
    ] as const)(
      "[BUILD-060] gives the slot and hand of an effect %s while in %s: %s",
      (field, host, applies) => {
        const works = (
          name: string,
          what: Parameters<typeof contentsWork>[1],
        ) => item(name, { slots: [contentsWork(storage(9), what)] });
        const run = (effect: JsonObject) =>
          place(
            [
              ...hosts,
              works("constant", "CONSTANT_EFFECTS"),
              works("everything", "EVERYTHING"),
              works("nothing", "NOTHING"),
              rig(field === "" ? effect : whileStowed(effect)),
              stone,
            ],
            {
              inventory: [
                entry(host, { state: "worn" }),
                entry("rig-1", { in: host, invested: true }),
                entry("stone-1", { in: "body" }),
              ],
            },
          );
        const activation = "ACTIVATION_WHILE_EQUIPPED";
        expect(
          run(givesSlot(slot("eye", "STONE"), { body: true }, { activation }))
            .brief,
        ).toEqual(applies ? [] : bad("stone-1"));
        expect(
          run({ id: "h", activation, grantHands: { add: 1 } }).hands,
        ).toHaveLength(applies ? 1 : 0);
      },
    );

    it("[BUILD-060] leaves the state and place of what is in the slot as they are", () => {
      const r = (what: Parameters<typeof contentsWork>[1]) =>
        place(
          [
            item("pouch", { slots: [contentsWork(storage(9), what)] }),
            item("gun", {
              // Only a storage slot is a space of its own, whatever Bulk another ignores.
              slots: [
                contentsWork(slot("a", "UPGRADE"), what),
                slot("b", "UPGRADE", {
                  capacityBulk: bulk(9),
                  ignoredBulk: bulk(9),
                }),
              ],
            }),
            chip(),
            brick(),
          ],
          {
            inventory: [
              entry("pouch-1", { state: "worn" }),
              entry("brick-1", { in: "pouch-1" }),
              entry("gun-1", { state: "held" }),
              entry("chip-1", { in: "gun-1", slot: "a" }),
              entry("chip-2", { in: "gun-1", slot: "b" }),
            ],
          },
        );
      const of = (at: ReturnType<typeof r>, address: string) => {
        const { effectiveState, stowed, placed } = at.get(address);
        return [placed, effectiveState, stowed];
      };
      const everything = r("EVERYTHING");
      expect(of(everything, "brick-1")).toEqual([true, "carried", "stowed"]);
      expect(of(everything, "chip-1")).toEqual([true, "held", undefined]);
      expect(of(everything, "chip-2")).toEqual([true, "held", undefined]);
      // Neither invested nor an augmentation, so nothing of it works.
      expect(of(r("CONSTANT_EFFECTS"), "chip-1")).toEqual([
        true,
        "held",
        "sealed",
      ]);
      const nothing = r("NOTHING");
      expect(of(nothing, "brick-1")).toEqual([true, "carried", "sealed"]);
      expect(of(nothing, "chip-1")).toEqual([true, "held", "sealed"]);
    });

    it("[BUILD-029] says that an item is stowed, or in an extradimensional space at any depth", () => {
      const r = place(
        [
          ...hosts,
          item("frame", { builtIn: [{ id: "part", itemId: "item.pouch" }] }),
          item("implant", { augmentation: true, slots: [storage(9, VOID)] }),
          gun(),
          chip(),
          brick(),
          origin(givesSlot(storage(9, VOID, "gut"))),
        ],
        {
          inventory: [
            entry("pouch-1", { state: "worn" }),
            entry("gun-1", { in: "pouch-1" }),
            entry("chip-1", { in: "gun-1" }),
            entry("void-1", { in: "pouch-1" }),
            entry("frame-1", { in: "void-1" }),
            entry("brick-1", { in: "frame-1+part" }),
            entry("brick-2", { in: "body", slot: "gut" }),
            entry("implant-1", { state: "implanted" }),
            entry("brick-3", { in: "implant-1" }),
            entry("pouch-2", { state: "elsewhere" }),
            entry("brick-4", { in: "pouch-2" }),
            entry("brick-5", { in: "gone-1" }),
          ],
        },
      );
      expect(r.brief).toEqual(bad("brick-5"));
      expect(
        Object.fromEntries(r.items.map((i) => [i.address, i.stowed])),
      ).toEqual({
        "pouch-1": undefined,
        "gun-1": "stowed",
        "chip-1": "stowed",
        "void-1": "stowed",
        "frame-1": "sealed",
        "frame-1+part": "sealed",
        "brick-1": "sealed",
        "brick-2": "stowed",
        "implant-1": undefined,
        "brick-3": "sealed",
        "pouch-2": undefined,
        "brick-4": undefined,
        "brick-5": undefined,
      });
    });
  });

  it("[BUILD-034] an unplaced item gives nothing", () => {
    const r = given("PASSIVE", { in: "gone-1" });
    expect(r.brief).toEqual(bad("rig-1", "stone-1"));
  });

  it("[BUILD-034] a when that is false gives nothing, and a toggled or situational one leaves a note", () => {
    const has = (entityId: string) => ({
      when: { term: { kind: "TERM_KIND_HAS_ENTITY", value: entityId } },
    });
    refused(given("PASSIVE", {}, has("feat.none")), "stone-1");
    const toggled = given("TOGGLED", {});
    refused(toggled, "stone-1");
    expect(toggled.notes).toMatchObject([
      { effect: { id: "gives-eye" }, source: "item.rig", via: "rig-1" },
    ]);
    expect(given("TOGGLED", { state: "elsewhere" }).notes).toEqual([]);
    const situational = place(
      [
        origin(
          givesSlot(
            slot("eye", "STONE"),
            { body: true },
            { when: { term: { kind: "TERM_KIND_TOGGLE_ACTIVE", value: "x" } } },
          ),
        ),
        stone,
      ],
      { inventory: [entry("stone-1", { in: "body" })] },
    );
    refused(situational, "stone-1");
    expect(situational.notes).toMatchObject([{ source: "background.gear" }]);
  });

  it("[BUILD-034] a when that reads gear is one data problem and is skipped", () => {
    const when = {
      when: {
        term: { kind: "TERM_KIND_GEAR", items: { itemIds: ["item.rig"] } },
      },
    };
    const own = place(
      [rig(givesSlot(slot("eye", "STONE"), { body: true }, when))],
      { inventory: [entry("rig-1"), entry("rig-2")] },
    );
    expect(own.brief).toEqual([["data", "item.rig"]]);
    expect(messages(own.problems)[0]).toContain("gives a slot");
    const fromGraph = place([
      origin(givesSlot(slot("eye", "STONE"), { body: true }, when)),
    ]);
    expect(fromGraph.brief).toEqual([["data", "background.gear"]]);
    const hands = place(
      [
        rig({
          id: "arms",
          activation: "ACTIVATION_WHILE_EQUIPPED",
          grantHands: { add: 1 },
          ...when,
        }),
      ],
      { inventory: [entry("rig-1")] },
    );
    expect(hands.brief).toEqual([["data", "item.rig"]]);
    expect(messages(hands.problems)[0]).toContain("gives hands");
    expect(hands.hands).toEqual([]);
    expect(hands.notes).toEqual([]);
  });

  it("[BUILD-034] a slot for items goes to those its match takes, each with its own room", () => {
    const r = place(
      [
        origin(givesSlot(slot("eye", "STONE"), { items: { weapon: [{}] } })),
        gun(),
        stone,
        brick(),
      ],
      {
        inventory: [
          entry("gun-1"),
          entry("gun-2"),
          entry("brick-1"),
          entry("stone-1", { in: "gun-1" }),
          entry("stone-2", { in: "gun-2" }),
          entry("stone-3", { in: "brick-1" }),
        ],
      },
    );
    refused(r, "stone-3");
  });

  it("[BUILD-034] an item can give a slot to the one it is installed in", () => {
    const r = place(
      [
        chip({}, "socket"),
        item(
          "adapter",
          { installsInto: ["SLOT_KIND_UPGRADE"] },
          {
            effects: [
              givesSlot(slot("eye", "STONE"), {
                items: { weapon: [{}], host: true },
              }),
            ],
          },
        ),
        gun(),
        stone,
      ],
      {
        inventory: [
          entry("gun-1"),
          entry("gun-2"),
          entry("adapter-1", { in: "gun-1" }),
          entry("stone-1", { in: "gun-1" }),
          entry("stone-2", { in: "gun-2" }),
        ],
      },
    );
    refused(r, "stone-2");
    expect(r.at("stone-1")).toEqual(["gun-1", "eye"]);
  });

  describe("for worn armor", () => {
    const suit = (extra: JsonObject = {}, name = "suit") =>
      item(name, { armor: ARMOR, ...extra });
    const forArmor = givesSlot(slot("eye", "STONE"), { wornArmor: true });

    it("[BUILD-034] goes to the armor that counts, from the graph or an item", () => {
      for (const giver of [origin(forArmor), rig(forArmor)]) {
        const r = place([giver, suit(), stone], {
          inventory: [
            entry("suit-1", { state: "worn" }),
            entry("suit-2", { state: "worn" }),
            entry("suit-3"),
            entry("rig-1"),
            entry("stone-1", { in: "suit-1" }),
            entry("stone-2", { in: "suit-2" }),
            entry("stone-3", { in: "suit-3" }),
          ],
        });
        expect(r.brief).toEqual(bad("stone-2", "stone-3"));
      }
    });

    it("[BUILD-034] waits for armor that is placed, and goes to none without it", () => {
      const r = place([origin(forArmor), stone], {
        inventory: [entry("stone-1", { in: "body" })],
      });
      refused(r, "stone-1");
    });

    it("[BUILD-034] an item in that slot can give the armor another one", () => {
      const giver = item(
        "seed",
        { installsInto: ["SLOT_KIND_STONE"] },
        {
          effects: [
            givesSlot(slot("ear", "ORBITAL_CRYSTAL"), { wornArmor: true }),
          ],
        },
      );
      const pearl = item("pearl", {
        installsInto: ["SLOT_KIND_ORBITAL_CRYSTAL"],
      });
      const r = place([origin(forArmor), suit(), giver, pearl], {
        inventory: [
          entry("pearl-1", { in: "suit-1" }),
          entry("seed-1", { in: "suit-1" }),
          entry("suit-1", { state: "worn" }),
        ],
      });
      expect(r.brief).toEqual([]);
      expect(r.at("pearl-1")).toEqual(["suit-1", "ear"]);
    });

    it("[BUILD-041] stays the one that got the slots, though one in them can't be removed", () => {
      const light = (
        name: string,
        acBonus: number,
        armor: JsonObject = {},
        body: JsonObject = {},
      ): JsonObject =>
        item(name, {
          armor: { category: "ARMOR_CATEGORY_LIGHT", acBonus, ...armor },
          ...body,
        });
      const strap = item("strap", {}, { effects: [forArmor] });
      const beside = {
        exclusive: true,
        allowedBeside: { categories: ["ARMOR_CATEGORY_LIGHT"] },
      };
      for (const [early, late, problems] of [
        [{}, {}, ["late-1"]],
        [{}, { exclusive: true }, ["late-1"]],
        [beside, {}, []],
        [beside, { exclusive: true }, []],
      ] as const) {
        const entities = [
          light("early", 1, early),
          light("late", 3, late, { installsInto: ["SLOT_KIND_STONE"] }),
          strap,
        ];
        const inventory = [
          entry("early-1", { state: "worn" }),
          entry("strap-1", { state: "worn" }),
          entry("late-1", { in: "early-1" }),
        ];
        for (const ordered of [inventory, inventory.toReversed()]) {
          const b = play(entities, { inventory: ordered });
          expect(statOf(b, "ac").total).toBe(14);
          expect(
            b.problems
              .filter((x) => x.kind === "two-armors")
              .map((x) => x.item),
          ).toEqual(problems);
        }
      }
    });

    it("[BUILD-041] [BUILD-047] stays the one that got the slots when one of them replaces a filled slot", () => {
      const armor = (
        name: string,
        acBonus: number,
        body: JsonObject,
        rest: JsonObject = {},
      ): JsonObject =>
        item(name, {
          armor: { category: "ARMOR_CATEGORY_LIGHT", acBonus, ...rest },
          ...body,
        });
      const inventory = [
        entry("early-1", { state: "worn" }),
        entry("strap-1", { state: "worn" }),
        entry("pearl-1", { in: "early-1", slot: "eye" }),
        entry("late-1", { in: "early-1", slot: "eye" }),
      ];
      for (const exclusive of [false, true])
        for (const ordered of [inventory, inventory.toReversed()]) {
          const b = play(
            [
              armor("early", 1, { slots: [slot("eye", "ORBITAL_CRYSTAL")] }),
              armor(
                "late",
                3,
                { installsInto: ["SLOT_KIND_STONE"] },
                { exclusive },
              ),
              item("strap", {}, { effects: [forArmor] }),
              item("pearl", { installsInto: ["SLOT_KIND_ORBITAL_CRYSTAL"] }),
            ],
            { inventory: ordered },
          );
          expect(statOf(b, "ac").total).toBe(14);
          expect(
            b.problems.map((x) => `${x.kind} ${x.item}`).toSorted(),
          ).toEqual(["bad-placement pearl-1", "two-armors late-1"]);
        }
    });

    it("[BUILD-041] [BUILD-047] is chosen again when a slot that left another armor out undoes itself", () => {
      const armor = { category: "ARMOR_CATEGORY_LIGHT" };
      const fits = { installsInto: ["SLOT_KIND_ORBITAL_CRYSTAL"] };
      const inventory = [
        entry("plain-1", { state: "worn" }),
        entry("strap-1", { state: "worn" }),
        entry("rack-1", { state: "worn" }),
        entry("maker-1", { in: "rack-1", slot: "ear" }),
        entry("shell-1", { in: "rack-1", slot: "ear" }),
      ];
      for (const ordered of [inventory, inventory.toReversed()]) {
        const b = play(
          [
            item("plain", { armor: { ...armor, acBonus: 1 } }),
            item("strap", {}, { effects: [forArmor] }),
            item("rack", {
              slots: [slot("ear", "ORBITAL_CRYSTAL", { count: 2 })],
            }),
            item("maker", fits, {
              effects: [
                givesSlot(slot("ear", "STONE"), {
                  items: { itemIds: ["item.rack"] },
                }),
              ],
            }),
            item("shell", {
              armor: { ...armor, acBonus: 3, exclusive: true },
              ...fits,
            }),
          ],
          { inventory: ordered },
        );
        expect(b.problems.map((x) => `${x.kind} ${x.item}`).toSorted()).toEqual(
          ["bad-placement maker-1", "two-armors plain-1"],
        );
        expect(statOf(b, "ac").total).toBe(16);
      }
    });

    it("[BUILD-041] [BUILD-047] stays the one that got a slot when another slot undoes itself", () => {
      const armor = { category: "ARMOR_CATEGORY_LIGHT" };
      const fits = { installsInto: ["SLOT_KIND_ORBITAL_CRYSTAL"] };
      const inventory = [
        entry("plain-1", { state: "worn" }),
        entry("strap-1", { state: "worn" }),
        entry("rack-1", { state: "worn" }),
        entry("maker-1", { in: "rack-1", slot: "ear" }),
        entry("pearl-1", { in: "plain-1", slot: "eye" }),
        entry("shell-1", { in: "plain-1", slot: "eye" }),
      ];
      for (const ordered of [inventory, inventory.toReversed()]) {
        const b = play(
          [
            item("plain", {
              armor: { ...armor, acBonus: 1 },
              slots: [slot("eye", "ORBITAL_CRYSTAL")],
            }),
            item("pearl", fits),
            item("strap", {}, { effects: [forArmor] }),
            item("rack", { slots: [slot("ear", "ORBITAL_CRYSTAL")] }),
            item("maker", fits, {
              effects: [
                givesSlot(slot("ear", "STONE"), {
                  items: { itemIds: ["item.rack"] },
                }),
              ],
            }),
            item("shell", {
              armor: { ...armor, acBonus: 3, exclusive: true },
              installsInto: ["SLOT_KIND_STONE"],
            }),
          ],
          { inventory: ordered },
        );
        expect(b.problems.map((x) => `${x.kind} ${x.item}`).toSorted()).toEqual(
          [
            "bad-placement maker-1",
            "bad-placement pearl-1",
            "two-armors shell-1",
          ],
        );
        expect(statOf(b, "ac").total).toBe(14);
      }
    });

    describe("beside a slot that undoes itself", () => {
      const fits = { installsInto: ["SLOT_KIND_ORBITAL_CRYSTAL"] };
      const armor = (
        name: string,
        acBonus: number,
        exclusive: boolean,
        body: JsonObject,
      ): JsonObject =>
        item(name, {
          armor: { category: "ARMOR_CATEGORY_LIGHT", acBonus, exclusive },
          ...body,
        });
      const strap = item("strap", {}, { effects: [forArmor] });
      const pearl = item("pearl", fits);
      const loop = [
        item("frame", {
          slots: [slot("ear", "ORBITAL_CRYSTAL", { count: 2 })],
        }),
        item("loop", fits, {
          effects: [
            givesSlot(slot("ear", "STONE"), {
              items: { itemIds: ["item.frame"] },
            }),
          ],
        }),
      ];
      const looped = [
        entry("frame-1", { state: "worn" }),
        entry("loop-1", { in: "frame-1", slot: "ear" }),
      ];
      const outcome = (
        entities: readonly JsonObject[],
        inventory: readonly InventoryEntry[],
      ) => {
        const b = play(entities, { inventory });
        return {
          ac: statOf(b, "ac").total,
          problems: b.problems.map((x) => `${x.kind} ${x.item}`).toSorted(),
          filled: b.items
            .flatMap((i) =>
              i.slots
                .filter((s) => s.occupants.length > 0)
                .map(
                  (s) =>
                    `${i.address} ${s.id} ${s.kind}: ${s.occupants.toSorted().join()}`,
                ),
            )
            .toSorted(),
        };
      };

      it("[BUILD-041] [BUILD-047] stays the one whose slot holds what gives another item a slot", () => {
        const inventory = [
          entry("plain-1", { state: "worn" }),
          entry("strap-1", { state: "worn" }),
          entry("rack-1", { state: "worn" }),
          entry("maker-1", { in: "plain-1", slot: "eye" }),
          entry("pearl-1", { in: "rack-1", slot: "ring" }),
          entry("shell-1", { in: "rack-1", slot: "ring" }),
          ...looped,
        ];
        for (const exclusive of [false, true])
          for (const ordered of [inventory, inventory.toReversed()])
            expect(
              outcome(
                [
                  armor("plain", 1, false, {}),
                  strap,
                  item("rack", { slots: [slot("ring", "ORBITAL_CRYSTAL")] }),
                  item(
                    "maker",
                    { installsInto: ["SLOT_KIND_STONE"] },
                    {
                      effects: [
                        givesSlot(slot("ring", "UPGRADE"), {
                          items: { itemIds: ["item.rack"] },
                        }),
                      ],
                    },
                  ),
                  pearl,
                  armor("shell", 3, exclusive, {
                    installsInto: ["SLOT_KIND_UPGRADE"],
                  }),
                  ...loop,
                ],
                ordered,
              ),
            ).toEqual({
              ac: 14,
              problems: [
                "bad-placement loop-1",
                "bad-placement pearl-1",
                "two-armors shell-1",
              ],
              filled: [
                "frame-1 ear orbital_crystal: loop-1",
                "plain-1 eye stone: maker-1",
                "rack-1 ring upgrade: shell-1",
              ],
            });
      });

      it("[BUILD-041] [BUILD-047] is chosen again, though its slot replaced a filled one", () => {
        const inventory = [
          entry("plain-1", { state: "worn" }),
          entry("strap-1", { state: "worn" }),
          entry("pearl-1", { in: "plain-1", slot: "eye" }),
          ...looped,
          entry("shell-1", { in: "frame-1", slot: "ear" }),
        ];
        const shell = {
          ac: 16,
          problems: ["bad-placement loop-1", "two-armors plain-1"],
          filled: [
            "frame-1 ear orbital_crystal: loop-1,shell-1",
            "plain-1 eye orbital_crystal: pearl-1",
          ],
        };
        const plain = {
          ac: 14,
          problems: [
            "bad-placement loop-1",
            "bad-placement pearl-1",
            "two-armors shell-1",
          ],
          filled: ["frame-1 ear orbital_crystal: loop-1,shell-1"],
        };
        // Of armor that can be removed, the first worn one counts.
        for (const [exclusive, inOrder] of [
          [true, shell],
          [false, plain],
        ] as const) {
          const entities = [
            armor("plain", 1, false, {
              slots: [slot("eye", "ORBITAL_CRYSTAL")],
            }),
            strap,
            pearl,
            armor("shell", 3, exclusive, fits),
            ...loop,
          ];
          expect(outcome(entities, inventory)).toEqual(inOrder);
          expect(outcome(entities, inventory.toReversed())).toEqual(shell);
        }
      });
    });
  });

  it("[BUILD-034] an earlier slot for what is installed doesn't come back when more is installed", () => {
    const eye = (count: number, items: JsonObject) =>
      givesSlot(slot("eye", "STONE", { count }), { items });
    const r = place(
      [
        origin(eye(1, { hasInstalledIds: ["item.chip"] })),
        item("tuner", {}, { effects: [eye(5, { itemIds: ["item.gun"] })] }),
        pack(),
        gun(),
        chip(),
        stone,
      ],
      {
        inventory: [
          entry("gun-1"),
          entry("chip-1", { in: "gun-1" }),
          ...[1, 2, 3].map((n) => entry(`stone-${n}`, { in: "gun-1" })),
          entry("pack-1"),
          entry("pack-2", { in: "pack-1" }),
          entry("tuner-1", { in: "pack-2" }),
        ],
      },
    );
    expect(r.brief).toEqual([]);
    expect(r.get("gun-1").slots.map((s) => s.slot.count)).toEqual([1, 5]);
  });

  it("[BUILD-047] a slot with the id of an earlier one replaces it and keeps what is in it", () => {
    const bigger = item(
      "tuner",
      { installsInto: ["SLOT_KIND_STONE"] },
      {
        effects: [givesSlot(storage(3), { items: { itemIds: ["item.pack"] } })],
      },
    );
    const r = place(
      [
        item("pack", { slots: [storage(1), slot("dial", "STONE")] }),
        item("box", { slots: [storage()] }),
        bigger,
        brick(),
      ],
      {
        inventory: [
          entry("pack-1"),
          entry("brick-1", { in: "pack-1" }),
          entry("box-1", { in: "pack-1", slot: "main" }),
          // Too much until the tuner is in, though the box itself has room.
          entry("brick-2", { in: "box-1", quantity: 2 }),
          entry("tuner-1", { in: "pack-1", slot: "dial" }),
        ],
      },
    );
    expect(r.brief).toEqual([]);
    expect(r.get("pack-1").slots.map((s) => [s.slot.id, s.occupants])).toEqual([
      ["main", ["brick-1", "box-1"]],
      ["dial", ["tuner-1"]],
    ]);
    expect(r.get("brick-1").hostSlot?.capacityBulk?.value).toBe(3);
  });

  describe("a slot that replaces another", () => {
    /** An item that gives `granted` to each `item.<target>`. */
    const maker = (
      name: string,
      granted: JsonObject & { id: string },
      target = "rack",
      body: JsonObject = {},
    ): JsonObject =>
      item(name, body, {
        effects: [
          givesSlot(granted, { items: { itemIds: [`item.${target}`] } }),
        ],
      });
    const only = (name: string): JsonObject => ({
      accepts: [{ itemIds: [`item.${name}`] }],
    });
    const rack = (...slots: JsonObject[]) =>
      item("rack", { bulk: bulk(1), slots });
    const pouch = item("pouch", { slots: [storage()] });
    /** An entry that a second round places. */
    const late = (id: string) => [
      entry("pouch-1", { state: "worn" }),
      entry(id, { in: "pouch-1" }),
    ];

    /** Places the inventory as it is, and expects the same of it reversed. */
    const both = (
      jsons: readonly JsonObject[],
      inventory: InventoryEntry[],
    ) => {
      const shape = (r: ReturnType<typeof place>) => ({
        items: r.items
          .toSorted((a, b) => (a.address < b.address ? -1 : 1))
          .map((i) => [
            i.address,
            i.placed,
            i.host,
            i.hostSlot,
            i.effectiveState,
            i.slots.map((s) => [s.slot, s.occupants.toSorted()]),
          ]),
        problems: r.problems.map((p) => JSON.stringify(p)).toSorted(),
        hands: r.hands
          .map((h) => JSON.stringify([h.source, h.value]))
          .toSorted(),
      });
      const r = place(jsons, { inventory });
      const reversed = place(jsons, { inventory: inventory.toReversed() });
      expect(shape(reversed)).toEqual(shape(r));
      return r;
    };
    const capacities = (r: ReturnType<typeof place>, address = "rack-1") =>
      r.get(address).slots.map((s) => [s.slot.id, s.slot.capacityBulk?.value]);

    const makers: [string, InventoryEntry[]][] = [
      ["worn", [entry("maker-1", { state: "worn" })]],
      ["in another item", late("maker-1")],
    ];
    it.each(makers)(
      "[BUILD-034][BUILD-047] holds only what it has room for, its maker %s",
      (_, by) => {
        const jsons = [
          rack(storage(2, { ignoredBulk: bulk(2) }, "s")),
          maker("maker", storage(1, { ignoredBulk: bulk(1) }, "s")),
          pouch,
          brick(2),
        ];
        const inventory = [
          entry("rack-1", { state: "worn" }),
          entry("brick-1", { in: "rack-1" }),
          ...by,
        ];
        const r = both(jsons, inventory);
        refused(r, "brick-1");
        expect(capacities(r)).toEqual([["s", 1]]);
        // The rack and the brick, of which no slot ignores any.
        expect(play(jsons, { inventory }).sheet.bulk.carried).toBe(3);
      },
    );

    it.each(makers)(
      "[BUILD-034][BUILD-047] gives the item its state, hands and Bulk, its maker %s",
      (_, by) => {
        const jsons = [
          rack(storage(2, { ignoredBulk: bulk(2) }, "s")),
          maker("maker", slot("s", "WEAPON_MOUNT")),
          pouch,
          gun({ bulk: bulk(2) }),
        ].map((json) =>
          json["id"] === "item.gun"
            ? {
                ...json,
                effects: [
                  {
                    id: "arms",
                    activation: "ACTIVATION_WHILE_HELD",
                    grantHands: { add: 1 },
                  },
                ],
              }
            : json,
        );
        const inventory = [
          entry("rack-1", { state: "held" }),
          entry("gun-1", { in: "rack-1" }),
          ...by,
        ];
        const r = both(jsons, inventory);
        expect(r.brief).toEqual([]);
        expect(r.states["gun-1"]).toBe("held");
        expect(r.hands.map((h) => h.source)).toEqual(["item.gun"]);
        // The rack and the gun, of which the mount ignores none.
        expect(play(jsons, { inventory }).sheet.bulk.carried).toBe(3);
      },
    );

    it("[BUILD-034][BUILD-047] doesn't count when its maker sits in the old slot and has no place in it", () => {
      const r = both(
        [
          rack(storage(2, {}, "s")),
          maker("maker", storage(5, only("gun"), "s")),
        ],
        [entry("rack-1"), entry("maker-1", { in: "rack-1" })],
      );
      expect(r.brief).toEqual(bad("maker-1"));
      expect(r.at("maker-1")).toEqual(["rack-1", "s"]);
      expect(capacities(r)).toEqual([["s", 2]]);
    });

    it("[BUILD-034][BUILD-047] doesn't count when what a feat grants it for has no place in it", () => {
      const r = both(
        [
          rack(slot("s", "STONE")),
          feat("feat.eye", "GENERAL", {}, [
            givesSlot(slot("s", "STONE", only("other")), {
              items: { hasInstalledIds: ["item.chip"] },
            }),
          ]),
          chip({ installsInto: ["SLOT_KIND_STONE"] }),
          origin(grantFixed("a", "feat.eye")),
        ],
        [entry("rack-1"), entry("chip-1", { in: "rack-1" })],
      );
      expect(r.problems).toMatchObject([
        { kind: "bad-placement", entityId: "feat.eye" },
      ]);
      expect(r.problems[0]).not.toHaveProperty("item");
      expect(r.at("chip-1")).toEqual(["rack-1", "s"]);
    });

    it.each([
      ["empty", []],
      ["filled", [entry("brick-1", { in: "rack-1" })]],
    ])(
      "[BUILD-034][BUILD-047] of the highest item address counts for a slot that is %s",
      (_, filling) => {
        const jsons = [
          rack(storage(2, {}, "s")),
          maker("a", storage(3, {}, "s")),
          maker("b", storage(4, {}, "s")),
          pouch,
          brick(),
        ];
        for (const by of [
          [entry("a-1"), entry("b-1")],
          [entry("a-1"), ...late("b-1")],
          [...late("a-1"), entry("b-1")],
          [...late("a-1"), entry("b-1", { in: "pouch-1" })],
        ]) {
          const r = both(jsons, [entry("rack-1"), ...filling, ...by]);
          expect(r.brief).toEqual([]);
          expect(capacities(r)).toEqual([["s", 4]]);
        }
      },
    );

    it("[BUILD-034][BUILD-047] comes from the next maker when the highest has no place with its own", () => {
      const jsons = [
        rack(storage(2, {}, "s")),
        maker("a", storage(3, {}, "s")),
        maker("b", storage(4, only("gun"), "s")),
        pouch,
      ];
      for (const by of [[entry("a-1")], late("a-1")]) {
        const r = both(jsons, [
          entry("rack-1"),
          entry("b-1", { in: "rack-1" }),
          ...by,
        ]);
        expect(r.brief).toEqual(bad("b-1"));
        expect(r.at("b-1")).toEqual(["rack-1", "s"]);
        expect(capacities(r)).toEqual([["s", 3]]);
      }
    });

    it("[BUILD-034][BUILD-047] of two that each leave the other's maker out, the highest counts", () => {
      const r = both(
        [
          rack(storage(1, {}, "s"), storage(1, {}, "t")),
          maker("a", storage(3, only("gun"), "s")),
          maker("b", storage(4, only("gun"), "t")),
        ],
        [
          entry("rack-1"),
          entry("a-1", { in: "rack-1", slot: "t" }),
          entry("b-1", { in: "rack-1", slot: "s" }),
        ],
      );
      refused(r, "a-1");
      expect(r.at("b-1")).toEqual(["rack-1", "s"]);
      expect(capacities(r)).toEqual([
        ["s", 1],
        ["t", 4],
      ]);
    });

    it("[BUILD-034][BUILD-047] gives one problem when its maker has no place without it either", () => {
      const r = both(
        [
          rack(storage(2, {}, "s")),
          maker("a", storage(3, only("gun"), "s")),
          maker("b", storage(4, only("gun"), "s")),
          pouch,
        ],
        [entry("rack-1"), entry("b-1", { in: "rack-1" }), ...late("a-1")],
      );
      refused(r, "b-1");
      expect(capacities(r)).toEqual([["s", 3]]);
    });

    /** A slot with a small capacity, which a replacement raises to 9. */
    const crate = item("crate", { slots: [storage(2, {}, "c")] });
    const open = (id: string) => storage(undefined, {}, id);
    const bricksOnly = (id: string) => storage(undefined, only("brick"), id);
    const inRack = (...ids: string[]) =>
      ids.map((id) => entry(id, { in: "rack-1" }));
    /** `id` in as many pouches in each other, the outermost of which is in `rack-1`. */
    const deep = (id: string, depth: number) => [
      ...Array.from({ length: depth }, (_, i) =>
        entry(`pouch-9${i}`, { in: i === 0 ? "rack-1" : `pouch-9${i - 1}` }),
      ),
      entry(id, { in: depth === 0 ? "rack-1" : `pouch-9${depth - 1}` }),
    ];

    describe.each([
      ["empty", []],
      ["filled", [entry("brick-1", { in: "crate-1" })]],
    ])("that replaces an %s slot", (_, filling) => {
      const base = [entry("rack-1"), entry("crate-1"), ...filling];

      it.each([
        ["f", "g"],
        ["g", "f"],
      ])(
        "[BUILD-047] of %s counts, though that of %s, which undoes itself, leaves its maker out",
        (sound, self) => {
          const jsons = [
            rack(open("s")),
            crate,
            pouch,
            brick(),
            maker(sound, storage(9, {}, "c"), "crate"),
            maker(self, bricksOnly("s")),
          ];
          for (const depth of [0, 1, 2]) {
            const r = both(jsons, [
              ...base,
              ...inRack(`${sound}-1`),
              ...deep(`${self}-1`, depth),
            ]);
            expect(r.brief).toEqual(bad(`${self}-1`));
            expect(capacities(r, "crate-1")).toEqual([["c", 9]]);
          }
        },
      );

      it("[BUILD-047] counts when its maker needs a second one, which a third leaves out", () => {
        const jsons = [
          rack(open("s")),
          crate,
          pouch,
          brick(),
          item("box", { slots: [bricksOnly("t")] }),
          maker("f", open("t"), "box"),
          maker("g", storage(9, {}, "c"), "crate"),
          maker("e", bricksOnly("s")),
        ];
        for (const depth of [0, 1, 2]) {
          const r = both(jsons, [
            ...base,
            ...inRack("box-1", "pouch-2"),
            entry("f-1", { in: "pouch-2" }),
            entry("brick-2", { in: "box-1" }),
            entry("g-1", { in: "box-1" }),
            ...deep("e-1", depth),
          ]);
          expect(r.brief).toEqual(bad("e-1"));
          expect(capacities(r, "crate-1")).toEqual([["c", 9]]);
          expect(r.at("g-1")).toEqual(["box-1", "t"]);
        }
      });

      it("[BUILD-047] counts when the next in rank for the slot that left its maker out lets it in", () => {
        const jsons = [
          rack(open("s")),
          crate,
          pouch,
          brick(),
          maker("z", storage(9, {}, "c"), "crate"),
          maker("g", bricksOnly("s")),
          maker("b", storage(50, {}, "s")),
        ];
        for (const depth of [0, 1, 2]) {
          const r = both(jsons, [
            ...base,
            ...inRack("pouch-1"),
            entry("z-1", { in: "pouch-1" }),
            entry("pouch-2"),
            entry("b-1", { in: "pouch-2" }),
            ...deep("g-1", depth),
          ]);
          expect(r.brief).toEqual(bad("g-1"));
          expect(capacities(r)).toEqual([["s", 50]]);
          expect(capacities(r, "crate-1")).toEqual([["c", 9]]);
        }
      });

      /** Expects the slot of `f` to count, and that of `g`, which leaves out what gives its maker's slot, not to. */
      const expectOnlyG = (
        jsons: readonly JsonObject[],
        ...held: InventoryEntry[]
      ) => {
        const r = both(
          [
            rack(open("s")),
            crate,
            brick(),
            maker("f", storage(9, {}, "c"), "crate"),
            maker("g", bricksOnly("s")),
            ...jsons,
          ],
          [...base, ...held],
        );
        expect(r.brief).toEqual(bad("g-1"));
        expect(capacities(r, "crate-1")).toEqual([["c", 9]]);
      };
      const at = (id: string, slotId: string) =>
        entry(id, { in: "rack-1", slot: slotId });

      it("[BUILD-047] counts when another that undoes itself leaves out what gives its maker's slot", () => {
        expectOnlyG(
          [maker("hook", open("t"))],
          at("hook-1", "s"),
          at("f-1", "t"),
          at("g-1", "t"),
        );
      });

      it("[BUILD-047] counts when what gives its maker's slot is in a slot that is missing too", () => {
        expectOnlyG(
          [maker("hook", open("t")), maker("peg", open("u"))],
          at("hook-1", "s"),
          at("peg-1", "t"),
          at("f-1", "u"),
          at("g-1", "u"),
        );
      });

      it("[BUILD-047] counts when the missing slots are given from each other", () => {
        expectOnlyG(
          [
            maker("hook", open("t")),
            maker("peg", open("u")),
            maker("ring", open("t")),
          ],
          at("hook-1", "s"),
          at("peg-1", "t"),
          at("ring-1", "u"),
          at("f-1", "u"),
          at("g-1", "u"),
        );
      });
    });

    it.each<[string, JsonObject[], InventoryEntry[]]>([
      [
        "the body",
        [
          rack(open("s")),
          item("hook", {}, { effects: [givesSlot(open("t"))] }),
        ],
        ["f-1", "g-1"].map((id) => entry(id, { in: "body", slot: "t" })),
      ],
      [
        "the worn armor",
        [
          rack(open("s")),
          item("suit", { armor: ARMOR }),
          item(
            "hook",
            {},
            { effects: [givesSlot(open("t"), { wornArmor: true })] },
          ),
        ],
        [
          entry("suit-1", { state: "worn" }),
          ...["f-1", "g-1"].map((id) => entry(id, { in: "suit-1", slot: "t" })),
        ],
      ],
      [
        "what has an item installed, by a feat",
        [
          rack(slot("s", "STONE")),
          item("hook", { installsInto: ["SLOT_KIND_STONE"] }),
          feat("feat.eye", "GENERAL", {}, [
            givesSlot(open("t"), {
              items: { hasInstalledIds: ["item.hook"] },
            }),
          ]),
          origin(grantFixed("a", "feat.eye")),
        ],
        ["f-1", "g-1"].map((id) => entry(id, { in: "rack-1", slot: "t" })),
      ],
    ])(
      "[BUILD-047] counts when its maker's slot, given to %s, is missing because of one that undoes itself",
      (_, jsons, held) => {
        const r = both(
          [
            ...jsons,
            crate,
            brick(),
            maker("f", storage(9, {}, "c"), "crate"),
            maker("g", bricksOnly("s")),
          ],
          [
            entry("rack-1"),
            entry("crate-1"),
            entry("brick-1", { in: "crate-1" }),
            entry("hook-1", { in: "rack-1", slot: "s" }),
            ...held,
          ],
        );
        expect(r.brief).toEqual(bad("g-1"));
        expect(capacities(r, "crate-1")).toEqual([["c", 9]]);
      },
    );

    describe("when its maker's slot is missing because of one that undoes itself", () => {
      const at = (id: string, slotId: string) =>
        entry(id, { in: "rack-1", slot: slotId });
      /**
       * Expects the slot of `f`, which leaves out `x-1`, to count when `x` has the effect. The makers are in `u`, which
       * `peg-1` in `t` gives, so `f` would hold itself back if `x` were taken to give `t`.
       */
      const expectF = (effect: JsonObject) => {
        const r = both(
          [
            rack(open("s")),
            crate,
            maker("hook", slot("t", "STONE")),
            maker("peg", open("u"), "rack", {
              installsInto: ["SLOT_KIND_STONE"],
            }),
            item("x", {}, { effects: [effect] }),
            maker("a", bricksOnly("s")),
            maker("f", storage(9, only("brick"), "c"), "crate"),
          ],
          [
            entry("rack-1"),
            entry("crate-1"),
            at("hook-1", "s"),
            entry("x-1", { in: "crate-1" }),
            at("peg-1", "t"),
            at("a-1", "u"),
            at("f-1", "u"),
          ],
        );
        expect(r.brief).toEqual(bad("x-1", "a-1"));
        expect(capacities(r, "crate-1")).toEqual([["c", 9]]);
        expect(messages(r.problems)[1]).toBe(
          `"a-1" can't replace the slot "s" of "rack-1": no way was found to keep the new slot with the items where they are.`,
        );
      };
      const toRack = { items: { itemIds: ["item.rack"] } };

      it.each<[string, JsonObject]>([
        [
          "gives it to another item",
          givesSlot(open("t"), { items: { itemIds: ["item.crate"] } }),
        ],
        [
          "gives it while toggled",
          givesSlot(open("t"), toRack, { activation: "ACTIVATION_TOGGLED" }),
        ],
        [
          "gives it while invested, which it isn't",
          givesSlot(open("t"), toRack, {
            activation: "ACTIVATION_WHILE_INVESTED",
          }),
        ],
        [
          "gives it under a when that is false",
          givesSlot(open("t"), toRack, {
            when: {
              term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.none" },
            },
          }),
        ],
        [
          "gives it under a when that reads gear",
          givesSlot(open("t"), toRack, {
            when: {
              any: {
                items: [
                  {
                    not: {
                      term: {
                        kind: "TERM_KIND_HAS_ENTITY",
                        value: "feat.none",
                      },
                    },
                  },
                  {
                    term: {
                      kind: "TERM_KIND_GEAR",
                      items: { itemIds: ["item.rack"] },
                    },
                  },
                ],
              },
            },
          }),
        ],
      ])("[BUILD-047] counts, though what it leaves out %s", (_, effect) => {
        expectF(effect);
      });

      it("[BUILD-047] counts, though what it leaves out gave it until that slot undid itself", () => {
        expectF(
          givesSlot(bricksOnly("t"), {
            items: { hasInstalledIds: ["item.peg"] },
          }),
        );
      });
    });

    it("[BUILD-047] of three that leave each other's makers out in a circle, only the lowest stops counting", () => {
      const jsons = [
        rack(open("s"), open("t"), open("u")),
        maker("a", bricksOnly("s")),
        maker("b", bricksOnly("t")),
        maker("c", bricksOnly("u")),
        pouch,
      ];
      for (const wrap of [false, true]) {
        const holder = (id: string, slotId: string) =>
          wrap
            ? [
                entry(`pouch-${slotId}`, { in: "rack-1", slot: slotId }),
                entry(id, { in: `pouch-${slotId}` }),
              ]
            : [entry(id, { in: "rack-1", slot: slotId })];
        const r = both(jsons, [
          entry("rack-1"),
          ...holder("a-1", "u"),
          ...holder("b-1", "s"),
          ...holder("c-1", "t"),
        ]);
        // The slot of `b` still leaves out the maker of `c`, which gives nothing then.
        expect(r.brief).toEqual(bad(wrap ? "pouch-t" : "c-1", "a-1"));
        expect(r.get("a-1").placed).toBe(true);
      }
    });

    it("[BUILD-047] of two whose makers one leaves out, the highest is in a circle with it", () => {
      const r = both(
        [
          rack(open("s"), open("t"), open("u")),
          maker("a", bricksOnly("s")),
          maker("b", bricksOnly("u")),
          maker("c", bricksOnly("t")),
          brick(),
        ],
        [
          entry("rack-1"),
          entry("a-1", { in: "rack-1", slot: "u" }),
          entry("b-1", { in: "rack-1" }),
          entry("c-1", { in: "rack-1", slot: "u" }),
          entry("brick-1", { in: "rack-1", slot: "s" }),
          entry("brick-2", { in: "rack-1", slot: "t" }),
        ],
      );
      // Without the slot of `b`, both others count. Without that of `a`, `c` still couldn't.
      expect(r.brief).toEqual(bad("b-1"));
      expect(r.at("b-1")).toEqual(["rack-1", "u"]);
    });

    it.each([0, 1, 2])(
      "[BUILD-047] counts when another, %i pouches deep, that undoes itself left out the installed item its target names",
      (depth) => {
        const r = both(
          [
            rack(open("s")),
            item("frame", { slots: [slot("x", "STONE"), storage(2, {}, "c")] }),
            feat("feat.eye", "GENERAL", {}, [
              givesSlot(storage(9, {}, "c"), {
                items: { hasInstalledIds: ["item.chip"] },
              }),
            ]),
            chip({ installsInto: ["SLOT_KIND_STONE"] }),
            maker("g", bricksOnly("s")),
            origin(grantFixed("a", "feat.eye")),
            pouch,
            brick(),
          ],
          [
            entry("rack-1"),
            ...inRack("frame-1"),
            entry("chip-1", { in: "frame-1", slot: "x" }),
            entry("brick-1", { in: "frame-1", slot: "c" }),
            ...deep("g-1", depth),
          ],
        );
        expect(r.brief).toEqual(bad("g-1"));
        expect(capacities(r, "frame-1")).toEqual([
          ["x", undefined],
          ["c", 9],
        ]);
      },
    );

    it("[BUILD-047] counts when the installed item its target names was left out by one that undoes itself", () => {
      const jsons = [
        rack(slot("x", "STONE"), storage(2, {}, "c")),
        chip({ installsInto: ["SLOT_KIND_STONE"], slots: [storage()] }),
        feat("feat.eye", "GENERAL", {}, [
          givesSlot(storage(9, {}, "c"), {
            items: { hasInstalledIds: ["item.chip"] },
          }),
        ]),
        // It counts for the slot that `chip-1` is in, and sits in `chip-1` itself.
        maker("g", slot("x", "STONE", only("other"))),
        origin(grantFixed("a", "feat.eye")),
        brick(),
      ];
      const r = both(jsons, [
        entry("rack-1"),
        entry("chip-1", { in: "rack-1", slot: "x" }),
        entry("brick-1", { in: "rack-1", slot: "c" }),
        entry("g-1", { in: "chip-1" }),
      ]);
      expect(r.brief).toEqual(bad("g-1"));
      expect(r.at("chip-1")).toEqual(["rack-1", "x"]);
      expect(capacities(r)).toEqual([
        ["x", undefined],
        ["c", 9],
      ]);
    });

    /** An item that gives a slot only while it is held or wielded. */
    const heldMaker = (
      name: string,
      granted: JsonObject & { id: string },
      target: string,
    ) =>
      item(
        name,
        {
          weapon: {
            category: "WEAPON_CATEGORY_SIMPLE",
            groupId: "weapon-group.beam",
          },
          slots: [slot("m", "WEAPON_MOUNT")],
        },
        {
          effects: [
            givesSlot(
              granted,
              { items: { itemIds: [`item.${target}`] } },
              { activation: "ACTIVATION_WHILE_HELD" },
            ),
          ],
        },
      );

    it("[BUILD-047] doesn't count when its maker's effect doesn't apply in it", () => {
      const r = both(
        [rack(slot("s", "WEAPON_MOUNT")), heldMaker("a", open("s"), "rack")],
        [
          entry("rack-1", { state: "held" }),
          entry("a-1", { in: "rack-1", slot: "s" }),
        ],
      );
      expect(r.brief).toEqual(bad("a-1"));
      expect(r.states["a-1"]).toBe("held");
      expect(r.get("a-1").hostSlot?.kind).toBe(SlotKind.WEAPON_MOUNT);
    });

    it("[BUILD-047] counts when its maker's effect doesn't apply only because of one that undoes itself", () => {
      const jsons = [
        rack(slot("s", "WEAPON_MOUNT"), slot("t", "WEAPON_MOUNT")),
        crate,
        brick(),
        heldMaker("a", storage(9, {}, "c"), "crate"),
        heldMaker("b", open("s"), "rack"),
      ];
      const r = both(jsons, [
        entry("rack-1", { state: "held" }),
        entry("crate-1"),
        entry("brick-1", { in: "crate-1" }),
        entry("a-1", { in: "rack-1", slot: "s" }),
        entry("b-1", { in: "a-1", slot: "m" }),
      ]);
      expect(r.brief).toEqual(bad("b-1"));
      expect(capacities(r, "crate-1")).toEqual([["c", 9]]);
    });

    describe("in a slot that says what works in it", () => {
      /** `rack-1` with `a-1` in its slot "s", which `a-1` replaces by `by`. */
      const inOwn = (by: JsonObject & { id: string }, change = {}) =>
        both(
          [
            rack(storage(4, {}, "s")),
            item(
              "a",
              {},
              {
                effects: [
                  givesSlot(
                    by,
                    { items: { itemIds: ["item.rack"] } },
                    { activation: "ACTIVATION_PASSIVE", ...change },
                  ),
                ],
              },
            ),
          ],
          [entry("rack-1"), entry("a-1", { in: "rack-1", slot: "s" })],
        );
      const works = (what: Parameters<typeof contentsWork>[1]) => ({
        ...storage(9, {}, "s"),
        ...contentsWork({}, what),
      });

      it.each(["NOTHING", "CONSTANT_EFFECTS"] as const)(
        "[BUILD-047][BUILD-060] doesn't count when it stops the maker in it by %s",
        (what) => {
          const r = inOwn(works(what));
          expect(r.brief).toEqual(bad("a-1"));
          expect(capacities(r)).toEqual([["s", 4]]);
        },
      );

      it("[BUILD-047][BUILD-060] counts when it keeps the maker in it working", () => {
        const r = inOwn(works("EVERYTHING"));
        expect(r.brief).toEqual([]);
        expect(capacities(r)).toEqual([["s", 9]]);
      });

      it("[BUILD-047][BUILD-060] counts when its maker works while stowed", () => {
        const r = inOwn(storage(9, {}, "s"), {
          activation: "ACTIVATION_WHILE_EQUIPPED",
          whileStowed: true,
        });
        expect(r.brief).toEqual([]);
        expect(capacities(r)).toEqual([["s", 9]]);
      });

      it.each([
        ["its own slot keeps it on", contentsWork(storage(), "EVERYTHING"), {}],
        ["it works while stowed", storage(), { whileStowed: true }],
      ] as const)(
        "[BUILD-047][BUILD-060] keeps the slot of another maker from counting only while it counts itself, when %s",
        (_name, inside, change) => {
          for (const what of ["NOTHING", "CONSTANT_EFFECTS"] as const) {
            const r = both(
              [
                rack(storage(4, {}, "s")),
                crate,
                brick(),
                item("bag", { slots: [inside] }),
                item(
                  "a",
                  {},
                  {
                    effects: [
                      givesSlot(
                        storage(9, {}, "c"),
                        { items: { itemIds: ["item.crate"] } },
                        { activation: "ACTIVATION_WHILE_EQUIPPED", ...change },
                      ),
                    ],
                  },
                ),
                maker("b", works(what)),
              ],
              [
                entry("rack-1"),
                entry("crate-1"),
                entry("brick-1", { in: "crate-1" }),
                entry("bag-1", { in: "rack-1" }),
                entry("a-1", { in: "bag-1" }),
                entry("b-1", { in: "bag-1" }),
              ],
            );
            expect(r.brief).toEqual(bad("b-1"));
            expect(capacities(r)).toEqual([["s", 4]]);
            expect(capacities(r, "crate-1")).toEqual([["c", 9]]);
          }
        },
      );
    });

    describe("where nothing in it works", () => {
      const sealing = (id: string) => storage(9, { ignoredBulk: bulk(9) }, id);

      it("[BUILD-047][BUILD-029] doesn't count when its maker is in it", () => {
        const r = both(
          [rack(storage(4, {}, "s")), maker("a", sealing("s"))],
          [entry("rack-1"), entry("a-1", { in: "rack-1", slot: "s" })],
        );
        expect(r.brief).toEqual(bad("a-1"));
        expect(r.at("a-1")).toEqual(["rack-1", "s"]);
        expect(capacities(r)).toEqual([["s", 4]]);
      });

      it("[BUILD-047][BUILD-029] keeps the slot of another maker from counting only while it counts itself", () => {
        for (const depth of [0, 1, 2]) {
          const r = both(
            [
              rack(storage(4, {}, "s")),
              crate,
              pouch,
              brick(),
              maker("a", storage(9, {}, "c"), "crate"),
              maker("b", sealing("s")),
            ],
            [
              entry("rack-1"),
              entry("crate-1"),
              entry("brick-1", { in: "crate-1" }),
              ...Array.from({ length: depth }, (_, i) =>
                entry(`pouch-${i}`, {
                  in: i === 0 ? "rack-1" : `pouch-${i - 1}`,
                }),
              ),
              ...["a-1", "b-1"].map((id) =>
                entry(id, {
                  in: depth === 0 ? "rack-1" : `pouch-${depth - 1}`,
                }),
              ),
            ],
          );
          expect(r.brief).toEqual(bad("b-1"));
          expect(capacities(r)).toEqual([["s", 4]]);
          expect(capacities(r, "crate-1")).toEqual([["c", 9]]);
        }
      });

      it("[BUILD-047][BUILD-029] keeps out the slot of a maker that has its place in it", () => {
        const r = both(
          [
            rack(storage(4, {}, "s")),
            crate,
            maker("a", storage(9, {}, "c"), "crate"),
            maker("b", sealing("s")),
          ],
          [
            entry("rack-1"),
            entry("crate-1"),
            entry("a-1", { in: "rack-1" }),
            entry("b-1"),
          ],
        );
        expect(capacities(r)).toEqual([["s", 9]]);
        expect(capacities(r, "crate-1")).toEqual([["c", 2]]);
        expect(r.brief).toEqual([]);
      });
    });

    const weapon = {
      weapon: {
        category: "WEAPON_CATEGORY_SIMPLE",
        groupId: "weapon-group.beam",
      },
    };
    /**
     * `n-1` gives rack slot "t" anew, which refuses the pouch of `m-1`, the giver of rack slot "s". `n-1` itself needs the slot
     * "eye", whose giver `q-1` the slot of `a-1` refuses. `z-1` in rack slot "s" would give it too, if it could.
     */
    const waiting = (
      z: {
        activation: string;
        body?: JsonObject;
        kind?: string;
        accepts?: JsonObject;
        given?: JsonObject;
        printed?: JsonObject;
      },
      more: InventoryEntry[],
    ) => {
      const s = (id: string) => slot(id, z.kind ?? "STORAGE");
      return both(
        [
          rack({ ...s("s"), ...z.printed }, open("t"), open("u")),
          crate,
          pouch,
          item("bag", { slots: [contentsWork(storage(), "EVERYTHING")] }),
          maker("a", storage(undefined, only("gun"), "u")),
          maker("m", { ...s("s"), capacityBulk: bulk(8), ...z.accepts }),
          maker("n", storage(undefined, only("gun"), "t")),
          maker("q", open("eye"), "crate"),
          item("z", z.body ?? {}, {
            effects: [
              givesSlot(
                open("eye"),
                { items: { itemIds: ["item.crate"] } },
                { activation: `ACTIVATION_${z.activation}`, ...z.given },
              ),
            ],
          }),
        ],
        [
          entry("rack-1"),
          entry("crate-1"),
          ...[1, 2, 3, 4].map((i) =>
            entry(`pouch-${i}`, i === 1 ? {} : { in: `pouch-${i - 1}` }),
          ),
          entry("a-1", { in: "pouch-4" }),
          entry("pouch-6", { in: "rack-1", slot: "t" }),
          entry("m-1", { in: "pouch-6" }),
          entry("n-1", { in: "crate-1", slot: "eye" }),
          entry("q-1", { in: "rack-1", slot: "u" }),
          ...more,
        ],
      );
    };

    it("[BUILD-047][BUILD-029] isn't held back by the slot around a maker that is stowed in any case", () => {
      const r = waiting({ activation: "WHILE_EQUIPPED" }, [
        entry("pouch-5", { in: "rack-1", slot: "s" }),
        entry("z-1", { in: "pouch-5" }),
      ]);
      expect(capacities(r)[0]).toEqual(["s", 8]);
      expect(r.brief).toEqual(bad("n-1", "q-1"));
    });

    it.each([
      ["works while stowed", "pouch-5", { whileStowed: true }, true],
      ["is in a slot that keeps it on", "bag-5", {}, true],
      ["is stowed in any case", "pouch-5", {}, false],
    ] as const)(
      "[BUILD-047][BUILD-060] a slot in which nothing works holds back what needs a maker that %s",
      (_name, bag, given, held) => {
        const r = waiting(
          {
            activation: "WHILE_EQUIPPED",
            given,
            accepts: { contentsWork: "SLOT_CONTENTS_NOTHING" },
          },
          [entry(bag, { in: "rack-1", slot: "s" }), entry("z-1", { in: bag })],
        );
        expect(capacities(r)[0]).toEqual(["s", held ? undefined : 8]);
      },
    );

    it.each([
      [undefined, undefined, false],
      [undefined, "NOTHING", false],
      [undefined, "CONSTANT_EFFECTS", false],
      ["EVERYTHING", undefined, true],
      ["EVERYTHING", "NOTHING", true],
    ] as const)(
      "[BUILD-047][BUILD-060] a slot around a stowed maker, printed with %s and given anew with %s, holds back what the maker gives: %s",
      (printed, given, held) => {
        const contents = (value: string | undefined) =>
          value === undefined ? {} : { contentsWork: `SLOT_CONTENTS_${value}` };
        const r = waiting(
          {
            activation: "WHILE_EQUIPPED",
            printed: contents(printed),
            accepts: contents(given),
          },
          [
            entry("rack-2", { in: "pouch-1" }),
            entry("z-1", { in: "rack-2", slot: "s" }),
          ],
        );
        expect(capacities(r, "rack-2")[0]).toEqual(["s", held ? undefined : 8]);
      },
    );

    it("[BUILD-047][BUILD-060] is held back by a slot further out in which nothing works, in something stowed, when its maker's own slot keeps it on", () => {
      const r = waiting(
        {
          activation: "WHILE_EQUIPPED",
          accepts: { contentsWork: "SLOT_CONTENTS_NOTHING" },
        },
        [
          entry("rack-2", { in: "pouch-1" }),
          entry("bag-5", { in: "rack-2", slot: "s" }),
          entry("z-1", { in: "bag-5" }),
        ],
      );
      expect(capacities(r, "rack-2")[0]).toEqual(["s", undefined]);
    });

    it("[BUILD-047][BUILD-060] isn't held back by the slot that refuses a maker, though its host's slot keeps the host's effects on", () => {
      const r = waiting(
        {
          activation: "WHILE_EQUIPPED",
          kind: "WEAPON_MOUNT",
          body: weapon,
          accepts: only("gun"),
        },
        [
          entry("bag-1", { state: "worn" }),
          entry("rack-2", { in: "bag-1" }),
          entry("z-1", { in: "rack-2", slot: "s" }),
        ],
      );
      expect(capacities(r, "rack-2")[0]).toEqual(["s", 8]);
    });

    it("[BUILD-047][BUILD-029] isn't held back by the slot around a maker in something left elsewhere", () => {
      const r = waiting(
        {
          activation: "WHILE_HELD",
          kind: "WEAPON_MOUNT",
          body: weapon,
        },
        [
          entry("rack-2", { state: "elsewhere" }),
          entry("z-1", { in: "rack-2", slot: "s" }),
        ],
      );
      expect(capacities(r, "rack-2")[0]).toEqual(["s", 8]);
      expect(r.brief).toEqual(bad("n-1", "q-1"));
    });

    it("[BUILD-047][BUILD-029] isn't held back by the slot that refuses a maker that would be stowed anyway", () => {
      const r = waiting(
        {
          activation: "WHILE_EQUIPPED",
          kind: "WEAPON_MOUNT",
          body: weapon,
          accepts: only("gun"),
        },
        [
          entry("rack-2", { in: "pouch-1" }),
          entry("z-1", { in: "rack-2", slot: "s" }),
        ],
      );
      expect(capacities(r, "rack-2")[0]).toEqual(["s", 8]);
      expect(r.brief).toEqual(bad("n-1", "q-1", "z-1"));
    });

    it.each([
      ["WHILE_EQUIPPED", "elsewhere"],
      ["WHILE_HELD", "carried"],
    ] as const)(
      "[BUILD-047][BUILD-029] isn't held back by the slot that refuses a maker, for its effect %s, in something %s",
      (activation, state) => {
        const r = waiting(
          {
            activation,
            kind: "WEAPON_MOUNT",
            body: weapon,
            accepts: only("gun"),
          },
          [
            entry("rack-2", { state }),
            entry("z-1", { in: "rack-2", slot: "s" }),
          ],
        );
        expect(capacities(r, "rack-2")[0]).toEqual(["s", 8]);
        expect(r.brief).toEqual(bad("n-1", "q-1", "z-1"));
      },
    );

    it("[BUILD-047] is held back by the slot that refuses a maker in something held", () => {
      const r = waiting(
        {
          activation: "WHILE_HELD",
          kind: "WEAPON_MOUNT",
          body: weapon,
          accepts: only("gun"),
        },
        [
          entry("rack-2", { state: "held" }),
          entry("z-1", { in: "rack-2", slot: "s" }),
        ],
      );
      expect(capacities(r, "rack-2")[0]).toEqual(["s", undefined]);
    });

    /**
     * As `waiting`, but `m-1` gives crate slot "s", which refuses the brick that `z-1` needs in the crate to give the slot
     * "eye".
     */
    const needing = (z: Partial<InventoryEntry>) =>
      both(
        [
          rack(open("t"), open("u")),
          item("crate", { slots: [storage(2, {}, "c"), open("s")] }),
          pouch,
          brick(),
          maker("a", storage(undefined, only("gun"), "u")),
          maker(
            "m",
            { ...open("s"), capacityBulk: bulk(8), ...only("gun") },
            "crate",
          ),
          maker("n", storage(undefined, only("gun"), "t")),
          maker("q", open("eye"), "crate"),
          item(
            "z",
            {},
            {
              effects: [
                givesSlot(
                  open("eye"),
                  {
                    items: {
                      itemIds: ["item.crate"],
                      hasInstalledIds: ["item.brick"],
                    },
                  },
                  { activation: "ACTIVATION_WHILE_INVESTED" },
                ),
              ],
            },
          ),
        ],
        [
          entry("rack-1"),
          entry("crate-1"),
          ...[1, 2, 3, 4].map((i) =>
            entry(`pouch-${i}`, i === 1 ? {} : { in: `pouch-${i - 1}` }),
          ),
          entry("a-1", { in: "pouch-4" }),
          entry("pouch-6", { in: "rack-1", slot: "t" }),
          entry("m-1", { in: "pouch-6" }),
          entry("n-1", { in: "crate-1", slot: "eye" }),
          entry("q-1", { in: "rack-1", slot: "u" }),
          entry("brick-1", { in: "crate-1", slot: "s" }),
          entry("z-1", { invested: true, ...z }),
        ],
      );

    it.each([
      ["is only carried", { state: "carried" }],
      ["is itself elsewhere", { state: "elsewhere" }],
      ["is stowed", { in: "pouch-1" }],
    ] as const)(
      "[BUILD-047][BUILD-029] isn't held back by what an invested maker needs installed while the maker %s",
      (_, z) => {
        const r = needing(z);
        expect(capacities(r, "crate-1")).toContainEqual(["s", 8]);
        expect(r.brief).toEqual(bad("n-1", "q-1", "brick-1"));
      },
    );

    it("[BUILD-047] is held back by what a worn, invested maker needs installed", () => {
      expect(
        capacities(needing({ state: "worn" }), "crate-1"),
      ).not.toContainEqual(["s", 8]);
    });

    it("[BUILD-047] is held back by the innermost of two that keep its maker's effect from applying", () => {
      const r = both(
        [
          rack(slot("s", "WEAPON_MOUNT"), open("t")),
          pouch,
          heldMaker("x", open("none"), "none"),
          heldMaker("r", bricksOnly("t"), "rack"),
          maker("o", open("s")),
          maker("i", open("m"), "x"),
        ],
        [
          entry("rack-1", { state: "held" }),
          entry("x-1", { in: "rack-1", slot: "s" }),
          entry("r-1", { in: "x-1", slot: "m" }),
          entry("pouch-1", { in: "rack-1", slot: "t" }),
          entry("o-1", { in: "pouch-1" }),
          entry("pouch-2"),
          entry("pouch-3", { in: "pouch-2" }),
          entry("i-1", { in: "pouch-3" }),
        ],
      );
      // The slot of `o` waits only for the one of `r` to stop, and `r-1`, which is only carried then, gives none.
      expect(r.brief).toEqual([]);
      expect(r.get("x-1").hostSlot?.kind).toBe(SlotKind.STORAGE);
    });

    it("[BUILD-047] gives one problem for two effects of one item that replace one slot", () => {
      const r = both(
        [
          rack(open("s")),
          item(
            "a",
            {},
            {
              effects: ["one", "two"].map((id) =>
                givesSlot(
                  bricksOnly("s"),
                  { items: { itemIds: ["item.rack"] } },
                  { id },
                ),
              ),
            },
          ),
        ],
        [entry("rack-1"), ...inRack("a-1")],
      );
      expect(r.brief).toEqual(bad("a-1"));
      expect(r.at("a-1")).toEqual(["rack-1", "s"]);
    });

    it("[BUILD-047] of an item counts over one that the graph's instance gives", () => {
      const r = both(
        [
          rack(storage(2, {}, "s")),
          item(
            "a",
            {},
            {
              effects: [
                givesSlot(storage(5, {}, "s"), {
                  items: { itemIds: ["item.rack"] },
                }),
              ],
            },
          ),
          // Its key sorts after every item's address.
          feat("feat.eye", "GENERAL", {}, [
            givesSlot(storage(7, {}, "s"), {
              items: { itemIds: ["item.rack"] },
            }),
          ]),
          origin(grantFixed("a", "feat.eye")),
        ],
        [entry("rack-1"), entry("a-1")],
      );
      expect(r.brief).toEqual([]);
      expect(capacities(r)).toEqual([["s", 5]]);
    });

    it("[BUILD-047] of two that one item gives, the highest effect id counts", () => {
      for (const ids of [
        ["one", "two"],
        ["two", "one"],
      ]) {
        const r = both(
          [
            rack(storage(2, {}, "s")),
            item(
              "a",
              {},
              {
                effects: ids.map((id) =>
                  givesSlot(
                    storage(id === "two" ? 9 : 3, {}, "s"),
                    { items: { itemIds: ["item.rack"] } },
                    { id },
                  ),
                ),
              },
            ),
          ],
          [entry("rack-1"), entry("a-1")],
        );
        expect(capacities(r)).toEqual([["s", 9]]);
      }
    });

    const slotsIn = (r: ReturnType<typeof place>) =>
      messages(r.problems).map((m) =>
        /can't replace the slot "(\w+)" of "([^"]+)"/.exec(m)?.slice(1),
      );

    it("[BUILD-047] problems of one item go by host address, whatever the file order", () => {
      const inventory = [
        entry("rack-1"),
        entry("pouch-1", { in: "rack-1" }),
        entry("rack-2", { in: "pouch-1" }),
        entry("a-1", { in: "rack-2" }),
      ];
      for (const order of [inventory, inventory.toReversed()]) {
        const r = place([rack(open("s")), maker("a", bricksOnly("s")), pouch], {
          inventory: order,
        });
        expect(slotsIn(r)).toEqual([
          ["s", "rack-1"],
          ["s", "rack-2"],
        ]);
      }
    });

    /** A feat that gives the rack each slot, which takes neither stone, while the stone is in the rack. */
    const eyeOf = (...effects: [id: string, slotId: string, stone: string][]) =>
      feat(
        "feat.eye",
        "GENERAL",
        {},
        effects.map(([id, slotId, stone]) =>
          givesSlot(
            slot(slotId, "STONE", only("other")),
            { items: { hasInstalledIds: [`item.${stone}`] } },
            { id },
          ),
        ),
      );
    const stones = [
      rack(slot("s", "STONE"), slot("t", "STONE")),
      chip({ installsInto: ["SLOT_KIND_STONE"] }),
      chip({ installsInto: ["SLOT_KIND_STONE"] }, "gem"),
      origin(grantFixed("a", "feat.eye")),
    ];

    it.each([
      ["one", "two"],
      ["two", "one"],
    ])(
      "[BUILD-047] of two at one rank and host, the lowest slot id goes first, its effect %s",
      (first, second) => {
        // Each leaves out the stone that the other needs.
        const circle = both(
          [...stones, eyeOf([first, "s", "chip"], [second, "t", "gem"])],
          [
            entry("rack-1"),
            entry("chip-1", { in: "rack-1", slot: "t" }),
            entry("gem-1", { in: "rack-1", slot: "s" }),
          ],
        );
        refused(circle, "chip-1");
        expect(circle.at("gem-1")).toEqual(["rack-1", "s"]);
        // Each leaves out the stone that it needs itself.
        const selves = both(
          [...stones, eyeOf([second, "t", "gem"], [first, "s", "chip"])],
          [
            entry("rack-1"),
            entry("chip-1", { in: "rack-1", slot: "s" }),
            entry("gem-1", { in: "rack-1", slot: "t" }),
          ],
        );
        expect(slotsIn(selves)).toEqual([
          ["s", "rack-1"],
          ["t", "rack-1"],
        ]);
      },
    );

    it("[BUILD-047] gives no problem for one that undoes itself where a higher one counts", () => {
      const r = both(
        [
          rack(open("s")),
          maker("a", bricksOnly("s")),
          maker("b", storage(9, {}, "s")),
          pouch,
        ],
        [
          entry("rack-1"),
          ...inRack("a-1", "pouch-1"),
          entry("b-1", { in: "pouch-1" }),
        ],
      );
      expect(r.brief).toEqual([]);
      expect(capacities(r)).toEqual([["s", 9]]);
    });
  });

  describe("hands", () => {
    const arms = (
      activation: string,
      add: number,
      extra: JsonObject = {},
    ): JsonObject => ({
      id: "arms",
      activation: `ACTIVATION_${activation}`,
      grantHands: { add },
      ...extra,
    });

    it("[BUILD-034] of placed items follow the graph's, in item order", () => {
      const r = place(
        [
          origin(modifier("a", "AC", 1)),
          item("claws", {}, { effects: [arms("WHILE_WIELDED", 2)] }),
          item("belt", {}, { effects: [arms("WHILE_EQUIPPED", 1)] }),
        ],
        {
          inventory: [
            entry("belt-1"),
            entry("claws-1", { state: "wielded" }),
            entry("belt-2", { state: "elsewhere" }),
            entry("claws-2", { state: "held" }),
          ],
        },
      );
      expect(r.hands.map((h) => [h.source, h.value])).toEqual([
        ["item.belt", 1],
        ["item.claws", 2],
      ]);
      const last = Math.max(...r.run.instances.map((i) => i.order));
      const orders = r.hands.map((h) => h.order);
      expect(orders[0]).toBeGreaterThan(last);
      expect(orders[1]).toBeGreaterThan(orders[0] ?? 0);
    });

    it("[BUILD-034] keep item order when a later round places an earlier item", () => {
      const r = place(
        [
          pack(),
          item("belt", {}, { effects: [arms("WHILE_EQUIPPED", 1)] }),
          item("sash", {}, { effects: [arms("PASSIVE", 1)] }),
        ],
        {
          inventory: [
            entry("sash-1", { in: "pack-1" }),
            entry("belt-1"),
            entry("pack-1"),
          ],
        },
      );
      expect(r.hands.map((h) => h.source)).toEqual(["item.sash", "item.belt"]);
    });

    it("[BUILD-034] that the graph already gave aren't given again, and a bought item's are", () => {
      const sash = (activation: string) =>
        item("sash", {}, { effects: [arms(activation, 1)] });
      const granted = (activation: string, gear: Gear = {}) =>
        place([origin(grantFixed("a", "item.sash")), sash(activation)], gear)
          .hands.length;
      expect(granted("PASSIVE")).toBe(0);
      expect(granted("WHILE_EQUIPPED")).toBe(1);
      expect(
        place([sash("PASSIVE")], { inventory: [entry("sash-1")] }).hands,
      ).toHaveLength(1);
    });

    it("[BUILD-034] passive ones whose when reads gear are one data problem and are skipped", () => {
      const reading = arms("PASSIVE", 1, {
        when: {
          term: { kind: "TERM_KIND_GEAR", items: { itemIds: ["item.sash"] } },
        },
      });
      const own = place([origin(reading)]);
      expect(own.brief).toEqual([["data", "background.gear"]]);
      const sash = item("sash", {}, { effects: [reading] });
      const granted = origin(grantFixed("a", "item.sash"));
      for (const r of [
        own,
        place([granted, sash]),
        place([granted, sash], { inventory: [entry("sash-1")] }),
      ]) {
        expect(r.problems).toHaveLength(1);
        expect(messages(r.problems)[0]).toContain("gives hands");
        expect(r.run.problems).toEqual([]);
        expect(r.hands).toEqual([]);
        expect(r.notes).toEqual([]);
      }
      const away = place([granted, sash], {
        grantedGear: [{ of: "granted:item.sash", state: "elsewhere" }],
      });
      expect(away.problems).toEqual([]);
    });

    it("[BUILD-034] toggled ones of a feat leave a note", () => {
      const r = place([
        origin(grantFixed("a", "feat.arms")),
        feat("feat.arms", "GENERAL", {}, [arms("TOGGLED", 2)]),
      ]);
      expect(r.hands).toEqual([]);
      expect(r.notes).toMatchObject([
        { effect: { id: "arms" }, source: "feat.arms" },
      ]);
    });
  });

  it("[BUILD-034] a granted item's slots follow its state, not the graph's, and count once", () => {
    const eye = rig(givesSlot(slot("eye", "STONE")));
    const r = (state: "worn" | "elsewhere") =>
      place([origin(grantFixed("a", "item.rig")), eye, stone], {
        inventory: [entry("stone-1", { in: "body" })],
        grantedGear: [{ of: "granted:item.rig", state }],
      });
    expect(r("worn").brief).toEqual([]);
    refused(r("elsewhere"), "stone-1");
    // One without a place gives none either, and the graph doesn't know that.
    const lost = place([origin(grantFixed("a", "item.rig")), eye, stone], {
      inventory: [entry("stone-1", { in: "body" })],
      grantedGear: [{ of: "granted:item.rig", in: "gone-1" }],
    });
    expect(lost.brief).toEqual(bad("granted:item.rig", "stone-1"));
  });

  it("[BUILD-034] only a built-in part that names no slot is in its host without one", () => {
    const named = place(
      [
        item("belt", {
          slots: [slot("a", "STONE")],
          builtIn: [{ id: "lamp", itemId: "item.brick" }],
        }),
        brick(),
      ],
      {
        inventory: [entry("belt-1")],
        grantedGear: [{ of: "belt-1+lamp", in: "belt-1", slot: "a" }],
      },
    );
    refused(named, "belt-1+lamp");
    // The address of its host with one more character is no part's.
    const longer = place([gun(), brick()], {
      inventory: [
        entry("gun-1"),
        { id: "gun-12", item: "item.brick", in: "gun-1" },
      ],
    });
    refused(longer, "gun-12");
  });

  it("[BUILD-034] a note of a granted instance says which grant has it", () => {
    const toggled = place(
      [
        origin(choose("one", "FEAT"), grantPicks("a", "one")),
        feat("feat.arms", "GENERAL", {}, [
          {
            id: "arms",
            activation: "ACTIVATION_TOGGLED",
            grantHands: { add: 2 },
          },
        ]),
      ],
      {
        choices: [
          { slot: "background.gear/one", level: 1, picks: ["feat.arms"] },
        ],
      },
    );
    const inst = toggled.run.instances.find((i) => i.entity.id === "feat.arms");
    expect(inst?.owner.via).toBeDefined();
    expect(toggled.notes.map((n) => n.via)).toEqual([inst?.owner.via]);
  });

  it("[BUILD-034] a slot's accepts reads the picks of what gives it, and the latest grant's", () => {
    const mount = (id: string, choiceId: string) =>
      givesSlot(
        slot("arm", "WEAPON_MOUNT", {
          accepts: [{ weapon: [{ fromChoice: choiceId }] }],
        }),
        { body: true },
        { id },
      );
    const stored = (id: string, pick: string) => ({
      slot: `background.gear/${id}`,
      level: 1,
      picks: [pick],
    });
    const other = item("other", { weapon: WEAPON });
    const r = (pick: string) =>
      place([origin(choose("one", "ITEM"), mount("m", "one")), gun(), other], {
        inventory: [entry("gun-1", { in: "body" })],
        choices: [stored("one", pick)],
      });
    expect(r("item.gun").brief).toEqual([]);
    refused(r("item.other"), "gun-1");
    const rig = item(
      "rig",
      {},
      { effects: [choose("two", "ITEM"), mount("n", "two")] },
    );
    const both = place(
      [origin(choose("one", "ITEM"), mount("m", "one")), rig, gun(), other],
      {
        inventory: [
          entry("rig-1", {
            choices: [{ slot: "item.rig/two", level: 0, picks: ["item.gun"] }],
          }),
          entry("gun-1", { in: "body" }),
        ],
        choices: [stored("one", "item.other")],
      },
    );
    expect(both.brief).toEqual([]);
  });

  it("[BUILD-034][BUILD-035] a slot's accepts reads only the picks that apply, and an owned pick as that copy alone", () => {
    const arm = slot("arm", "WEAPON_MOUNT", {
      accepts: [{ weapon: [{ fromChoice: "two" }] }],
      count: 2,
    });
    const rig = (choice: JsonObject) =>
      item(
        "rig",
        {},
        { effects: [choice, givesSlot(arm, { body: true }, { id: "n" })] },
      );
    const r = (choice: JsonObject, pick: Pick) =>
      place([rig(choice), gun()], {
        inventory: [
          entry("rig-1", {
            choices: [{ slot: "item.rig/two", level: 0, picks: [pick] }],
          }),
          entry("gun-1", { in: "body" }),
          entry("gun-2", { in: "body" }),
        ],
      }).brief;
    const any = choose("two", "ITEM");
    expect(r(any, "item.gun")).toEqual([]);
    expect(
      r(choose("two", "ITEM", { owned: true }), { owned: "gun-2" }),
    ).toEqual([["bad-placement", "gun-1"]]);
    expect(r(choose("two", "FEAT"), "item.gun")).toEqual([
      ["bad-placement", "gun-1"],
      ["bad-placement", "gun-2"],
    ]);
  });
});

describe("placement: the picks of a granted item", () => {
  const rig = (name: string) =>
    item(
      name,
      {},
      {
        effects: [
          choose("two", "ITEM"),
          givesSlot(
            slot(name, "WEAPON_MOUNT", {
              accepts: [{ weapon: [{ fromChoice: "two" }] }],
            }),
            { body: true },
            { id: "n" },
          ),
        ],
      },
    );
  const placed = (more: Omit<Gear, "inventory">) =>
    place(
      [
        origin(grantFixed("g", "item.rig")),
        rig("rig"),
        rig("frame"),
        gun(),
        item("other", { weapon: WEAPON }),
      ],
      { inventory: [entry("gun-1", { in: "body" })], ...more },
    ).brief;
  const answer = (pick: string) => ({
    choices: [{ slot: "item.rig/two", level: 1, picks: [pick] }],
  });

  it("[BUILD-034][BUILD-035] are those the graph took for it", () => {
    expect(placed(answer("item.gun"))).toEqual([]);
    expect(placed(answer("item.other"))).toEqual(bad("gun-1"));
  });

  it("[BUILD-034][BUILD-035] are those of its grantedGear entry once it is replaced", () => {
    const replaced = (pick: string, old: string) =>
      placed({
        ...answer(old),
        grantedGear: [
          {
            of: "granted:item.rig",
            item: "item.frame",
            choices: [{ slot: "item.frame/two", level: 0, picks: [pick] }],
          },
        ],
      });
    expect(replaced("item.gun", "item.other")).toEqual([]);
    expect(replaced("item.other", "item.gun")).toEqual(bad("gun-1"));
  });
});

describe("placement: states", () => {
  const body = (id: string, kind: string, extra: JsonObject = {}): JsonObject =>
    origin(givesSlot(slot(id, kind, extra)));

  it("[BUILD-034] an item without a place keeps its state, or is carried", () => {
    const r = place([brick()], {
      inventory: [
        entry("brick-1", { state: "held" }),
        entry("brick-2"),
        entry("brick-3", { state: "elsewhere" }),
      ],
    });
    expect(r.states).toEqual({
      "brick-1": "held",
      "brick-2": "carried",
      "brick-3": "elsewhere",
    });
    expect(r.items.every((i) => i.placed && i.host === undefined)).toBe(true);
  });

  it("[BUILD-034] a stowed item is carried, though its host is worn", () => {
    const r = place([pack(), brick()], {
      inventory: [
        entry("pack-1", { state: "worn" }),
        entry("brick-1", { in: "pack-1" }),
      ],
    });
    expect(r.states).toEqual({ "pack-1": "worn", "brick-1": "carried" });
  });

  it("[BUILD-034] a weapon in a body mount is wielded, whatever its entry says", () => {
    const r = place([body("arm", "WEAPON_MOUNT"), gun()], {
      inventory: [entry("gun-1", { in: "body", state: "carried" })],
    });
    expect(r.brief).toEqual([]);
    expect(r.states).toEqual({ "gun-1": "wielded" });
  });

  it("[BUILD-034] a shield in the body is worn, whatever statistics its bash has", () => {
    for (const weapon of [
      {},
      { weapon: { category: "WEAPON_CATEGORY_MARTIAL" } },
    ])
      for (const given of [
        body("wall", "SHIELD_MOUNT"),
        body("skin", "UPGRADE", { standsFor: "ITEM_KIND_ARMOR" }),
      ]) {
        const r = place(
          [
            given,
            item("wall", {
              shield: {},
              installsInto: ["SLOT_KIND_UPGRADE"],
              ...weapon,
            }),
          ],
          { inventory: [entry("wall-1", { in: "body", state: "wielded" })] },
        );
        expect(r.brief).toEqual([]);
        expect(r.states).toEqual({ "wall-1": "worn" });
      }
  });

  it("[BUILD-034] an augmentation in the body is implanted, without a problem", () => {
    const r = place([body("eye", "UPGRADE"), chip({ augmentation: true })], {
      inventory: [entry("chip-1", { in: "body" })],
    });
    expect(r.brief).toEqual([]);
    expect(r.states).toEqual({ "chip-1": "implanted" });
  });

  it("[BUILD-034] an augmentation in storage in the body is carried", () => {
    const r = place([body("gut", "STORAGE"), chip({ augmentation: true })], {
      inventory: [entry("chip-1", { in: "body" })],
    });
    expect(r.states).toEqual({ "chip-1": "carried" });
  });

  describe("a slot with wieldHands", () => {
    const r = (
      wieldHands: number | undefined,
      state: "wielded" | "carried" | undefined,
      host: "wielded" | "held" | "carried" | "worn",
    ) =>
      place(
        [
          item("case", {
            slots: [
              slot("m", "WEAPON_MOUNT", {
                ...(wieldHands === undefined ? {} : { wieldHands }),
              }),
            ],
          }),
          gun(),
        ],
        {
          inventory: [
            entry("case-1", { state: host }),
            entry("gun-1", {
              in: "case-1",
              ...(state === undefined ? {} : { state }),
            }),
          ],
        },
      ).states["gun-1"];

    it("[BUILD-034] wields a deployed weapon while its host is in hand, 0 hands included", () => {
      for (const hands of [0, 1]) {
        expect(r(hands, "wielded", "held")).toBe("wielded");
        expect(r(hands, "wielded", "wielded")).toBe("wielded");
        expect(r(hands, "wielded", "carried")).toBe("carried");
        expect(r(hands, "wielded", "worn")).toBe("carried");
        expect(r(hands, "carried", "held")).toBe("carried");
        expect(r(hands, undefined, "held")).toBe("carried");
      }
      expect(r(undefined, "carried", "held")).toBe("held");
    });
  });

  it("[BUILD-034] a built-in part has its host's state, no slot and no problem", () => {
    const r = place(
      [
        item("belt", {
          builtIn: [{ id: "blade", itemId: "item.blade" }],
          slots: [],
        }),
        item("blade", { weapon: { ...WEAPON, upgradeSlots: 1 } }),
        chip(),
      ],
      {
        inventory: [
          entry("belt-1", { state: "worn" }),
          entry("chip-1", { in: "belt-1+blade" }),
        ],
      },
    );
    expect(r.brief).toEqual([]);
    expect(r.get("belt-1+blade")).toMatchObject({
      placed: true,
      host: "belt-1",
      effectiveState: "worn",
    });
    expect(r.get("belt-1+blade").hostSlot).toBeUndefined();
    expect(r.states["chip-1"]).toBe("worn");
  });

  it("[BUILD-034] everything in an item that is elsewhere is elsewhere", () => {
    const r = place(
      [
        pack(),
        item("case", {
          slots: [slot("m", "WEAPON_MOUNT", { wieldHands: 1 })],
          builtIn: [{ id: "lamp", itemId: "item.brick" }],
        }),
        gun(),
        brick(),
      ],
      {
        inventory: [
          entry("gun-1", { in: "case-1", state: "wielded" }),
          entry("case-1", { in: "pack-1" }),
          entry("pack-1", { state: "elsewhere" }),
        ],
      },
    );
    expect(r.brief).toEqual([]);
    expect(new Set(Object.values(r.states))).toEqual(new Set(["elsewhere"]));
    expect(r.items).toHaveLength(4);
  });

  it("[BUILD-034] a granted item without a state takes its place's, the first host of that id", () => {
    const gear = (grantedGear: Gear["grantedGear"] = []) =>
      place(
        [
          origin(
            grantFixed("a", "item.coat"),
            grantFixed("b", "item.coat"),
            grantFixed("c", "item.gun", {
              place: { itemId: "item.coat", slot: "holster" },
            }),
            grantFixed("d", "item.pin"),
          ),
          item("coat", {
            armor: ARMOR,
            slots: [slot("holster", "WEAPON_MOUNT"), slot("lapel", "STONE")],
          }),
          gun(),
          item("pin", { installsInto: ["SLOT_KIND_STONE"] }),
        ],
        { grantedGear },
      );
    const r = gear([{ of: "granted:item.pin", in: "granted:item.coat" }]);
    expect(r.brief).toEqual([]);
    const [first] = r.items;
    expect(first?.entity?.id).toBe("item.coat");
    expect(r.at("granted:item.gun")).toEqual([first?.address, "holster"]);
    expect(r.states).toMatchObject({
      "granted:item.gun": "worn",
      "granted:item.pin": "worn",
    });
  });

  describe("a changed host", () => {
    const rigs = [
      item("rig", {
        slots: [slot("a", "UPGRADE"), slot("b", "UPGRADE")],
        variants: [
          { grade: "ITEM_GRADE_COMMERCIAL" },
          { grade: "ITEM_GRADE_TACTICAL", slots: [slot("a", "UPGRADE")] },
        ],
      }),
      item("plain"),
      chip(),
      origin(grantFixed("g", "item.rig")),
    ];
    const inventory = [
      entry("chip-1", { in: "granted:item.rig", slot: "a" }),
      entry("chip-2", { in: "granted:item.rig", slot: "b" }),
    ];

    it("[BUILD-034] keeps what its slots still hold and refuses the rest", () => {
      expect(place(rigs, { inventory }).brief).toEqual([]);
      const graded = place(rigs, {
        inventory,
        grantedGear: [{ of: "granted:item.rig", grade: "tactical" }],
      });
      refused(graded, "chip-2");
      expect(graded.at("chip-1")).toEqual(["granted:item.rig", "a"]);
      const replaced = place(rigs, {
        inventory: inventory.slice(0, 1),
        grantedGear: [{ of: "granted:item.rig", item: "item.plain" }],
      });
      refused(replaced, "chip-1");
    });
  });
});

describe("placement: bad states", () => {
  const state = (r: ReturnType<typeof place>, address: string) => {
    expect(r.brief).toEqual([["bad-state", address]]);
    expect(r.problems[0]).toMatchObject({ severity: "warning" });
    expect(r.get(address).placed).toBe(true);
    return r.states[address];
  };

  it("[BUILD-034] a place beside a state of its own is one, and the place counts", () => {
    for (const own of ["worn", "implanted", "held", "elsewhere"] as const)
      expect(
        state(
          place([pack(), brick()], {
            inventory: [
              entry("pack-1"),
              entry("brick-1", { in: "pack-1", state: own }),
            ],
          }),
          "brick-1",
        ),
      ).toBe("carried");
    for (const own of ["wielded", "carried"] as const)
      expect(
        place([pack(), brick()], {
          inventory: [
            entry("pack-1"),
            entry("brick-1", { in: "pack-1", state: own }),
          ],
        }).brief,
      ).toEqual([]);
  });

  it("[BUILD-034] an unplaced item has no second problem for its state", () => {
    refused(
      place([brick()], {
        inventory: [entry("brick-1", { in: "gone-1", state: "worn" })],
      }),
      "brick-1",
    );
  });

  it("[BUILD-034] an implanted item that is no augmentation is one", () => {
    const r = (augmentation: boolean) =>
      place([item("eye", { augmentation })], {
        inventory: [entry("eye-1", { state: "implanted" })],
      });
    state(r(false), "eye-1");
    expect(r(true).brief).toEqual([]);
  });

  it.each([
    // character, item size, worn armor, wielded weapon, other worn gear
    ["TINY", "tiny", false, false, false],
    ["TINY", "medium", true, true, true],
    ["SMALL", "medium", false, false, false],
    ["MEDIUM", "small", false, false, false],
    ["MEDIUM", "large", true, false, false],
    ["MEDIUM", "huge", true, true, false],
    ["LARGE", "medium", false, false, false],
    ["LARGE", "huge", false, false, false],
    ["HUGE", "large", true, true, true],
    ["HUGE", "huge", false, false, false],
    ["GARGANTUAN", "huge", true, true, true],
  ] as const)(
    "[BUILD-034] a %s character with %s gear",
    (character, size, armor, weapon, other) => {
      const r = (body: JsonObject, own: "worn" | "wielded" | "held") =>
        place([ancestry(character), item("thing", body)], {
          inventory: [entry("thing-1", { state: own, size })],
        }).brief;
      const problem = (is: boolean) => (is ? [["bad-state", "thing-1"]] : []);
      expect(r({ armor: ARMOR }, "worn")).toEqual(problem(armor));
      expect(r({ weapon: WEAPON }, "wielded")).toEqual(problem(weapon));
      expect(r({}, "worn")).toEqual(problem(other));
      expect(r({ weapon: WEAPON }, "held")).toEqual([]);
    },
  );

  it("[BUILD-034] a shield with statistics for its bash is judged as a shield", () => {
    const r = (character: string) =>
      place(
        [ancestry(character), item("wall", { shield: {}, weapon: WEAPON })],
        {
          inventory: [entry("wall-1", { state: "wielded", size: "huge" })],
        },
      ).brief;
    expect(r("MEDIUM")).toEqual([]);
    expect(r("TINY")).toEqual([["bad-state", "wall-1"]]);
  });

  it("[BUILD-034] an unarmed attack and armor that can't be removed fit any character", () => {
    const r = (body: JsonObject, own: "worn" | "wielded") =>
      place([ancestry("TINY"), item("part", body)], {
        inventory: [entry("part-1", { state: own, size: "medium" })],
      }).brief;
    expect(
      r({ weapon: { category: "WEAPON_CATEGORY_UNARMED" } }, "wielded"),
    ).toEqual([]);
    expect(r({ armor: { ...ARMOR, exclusive: true } }, "worn")).toEqual([]);
  });

  it("[BUILD-034] gear in a host of its own size adds no problem to the host's", () => {
    const r = (size: string) =>
      place(
        [
          ancestry("TINY"),
          item("suit", { armor: { ...ARMOR, upgradeSlots: 1 } }),
          chip(),
        ],
        {
          inventory: [
            entry("suit-1", { state: "worn", size: "medium" }),
            entry("chip-1", { in: "suit-1", size }),
          ],
        },
      ).brief;
    expect(r("medium")).toEqual([["bad-state", "suit-1"]]);
    expect(r("small")).toEqual([
      ["bad-state", "suit-1"],
      ["bad-state", "chip-1"],
    ]);
  });

  it("[BUILD-034] gear in a host of its own size is judged by itself when the host's size is no problem", () => {
    const r = (
      character: string,
      host: JsonObject,
      entries: InventoryEntry[],
    ) =>
      place(
        [
          ancestry(character),
          item("case", {
            slots: [slot("m", "WEAPON_MOUNT", { wieldHands: 1 })],
            ...host,
          }),
          gun(),
        ],
        { inventory: entries },
      ).brief;
    const both = (size: string, own: NonNullable<Entry["state"]>) => [
      entry("case-1", { state: own, size }),
      entry("gun-1", { in: "case-1", state: "wielded", size }),
    ];
    const ofGun = [["bad-state", "gun-1"]];
    expect(r("TINY", {}, both("medium", "held"))).toEqual(ofGun);
    expect(r("MEDIUM", {}, both("huge", "wielded"))).toEqual(ofGun);
    expect(r("MEDIUM", {}, both("medium", "wielded"))).toEqual([]);
    expect(r("TINY", {}, both("medium", "wielded"))).toEqual([
      ["bad-state", "case-1"],
    ]);
    // The host's own bad-state is about its state, not its size.
    expect(
      r(
        "TINY",
        { installsInto: ["SLOT_KIND_STONE"] },
        both("medium", "implanted"),
      ),
    ).toEqual([["bad-state", "case-1"]]);
  });

  it("[BUILD-034] gear in a host whose bad-state is about its state is judged by itself", () => {
    const r = (own: Entry) =>
      place(
        [
          ancestry("TINY"),
          origin(givesSlot(slot("arm", "WEAPON_MOUNT"))),
          gun(),
          chip(),
        ],
        {
          inventory: [
            entry("gun-1", { in: "body", size: "medium", ...own }),
            entry("chip-1", { in: "gun-1", size: "medium" }),
          ],
        },
      ).brief;
    expect(r({})).toEqual([["bad-state", "gun-1"]]);
    expect(r({ state: "held" })).toEqual([
      ["bad-state", "gun-1"],
      ["bad-state", "chip-1"],
    ]);
  });

  it("[BUILD-034] a size problem is given once for a host and everything in it", () => {
    const r = place(
      [
        ancestry("TINY"),
        item("suit", { armor: ARMOR, slots: [slot("m", "WEAPON_MOUNT")] }),
        gun(),
        chip(),
      ],
      {
        inventory: [
          entry("suit-1", { state: "worn", size: "medium" }),
          entry("gun-1", { in: "suit-1", size: "medium" }),
          entry("chip-1", { in: "gun-1", size: "medium" }),
        ],
      },
    );
    expect(r.brief).toEqual([["bad-state", "suit-1"]]);
  });

  it("[BUILD-034] a state the file gives a built-in part is judged like any other's", () => {
    const r = (gear: JsonObject) =>
      place(
        [
          pack(),
          item("belt", { builtIn: [{ id: "lamp", itemId: "item.lamp" }] }),
          item("lamp"),
        ],
        {
          inventory: [entry("pack-1"), entry("belt-1", { state: "worn" })],
          grantedGear: [{ of: "belt-1+lamp", ...gear }],
        },
      );
    const moved = r({ in: "pack-1", state: "worn" });
    expect(state(moved, "belt-1+lamp")).toBe("carried");
    expect(state(r({ state: "implanted" }), "belt-1+lamp")).toBe("worn");
    for (const gear of [
      {},
      { state: "wielded" },
      { state: "carried" },
      { in: "pack-1" },
      { in: "none" },
    ])
      expect(r(gear).brief).toEqual([]);
  });

  it("[BUILD-034] one item has one bad-state, however many apply", () => {
    const r = place(
      [
        ancestry("TINY"),
        origin(givesSlot(slot("skin", "STONE"))),
        item("gem", { installsInto: ["SLOT_KIND_STONE"] }),
      ],
      {
        inventory: [
          entry("gem-1", { in: "body", state: "held", size: "large" }),
        ],
      },
    );
    expect(state(r, "gem-1")).toBe("worn");
  });

  it("[BUILD-034] long names stay within a message", () => {
    const id = `brick-${"x".repeat(3000)}`;
    const r = place([brick()], {
      inventory: [entry(id, { in: `gone-${"y".repeat(3000)}` })],
    });
    expect(r.problems).toHaveLength(1);
    expect(messages(r.problems)[0]?.length).toBeLessThanOrEqual(1000);
  });
});

describe("the worn armor", () => {
  const suit = (name: string, armor: JsonObject = {}): JsonObject =>
    item(name, { armor: { category: "ARMOR_CATEGORY_LIGHT", ...armor } });
  const worn = (jsons: JsonObject[], gear: Gear) => {
    const r = wornArmor(place(jsons, gear).items);
    return {
      armor: r.armor?.address,
      beside: r.beside.map((i) => i.address),
      problems: r.problems.map((p) => [p.kind, p.severity, p.item]),
    };
  };
  const WORN = { state: "worn" } as const;

  it("[BUILD-041] is the first worn one, and each other is one two-armors", () => {
    expect(
      worn([suit("suit"), brick()], {
        inventory: [
          entry("brick-1", WORN),
          entry("suit-1"),
          entry("suit-2", WORN),
          entry("suit-3", WORN),
          entry("suit-4", WORN),
        ],
      }),
    ).toEqual({
      armor: "suit-2",
      beside: [],
      problems: [
        ["two-armors", "warning", "suit-3"],
        ["two-armors", "warning", "suit-4"],
      ],
    });
  });

  it("[BUILD-041] is the natural armor when there is one, with what it allows beside it", () => {
    const scales = suit("scales", {
      exclusive: true,
      allowedBeside: { itemIds: ["item.flight"] },
    });
    expect(
      worn([scales, suit("suit"), suit("flight")], {
        inventory: [
          entry("suit-1", WORN),
          entry("flight-1", WORN),
          entry("scales-1", WORN),
        ],
      }),
    ).toEqual({
      armor: "scales-1",
      beside: ["flight-1"],
      problems: [["two-armors", "warning", "suit-1"]],
    });
    expect(
      worn([origin(grantFixed("a", "item.scales")), scales, suit("suit")], {
        inventory: [entry("suit-1", WORN)],
      }),
    ).toMatchObject({ armor: "granted:item.scales" });
  });

  it("[BUILD-034] is none without worn armor, and never an unplaced or a companion's one", () => {
    expect(
      worn([suit("suit")], {
        inventory: [
          entry("suit-1", { state: "held" }),
          entry("suit-2", { in: "gone-1", state: "worn" }),
          entry("suit-3", { in: "companion:rex" }),
        ],
      }),
    ).toEqual({ beside: [], problems: [] });
  });
});
