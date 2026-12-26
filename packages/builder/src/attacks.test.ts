import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import type { Play } from "../test/fixtures/activate.ts";
import { modifier, PASSIVE } from "../test/fixtures/build.ts";
import { entity } from "../test/fixtures/index.ts";
import { entry } from "../test/fixtures/loadout.ts";
import {
  armed,
  blade,
  change,
  claw,
  FIRE,
  gun,
  nameOf,
} from "../test/fixtures/strikes.ts";

const wielded = { state: "wielded" } as const;
const worn = { state: "worn" } as const;
const held = { state: "held" } as const;

/** Can't be computed for one weapon die. */
const BAD = {
  compare: {
    lhs: {
      op: {
        operator: "OPERATOR_DIV_FLOOR",
        args: [
          { constant: 10 },
          {
            op: {
              operator: "OPERATOR_ADD",
              args: [
                { ref: { kind: "REF_KIND_WEAPON_DICE" } },
                { constant: -1 },
              ],
            },
          },
        ],
      },
    },
    op: "COMPARE_OP_GE",
    rhs: { constant: 1 },
  },
};
const WHY = 'cannot be computed: "the expression divides by zero".';

/** The names of every Strike. */
const names = (entities: readonly JsonObject[], how: Play): string[] =>
  armed(entities, how).sheet.strikes.map(nameOf);

const host = (name: string, body: JsonObject): JsonObject =>
  entity(`item.${name}`, { item: body });

const MOUNT = { id: "m", kind: "SLOT_KIND_WEAPON_MOUNT" };
const bodySlot = (slot: JsonObject): JsonObject => ({
  id: "gives-slot",
  activation: PASSIVE,
  grantSlot: { slot, body: true },
});

