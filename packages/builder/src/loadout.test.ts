import { clone, fromJson, type JsonObject } from "@bufbuild/protobuf";
import {
  ItemGrade,
  TraitSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import { ExprSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import { PredicateSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import { choose, grantFixed, PASSIVE } from "../test/fixtures/build.ts";
import { ancestry, entry, equip } from "../test/fixtures/loadout.ts";
import { evalExpr } from "./expr.ts";
import type { EvalContext } from "./loadout.ts";
import { attackViews } from "./match.ts";
import { claw, item, origin } from "./owned.testing.ts";
import { evaluate, itemOf } from "./predicate.ts";

const OWNER = { entityId: "background.gear" };
const gun = (body: JsonObject = {}, top: JsonObject = {}): JsonObject =>
  item(
    "gun",
    {
      hands: 1,
      weapon: {
        category: "WEAPON_CATEGORY_SIMPLE",
        groupId: "weapon-group.beam",
        range: 60,
        damage: { dice: 2, die: 4, damageTypeId: "damage-type.fire" },
      },
      ...body,
    },
    top,
  );
const vest = (category = "LIGHT", top: JsonObject = {}): JsonObject =>
  item("vest", { armor: { category: `ARMOR_CATEGORY_${category}` } }, top);
const arms = (add: number): JsonObject =>
  item(
    "arms",
    {},
    {
      effects: [
        {
          id: "hands",
          activation: "ACTIVATION_WHILE_EQUIPPED",
          grantHands: { add },
        },
      ],
    },
  );
const wielded = { state: "wielded" } as const;
const worn = { state: "worn" } as const;
const free = (...args: Parameters<typeof equip>): number =>
  equip(...args).loadout.freeHands;

/** The first attack of the item at `address`. */
function attackOf({ loadout }: ReturnType<typeof equip>, address: string) {
  const view = loadout.entries.get(address)?.view;
  const attack = view === undefined ? undefined : attackViews(view)[0];
  if (attack === undefined) throw new Error(`no attack of ${address}`);
  return attack;
}

describe("loadoutOf: hands", () => {
  it("[BUILD-036] a wielded one-handed weapon leaves one of two hands free", () => {
    const { loadout } = equip([ancestry(), gun()], {
      inventory: [entry("gun-1", wielded)],
    });
    expect([loadout.hands, loadout.freeHands]).toEqual([2, 1]);
  });

  it("[BUILD-036] without an ancestry there are two hands, and a set number replaces them", () => {
    expect(free([])).toBe(2);
    const set = {
      id: "set",
      activation: PASSIVE,
      grantHands: { set: 4 },
    };
    expect(free([origin(set)])).toBe(4);
    expect(free([ancestry({ hands: 0 })])).toBe(0);
  });

  it("[BUILD-036] an unarmed attack takes no hand, whatever its entry prints", () => {
    const fist = item("claw", {
      hands: 1,
      weapon: { category: "WEAPON_CATEGORY_UNARMED" },
    });
    expect(free([fist], { inventory: [entry("claw-1")] })).toBe(2);
    expect(
      free([fist, gun()], {
        inventory: [
          entry("claw-1"),
          entry("gun-1", wielded),
          entry("gun-2", wielded),
        ],
      }),
    ).toBe(0);
  });

  it("[BUILD-036] an unarmed attack that is wielded takes no hand either", () => {
    const fist = item("claw", {
      hands: 1,
      weapon: { category: "WEAPON_CATEGORY_UNARMED" },
    });
    expect(free([fist], { inventory: [entry("claw-1", wielded)] })).toBe(2);
  });

  it("[BUILD-036] an item's own hands count, and the file's number replaces every part", () => {
    const inventory = [entry("gun-1", wielded), entry("arms-1")];
    const jsons = [ancestry(), gun(), arms(2)];
    expect(free(jsons, { inventory })).toBe(3);
    expect(free(jsons, { inventory, hands: 1 })).toBe(0);
    expect(free(jsons, { inventory, hands: -3 })).toBe(0);
  });

  it("[BUILD-036] a negative number of hands is none", () => {
    expect(equip([], { hands: -3 }).loadout.hands).toBe(0);
  });

  it("[BUILD-036] the last part that sets the number counts, with the parts after it", () => {
    const hands = (id: string, grantHands: JsonObject) => ({
      id,
      activation: PASSIVE,
      grantHands,
    });
    expect(
      free([
        origin(
          hands("a", { set: 4 }),
          hands("b", { set: 1 }),
          hands("c", { add: 2 }),
        ),
      ]),
    ).toBe(3);
    expect(free([origin(hands("a", { add: 1 }))])).toBe(3);
    const gloves = item("gloves", {}, { effects: [hands("d", { set: 1 })] });
    expect(
      free([origin(hands("a", { set: 4 })), gloves], {
        inventory: [entry("gloves-1", worn)],
      }),
    ).toBe(1);
  });

  it("[BUILD-036] a held item takes one hand, and one that needs none takes none", () => {
    const held = { inventory: [entry("gun-1", { state: "held" })] };
    expect(free([gun({ hands: 2 })], held)).toBe(1);
    expect(free([gun({ hands: 0 })], held)).toBe(2);
    expect(
      free([gun({ hands: 2 })], { inventory: [entry("gun-1", wielded)] }),
    ).toBe(0);
  });

  it("[BUILD-036] free-hand, and compact or retractable on a shield, leave the hand free", () => {
    const inventory = [entry("gun-1", wielded)];
    expect(
      free([gun({}, { traits: [{ name: "free-hand" }] })], { inventory }),
    ).toBe(2);
    expect(
      free([gun({}, { traits: [{ name: "compact" }] })], { inventory }),
    ).toBe(1);
    for (const name of ["compact", "retractable"]) {
      const shield = item(
        "gun",
        { hands: 1, shield: { coverAcBonus: 2 } },
        { traits: [{ name }] },
      );
      expect(free([shield], { inventory })).toBe(2);
    }
  });

  it("[BUILD-036] a mounted weapon that is out takes the hands its slot says, and none when stowed", () => {
    const mount = item("arms", {
      hands: 1,
      slots: [{ id: "mount", kind: "SLOT_KIND_WEAPON_MOUNT", wieldHands: 1 }],
    });
    const at = (state: "wielded" | "carried") =>
      free([gun({ hands: 2 }), mount], {
        inventory: [
          entry("arms-1", { state: "held" }),
          entry("gun-1", { in: "arms-1", slot: "mount", state }),
        ],
      });
    expect([at("wielded"), at("carried")]).toEqual([0, 1]);
  });

  it("[BUILD-036] a mounted weapon takes the slot's hands besides the hand that holds its mount", () => {
    const mount = item("arms", {
      hands: 1,
      slots: [{ id: "mount", kind: "SLOT_KIND_WEAPON_MOUNT", wieldHands: 1 }],
    });
    expect(
      free([ancestry({ hands: 4 }), gun({ hands: 2 }), mount], {
        inventory: [
          entry("arms-1", { state: "held" }),
          entry("gun-1", { in: "arms-1", slot: "mount", state: "wielded" }),
        ],
      }),
    ).toBe(2);
  });

  it("[BUILD-036] the armor is the one worn, and unarmored clothing is in the loadout too", () => {
    const armor = (category: string) =>
      equip([vest(category)], { inventory: [entry("vest-1", worn)] }).loadout
        .armor?.address;
    expect(armor("LIGHT")).toBe("vest-1");
    expect(armor("UNARMORED")).toBe("vest-1");
    expect(equip([vest()]).loadout.armor).toBeUndefined();
  });

  it("[BUILD-036] a slot's occupant traits can leave the hand free", () => {
    const at = (occupantTraits: JsonObject[]) =>
      free(
        [
          gun(),
          item("rack", {
            slots: [
              {
                id: "mount",
                kind: "SLOT_KIND_WEAPON_MOUNT",
                wieldHands: 1,
                occupantTraits,
              },
            ],
          }),
        ],
        {
          inventory: [
            entry("rack-1", { state: "held" }),
            entry("gun-1", { in: "rack-1", slot: "mount", state: "wielded" }),
          ],
        },
      );
    expect([at([]), at([{ name: "free-hand" }])]).toEqual([0, 1]);
  });

  it("[BUILD-036] an item without statistics takes one hand while it is in hand", () => {
    const at = (state: "held" | "wielded" | "worn") =>
      free([], {
        inventory: [{ id: "note-1", custom: { name: "Note" }, state }],
      });
    expect([at("held"), at("wielded"), at("worn")]).toEqual([1, 1, 2]);
  });

  it("[BUILD-036] a custom item is in no match", () => {
    const { loadout } = equip([gun()], {
      inventory: [{ id: "note-1", custom: { name: "Note" } }, entry("gun-1")],
    });
    expect([...loadout.entries.keys()]).toEqual(["gun-1"]);
  });

  it("[BUILD-036] a view has the item's grade, base item and what is installed, not what is stored", () => {
    const { loadout } = equip(
      [
        gun({
          baseItemId: "item.pistol",
          slots: [
            { id: "up", kind: "SLOT_KIND_UPGRADE" },
            { id: "pocket", kind: "SLOT_KIND_STORAGE" },
          ],
          variants: [
            { grade: "ITEM_GRADE_COMMERCIAL" },
            { grade: "ITEM_GRADE_ADVANCED", level: 8 },
          ],
        }),
        item("chip", { installsInto: ["SLOT_KIND_UPGRADE"] }),
        item("coin"),
      ],
      {
        inventory: [
          entry("gun-1", { state: "worn", grade: "advanced" }),
          entry("chip-1", { in: "gun-1", slot: "up" }),
          entry("coin-1", { in: "gun-1", slot: "pocket" }),
        ],
      },
    );
    expect(loadout.entries.get("gun-1")?.view).toMatchObject({
      address: "gun-1",
      itemId: "item.gun",
      baseItemId: "item.pistol",
      grade: ItemGrade.ADVANCED,
      level: 8,
      installedIds: ["item.chip"],
    });
    const plain = loadout.entries.get("coin-1")?.view;
    expect(plain).toMatchObject({ itemId: "item.coin", installedIds: [] });
    expect(plain).not.toHaveProperty("baseItemId");
    expect(plain).not.toHaveProperty("grade");
  });
});

const truth = (
  term: JsonObject,
  { loadout, state }: ReturnType<typeof equip>,
  ctx: EvalContext = { loadout },
) =>
  evaluate(
    fromJson(PredicateSchema, { term }),
    state,
    Number.POSITIVE_INFINITY,
    OWNER,
    ctx,
  );
const gearTerm = (extra: JsonObject = {}): JsonObject => ({
  kind: "TERM_KIND_GEAR",
  items: { weapon: [{ groupIds: ["weapon-group.beam"] }] },
  ...extra,
});

describe("loadout terms", () => {
  it("[BUILD-020][BUILD-036] GEAR is true with a matching item in a listed state", () => {
    const at = equip([gun()], { inventory: [entry("gun-1", wielded)] });
    expect(truth(gearTerm({ states: ["ITEM_STATE_WIELDED"] }), at)).toBe(true);
    expect(truth(gearTerm({ states: ["ITEM_STATE_WORN"] }), at)).toBe(false);
    expect(truth(gearTerm(), at)).toBe(true);
    expect(truth(gearTerm(), equip([gun()]))).toBe(false);
    expect(truth(gearTerm(), at, {})).toBe("situational");
  });

  it("[BUILD-036][BUILD-020] GEAR without states leaves out what is elsewhere", () => {
    const at = equip([gun()], {
      inventory: [entry("gun-1", { state: "elsewhere" })],
    });
    expect(truth(gearTerm(), at)).toBe(false);
    expect(truth(gearTerm({ states: ["ITEM_STATE_ELSEWHERE"] }), at)).toBe(
      true,
    );
  });

  it("[BUILD-036][BUILD-020] GEAR with a choice counts the items picked there alone", () => {
    const pickOne = choose("one", "ITEM", { owned: true });
    const of = (address: string, state: "wielded" | "worn") =>
      truth(
        gearTerm({ choiceId: "one", states: ["ITEM_STATE_WIELDED"] }),
        equip([origin(pickOne), gun()], {
          inventory: [
            entry("gun-1", { state }),
            entry("gun-2", { state: "wielded" }),
          ],
          choices: [
            {
              slot: "background.gear/one",
              level: 1,
              picks: [{ owned: address }],
            },
          ],
        }),
      );
    expect(of("gun-1", "wielded")).toBe(true);
    expect(of("gun-1", "worn")).toBe(false);
  });

  it("[BUILD-020][BUILD-036] ARMOR_CATEGORY reads the armor that counts, unarmored without one", () => {
    const is = (category: string): JsonObject => ({
      kind: "TERM_KIND_ARMOR_CATEGORY",
      value: `ARMOR_CATEGORY_${category}`,
    });
    const dressed = equip([vest()], { inventory: [entry("vest-1", worn)] });
    expect(truth(is("LIGHT"), dressed)).toBe(true);
    expect(truth(is("HEAVY"), dressed)).toBe(false);
    expect(truth(is("UNARMORED"), equip([]))).toBe(true);
    expect(truth(is("UNARMORED"), equip([]), {})).toBe("situational");
  });

  it("[BUILD-020][BUILD-036] weapon terms read the attack", () => {
    const at = equip([gun({}, { traits: [{ name: "analog" }] })], {
      inventory: [entry("gun-1", wielded)],
    });
    const view = at.loadout.entries.get("gun-1")?.view;
    const attack = view === undefined ? undefined : attackViews(view)[0];
    if (attack === undefined) throw new Error("no attack");
    const ctx = { loadout: at.loadout, attack };
    const reads = (kind: string, value: string) =>
      truth({ kind: `TERM_KIND_${kind}`, value }, at, ctx);
    expect(reads("WEAPON_GROUP", "weapon-group.beam")).toBe(true);
    expect(reads("WEAPON_GROUP", "weapon-group.axe")).toBe(false);
    expect(reads("WEAPON_CATEGORY", "WEAPON_CATEGORY_SIMPLE")).toBe(true);
    expect(reads("WEAPON_CATEGORY", "WEAPON_CATEGORY_MARTIAL")).toBe(false);
    expect(reads("ITEM_TRAIT", "analog")).toBe(true);
    expect(reads("ITEM_TRAIT", "tech")).toBe(false);
    expect(truth({ kind: "TERM_KIND_ITEM_TRAIT", value: "analog" }, at)).toBe(
      "situational",
    );
    const changed = { ...ctx, attack: { ...attack, traits: [] } };
    expect(
      truth({ kind: "TERM_KIND_ITEM_TRAIT", value: "analog" }, at, changed),
    ).toBe(false);
  });

  it("[BUILD-020] an action trait term for area reads the action of a known attack, and any other stays open", () => {
    const reads = (value: string, actionTraits?: readonly string[]) =>
      truth(
        { kind: "TERM_KIND_ACTION_TRAIT", value },
        equip([]),
        actionTraits === undefined ? {} : { actionTraits },
      );
    expect(reads("area", ["area"])).toBe(true);
    expect(reads("area", [])).toBe(false);
    expect(reads("area")).toBe("situational");
    for (const known of [["area"], [], ["attack"], undefined])
      expect(reads("attack", known)).toBe("situational");
  });

  it("[BUILD-020][BUILD-036] ARMOR_CATEGORY is situational in an attack", () => {
    const at = equip([gun(), vest()], {
      inventory: [entry("gun-1", wielded), entry("vest-1", worn)],
    });
    const term = {
      kind: "TERM_KIND_ARMOR_CATEGORY",
      value: "ARMOR_CATEGORY_LIGHT",
    };
    const ctx = { loadout: at.loadout, attack: attackOf(at, "gun-1") };
    expect(truth(term, at)).toBe(true);
    expect(truth(term, at, ctx)).toBe("situational");
  });

  it("[BUILD-020][BUILD-036] GEAR without a match is false, and with an empty one true for any item", () => {
    breaksRule("term.items_matches");
    const at = equip([gun()], { inventory: [entry("gun-1")] });
    const term = { kind: "TERM_KIND_GEAR" };
    expect(truth(term, at)).toBe(false);
    expect(truth({ ...term, items: {} }, at)).toBe(true);
  });

  it("[BUILD-020][BUILD-036] GEAR's match is limited to the character's level", () => {
    const has = (level: number) =>
      truth(
        { kind: "TERM_KIND_GEAR", items: { levelAtMostCharacter: true } },
        equip([gun({ level })], { inventory: [entry("gun-1")] }),
      );
    expect([has(0), has(1), has(2), has(20)]).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it("[BUILD-020][BUILD-036] GEAR's match reads the choices of the effect's instance", () => {
    const has = (picked: string) =>
      truth(
        gearTerm({ items: { weapon: [{ fromChoice: "one" }] } }),
        equip(
          [origin(choose("one", "ITEM", { owned: true })), gun(), item("coin")],
          {
            inventory: [entry("gun-1"), entry("coin-1")],
            choices: [
              {
                slot: "background.gear/one",
                level: 1,
                picks: [{ owned: picked }],
              },
            ],
          },
        ),
      );
    expect([has("gun-1"), has("coin-1")]).toEqual([true, false]);
  });

  it("[BUILD-020][BUILD-036] GEAR's match limits an item to the level and grade of what holds it", () => {
    const rack = item("rack", {
      slots: [{ id: "mount", kind: "SLOT_KIND_WEAPON_MOUNT" }],
      variants: [
        { grade: "ITEM_GRADE_COMMERCIAL", level: 1 },
        { grade: "ITEM_GRADE_ADVANCED", level: 8 },
      ],
    });
    const graded = gun({
      variants: [
        { grade: "ITEM_GRADE_COMMERCIAL", level: 0 },
        { grade: "ITEM_GRADE_TACTICAL", level: 5 },
      ],
    });
    const has = (limit: string, grade: "commercial" | "advanced", put = true) =>
      truth(
        gearTerm({
          items: {
            weapon: [{ groupIds: ["weapon-group.beam"] }],
            [limit]: true,
          },
        }),
        equip([rack, graded], {
          inventory: [
            entry("rack-1", { state: "worn", grade }),
            entry("gun-1", {
              grade: "tactical",
              ...(put ? { in: "rack-1", slot: "mount" } : {}),
            }),
          ],
        }),
      );
    for (const limit of ["levelAtMostHost", "gradeAtMostHost"]) {
      expect(has(limit, "advanced")).toBe(true);
      expect(has(limit, "commercial")).toBe(false);
      expect(has(limit, "advanced", false)).toBe(false);
    }
  });

  it("[BUILD-020][BUILD-036] GEAR with `host` asks for what the effect's own item is in", () => {
    const chip = item("chip", { installsInto: ["SLOT_KIND_UPGRADE"] });
    const slots = [{ id: "up", kind: "SLOT_KIND_UPGRADE" }];
    const at = equip([gun({ slots }), vest("LIGHT"), chip], {
      inventory: [
        entry("gun-1", worn),
        entry("vest-1", worn),
        entry("chip-1", { in: "gun-1", slot: "up" }),
      ],
    });
    const has = (items: JsonObject, via?: string) =>
      evaluate(
        fromJson(PredicateSchema, { term: { kind: "TERM_KIND_GEAR", items } }),
        at.state,
        Number.POSITIVE_INFINITY,
        via === undefined ? OWNER : { entityId: "item.chip", via },
        { loadout: at.loadout },
      );
    expect(has({ host: true, weapon: [{}] }, "chip-1")).toBe(true);
    expect(has({ host: true, armor: [{}] }, "chip-1")).toBe(false);
    expect(has({ host: true })).toBe(false);
  });

  it("[BUILD-036][BUILD-020] GEAR with `host` finds the item of an effect that a granted item carries", () => {
    const rack = item("rack", {
      slots: [{ id: "up", kind: "SLOT_KIND_UPGRADE" }],
    });
    const chip = item("chip", { installsInto: ["SLOT_KIND_UPGRADE"] });
    const at = equip([origin(grantFixed("gift", "item.chip")), rack, chip], {
      inventory: [entry("rack-1", worn)],
      grantedGear: [{ of: "granted:item.chip", in: "rack-1", slot: "up" }],
    });
    const copy = at.state.copies?.get("granted:item.chip");
    if (copy === undefined) throw new Error("no copy");
    const host = (owner: typeof copy.owner) =>
      itemOf(owner, at.state, at.loadout.entries)?.item.host;
    expect(host(copy.owner)).toBe("rack-1");
    expect(host(OWNER)).toBeUndefined();
  });

  it("[BUILD-036] what is granted at an item's address is not that item", () => {
    const at = equip([gun()], { inventory: [entry("gun-1")] });
    const found = (entityId: string) =>
      itemOf({ entityId, via: "gun-1" }, at.state, at.loadout.entries)?.item
        .address;
    expect([found("item.gun"), found("feat.other")]).toEqual([
      "gun-1",
      undefined,
    ]);
  });
});

describe("loadout refs", () => {
  const read = (
    ref: JsonObject,
    { loadout, state }: ReturnType<typeof equip>,
    ctx: EvalContext = { loadout },
  ) =>
    evalExpr(
      fromJson(ExprSchema, { ref }),
      state,
      OWNER,
      undefined,
      undefined,
      ctx,
    );

  it("[BUILD-027][BUILD-036] free hands and hands are the loadout's", () => {
    const at = equip([ancestry(), gun(), arms(2)], {
      inventory: [entry("gun-1", wielded), entry("arms-1")],
    });
    expect(read({ kind: "REF_KIND_FREE_HANDS" }, at)).toEqual({ value: 3 });
    expect(read({ kind: "REF_KIND_HANDS" }, at)).toEqual({ value: 4 });
    expect(read({ kind: "REF_KIND_FREE_HANDS" }, at, {})).toEqual({
      situational: true,
    });
  });

  it("[BUILD-027][BUILD-036] WEAPON_DICE reads the attack's dice", () => {
    const at = equip([]);
    const ref = { kind: "REF_KIND_WEAPON_DICE" };
    expect(read(ref, at, { weaponDice: 3 })).toEqual({ value: 3 });
    expect(read(ref, at)).toEqual({ situational: true });
  });

  it("[BUILD-027][BUILD-036] RESILIENCE is 0 at the lowest grade and the trait's value with one", () => {
    const ref = { kind: "REF_KIND_RESILIENCE" };
    const inventory = [entry("vest-1", worn)];
    expect(read(ref, equip([]))).toEqual({ value: 0 });
    expect(read(ref, equip([vest()], { inventory }))).toEqual({ value: 0 });
    expect(
      read(
        ref,
        equip(
          [vest("LIGHT", { traits: [{ name: "resilient", value: "2" }] })],
          { inventory },
        ),
      ),
    ).toEqual({ value: 2 });
    expect(read(ref, equip([]), {})).toEqual({ situational: true });
  });

  const pickOne = choose("one", "ITEM", { owned: true });
  const tracked = (picks: readonly { owned: string }[]) =>
    equip(
      [
        origin(pickOne),
        gun({}, { traits: [{ name: "tracking", value: "1" }] }),
        item("club", { weapon: { category: "WEAPON_CATEGORY_SIMPLE" } }),
      ],
      {
        inventory: [entry("gun-1"), entry("club-1")],
        choices: [
          {
            slot: "background.gear/one",
            level: 1,
            picks: [...picks],
          },
        ],
      },
    );

  it("[BUILD-027][BUILD-036] TRACKING with a choice reads the weapon picked there, without an attack", () => {
    const ref = { kind: "REF_KIND_TRACKING", choiceId: "one" };
    expect(read(ref, tracked([{ owned: "gun-1" }]))).toEqual({ value: 1 });
    expect(read(ref, tracked([{ owned: "club-1" }]))).toEqual({ value: 0 });
    expect(read(ref, tracked([]))).toEqual({ value: 0 });
  });

  it("[BUILD-036] of several copies of the weapon picked, the best one at hand counts", () => {
    const gradedGun = gun({
      variants: [
        { grade: "ITEM_GRADE_COMMERCIAL" },
        {
          grade: "ITEM_GRADE_ADVANCED",
          traits: [{ name: "tracking", value: "2" }],
        },
      ],
    });
    const at = (
      state: "worn" | "elsewhere",
      ids: readonly string[] = ["gun-1", "gun-2"],
    ) =>
      read(
        { kind: "REF_KIND_TRACKING", choiceId: "one" },
        equip([origin(choose("one", "ITEM")), gradedGun], {
          inventory: ids.map((id) =>
            entry(id, id === "gun-1" ? worn : { state, grade: "advanced" }),
          ),
          choices: [
            { slot: "background.gear/one", level: 1, picks: ["item.gun"] },
          ],
        }),
      );
    expect(at("worn")).toEqual({ value: 2 });
    expect(at("worn", ["gun-2", "gun-1"])).toEqual({ value: 2 });
    expect(at("elsewhere")).toEqual({ value: 0 });
  });

  it("[BUILD-027][BUILD-036] TRACKING of a picked item without grades is 0", () => {
    const at = equip([origin(choose("one", "ITEM")), item("coin")], {
      inventory: [entry("coin-1")],
      choices: [
        { slot: "background.gear/one", level: 1, picks: ["item.coin"] },
      ],
    });
    expect(read({ kind: "REF_KIND_TRACKING", choiceId: "one" }, at)).toEqual({
      value: 0,
    });
  });

  it("[BUILD-027][BUILD-036] TRACKING without a choice reads the attack's weapon", () => {
    const at = tracked([]);
    const ref = { kind: "REF_KIND_TRACKING" };
    const of = (address: string) => {
      const view = at.loadout.entries.get(address)?.view;
      const attack = view === undefined ? undefined : attackViews(view)[0];
      if (attack === undefined) throw new Error("no attack");
      return read(ref, at, { loadout: at.loadout, attack });
    };
    expect(of("gun-1")).toEqual({ value: 1 });
    expect(of("club-1")).toEqual({ value: 0 });
    expect(read(ref, at)).toEqual({ situational: true });
  });

  it("[BUILD-027][BUILD-036] TRACKING in an attack reads the changed traits", () => {
    const at = tracked([]);
    const attack = {
      ...attackOf(at, "gun-1"),
      traits: attackOf(at, "gun-1").traits.map((t) =>
        Object.assign(clone(TraitSchema, t), { value: "3" }),
      ),
    };
    expect(
      read({ kind: "REF_KIND_TRACKING" }, at, { loadout: at.loadout, attack }),
    ).toEqual({ value: 3 });
  });

  it("[BUILD-027][BUILD-036] a higher grade without its trait's value leaves TRACKING and RESILIENCE situational", () => {
    const top = (grade: string) => ({
      variants: [{ grade: "ITEM_GRADE_COMMERCIAL" }, { grade }],
    });
    const at = (grade: "commercial" | "tactical") =>
      equip(
        [
          origin(choose("one", "ITEM")),
          gun(top("ITEM_GRADE_TACTICAL")),
          item("vest", {
            armor: { category: "ARMOR_CATEGORY_LIGHT" },
            ...top("ITEM_GRADE_TACTICAL"),
          }),
        ],
        {
          inventory: [
            entry("gun-1", { state: "worn", grade }),
            entry("vest-1", { state: "worn", grade }),
          ],
          choices: [
            { slot: "background.gear/one", level: 1, picks: ["item.gun"] },
          ],
        },
      );
    const all = (made: ReturnType<typeof at>) => [
      read({ kind: "REF_KIND_TRACKING" }, made, {
        attack: attackOf(made, "gun-1"),
      }),
      read({ kind: "REF_KIND_TRACKING", choiceId: "one" }, made),
      read({ kind: "REF_KIND_RESILIENCE" }, made),
    ];
    expect(all(at("commercial"))).toEqual([1, 2, 3].map(() => ({ value: 0 })));
    expect(all(at("tactical"))).toEqual(
      [1, 2, 3].map(() => ({ situational: true })),
    );
  });

  it("[BUILD-027][BUILD-036] TRACKING with a choice is situational without a loadout", () => {
    expect(
      read({ kind: "REF_KIND_TRACKING", choiceId: "one" }, tracked([]), {}),
    ).toEqual({ situational: true });
  });
});

describe("loadoutOf: what a granted weapon's choices give", () => {
  it("[BUILD-036] a picked free-hand trait leaves the hand free", () => {
    const form = {
      id: "form",
      activation: PASSIVE,
      choiceSet: {
        id: "form",
        count: { constant: 1 },
        optionList: {
          options: [
            { id: "glove", label: "Glove", trait: { name: "free-hand" } },
            { id: "blade", label: "Blade", trait: { name: "analog" } },
          ],
        },
      },
    };
    const grant = grantFixed("gift", "item.gun", {
      state: "ITEM_STATE_WIELDED",
      weaponConfig: { traitsChoice: "form" },
    });
    const at = (option: string) =>
      free([origin(form, grant), gun()], {
        choices: [
          {
            slot: "background.gear/form",
            level: 1,
            picks: [{ option }],
          },
        ],
      });
    expect([at("glove"), at("blade")]).toEqual([2, 1]);
  });

  it("[BUILD-036] only the choice the configuration names gives a trait", () => {
    const form = (id: string, trait: string) => ({
      id,
      activation: PASSIVE,
      choiceSet: {
        id,
        count: { constant: 1 },
        optionList: {
          options: [{ id: "a", label: "A", trait: { name: trait } }],
        },
      },
    });
    const at = (traitsChoice: string) =>
      free(
        [
          origin(
            form("one", "free-hand"),
            form("two", "analog"),
            grantFixed("gift", "item.gun", {
              state: "ITEM_STATE_WIELDED",
              weaponConfig: { traitsChoice },
            }),
          ),
          gun(),
        ],
        {
          choices: ["one", "two"].map((id) => ({
            slot: `background.gear/${id}`,
            level: 1,
            picks: [{ option: "a" }],
          })),
        },
      );
    expect([at("one"), at("two")]).toEqual([2, 1]);
  });

  it("[BUILD-036][BUILD-020] gear of a companion takes no hand and is in no match", () => {
    const at = equip([gun(), claw()], {
      inventory: [entry("gun-1", { state: "wielded", in: "companion:pet" })],
    });
    expect(at.loadout.freeHands).toBe(2);
    expect([...at.loadout.entries.keys()]).toEqual([]);
  });
});