describe("what can attack", () => {
  it("[BUILD-042] a weapon attacks while it is wielded, not held, worn or carried", () => {
    const at = (state: "wielded" | "held" | "worn" | "carried") =>
      names([gun()], { inventory: [entry("gun-1", { state })] });
    expect(at("wielded")).toEqual(["gun-1 ranged"]);
    for (const state of ["held", "worn", "carried"] as const)
      expect(at(state)).toEqual([]);
    expect(names([gun()], { inventory: [entry("gun-1")] })).toEqual([]);
  });

  it("[BUILD-042] each copy of a weapon has its own Strike", () => {
    expect(
      names([gun()], {
        inventory: [entry("gun-1", wielded), entry("gun-2", wielded)],
      }),
    ).toEqual(["gun-1 ranged", "gun-2 ranged"]);
  });

  it("[BUILD-042] an unarmed attack needs no hand, only to be worn", () => {
    expect(names([claw()], { inventory: [entry("claw-1", worn)] })).toEqual([
      "claw-1 melee",
    ]);
    expect(names([claw()], { inventory: [entry("claw-1")] })).toEqual([]);
  });

  it("[BUILD-042] an implanted unarmed attack is ready", () => {
    const implant = claw(
      "jaw",
      {},
      {
        body: { augmentation: true, installsInto: ["SLOT_KIND_UPGRADE"] },
      },
    );
    expect(
      names([implant], {
        background: [bodySlot({ id: "jaw", kind: "SLOT_KIND_UPGRADE" })],
        inventory: [entry("jaw-1", { in: "body" })],
      }),
    ).toEqual(["jaw-1 melee"]);
  });

  it("[BUILD-042] a granted weapon attacks while it is out", () => {
    const grants = {
      id: "give",
      activation: PASSIVE,
      grantEntity: { entityId: "item.gun" },
    };
    const at = (state: "wielded" | "carried") =>
      names([gun()], {
        background: [grants],
        grantedGear: [{ of: "granted:item.gun", state }],
      });
    expect(at("wielded")).toEqual(["granted:item.gun ranged"]);
    expect(at("carried")).toEqual([]);
  });

  it("[BUILD-042] a weapon mounted on the body is ready, one on a companion is not", () => {
    const at = (where: string) =>
      names(
        [
          gun(
            "gun",
            {},
            { body: { installsInto: ["SLOT_KIND_WEAPON_MOUNT"] } },
          ),
        ],
        {
          background: [bodySlot(MOUNT)],
          inventory: [entry("gun-1", { in: where, state: "wielded" })],
        },
      );
    expect(at("body")).toEqual(["gun-1 ranged"]);
    expect(at("companion:pet")).toEqual([]);
  });

  it("[BUILD-042] a weapon in worn or wielded gear is ready, in gear only held or carried it isn't", () => {
    const rig = host("rig", {
      armor: { category: "ARMOR_CATEGORY_LIGHT" },
      slots: [MOUNT],
    });
    const rack = host("rack", { hands: 1, slots: [MOUNT] });
    const at = (of: string, state: "wielded" | "held" | "worn" | "carried") =>
      names([rig, rack, gun()], {
        inventory: [
          entry(`${of}-1`, { state }),
          entry("gun-1", { in: `${of}-1`, slot: "m" }),
        ],
      });
    expect(at("rig", "worn")).toEqual(["gun-1 ranged"]);
    expect(at("rack", "wielded")).toEqual(["gun-1 ranged"]);
    expect(at("rig", "held")).toEqual([]);
    expect(at("rack", "held")).toEqual([]);
    expect(at("rack", "carried")).toEqual([]);
  });

  it("[BUILD-042] a weapon in storage never attacks", () => {
    const pack = host("pack", {
      slots: [{ id: "main", kind: "SLOT_KIND_STORAGE" }],
    });
    expect(
      names([pack, gun()], {
        inventory: [
          entry("pack-1", worn),
          entry("gun-1", { in: "pack-1", slot: "main", state: "wielded" }),
        ],
      }),
    ).toEqual([]);
  });

  it("[BUILD-042] a weapon that its case deploys attacks only while it is out", () => {
    const brief = host("brief", {
      hands: 1,
      slots: [{ ...MOUNT, wieldHands: 1 }],
    });
    const at = (
      state?: "wielded" | "carried",
      of: "held" | "carried" = "held",
    ) =>
      names([brief, gun()], {
        inventory: [
          entry("brief-1", { state: of }),
          entry("gun-1", {
            in: "brief-1",
            slot: "m",
            ...(state === undefined ? {} : { state }),
          }),
        ],
      });
    expect(at("wielded")).toEqual(["gun-1 ranged"]);
    expect(at()).toEqual([]);
    expect(at("carried")).toEqual([]);
    expect(at("wielded", "carried")).toEqual([]);
  });

  it("[BUILD-042] a shield's statistics are its bash, and a weapon built into it attacks while it is wielded, not held in one hand", () => {
    const shield = blade(
      "shield",
      { category: "WEAPON_CATEGORY_MARTIAL" },
      {
        body: {
          shield: { coverAcBonus: 2 },
          builtIn: [{ id: "spike", itemId: "item.gun" }],
        },
      },
    );
    const at = (state: "wielded" | "held" | "worn") =>
      names([shield, gun()], { inventory: [entry("shield-1", { state })] });
    expect(at("wielded")).toEqual(["shield-1 melee", "shield-1+spike ranged"]);
    expect(at("held")).toEqual([]);
    expect(at("worn")).toEqual([]);
  });

  it("[BUILD-042] a shield in a mount or implanted gives no Strike, nor does a weapon built into it", () => {
    const shield = (more: JsonObject = {}) =>
      blade(
        "shield",
        { category: "WEAPON_CATEGORY_MARTIAL" },
        {
          body: {
            shield: { coverAcBonus: 2 },
            builtIn: [{ id: "spike", itemId: "item.gun" }],
            ...more,
          },
        },
      );
    const suit = host("suit", {
      armor: { category: "ARMOR_CATEGORY_LIGHT" },
      slots: [{ id: "arm", kind: "SLOT_KIND_SHIELD_MOUNT", count: 1 }],
    });
    const mounted = armed([suit, shield(), gun()], {
      inventory: [entry("suit-1", worn), entry("shield-1", { in: "suit-1" })],
    });
    expect(mounted.problems.filter((p) => p.kind !== "data")).toEqual([]);
    expect(mounted.sheet.strikes.map(nameOf)).toEqual([]);
    const implant = shield({
      augmentation: true,
      installsInto: ["SLOT_KIND_UPGRADE"],
    });
    const implanted = armed([implant, gun()], {
      background: [bodySlot({ id: "arm", kind: "SLOT_KIND_UPGRADE" })],
      inventory: [entry("shield-1", { in: "body" })],
    });
    expect(implanted.problems.filter((p) => p.kind !== "data")).toEqual([]);
    expect(implanted.sheet.strikes.map(nameOf)).toEqual([]);
  });

  it("[BUILD-042] a weapon built into an item without weapon statistics in a body slot gives no Strike", () => {
    const badge = host("badge", {
      augmentation: true,
      installsInto: ["SLOT_KIND_UPGRADE"],
      builtIn: [{ id: "spike", itemId: "item.gun" }],
    });
    const b = armed([badge, gun()], {
      background: [bodySlot({ id: "slot", kind: "SLOT_KIND_UPGRADE" })],
      inventory: [entry("badge-1", { in: "body" })],
    });
    expect(b.problems.filter((p) => p.kind !== "data")).toEqual([]);
    expect(b.sheet.strikes.map(nameOf)).toEqual([]);
  });

  it("[BUILD-042] a weapon built into a worn item without weapon statistics in a body slot or mount gives no Strike", () => {
    const badge = host("badge", {
      builtIn: [{ id: "spike", itemId: "item.gun" }],
    });
    const mount = { ...MOUNT, accepts: [{ itemIds: ["item.badge"] }] };
    const inBody = armed([badge, gun()], {
      background: [bodySlot(mount)],
      inventory: [entry("badge-1", { in: "body", slot: "m" })],
    });
    expect(inBody.problems.filter((p) => p.kind !== "data")).toEqual([]);
    expect(inBody.sheet.strikes.map(nameOf)).toEqual([]);
    const rig = host("rig", {
      armor: { category: "ARMOR_CATEGORY_LIGHT" },
      slots: [mount],
    });
    const mounted = armed([rig, badge, gun()], {
      inventory: [
        entry("rig-1", worn),
        entry("badge-1", { in: "rig-1", slot: "m" }),
      ],
    });
    expect(mounted.problems.filter((p) => p.kind !== "data")).toEqual([]);
    expect(mounted.sheet.strikes.map(nameOf)).toEqual([]);
  });

  it("[BUILD-042] a weapon built into another is ready when that one is, along a chain of hosts", () => {
    const spike = [{ id: "spike", itemId: "item.gun" }];
    const turret = gun(
      "turret",
      {},
      { body: { builtIn: [{ id: "arm", itemId: "item.arm" }] } },
    );
    const arm = gun("arm", {}, { body: { builtIn: spike } });
    const rig = host("rig", {
      armor: { category: "ARMOR_CATEGORY_LIGHT" },
      slots: [MOUNT],
    });
    const at = (state: "worn" | "held") =>
      names([rig, turret, arm, gun()], {
        inventory: [
          entry("rig-1", { state }),
          entry("turret-1", { in: "rig-1", slot: "m" }),
        ],
      });
    expect(at("worn")).toEqual([
      "turret-1 ranged",
      "turret-1+arm ranged",
      "turret-1+arm+spike ranged",
    ]);
    expect(at("held")).toEqual([]);
  });

  it("[BUILD-042] a weapon built into what cannot attack is not ready", () => {
    const badge = host("badge", {
      builtIn: [{ id: "spike", itemId: "item.gun" }],
    });
    expect(
      names([badge, gun()], { inventory: [entry("badge-1", worn)] }),
    ).toEqual([]);
  });

  it("[BUILD-042] a weapon built into worn armor is ready", () => {
    const suit = host("suit", {
      armor: { category: "ARMOR_CATEGORY_LIGHT" },
      builtIn: [{ id: "spike", itemId: "item.gun" }],
    });
    const at = (state: "worn" | "carried") =>
      names([suit, gun()], { inventory: [entry("suit-1", { state })] });
    expect(at("worn")).toEqual(["suit-1+spike ranged"]);
    expect(at("carried")).toEqual([]);
  });
});

describe("what else must hold for an attack", () => {
  const NO = { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.none" } };
  const YES = { not: NO };
  const PLAY = { term: { kind: "TERM_KIND_TOGGLE_ACTIVE", value: "angry" } };
  const AXE = {
    term: { kind: "TERM_KIND_WEAPON_GROUP", value: "weapon-group.axe" },
  };
  const at = (own?: JsonObject, added?: JsonObject) =>
    armed(
      [
        claw(
          "claw",
          {},
          own === undefined ? {} : { body: { strikeWhen: own } },
        ),
      ],
      {
        inventory: [entry("claw-1", worn)],
        background:
          added === undefined
            ? []
            : [
                change(
                  "limit",
                  { strikeWhen: added },
                  {
                    weapon: [{ includeUnarmed: true }],
                  },
                ),
              ],
      },
    ).sheet.strikes.map((s) => s.situational);

  it("[BUILD-042] the conditions of the item and of its mode must both hold", () => {
    expect(at()).toEqual([false]);
    expect(at(YES, YES)).toEqual([false]);
    expect(at(NO, YES)).toEqual([]);
    expect(at(YES, NO)).toEqual([]);
    expect(at(NO, PLAY)).toEqual([]);
    expect(at(PLAY, YES)).toEqual([true]);
    expect(at(YES, PLAY)).toEqual([true]);
  });

  it("[BUILD-042] the attack decides a condition on it", () => {
    expect(at(AXE)).toEqual([]);
    expect(at({ not: AXE })).toEqual([false]);
  });

  it("[BUILD-042] a mode whose condition depends on play is situational", () => {
    const modal = gun("gun", {
      modes: [
        {
          id: "a",
          label: "A",
          groupId: "weapon-group.beam",
          range: 60,
          when: PLAY,
          damage: { dice: 1, die: 6, damageTypeId: "damage-type.fire" },
        },
        {
          id: "b",
          label: "B",
          groupId: "weapon-group.axe",
          range: 60,
          when: AXE,
        },
        {
          id: "c",
          label: "C",
          groupId: "weapon-group.beam",
          range: 60,
          when: AXE,
        },
        {
          id: "d",
          label: "D",
          groupId: "weapon-group.beam",
          range: 60,
          when: NO,
        },
      ],
    });
    const { strikes } = armed([modal], {
      inventory: [entry("gun-1", wielded)],
    }).sheet;
    expect(strikes.map((s) => [s.modeId, s.situational])).toEqual([
      ["a", true],
      ["b", false],
    ]);
  });

  it("[BUILD-042] gear in hand matters, and nothing else about the other items", () => {
    const all = [
      entry("gun-1", wielded),
      entry("rock-1", held),
      entry("claw-1", worn),
    ];
    const run = (inventory: typeof all) =>
      armed([gun(), claw(), host("rock", {})], {
        inventory,
        background: [modifier("m", "STRIKE_ATTACK", 1)],
      }).sheet.strikes;
    expect(run(all).map(nameOf).toSorted()).toEqual([
      "claw-1 melee",
      "gun-1 ranged",
    ]);
    const byName = (s: ReturnType<typeof run>) =>
      s.toSorted((a, b) => (nameOf(a) < nameOf(b) ? -1 : 1));
    expect(byName(run(all.toReversed()))).toEqual(byName(run(all)));
  });
});

describe("conditions that can't be computed", () => {
  const TWO_DICE = { damage: { dice: 2, die: 6, damageTypeId: FIRE } };
  const NEVER = {
    compare: {
      lhs: { constant: 1 },
      op: "COMPARE_OP_GE",
      rhs: { constant: 2 },
    },
  };
  const ALWAYS = { not: NEVER };
  const at = (weapon: JsonObject, body = {}, background: JsonObject[] = []) => {
    const { sheet, problems } = armed([gun("gun", weapon, { body })], {
      background,
      inventory: [entry("gun-1", wielded)],
    });
    return {
      strikes: sheet.strikes.map((s) => [nameOf(s), s.situational]),
      problems: problems.filter((p) =>
        p.message.includes("cannot be computed"),
      ),
    };
  };
  const ofItem = {
    kind: "data",
    severity: "error",
    entityId: "item.gun",
    item: "gun-1",
    message: `The attack condition of "item.gun" ${WHY}`,
  };
  const modes = ["a", "b"].map((id) => ({ id, label: id }));

  it("[BUILD-042] the item's own makes its Strikes situational and is one problem", () => {
    expect(at({}, { strikeWhen: BAD })).toEqual({
      strikes: [["gun-1 ranged", true]],
      problems: [ofItem],
    });
    expect(at({ modes }, { strikeWhen: BAD })).toEqual({
      strikes: [
        ["gun-1 a ranged", true],
        ["gun-1 b ranged", true],
      ],
      problems: [ofItem],
    });
    expect(at(TWO_DICE, { strikeWhen: BAD })).toEqual({
      strikes: [["gun-1 ranged", false]],
      problems: [],
    });
  });

  it("[BUILD-042] a mode's own is a problem that names the mode", () => {
    const [a, b] = modes;
    expect(at({ modes: [{ ...a, when: BAD }, b!] })).toEqual({
      strikes: [
        ["gun-1 a ranged", true],
        ["gun-1 b ranged", false],
      ],
      problems: [
        {
          ...ofItem,
          mode: "a",
          message: `The condition of mode "a" of "item.gun" ${WHY}`,
        },
      ],
    });
  });

  it("[BUILD-042] a false condition removes the attack, and its other conditions are no problem", () => {
    const none = { strikes: [], problems: [] };
    expect(at({}, { strikeWhen: { all: { items: [BAD, NEVER] } } })).toEqual(
      none,
    );
    expect(
      at({}, { strikeWhen: BAD }, [change("c", { strikeWhen: NEVER })]),
    ).toEqual(none);
  });

  it("[BUILD-042] one that can't be computed is situational beside a branch that holds", () => {
    expect(at({}, { strikeWhen: { any: { items: [ALWAYS, BAD] } } })).toEqual({
      strikes: [["gun-1 ranged", true]],
      problems: [ofItem],
    });
  });

  it("[BUILD-042] a weapon that can't attack has no problem", () => {
    const { problems } = armed(
      [gun("gun", {}, { body: { strikeWhen: BAD } })],
      {
        inventory: [entry("gun-1")],
      },
    );
    expect(
      problems.filter((p) => p.message.includes("cannot be computed")),
    ).toEqual([]);
  });

  it("[BUILD-036] an effect's is one problem of the effect, however many guns it reaches", () => {
    for (const n of [1, 3]) {
      const { sheet, problems } = armed([gun()], {
        background: [change("c", { strikeWhen: BAD })],
        hands: 10,
        inventory: Array.from({ length: n }, (_, i) =>
          entry(`gun-${i + 1}`, wielded),
        ),
      });
      expect(sheet.strikes.map((s) => s.situational)).toEqual(
        Array.from({ length: n }, () => true),
      );
      expect(
        problems.filter((p) => p.message.includes("cannot be computed")),
      ).toEqual([
        {
          kind: "data",
          severity: "error",
          entityId: "background.fixture",
          effectId: "c",
          part: "strikeWhen",
          message: `The attack condition of effect "c" of "background.fixture" ${WHY}`,
        },
      ]);
    }
  });
});
