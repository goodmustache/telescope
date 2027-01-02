import type { JsonObject } from "@bufbuild/protobuf";
import {
  ItemGrade,
  Size,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import { ItemCharge } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import {
  type CharacterFile,
  type Choice,
  type InventoryEntry,
  toDocument,
  validateV3,
} from "@telescope/character";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import { type Play, play } from "../test/fixtures/activate.ts";
import {
  choose,
  feat,
  grantFixed,
  grantPicks,
  modifier,
  starterChoices,
  starterEntities,
} from "../test/fixtures/build.ts";
import {
  entity,
  fixtureBundle,
  fixtureCharacter,
  fixtureRuleset,
  progression,
} from "../test/fixtures/index.ts";
import { entry } from "../test/fixtures/loadout.ts";
import { build } from "./build.ts";
import {
  claw,
  type Gear,
  item,
  origin,
  own,
  upgrade,
  variant,
} from "./owned.testing.ts";
import type { OwnedItem } from "./owned.ts";
import type { BuildProblem, Pick } from "./types.ts";

const brief = (problems: readonly BuildProblem[]) =>
  problems.map((p) => [p.kind, p.item ?? p.entityId]);

const effectIds = (i: OwnedItem) => i.effects.map((e) => e.id);

const WEAPON: JsonObject = { category: "WEAPON_CATEGORY_SIMPLE" };
const ARMOR: JsonObject = { category: "ARMOR_CATEGORY_LIGHT" };

describe("owned items", () => {
  it("[BUILD-002][BUILD-033] the progression's fist is owned, wielded and takes its effects through the graph", () => {
    const r = own([
      progression({ unarmedAttackIds: ["item.claw"] }),
      claw({ effects: [modifier("grip", "AC", 1)] }),
    ]);
    expect(r.addresses).toEqual(["granted:item.claw"]);
    const fist = r.get("granted:item.claw");
    expect(fist).toMatchObject({
      origin: "granted",
      state: "wielded",
      viaGraph: true,
      quantity: 1,
      invested: false,
      grade: ItemGrade.COMMERCIAL,
      charge: ItemCharge.FREE,
      acquired: "bought",
      grantor: { entityId: "progression.fixture" },
      size: Size.MEDIUM,
    });
    expect(fist.in).toBeUndefined();
    expect(effectIds(fist)).toEqual(["grip"]);
    expect(r.problems).toEqual([]);
  });

  it("[BUILD-003] a progression's unarmed attack beside its own grant of the item has a via of its own", () => {
    const r = own([
      {
        ...progression({ unarmedAttackIds: ["item.claw"] }),
        effects: [
          grantFixed("a", "item.claw", { grade: "ITEM_GRADE_TACTICAL" }),
        ],
      },
      claw(),
    ]);
    expect(
      r.run.instances
        .filter((i) => i.entity.id === "item.claw")
        .map((i) => i.owner.via),
    ).toEqual([undefined, "progression.fixture/unarmed-attacks@1"]);
  });

  it("[BUILD-002] a progression's unarmed attack that is not in the ruleset is one data problem", () => {
    const r = own([progression({ unarmedAttackIds: ["item.gone"] })]);
    expect(r.items).toEqual([]);
    expect(brief(r.run.problems)).toEqual([["data", "progression.fixture"]]);
  });

  it("[BUILD-048] without a grade an item has its lowest variant, else its base grade, else commercial, else none", () => {
    const r = own(
      [
        item("listed", {
          weapon: WEAPON,
          baseGrade: "ITEM_GRADE_COMMERCIAL",
          variants: [variant("ADVANCED"), variant("TACTICAL", { level: 3 })],
        }),
        item("based", { weapon: WEAPON, baseGrade: "ITEM_GRADE_TACTICAL" }),
        item("weapon", { weapon: WEAPON }),
        item("armor", { armor: ARMOR }),
        item("shield", { shield: {} }),
        item("rope", {}),
      ],
      {
        inventory: ["listed", "based", "weapon", "armor", "shield", "rope"].map(
          (id) => ({ id, item: `item.${id}`, state: "carried" as const }),
        ),
      },
    );
    expect(r.items.map((i) => i.grade)).toEqual([
      ItemGrade.TACTICAL,
      ItemGrade.TACTICAL,
      ItemGrade.COMMERCIAL,
      ItemGrade.COMMERCIAL,
      ItemGrade.COMMERCIAL,
      undefined,
    ]);
    expect(r.get("listed").body?.level).toBe(3);
    expect(r.problems).toEqual([]);
  });

  it("[BUILD-033] one item from two grants is one copy, and the first grant's state stands", () => {
    const r = own([
      origin(
        grantFixed("a", "item.claw", { state: "ITEM_STATE_CARRIED" }),
        grantFixed("b", "item.claw"),
      ),
      claw({ effects: [modifier("grip", "AC", 1)] }),
    ]);
    expect(r.addresses).toEqual(["granted:item.claw"]);
    expect(r.get("granted:item.claw").state).toBe("carried");
    expect(
      r.run.instances.filter((i) => i.entity.id === "item.claw"),
    ).toHaveLength(1);
  });

  it("[BUILD-033] a separate grant and a grant with its own grade are copies of their own", () => {
    const r = own([
      origin(
        grantFixed("a", "item.claw"),
        grantFixed("b", "item.claw", { separate: true }),
        grantFixed("c", "item.claw", { grade: "ITEM_GRADE_TACTICAL" }),
        grantFixed("d", "item.claw"),
      ),
      claw(),
    ]);
    expect(r.addresses).toEqual([
      "granted:item.claw",
      "granted:item.claw@background.gear",
      "granted:item.claw@background.gear/c@1",
    ]);
  });

  it("[BUILD-033] a copy's address has its grant's via", () => {
    const key = "background.gear/pick@1";
    const r = own(
      [
        origin(
          choose("pick", "FEAT"),
          grantFixed("a", "item.claw"),
          grantPicks("b", "pick"),
        ),
        feat("feat.second", "GENERAL", {}, [
          grantFixed("c", "item.claw", { separate: true }),
        ]),
        claw(),
      ],
      {
        choices: [
          { slot: "background.gear/pick", level: 1, picks: ["feat.second"] },
        ],
      },
    );
    expect(r.addresses).toEqual([
      "granted:item.claw",
      `granted:item.claw@${key}`,
    ]);
  });

  it("[BUILD-033] two weapon configurations are two copies, and equal ones are one", () => {
    const option = (id: string): JsonObject => ({
      id,
      activation: "ACTIVATION_PASSIVE",
      choiceSet: {
        id,
        count: { constant: 1 },
        optionList: {
          options: [
            { id: "hot", label: "Hot" },
            { id: "cold", label: "Cold" },
          ],
        },
      },
    });
    const grants = [
      option("first"),
      option("second"),
      grantFixed("a", "item.claw", {
        weaponConfig: { damageTypeChoice: "first" },
      }),
      grantFixed("b", "item.claw", {
        weaponConfig: { damageTypeChoice: "second" },
      }),
    ];
    const picks = (second: string) => ({
      choices: [
        {
          slot: "background.gear/first",
          level: 1,
          picks: [{ option: "hot" }],
        },
        {
          slot: "background.gear/second",
          level: 1,
          picks: [{ option: second }],
        },
      ],
    });
    const entities = [origin(...grants), claw()];
    const two = own(entities, picks("cold"));
    expect(two.run.problems).toEqual([]);
    expect(two.items).toHaveLength(2);
    expect(two.items[1]?.weaponConfig?.damageTypeChoice).toBe("second");
    expect(own(entities, picks("hot")).items).toHaveLength(1);
  });

  it("[BUILD-033] an unrelated effect changes no address", () => {
    const grants = [
      grantFixed("a", "item.claw"),
      grantFixed("b", "item.claw", { separate: true }),
    ];
    const entities = [claw(), item("rope")];
    const plain = own([origin(...grants), ...entities]);
    const more = own([
      origin(
        modifier("x", "AC", 1),
        grantFixed("r", "item.rope"),
        ...grants,
        modifier("y", "AC", 1),
      ),
      ...entities,
    ]);
    expect(more.addresses.filter((a) => a.includes("claw"))).toEqual(
      plain.addresses,
    );
  });

  it("[BUILD-033] built-in parts follow their host at any depth, in their host with its size", () => {
    const r = own(
      [
        item("suit", {
          armor: ARMOR,
          builtIn: [
            {
              id: "arm",
              itemId: "item.arm",
              grade: "ITEM_GRADE_TACTICAL",
              presets: [
                {
                  choiceId: "color",
                  picks: { picks: [{ entityId: "x.red" }] },
                },
              ],
            },
          ],
        }),
        item("arm", {
          weapon: WEAPON,
          variants: [variant("COMMERCIAL"), variant("TACTICAL")],
          builtIn: [{ id: "lamp", itemId: "item.lamp" }],
        }),
        item("lamp"),
      ],
      {
        inventory: [
          { id: "suit-1", item: "item.suit", state: "worn", size: "large" },
        ],
        grantedGear: [{ of: "suit-1+arm+lamp", state: "carried", in: "none" }],
      },
    );
    expect(r.addresses).toEqual(["suit-1", "suit-1+arm", "suit-1+arm+lamp"]);
    const arm = r.get("suit-1+arm");
    expect(arm).toMatchObject({
      origin: "built-in",
      in: "suit-1",
      size: Size.LARGE,
      grade: ItemGrade.TACTICAL,
      viaGraph: false,
      quantity: 1,
    });
    expect(arm.state).toBeUndefined();
    expect(arm.presets).toHaveLength(1);
    expect(r.get("suit-1+arm+lamp")).toMatchObject({ state: "carried" });
    expect(r.get("suit-1+arm+lamp").in).toBeUndefined();
    expect(r.problems).toEqual([]);
  });

  it("[BUILD-033] parts that contain themselves end with one data problem", () => {
    const r = own(
      [
        item("egg", { builtIn: [{ id: "hen", itemId: "item.hen" }] }),
        item("hen", { builtIn: [{ id: "egg", itemId: "item.egg" }] }),
      ],
      {
        inventory: [
          { id: "egg-1", item: "item.egg", state: "carried" },
          { id: "hen-1", item: "item.hen", state: "carried" },
        ],
      },
    );
    expect(r.addresses).toEqual(["egg-1", "egg-1+hen", "hen-1", "hen-1+egg"]);
    expect(r.problems.map((p) => p.kind)).toEqual(["data"]);
  });

  it("[BUILD-033] a replaced part starts its own chain, which still ends", () => {
    const r = own(
      [
        item("egg", { builtIn: [{ id: "hen", itemId: "item.hen" }] }),
        item("hen"),
      ],
      {
        inventory: [{ id: "egg-1", item: "item.egg", state: "carried" }],
        grantedGear: [{ of: "egg-1+hen", item: "item.egg" }],
      },
    );
    expect(r.addresses).toEqual(["egg-1", "egg-1+hen", "egg-1+hen+hen"]);
    expect(r.get("egg-1+hen")).toMatchObject({ presets: [] });
    expect(r.get("egg-1+hen").original?.entity.id).toBe("item.hen");
    expect(r.problems).toEqual([]);
  });

  it("[BUILD-033] a part that is one of its own hosts can be replaced", () => {
    const r = own(
      [
        item("egg", { builtIn: [{ id: "egg", itemId: "item.egg" }] }),
        item("hen"),
      ],
      {
        inventory: [{ id: "egg-1", item: "item.egg", state: "carried" }],
        grantedGear: [{ of: "egg-1+egg", item: "item.hen" }],
      },
    );
    expect(r.addresses).toEqual(["egg-1", "egg-1+egg"]);
    expect(r.get("egg-1+egg").entity?.id).toBe("item.hen");
    expect(r.problems).toEqual([]);
  });

  it("[BUILD-033] two parts of one item with the same id are one data problem, and the first stands", () => {
    breaksRule("item_body.built_in_ids_unique");
    const r = own(
      [
        item("rack", {
          builtIn: [
            { id: "arm", itemId: "item.lamp" },
            { id: "arm", itemId: "item.rope" },
          ],
        }),
        item("lamp"),
        item("rope"),
      ],
      { inventory: [{ id: "rack-1", item: "item.rack", state: "carried" }] },
    );
    expect(r.addresses).toEqual(["rack-1", "rack-1+arm"]);
    expect(r.get("rack-1+arm").entity?.id).toBe("item.lamp");
    expect(brief(r.problems)).toEqual([["data", "item.rack"]]);
  });

  it("[BUILD-030] a built-in part that repeats an id and one that isn't an item have problems of different parts", () => {
    breaksRule("item_body.built_in_ids_unique");
    const r = own(
      [
        item("rack", {
          builtIn: [
            { id: "arm", itemId: "item.gone" },
            { id: "arm", itemId: "item.lamp" },
          ],
        }),
        item("lamp"),
      ],
      { inventory: [{ id: "rack-1", item: "item.rack", state: "carried" }] },
    );
    expect(r.problems.map((p) => [p.entityId, p.part, p.effectId])).toEqual([
      ["item.rack", "part-item", undefined],
      ["item.rack", "part-id", undefined],
    ]);
  });

  it("[BUILD-030][BUILD-033] a grantedGear entry that names an inventory entry changes nothing and is an orphaned pick", () => {
    const r = own([item("rope", { weapon: WEAPON })], {
      inventory: [{ id: "rope-1", item: "item.rope", state: "carried" }],
      grantedGear: [{ of: "rope-1", state: "held", grade: "tactical" }],
    });
    expect(r.get("rope-1")).toMatchObject({
      state: "carried",
      grade: ItemGrade.COMMERCIAL,
    });
    expect(brief(r.problems)).toEqual([["orphaned-pick", "rope-1"]]);
  });

  it("[BUILD-033] a missing item or part is one data problem and the rest still computes", () => {
    const r = own(
      [item("rope", { builtIn: [{ id: "hook", itemId: "item.gone" }] })],
      {
        inventory: [
          { id: "lost", item: "item.lost", state: "carried" },
          { id: "known-gap", item: "item.gap", state: "carried" },
          { id: "rope-1", item: "item.rope", state: "carried" },
          { id: "rope-2", item: "item.rope", state: "carried" },
        ],
        grantedGear: [{ of: "lost+part", state: "carried" }],
        gaps: ["item.gap"],
      },
    );
    expect(brief(r.problems)).toEqual([
      ["data", "lost"],
      ["data", "item.rope"],
    ]);
    expect(r.addresses).toEqual(["lost", "known-gap", "rope-1", "rope-2"]);
    expect(r.get("lost").entity).toBeUndefined();
    expect(r.get("lost").custom).toBeUndefined();
  });

  it("[BUILD-030][BUILD-033] a grantedGear entry that names nothing is one orphaned pick", () => {
    const r = own([item("rope")], {
      inventory: [{ id: "rope-1", item: "item.rope", state: "carried" }],
      grantedGear: [
        { of: "granted:item.claw", state: "carried" },
        { of: "rope-1+hook", grade: "tactical" },
      ],
    });
    expect(brief(r.problems)).toEqual([
      ["orphaned-pick", "granted:item.claw"],
      ["orphaned-pick", "rope-1+hook"],
    ]);
    expect(r.problems[0]?.severity).toBe("error");
  });

  it("[BUILD-033] a custom item is owned without an entity", () => {
    const r = own([], {
      inventory: [
        { id: "odd", custom: { name: "Oddity" }, state: "held", quantity: 3 },
      ],
    });
    expect(r.get("odd")).toMatchObject({
      custom: { name: "Oddity" },
      state: "held",
      quantity: 3,
      effects: [],
      charge: ItemCharge.UNSPECIFIED,
    });
    expect(r.problems).toEqual([]);
  });

  it("[BUILD-033] a replacement keeps the address and takes its own effects, without the grant's presets", () => {
    const entities = [
      origin(
        grantFixed("a", "item.claw", {
          presets: [
            { choiceId: "edge", picks: { picks: [{ entityId: "x.sharp" }] } },
          ],
        }),
      ),
      claw({ effects: [modifier("grip", "AC", 1)] }),
      item(
        "talon",
        { weapon: { category: "WEAPON_CATEGORY_UNARMED" } },
        { effects: [modifier("rip", "AC", 2)] },
      ),
    ];
    const plain = own(entities);
    expect(plain.get("granted:item.claw").presets).toHaveLength(1);
    expect(plain.get("granted:item.claw").original).toBeUndefined();
    const r = own(entities, {
      grantedGear: [
        { of: "granted:item.claw", item: "item.talon", acquired: "found" },
      ],
    });
    const talon = r.get("granted:item.claw");
    expect(talon.entity?.id).toBe("item.talon");
    expect(effectIds(talon)).toEqual(["rip"]);
    expect(talon).toMatchObject({
      viaGraph: false,
      presets: [],
      acquired: "found",
      state: "wielded",
    });
    expect(talon.original).toMatchObject({ grade: ItemGrade.COMMERCIAL });
    expect(talon.original?.entity.id).toBe("item.claw");
    expect(r.run.instances.map((i) => i.skipped ?? false)).toEqual([
      false,
      true,
    ]);
  });

  it("[BUILD-033] a replacement by the same item changes nothing", () => {
    const entities = [
      origin(
        grantFixed("a", "item.claw", {
          presets: [
            { choiceId: "edge", picks: { picks: [{ entityId: "x.sharp" }] } },
          ],
        }),
      ),
      claw({ effects: [modifier("grip", "AC", 1)] }),
    ];
    const same = own(entities, {
      grantedGear: [{ of: "granted:item.claw", item: "item.claw" }],
    });
    expect(same.items).toEqual(own(entities).items);
    expect(same.get("granted:item.claw").viaGraph).toBe(true);
    expect(same.get("granted:item.claw").presets).toHaveLength(1);
    expect(same.get("granted:item.claw").original).toBeUndefined();
  });

  it("[BUILD-033] a replacement that is not in the ruleset is one data problem and the item stays", () => {
    const r = own([origin(grantFixed("a", "item.claw")), claw()], {
      grantedGear: [{ of: "granted:item.claw", item: "item.gone" }],
    });
    expect(r.get("granted:item.claw").entity?.id).toBe("item.claw");
    expect(r.get("granted:item.claw").viaGraph).toBe(true);
    expect(brief(r.problems)).toEqual([["data", "granted:item.claw"]]);
  });

  it("[BUILD-002][BUILD-048] a file grade with its own effects replaces the item's, and one without keeps them", () => {
    const entities = [
      origin(grantFixed("a", "item.claw")),
      item(
        "claw",
        {
          weapon: { category: "WEAPON_CATEGORY_UNARMED" },
          variants: [
            variant("COMMERCIAL"),
            variant("TACTICAL", { effects: [modifier("keen", "AC", 2)] }),
            variant("ADVANCED", { level: 5 }),
          ],
        },
        { effects: [modifier("grip", "AC", 1)] },
      ),
    ];
    const at = (grade: string) =>
      own(entities, {
        grantedGear: [{ of: "granted:item.claw", grade }],
      }).get("granted:item.claw");
    expect(effectIds(at("tactical"))).toEqual(["keen"]);
    expect(at("tactical").viaGraph).toBe(false);
    expect(effectIds(at("advanced"))).toEqual(["grip"]);
    expect(at("advanced")).toMatchObject({
      viaGraph: true,
      grade: ItemGrade.ADVANCED,
    });
    expect(at("advanced").body?.level).toBe(5);
  });

  const graded = (effect: JsonObject): JsonObject[] => [
    origin(
      grantFixed("a", "item.blade", { grade: "ITEM_GRADE_COMMERCIAL" }),
      effect,
    ),
    item(
      "blade",
      {
        weapon: { ...WEAPON, upgradeSlots: 0 },
        slots: [{ id: "old", kind: "SLOT_KIND_STORAGE" }],
        builtIn: [{ id: "old", itemId: "item.lamp" }],
        variants: [
          variant("COMMERCIAL"),
          variant("TACTICAL", {
            level: 4,
            weapon: { ...WEAPON, upgradeSlots: 2 },
            effects: [modifier("keen", "AC", 2)],
            slots: [{ id: "new", kind: "SLOT_KIND_STORAGE" }],
            builtIn: [{ id: "new", itemId: "item.lamp" }],
            traits: [{ name: "sharp" }],
          }),
          variant("ADVANCED", { level: 9 }),
        ],
      },
      { effects: [modifier("grip", "AC", 1)], traits: [{ name: "dull" }] },
    ),
    item("lamp"),
  ];
  const bought = {
    inventory: [{ id: "blade-1", item: "item.blade", state: "held" as const }],
  };

  it("[BUILD-031] an item's change of grade for its own id reaches only the copy that carries it", () => {
    const self = item(
      "blade",
      {
        weapon: { category: "WEAPON_CATEGORY_SIMPLE" },
        variants: [
          variant("COMMERCIAL", {
            effects: [upgrade("TACTICAL", { itemIds: ["item.blade"] })],
          }),
          variant("TACTICAL"),
          variant("ADVANCED", { effects: [] }),
        ],
      },
      {},
    );
    const grades = (gifts: number, ...bought: string[]) => {
      const gift = (_: unknown, i: number) =>
        grantFixed(`gift-${i}`, "item.blade", { separate: true });
      const r = own([origin(...Array.from({ length: gifts }, gift)), self], {
        inventory: bought.map((grade, i) =>
          entry(`blade-${i}`, { state: "held", grade }),
        ),
      });
      return r.addresses.map((a) => r.get(a).grade);
    };
    const { TACTICAL, ADVANCED } = ItemGrade;
    expect(grades(0, "commercial", "advanced")).toEqual([TACTICAL, ADVANCED]);
    expect(grades(1, "advanced")).toEqual([TACTICAL, ADVANCED]);
    expect(grades(2)).toEqual([TACTICAL, TACTICAL]);
  });

  it("[BUILD-048] a feat's grade gives a bought item everything and a granted item only its statistics", () => {
    const r = own(
      graded(upgrade("TACTICAL", { itemIds: ["item.blade"] })),
      bought,
    );
    const b = r.get("blade-1");
    expect(b.grade).toBe(ItemGrade.TACTICAL);
    expect(b.body).toMatchObject({ level: 4, weapon: { upgradeSlots: 2 } });
    expect(effectIds(b)).toEqual(["keen"]);
    expect(b.body?.slots.map((s) => s.id)).toEqual(["new"]);
    expect(b.traits.map((t) => t.name)).toEqual(["sharp"]);
    const g = r.get("granted:item.blade");
    expect(g.grade).toBe(ItemGrade.TACTICAL);
    expect(g.body).toMatchObject({ level: 4, weapon: { upgradeSlots: 2 } });
    expect(effectIds(g)).toEqual(["grip"]);
    expect(g.viaGraph).toBe(true);
    expect(g.body?.slots.map((s) => s.id)).toEqual(["old"]);
    expect(g.traits.map((t) => t.name)).toEqual(["dull"]);
    expect(r.addresses).toEqual([
      "granted:item.blade",
      "granted:item.blade+old",
      "blade-1",
      "blade-1+new",
    ]);
    expect(r.problems).toEqual([]);
  });

  it("[BUILD-048] the file's grade wins over a feat's", () => {
    const r = own(graded(upgrade("TACTICAL", { itemIds: ["item.blade"] })), {
      grantedGear: [{ of: "granted:item.blade", grade: "advanced" }],
    });
    expect(r.get("granted:item.blade").grade).toBe(ItemGrade.ADVANCED);
    expect(r.get("granted:item.blade").original?.grade).toBe(
      ItemGrade.COMMERCIAL,
    );
  });

  it("[BUILD-048] a grade change that reads gear, or needs an item state, is one data problem and is skipped", () => {
    const r = own(
      graded(
        upgrade(
          "TACTICAL",
          { itemIds: ["item.blade"] },
          {
            when: {
              term: {
                kind: "TERM_KIND_GEAR",
                items: { itemIds: ["item.blade"] },
              },
            },
          },
        ),
      ),
      bought,
    );
    expect(r.get("blade-1").grade).toBe(ItemGrade.COMMERCIAL);
    expect(brief(r.problems)).toEqual([["data", "background.gear"]]);
    const whileWorn = upgrade(
      "TACTICAL",
      { itemIds: ["item.blade"] },
      { activation: "ACTIVATION_WHILE_EQUIPPED" },
    );
    const kit = own(
      [
        ...graded(upgrade("COMMERCIAL", { itemIds: ["item.lamp"] })),
        item("kit", {}, { effects: [whileWorn] }),
      ],
      {
        inventory: [
          ...bought.inventory,
          { id: "kit-1", item: "item.kit", state: "worn" },
        ],
      },
    );
    expect(kit.get("blade-1").grade).toBe(ItemGrade.COMMERCIAL);
    expect(brief(kit.problems.filter((p) => p.kind === "data"))).toEqual([
      ["data", "item.kit"],
    ]);
    // Anything but an item has no item state: BUILD-029 reports that once for the entity.
    const worn = own(graded(whileWorn), bought);
    expect(worn.get("blade-1").grade).toBe(ItemGrade.COMMERCIAL);
    expect(worn.problems).toEqual([]);
  });

  it("[BUILD-048] a grade change behind a play state does not apply and leaves a note", () => {
    const r = own(
      graded(
        upgrade(
          "TACTICAL",
          { itemIds: ["item.blade"] },
          {
            when: {
              term: {
                kind: "TERM_KIND_SELF_CONDITION",
                value: "condition.sleepy",
              },
            },
          },
        ),
      ),
      bought,
    );
    expect(r.get("blade-1").grade).toBe(ItemGrade.COMMERCIAL);
    expect(r.notes.map((n) => [n.source, n.effect.id])).toEqual([
      ["background.gear", "upgrade"],
    ]);
    expect(r.problems).toEqual([]);
  });

  it("[BUILD-048] a bought item's grade change applies by address, after the granted entities'", () => {
    const r = own(
      [
        ...graded(upgrade("TACTICAL", { itemIds: ["item.blade"] })),
        item(
          "stone",
          {},
          {
            effects: [upgrade("ADVANCED", { itemIds: ["item.blade"] })],
          },
        ),
      ],
      {
        inventory: [
          ...bought.inventory,
          { id: "stone-1", item: "item.stone", state: "carried" },
        ],
      },
    );
    expect(r.get("blade-1").grade).toBe(ItemGrade.ADVANCED);
    expect(r.get("blade-1").body?.level).toBe(9);
  });

  it("[BUILD-033] default states, and the state a place gives", () => {
    const r = own(
      [
        origin(
          grantFixed("a", "item.rope"),
          grantFixed("b", "item.coat"),
          grantFixed("c", "item.eye"),
          grantFixed("d", "item.gun", {
            place: { itemId: "item.coat", slot: "holster" },
          }),
          grantFixed("e", "item.chip", {
            place: { body: true, slot: "brain" },
            state: "ITEM_STATE_WIELDED",
          }),
        ),
        item("rope"),
        item("coat", { armor: ARMOR }),
        item("eye", { augmentation: true }),
        item("gun", { weapon: WEAPON }),
        item("chip", {}),
      ],
      {
        grantedGear: [
          { of: "granted:item.chip", in: "granted:item.coat", slot: "pocket" },
        ],
      },
    );
    expect(r.items.map((i) => [i.state, i.in, i.slot])).toEqual([
      ["carried", undefined, undefined],
      ["worn", undefined, undefined],
      ["implanted", undefined, undefined],
      [undefined, "granted:item.coat", "holster"],
      [undefined, "granted:item.coat", "pocket"],
    ]);
  });

  it("[BUILD-033] an item taken out of its place without a state is carried", () => {
    const r = own(
      [
        origin(
          grantFixed("a", "item.eye", {
            place: { body: true, slot: "eye" },
            invested: true,
            implantExempt: true,
            charge: "ITEM_CHARGE_FREE_FIRST_INSTANCE",
          }),
        ),
        item("eye", { augmentation: true }),
      ],
      { grantedGear: [{ of: "granted:item.eye", in: "none" }] },
    );
    const eye = r.get("granted:item.eye");
    expect(eye).toMatchObject({
      state: "carried",
      invested: true,
      implantExempt: true,
      charge: ItemCharge.FREE_FIRST_INSTANCE,
    });
    expect(eye.in).toBeUndefined();
    expect(eye.slot).toBeUndefined();
  });

  it("[BUILD-033] a granted augmentation or armor that the file puts in no place without a state is carried", () => {
    const r = own(
      [
        origin(grantFixed("a", "item.eye"), grantFixed("b", "item.coat")),
        item("eye", { augmentation: true }),
        item("coat", { armor: ARMOR }),
      ],
      {
        grantedGear: [
          { of: "granted:item.eye", in: "none" },
          { of: "granted:item.coat", in: "none" },
        ],
      },
    );
    expect(r.get("granted:item.eye").state).toBe("carried");
    expect(r.get("granted:item.coat").state).toBe("carried");
  });

  it("[BUILD-033] an entry on a companion is not computed, once, with all that is in it", () => {
    const r = own([item("pack"), item("rope")], {
      inventory: [
        { id: "pack-1", item: "item.pack", in: "companion:rex" },
        { id: "rope-1", item: "item.rope", in: "pack-1" },
        { id: "rope-2", item: "item.rope", in: "companion:rex" },
        { id: "rope-3", item: "item.rope", in: "none", state: "carried" },
      ],
    });
    expect(r.items.map((i) => i.notComputed)).toEqual([
      true,
      true,
      true,
      false,
    ]);
    expect(brief(r.problems)).toEqual([
      ["not-computed", "pack-1"],
      ["not-computed", "rope-2"],
    ]);
    expect(r.problems[0]?.severity).toBe("warning");
  });

  it("[BUILD-002][BUILD-033] the graph skips a granted item that is away, through what it is placed in too", () => {
    const entities = [
      origin(grantFixed("a", "item.claw")),
      claw({ effects: [modifier("grip", "AC", 1)] }),
      item("crate"),
    ];
    const skipped = (gear: Gear) =>
      own(entities, gear).get("granted:item.claw").viaGraph === false;
    const inCrate = [{ of: "granted:item.claw", in: "crate-1" }];
    const crate = (extra: object): Gear => ({
      inventory: [{ id: "crate-1", item: "item.crate", ...extra }],
      grantedGear: inCrate,
    });
    expect(skipped({})).toBe(false);
    expect(
      skipped({
        grantedGear: [{ of: "granted:item.claw", state: "elsewhere" }],
      }),
    ).toBe(true);
    expect(skipped(crate({ state: "carried" }))).toBe(false);
    expect(skipped(crate({ state: "elsewhere" }))).toBe(true);
    expect(skipped(crate({ in: "companion:rex" }))).toBe(true);
    expect(skipped(crate({ in: "granted:item.claw" }))).toBe(false);
  });

  describe("an entry that says a built-in part is elsewhere", () => {
    /** Whether the graph skips a granted claw in the part `of`, and the problems. */
    const inPart = (
      of: string,
      extra: Gear = {},
      more: readonly JsonObject[] = [],
    ) => {
      const r = own(
        [
          origin(
            grantFixed("a", "item.claw"),
            grantFixed("b", "item.belt", { grade: "ITEM_GRADE_TACTICAL" }),
          ),
          claw({ effects: [modifier("grip", "AC", 1)] }),
          item("rope"),
          item("gem"),
          item("hook", { builtIn: [{ id: "gem", itemId: "item.gem" }] }),
          item("belt", {
            variants: [
              variant("COMMERCIAL", {
                builtIn: [{ id: "hook", itemId: "item.hook" }],
              }),
              variant("TACTICAL", {
                builtIn: [{ id: "clip", itemId: "item.rope" }],
              }),
            ],
          }),
          ...more,
        ],
        {
          inventory: extra.inventory ?? [
            { id: "rope-1", item: "item.rope", state: "carried" },
            { id: "belt-1", item: "item.belt", state: "carried" },
          ],
          grantedGear: [
            { of, in: "none", state: "elsewhere" },
            { of: "granted:item.claw", in: of },
            ...(extra.grantedGear ?? []),
          ],
        },
      );
      return {
        skipped: !r.get("granted:item.claw").viaGraph,
        problems: brief(r.problems),
      };
    };

    it.each([
      ["a part the item lacks", "rope-1+hook"],
      ["a part of a part the item lacks", "belt-1+strap+gem"],
      ["a part that a real part lacks", "belt-1+hook+clip"],
      [
        "a part that only another grade of a granted item has",
        "granted:item.belt+hook",
      ],
      ["a part of an item that isn't there", "belt-2+hook"],
    ])(
      "[BUILD-002][BUILD-030] for %s has no effect but its orphaned pick",
      (_, of) => {
        expect(inPart(of)).toEqual({
          skipped: false,
          problems: [["orphaned-pick", of]],
        });
      },
    );

    it.each([
      ["a bought item", "belt-1+hook"],
      ["a part", "belt-1+hook+gem"],
      ["a granted item", "granted:item.belt+clip"],
    ])(
      "[BUILD-002] for a part of %s takes what is in it out of the graph",
      (_, of) => {
        expect(inPart(of)).toEqual({ skipped: true, problems: [] });
      },
    );

    it("[BUILD-002] follows the item and the grade the file gives the host", () => {
      const commercial: Gear = {
        grantedGear: [{ of: "granted:item.belt", grade: "commercial" }],
      };
      expect(inPart("granted:item.belt+hook", commercial).skipped).toBe(true);
      expect(inPart("granted:item.belt+clip", commercial)).toEqual({
        skipped: false,
        problems: [["orphaned-pick", "granted:item.belt+clip"]],
      });
      const replaced: Gear = {
        grantedGear: [{ of: "belt-1+hook", item: "item.belt" }],
      };
      expect(inPart("belt-1+hook+hook", replaced).skipped).toBe(true);
      expect(inPart("belt-1+hook+gem", replaced)).toEqual({
        skipped: false,
        problems: [["orphaned-pick", "belt-1+hook+gem"]],
      });
      const graded: Gear = {
        grantedGear: [
          { of: "belt-1+hook", item: "item.belt", grade: "commercial" },
        ],
      };
      expect(inPart("belt-1+hook+clip", graded)).toEqual({
        skipped: false,
        problems: [["orphaned-pick", "belt-1+hook+clip"]],
      });
    });

    it("[BUILD-002] reads the item's own parts at a grade it has no statistics for", () => {
      const pouch = item("pouch", {
        builtIn: [{ id: "hook", itemId: "item.hook" }],
        variants: [
          variant("COMMERCIAL", {
            builtIn: [{ id: "clip", itemId: "item.rope" }],
          }),
        ],
      });
      const pack = item("pack", {
        builtIn: [
          { id: "pouch", itemId: "item.pouch", grade: "ITEM_GRADE_ELITE" },
        ],
      });
      const gear: Gear = {
        inventory: [
          {
            id: "pouch-1",
            item: "item.pouch",
            state: "carried",
            grade: "elite",
          },
          { id: "pack-1", item: "item.pack", state: "carried" },
        ],
      };
      for (const of of ["pouch-1+hook", "pack-1+pouch+hook"])
        expect(inPart(of, gear, [pouch, pack])).toEqual({
          skipped: true,
          problems: [
            ["not-computed", "pouch-1"],
            ["not-computed", "pack-1+pouch"],
          ],
        });
    });

    it("[BUILD-002] for a part the ruleset lacks has no effect", () => {
      const rope = item("rope", {
        builtIn: [{ id: "gone", itemId: "item.gone" }],
      });
      expect(inPart("rope-1+gone", {}, [rope]).skipped).toBe(false);
    });

    it("[BUILD-002] reads the parts of a grade that a feat gives a bought item", () => {
      const r = inPart("belt-1+clip", {}, [
        {
          ...progression(),
          effects: [upgrade("TACTICAL", { itemIds: ["item.belt"] })],
        },
      ]);
      expect(r).toEqual({ skipped: true, problems: [] });
    });
  });

  it("[BUILD-033] a missing grade and a material are one not-computed each, with the base numbers", () => {
    const r = own([item("blade", { level: 2, weapon: WEAPON })], {
      inventory: [
        {
          id: "blade-1",
          item: "item.blade",
          state: "held",
          grade: "elite",
          material: { id: "material.shiny", grade: "low" },
        },
      ],
    });
    expect(brief(r.problems)).toEqual([
      ["not-computed", "blade-1"],
      ["not-computed", "blade-1"],
    ]);
    expect(r.get("blade-1")).toMatchObject({ grade: ItemGrade.ELITE });
    expect(r.get("blade-1").body?.level).toBe(2);
  });

  it("[BUILD-033] an item says when its numbers are the base ones, for its grade or its material", () => {
    const base = (more: Partial<InventoryEntry>) =>
      own(
        [item("blade", { weapon: WEAPON, variants: [variant("COMMERCIAL")] })],
        {
          inventory: [
            { id: "blade-1", item: "item.blade", state: "held", ...more },
          ],
        },
      ).get("blade-1").baseNumbers;
    expect(base({ grade: "elite" })).toBe(true);
    expect(base({ material: { id: "material.shiny", grade: "low" } })).toBe(
      true,
    );
    expect(base({})).toBeUndefined();
    expect(base({ grade: "commercial" })).toBeUndefined();
  });

  it("[BUILD-048] the base grade is printed, though the item's variants leave it out", () => {
    const r = own(
      [
        item("blade", {
          weapon: WEAPON,
          baseGrade: "ITEM_GRADE_TACTICAL",
          variants: [variant("ADVANCED")],
        }),
      ],
      {
        inventory: [
          {
            id: "blade-1",
            item: "item.blade",
            state: "held",
            grade: "tactical",
          },
        ],
      },
    );
    expect(r.get("blade-1").grade).toBe(ItemGrade.TACTICAL);
    expect(r.problems).toEqual([]);
  });

  it("[BUILD-033] an unknown grade or size name is a data problem, never an exception", () => {
    const r = own(
      [
        entity("ancestry.large", { ancestry: { size: "SIZE_LARGE" } }),
        item("blade", { weapon: WEAPON }),
      ],
      {
        inventory: [
          {
            id: "blade-1",
            item: "item.blade",
            state: "held",
            grade: "constructor",
            size: "unspecified",
          },
        ],
      },
    );
    expect(brief(r.problems)).toEqual([
      ["data", "blade-1"],
      ["data", "blade-1"],
    ]);
    expect(r.get("blade-1")).toMatchObject({
      grade: ItemGrade.COMMERCIAL,
      size: Size.LARGE,
    });
  });

  it("[BUILD-020][BUILD-033] a bad proficiency condition of a bought item is one data problem for all its copies", () => {
    const bad = item(
      "blade",
      { weapon: WEAPON },
      {
        effects: [
          {
            ...modifier("odd", "AC", 1),
            when: {
              term: {
                kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
                selector: {
                  target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
                  weapon: {
                    categories: ["WEAPON_CATEGORY_SIMPLE"],
                    itemIds: ["item.blade"],
                  },
                },
                rank: "PROFICIENCY_RANK_TRAINED",
              },
            },
          },
        ],
      },
    );
    const r = own([bad], {
      inventory: [
        { id: "b1", item: "item.blade", state: "held" },
        { id: "b2", item: "item.blade", state: "held" },
      ],
    });
    expect(brief(r.problems)).toEqual([["data", "item.blade"]]);
  });

  it("[BUILD-033] an item whose choices the graph skips keeps the stored picks of the same item", () => {
    const entities = [
      origin(grantFixed("a", "item.claw")),
      claw({ effects: [choose("edge", "TRAIT")] }),
      item("talon"),
      entity("trait.sharp"),
    ];
    const choices = [
      { slot: "item.claw/edge", level: 1, picks: ["trait.sharp"] },
    ];
    const away = own(entities, {
      choices,
      grantedGear: [{ of: "granted:item.claw", state: "elsewhere" }],
    });
    expect(away.get("granted:item.claw").choices).toEqual([
      { slot: "item.claw/edge", level: 0, picks: ["trait.sharp"] },
    ]);
    const replaced = own(entities, {
      choices,
      grantedGear: [{ of: "granted:item.claw", item: "item.talon" }],
    });
    expect(replaced.get("granted:item.claw").choices).toEqual([]);
  });

  describe("copies", () => {
    const pick = (slot: string, ...picks: Pick[]): Choice => ({
      slot,
      level: 1,
      picks,
    });

    it("[BUILD-033] a grant by choice gives its state, place, grade and separate copies like a fixed one", () => {
      const r = own(
        [
          origin(
            choose("pick", "ITEM"),
            grantPicks("a", "pick", {
              grade: "ITEM_GRADE_TACTICAL",
              state: "ITEM_STATE_CARRIED",
              place: { body: true, slot: "arm" },
            }),
            grantPicks("b", "pick", {
              grade: "ITEM_GRADE_TACTICAL",
              separate: true,
            }),
          ),
          claw(),
        ],
        { choices: [pick("background.gear/pick", "item.claw")] },
      );
      expect(r.items).toHaveLength(2);
      expect(r.items[0]).toMatchObject({
        address: "granted:item.claw",
        grade: ItemGrade.TACTICAL,
        state: "carried",
        in: "body",
        slot: "arm",
      });
    });

    it("[BUILD-003][BUILD-033] every copy of a granted item and every part has an address the file can hold", () => {
      const key = "background.gear/pick@1";
      const choices = [pick("background.gear/pick", "item.claw")];
      const r = own(
        [
          origin(
            choose("pick", "ITEM"),
            grantFixed("a", "item.claw"),
            grantPicks("b", "pick", { separate: true }),
            grantPicks("c", "pick", { separate: true }),
            grantFixed("d", "class.gear"),
          ),
          entity("class.gear", {
            class: {
              advancement: [
                {
                  level: 1,
                  featureIds: [
                    "class-feature.arm",
                    "class-feature.arm",
                    "class-feature.arm",
                  ],
                },
              ],
            },
          }),
          entity("class-feature.arm", {
            classFeature: {},
            effects: [grantFixed("e", "item.claw", { separate: true })],
          }),
          item("claw", { builtIn: [{ id: "lamp", itemId: "item.lamp" }] }),
          item("lamp"),
        ],
        { choices },
      );
      const copies = r.items.filter((i) => i.origin === "granted");
      expect(copies.map((i) => i.address)).toEqual([
        "granted:item.claw",
        `granted:item.claw@${key}`,
        `granted:item.claw@${key}>background.gear/c@1`,
        "granted:item.claw@class-feature.arm",
        "granted:item.claw@class.gear/advancement@1",
        "granted:item.claw@class.gear/advancement-2@1",
      ]);
      const owners = r.run.instances
        .filter((i) => i.entity.id === "item.claw")
        .map((i) => i.owner.via);
      expect(new Set(owners).size).toBe(copies.length);
      const file = fixtureCharacter(fixtureRuleset(), { choices });
      const grantedGear = r.addresses.map((of) => ({
        of,
        state: "carried" as const,
      }));
      expect(grantedGear).toHaveLength(12);
      expect(validateV3(toDocument({ ...file, grantedGear })).problems).toEqual(
        [],
      );
    });

    it.each(["damageTypeChoice", "groupChoice", "traitsChoice"])(
      "[BUILD-033] the picks of %s tell copies apart, whatever their order",
      (field) => {
        const options = (id: string): JsonObject => ({
          id,
          activation: "ACTIVATION_PASSIVE",
          choiceSet: {
            id,
            count: { constant: 2 },
            optionList: {
              options: [
                { id: "hot", label: "Hot" },
                { id: "cold", label: "Cold" },
                { id: "wet", label: "Wet" },
              ],
            },
          },
        });
        const copies = (second: string[]) =>
          own(
            [
              origin(
                options("first"),
                options("second"),
                grantFixed("a", "item.claw", {
                  weaponConfig: { [field]: "first" },
                }),
                grantFixed("b", "item.claw", {
                  weaponConfig: { [field]: "second" },
                }),
              ),
              claw(),
            ],
            {
              choices: [
                pick(
                  "background.gear/first",
                  { option: "hot" },
                  { option: "cold" },
                ),
                pick(
                  "background.gear/second",
                  ...second.map((option) => ({ option })),
                ),
              ],
            },
          ).items.length;
        expect(copies(["hot", "wet"])).toBe(2);
        expect(copies(["cold", "hot"])).toBe(1);
      },
    );

    it("[BUILD-002][BUILD-048] a grant's grade, or the default one, with its own effects takes the item out of the graph", () => {
      const blade = (...grades: string[]) =>
        item(
          "claw",
          {
            variants: [
              ...grades.map((g) => variant(g)),
              variant("TACTICAL", { effects: [modifier("keen", "AC", 2)] }),
            ],
          },
          { effects: [modifier("grip", "AC", 1)] },
        );
      const granted = own([
        origin(grantFixed("a", "item.claw", { grade: "ITEM_GRADE_TACTICAL" })),
        blade("COMMERCIAL"),
      ]).get("granted:item.claw");
      expect(granted.viaGraph).toBe(false);
      expect(effectIds(granted)).toEqual(["keen"]);
      const byDefault = own([
        origin(grantFixed("a", "item.claw")),
        blade(),
      ]).get("granted:item.claw");
      expect(byDefault.viaGraph).toBe(false);
      expect(effectIds(byDefault)).toEqual(["keen"]);
      const plain = own([
        origin(grantFixed("a", "item.claw")),
        blade("COMMERCIAL"),
      ]).get("granted:item.claw");
      expect(plain.viaGraph).toBe(true);
    });

    it("[BUILD-002] an item placed in a host that goes with its own grantor stays in the graph", () => {
      const grantedGear: CharacterFile["grantedGear"] = [
        { of: "granted:item.pod", state: "elsewhere" },
        { of: "granted:item.hut", state: "elsewhere" },
        { of: "granted:item.claw", in: "granted:item.hut" },
      ];
      for (const gear of [grantedGear, grantedGear.toReversed()]) {
        const r = own(
          [
            origin(grantFixed("a", "item.pod"), grantFixed("b", "item.claw")),
            item(
              "pod",
              {},
              {
                effects: [grantFixed("c", "item.hut")],
              },
            ),
            item("hut"),
            claw(),
          ],
          { grantedGear: gear },
        );
        expect(r.addresses).toEqual(["granted:item.pod", "granted:item.claw"]);
        expect(r.get("granted:item.pod").viaGraph).toBe(false);
        expect(r.get("granted:item.claw").viaGraph).toBe(true);
      }
    });

    it("[BUILD-002] an item placed in a host it grants itself ends skipped, whatever the order of the file", () => {
      const grantedGear: CharacterFile["grantedGear"] = [
        { of: "granted:item.pod", in: "granted:item.hut" },
        { of: "granted:item.hut", state: "elsewhere" },
      ];
      for (const gear of [grantedGear, grantedGear.toReversed()]) {
        const r = own(
          [
            origin(grantFixed("a", "item.pod"), grantFixed("b", "item.claw")),
            item("pod", {}, { effects: [grantFixed("c", "item.hut")] }),
            item("hut"),
            claw(),
          ],
          { grantedGear: gear },
        );
        expect(r.addresses).toEqual(["granted:item.pod", "granted:item.claw"]);
        expect(r.get("granted:item.pod").viaGraph).toBe(false);
        expect(r.get("granted:item.claw").viaGraph).toBe(true);
        expect(brief(r.problems)).toEqual([
          ["orphaned-pick", "granted:item.hut"],
        ]);
      }
    });

    it("[BUILD-002] every item named on the way round a loop is skipped, and no other", () => {
      // While the crate applies, the pod is in its hut; while the pod applies, the crate is in its box.
      const grantedGear: CharacterFile["grantedGear"] = [
        { of: "granted:item.pod", in: "granted:item.hut" },
        { of: "granted:item.hut", state: "elsewhere" },
        { of: "granted:item.crate", in: "granted:item.box" },
      ];
      const round = own(
        [
          origin(
            grantFixed("a", "item.pod"),
            grantFixed("b", "item.crate"),
            grantFixed("c", "item.box", { state: "ITEM_STATE_ELSEWHERE" }),
          ),
          item("pod", {}, { effects: [grantFixed("d", "item.box")] }),
          item("crate", {}, { effects: [grantFixed("e", "item.hut")] }),
          item("box"),
          item("hut"),
        ],
        { grantedGear },
      );
      expect(round.items.map((i) => [i.address, i.viaGraph])).toEqual([
        ["granted:item.pod", false],
        ["granted:item.crate", false],
        ["granted:item.box", false],
      ]);

      const before = own(
        [
          origin(
            grantFixed("a", "item.crate"),
            grantFixed("b", "item.claw"),
            grantFixed("c", "item.pod"),
          ),
          item(
            "crate",
            {},
            {
              effects: [
                grantFixed("d", "item.claw", { state: "ITEM_STATE_ELSEWHERE" }),
              ],
            },
          ),
          item("pod", {}, { effects: [grantFixed("e", "item.hut")] }),
          claw(),
          item("hut"),
        ],
        {
          grantedGear: [
            { of: "granted:item.crate", state: "elsewhere" },
            { of: "granted:item.pod", in: "granted:item.hut" },
            { of: "granted:item.hut", state: "elsewhere" },
          ],
        },
      );
      expect(before.items.map((i) => [i.address, i.viaGraph])).toEqual([
        ["granted:item.crate", false],
        ["granted:item.claw", true],
        ["granted:item.pod", false],
      ]);
    });
  });

  describe("grade changes", () => {
    const blades = { itemIds: ["item.blade"] };
    const stone = (
      name: string,
      grade: string,
      match: JsonObject = blades,
      ...more: JsonObject[]
    ) => item(name, {}, { effects: [...more, upgrade(grade, match)] });
    const carried = (id: string, name: string, extra: object = {}) => ({
      id,
      item: `item.${name}`,
      state: "carried" as const,
      ...extra,
    });
    const favorite = { weapon: [{ fromChoice: "favorite" }] };

    it("[BUILD-048] a granted item is matched with the traits it keeps, a bought one with its grade's", () => {
      const r = own(
        [
          ...graded(upgrade("TACTICAL", blades)),
          stone("stone", "ADVANCED", { traits: [{ name: "dull" }] }),
        ],
        {
          inventory: [...bought.inventory, carried("stone-1", "stone")],
        },
      );
      expect(r.get("granted:item.blade").grade).toBe(ItemGrade.ADVANCED);
      expect(r.get("blade-1").grade).toBe(ItemGrade.TACTICAL);
    });

    it("[BUILD-048] a part takes everything of a feat's grade, as a bought item does", () => {
      const entities = [
        ...graded(upgrade("TACTICAL", blades)),
        item("rack", { builtIn: [{ id: "arm", itemId: "item.blade" }] }),
        stone("stone", "ADVANCED", { traits: [{ name: "sharp" }] }),
      ];
      const inventory = [carried("rack-1", "rack")];
      const r = own(entities, { inventory });
      const arm = r.get("rack-1+arm");
      expect(arm.grade).toBe(ItemGrade.TACTICAL);
      expect(effectIds(arm)).toEqual(["keen"]);
      expect(arm.body?.slots.map((s) => s.id)).toEqual(["new"]);
      const next = own(entities, {
        inventory: [...inventory, carried("stone-1", "stone")],
      });
      expect(next.get("rack-1+arm").grade).toBe(ItemGrade.ADVANCED);
    });

    it("[BUILD-048] a change for items of at most the character's level reads that level", () => {
      const r = own(
        [
          origin(upgrade("TACTICAL", { levelAtMostCharacter: true })),
          item("low", { level: 1, weapon: WEAPON }),
          item("high", { level: 2, weapon: WEAPON }),
        ],
        { inventory: [carried("low-1", "low"), carried("high-1", "high")] },
      );
      expect(r.get("low-1").grade).toBe(ItemGrade.TACTICAL);
      expect(r.get("high-1").grade).toBe(ItemGrade.COMMERCIAL);
    });

    it("[BUILD-048] owned items' changes apply by address, not in file order", () => {
      const r = own(
        [
          ...graded(modifier("x", "AC", 1)),
          stone("low", "TACTICAL"),
          stone("high", "ADVANCED"),
        ],
        {
          inventory: [
            ...bought.inventory,
            carried("z-1", "high"),
            carried("a-1", "low"),
          ],
        },
      );
      expect(r.get("blade-1").grade).toBe(ItemGrade.ADVANCED);
    });

    describe("of an item that other changes reach too", () => {
      const racks = { itemIds: ["item.rack"] };
      const arm = (name: string) => ({
        builtIn: [{ id: "arm", itemId: `item.${name}` }],
      });

      it("[BUILD-048] its change is read when a later one gives it back", () => {
        const flips = { itemIds: ["item.flip"] };
        const r = own(
          [
            item("blade"),
            item(
              "flip",
              {
                variants: [
                  variant("COMMERCIAL"),
                  variant("TACTICAL"),
                  variant("ADVANCED", { effects: [modifier("x", "AC", 1)] }),
                ],
              },
              { effects: [upgrade("TACTICAL", blades)] },
            ),
            stone("off", "ADVANCED", flips),
            stone("on", "TACTICAL", flips),
          ],
          {
            inventory: [
              carried("a-1", "off"),
              carried("b-1", "flip"),
              carried("blade-1", "blade"),
              carried("c-1", "on"),
            ],
          },
        );
        expect(r.get("blade-1").grade).toBe(ItemGrade.TACTICAL);
      });

      it("[BUILD-048] a part that comes later has every change before it, in order", () => {
        const r = own(
          [
            item("blade", { weapon: WEAPON }),
            item("rack", { variants: [variant("TACTICAL", arm("blade"))] }),
            stone("first", "TACTICAL"),
            stone("second", "ADVANCED", { weapon: [{}] }),
            stone("third", "TACTICAL", racks),
          ],
          {
            inventory: [
              carried("a-1", "first"),
              carried("b-1", "second"),
              carried("c-1", "third"),
              carried("rack-1", "rack", { grade: "commercial" }),
            ],
          },
        );
        expect(r.get("rack-1+arm").grade).toBe(ItemGrade.ADVANCED);
      });

      it("[BUILD-048] a part that is gone before its change is read changes nothing", () => {
        const r = own(
          [
            item("blade"),
            item("rack", {
              variants: [
                variant("COMMERCIAL", arm("gem")),
                variant("TACTICAL"),
              ],
            }),
            stone("gem", "ADVANCED"),
            stone("stone", "TACTICAL", racks),
          ],
          {
            inventory: [
              carried("a-1", "stone"),
              carried("blade-1", "blade"),
              carried("rack-1", "rack"),
            ],
          },
        );
        expect(r.items.map((i) => i.address)).toEqual([
          "a-1",
          "blade-1",
          "rack-1",
        ]);
        expect(r.get("blade-1").grade).toBeUndefined();
      });

      it("[BUILD-048] a part that the same item's change takes away gives nothing", () => {
        const r = own(
          [
            item("blade"),
            item("gem", {}, { effects: [upgrade("ADVANCED", blades)] }),
            item("edge", {
              variants: [
                variant("COMMERCIAL"),
                variant("TACTICAL", {
                  builtIn: [{ id: "gem", itemId: "item.gem" }],
                }),
              ],
            }),
            item("rack", {
              variants: [
                variant("COMMERCIAL", arm("edge")),
                variant("TACTICAL", arm("blade")),
              ],
            }),
            stone(
              "stone",
              "TACTICAL",
              { itemIds: ["item.edge"] },
              { ...upgrade("TACTICAL", racks), id: "racks" },
            ),
          ],
          {
            inventory: [
              carried("a-1", "stone"),
              carried("blade-1", "blade"),
              carried("rack-1", "rack"),
            ],
          },
        );
        expect(r.items.map((i) => i.address)).toEqual([
          "a-1",
          "blade-1",
          "rack-1",
          "rack-1+arm",
        ]);
        expect(r.get("blade-1").grade).toBeUndefined();
      });
    });

    it("[BUILD-048] granted entities' changes apply in application order", () => {
      const r = own(
        [
          ...graded(upgrade("TACTICAL", blades)).slice(1),
          origin(
            choose("pick", "FEAT"),
            grantPicks("a", "pick"),
            grantFixed("b", "feat.late"),
            grantPicks("c", "pick"),
          ),
          feat("feat.twice", "GENERAL", { repeatable: true }, [
            upgrade("TACTICAL", blades),
          ]),
          feat("feat.late", "GENERAL", {}, [upgrade("ADVANCED", blades)]),
        ],
        {
          ...bought,
          choices: [
            {
              slot: "background.gear/pick",
              level: 1,
              picks: ["feat.twice"],
            },
          ],
        },
      );
      expect(r.get("blade-1").grade).toBe(ItemGrade.TACTICAL);
    });

    it("[BUILD-048] a change whose condition is false does not apply, and leaves nothing", () => {
      const r = own(
        graded(
          upgrade("TACTICAL", blades, {
            when: {
              compare: {
                lhs: { constant: 1 },
                op: "COMPARE_OP_GE",
                rhs: { constant: 2 },
              },
            },
          }),
        ),
        bought,
      );
      expect(r.get("blade-1").grade).toBe(ItemGrade.COMMERCIAL);
      expect([r.problems, r.notes]).toEqual([[], []]);
    });

    it("[BUILD-048] a toggled change does not apply and leaves a note", () => {
      const r = own(
        graded(
          upgrade("TACTICAL", blades, { activation: "ACTIVATION_TOGGLED" }),
        ),
        bought,
      );
      expect(r.get("blade-1").grade).toBe(ItemGrade.COMMERCIAL);
      expect(r.notes.map((n) => n.effect.id)).toEqual(["upgrade"]);
      expect(r.problems).toEqual([]);
    });

    it.each<[string, JsonObject]>([
      [
        "the armor worn",
        {
          term: {
            kind: "TERM_KIND_ARMOR_CATEGORY",
            value: "ARMOR_CATEGORY_LIGHT",
          },
        },
      ],
      [
        "free hands",
        {
          compare: {
            lhs: { ref: { kind: "REF_KIND_FREE_HANDS" } },
            op: "COMPARE_OP_GE",
            rhs: { constant: 1 },
          },
        },
      ],
    ])("[BUILD-048] a change that reads %s is one data problem", (_, when) => {
      const r = own(graded(upgrade("TACTICAL", blades, { when })), bought);
      expect(r.get("blade-1").grade).toBe(ItemGrade.COMMERCIAL);
      expect(brief(r.problems)).toEqual([["data", "background.gear"]]);
      expect(r.notes).toEqual([]);
    });

    it("[BUILD-048] an item that is away changes no grade", () => {
      const at = (extra: object) =>
        own([...graded(modifier("x", "AC", 1)), stone("stone", "TACTICAL")], {
          inventory: [
            ...bought.inventory,
            carried("stone-1", "stone", extra),
            carried("crate-1", "lamp", { state: "elsewhere" }),
          ],
        }).get("blade-1").grade;
      expect(at({})).toBe(ItemGrade.TACTICAL);
      expect(at({ state: "elsewhere" })).toBe(ItemGrade.COMMERCIAL);
      expect(at({ state: undefined, in: "crate-1" })).toBe(
        ItemGrade.COMMERCIAL,
      );
    });

    it("[BUILD-048] a granted item that is away changes no grade", () => {
      const at = (state: "carried" | "elsewhere") =>
        own(
          [
            origin(grantFixed("s", "item.stone")),
            ...graded(modifier("x", "AC", 1)).slice(1),
            stone("stone", "TACTICAL"),
          ],
          { ...bought, grantedGear: [{ of: "granted:item.stone", state }] },
        ).get("blade-1").grade;
      expect(at("carried")).toBe(ItemGrade.TACTICAL);
      expect(at("elsewhere")).toBe(ItemGrade.COMMERCIAL);
    });

    it("[BUILD-048] a granted item is matched with the slots it keeps, a bought one with its grade's", () => {
      const r = own(
        [
          origin(
            grantFixed("a", "item.sack"),
            upgrade("TACTICAL", { itemIds: ["item.sack"] }),
          ),
          item("sack", {
            variants: [
              variant("COMMERCIAL"),
              variant("TACTICAL", {
                slots: [{ id: "bag", kind: "SLOT_KIND_STORAGE" }],
              }),
              variant("ADVANCED"),
            ],
          }),
          stone("stone", "ADVANCED", { kinds: ["ITEM_KIND_CONTAINER"] }),
        ],
        { inventory: [carried("sack-1", "sack"), carried("stone-1", "stone")] },
      );
      expect(r.get("granted:item.sack").grade).toBe(ItemGrade.TACTICAL);
      expect(r.get("sack-1").grade).toBe(ItemGrade.ADVANCED);
    });

    it("[BUILD-048] a change reads the picks of its owner: an entity's, an item's or a preset's", () => {
      const chosen = (picked: string) =>
        own(
          graded(upgrade("TACTICAL", favorite)).map((e) =>
            e["id"] === "background.gear"
              ? origin(
                  choose("favorite", "ITEM"),
                  upgrade("TACTICAL", favorite),
                )
              : e,
          ),
          {
            ...bought,
            choices: [
              { slot: "background.gear/favorite", level: 1, picks: [picked] },
            ],
          },
        ).get("blade-1").grade;
      expect(chosen("item.blade")).toBe(ItemGrade.TACTICAL);
      expect(chosen("item.lamp")).toBe(ItemGrade.COMMERCIAL);

      const entities = [
        ...graded(modifier("x", "AC", 1)),
        stone("stone", "TACTICAL", favorite, choose("favorite", "ITEM")),
      ];
      const stored = (picked: string) =>
        own(entities, {
          inventory: [
            ...bought.inventory,
            carried("stone-1", "stone", {
              choices: [
                { slot: "item.stone/favorite", level: 0, picks: [picked] },
              ],
            }),
          ],
        }).get("blade-1").grade;
      expect(stored("item.blade")).toBe(ItemGrade.TACTICAL);
      expect(stored("item.lamp")).toBe(ItemGrade.COMMERCIAL);

      const preset = (picked: string) =>
        own(
          [
            ...entities,
            item("box", {
              builtIn: [
                {
                  id: "stone",
                  itemId: "item.stone",
                  presets: [
                    {
                      choiceId: "favorite",
                      picks: { picks: [{ entityId: picked }] },
                    },
                  ],
                },
              ],
            }),
          ],
          { inventory: [...bought.inventory, carried("box-1", "box")] },
        ).get("blade-1").grade;
      expect(preset("item.blade")).toBe(ItemGrade.TACTICAL);
      expect(preset("item.lamp")).toBe(ItemGrade.COMMERCIAL);
    });

    it("[BUILD-048] a change that names an item reaches the ones based on it", () => {
      const r = own(
        [
          ...graded(upgrade("TACTICAL", blades)),
          item("saber", { weapon: WEAPON, baseItemId: "item.blade" }),
          item("spoon", { weapon: WEAPON, baseItemId: "item.lamp" }),
        ],
        { inventory: [carried("s", "saber"), carried("t", "spoon")] },
      );
      expect(r.get("s").grade).toBe(ItemGrade.TACTICAL);
      expect(r.get("t").grade).toBe(ItemGrade.COMMERCIAL);
    });

    it("[BUILD-048] a variant's statistics replace the item's whole, and its unset ones keep them", () => {
      const stats = (credits: number): JsonObject => ({
        price: { credits },
        armor: { ...ARMOR, exclusive: credits > 1 },
        shield: { hardness: credits },
        bulk: { kind: "BULK_KIND_VALUE", value: credits },
      });
      const r = own(
        [
          item("plate", {
            level: 3,
            ...stats(1),
            variants: [
              variant("COMMERCIAL"),
              variant("TACTICAL", stats(2)),
              variant("ADVANCED", { level: 0 }),
            ],
          }),
        ],
        {
          inventory: ["commercial", "tactical", "advanced"].map((grade) =>
            carried(grade, "plate", { grade }),
          ),
        },
      );
      const of = (id: string) => {
        const body = r.get(id).body;
        return [
          body?.level,
          body?.price?.credits,
          body?.armor?.exclusive,
          body?.shield?.hardness,
          body?.bulk?.value,
        ];
      };
      expect(of("commercial")).toEqual([3, 1, false, 1, 1]);
      expect(of("tactical")).toEqual([3, 2, true, 2, 2]);
      expect(of("advanced")).toEqual([0, 1, false, 1, 1]);
    });
  });

  describe("what the file says", () => {
    it("[BUILD-033] an entry's choices, investment, material and shoddiness are the item's", () => {
      const choices = [
        { slot: "item.rope/color", level: 0, picks: ["trait.red"] },
      ];
      const material = { id: "material.shiny", grade: "low" as const };
      const r = own([origin(grantFixed("a", "item.rope")), item("rope")], {
        inventory: [
          {
            id: "rope-1",
            item: "item.rope",
            state: "carried",
            choices,
            invested: true,
            shoddy: true,
          },
        ],
        grantedGear: [
          { of: "granted:item.rope", choices, invested: true, material },
        ],
      });
      expect(r.get("rope-1")).toMatchObject({
        choices,
        invested: true,
        shoddy: true,
      });
      expect(r.get("granted:item.rope")).toMatchObject({
        choices,
        invested: true,
        shoddy: false,
      });
      expect(brief(r.problems)).toEqual([
        ["not-computed", "granted:item.rope"],
      ]);
    });

    it("[BUILD-033] an item taken out of its place takes the state the file gives", () => {
      const r = own(
        [
          origin(grantFixed("a", "item.eye", { place: { body: true } })),
          item("eye", { augmentation: true }),
        ],
        {
          grantedGear: [{ of: "granted:item.eye", in: "none", state: "held" }],
        },
      );
      expect(r.get("granted:item.eye").state).toBe("held");
      expect(r.get("granted:item.eye").in).toBeUndefined();
    });

    it("[BUILD-033] an entry without a place changes the slot or the state alone", () => {
      const at = (extra: object) =>
        own(
          [
            origin(
              grantFixed("a", "item.eye", {
                place: { body: true, slot: "eye" },
                state: "ITEM_STATE_WIELDED",
              }),
            ),
            item("eye"),
          ],
          { grantedGear: [{ of: "granted:item.eye", ...extra }] },
        ).get("granted:item.eye");
      expect(at({ slot: "brow" })).toMatchObject({
        in: "body",
        slot: "brow",
        state: "wielded",
      });
      expect(at({ state: "held" })).toMatchObject({
        in: "body",
        slot: "eye",
        state: "held",
      });
    });

    it("[BUILD-030] an entry for a granted item the ruleset is known to lack is no second problem", () => {
      const r = own([origin(grantFixed("a", "item.gap"))], {
        grantedGear: [
          { of: "granted:item.gap", state: "held" },
          { of: "granted:item.gap+part", state: "held" },
        ],
        gaps: ["item.gap"],
      });
      expect(r.problems).toEqual([]);
    });

    it("[BUILD-002][BUILD-033] elsewhere beside a place leaves the item with the character", () => {
      const r = own(
        [
          origin(grantFixed("a", "item.eye", { place: { body: true } })),
          item("eye", { augmentation: true }),
        ],
        { grantedGear: [{ of: "granted:item.eye", state: "elsewhere" }] },
      );
      expect(r.get("granted:item.eye")).toMatchObject({
        in: "body",
        state: "elsewhere",
        viaGraph: true,
      });
    });

    it("[BUILD-033] an item on a companion gives nothing more for its grade or material, nor does what is in it", () => {
      const material = { id: "material.shiny", grade: "low" as const };
      const r = own(
        [
          item("pack", { builtIn: [{ id: "lamp", itemId: "item.lamp" }] }),
          item("blade", { weapon: WEAPON }),
          item("lamp"),
        ],
        {
          inventory: [
            {
              id: "pack-1",
              item: "item.pack",
              in: "companion:rex",
              grade: "elite",
              material,
            },
            {
              id: "blade-1",
              item: "item.blade",
              in: "pack-1",
              grade: "elite",
              material,
            },
          ],
          grantedGear: [{ of: "pack-1+lamp", grade: "elite", material }],
        },
      );
      expect(brief(r.problems)).toEqual([["not-computed", "pack-1"]]);
      expect(r.items.map((i) => i.notComputed)).toEqual([true, true, true]);
    });

    it("[BUILD-033] only a skipped copy keeps stored picks: those of its own instance at level 1, after the file's own", () => {
      const key = "background.gear/pick@1";
      const entities = [
        origin(
          choose("pick", "ITEM"),
          grantFixed("a", "item.claw"),
          grantPicks("b", "pick", { separate: true }),
        ),
        claw({
          effects: [choose("edge", "TRAIT"), choose("hue", "TRAIT")],
        }),
        entity("trait.red"),
        entity("trait.sharp"),
      ];
      const choices: Choice[] = [
        { slot: "background.gear/pick", level: 1, picks: ["item.claw"] },
        { slot: "item.claw/edge", level: 1, picks: ["trait.sharp"] },
        { slot: "item.claw/hue", level: 1, picks: ["trait.sharp"] },
        { slot: "item.claw/edge", level: 2, picks: ["trait.red"] },
        { slot: "item.claw/edge", level: 1, via: key, picks: ["trait.red"] },
      ];
      const own1 = { slot: "item.claw/hue", level: 0, picks: ["trait.red"] };
      const r = own(entities, {
        choices,
        grantedGear: [
          { of: "granted:item.claw", state: "elsewhere", choices: [own1] },
        ],
      });
      expect(r.get("granted:item.claw").choices).toEqual([
        own1,
        { slot: "item.claw/edge", level: 0, picks: ["trait.sharp"] },
      ]);
      expect(r.get(`granted:item.claw@${key}`).choices).toEqual([]);
    });

    it("[BUILD-030] an entry for the item of a refused feat is one orphaned pick beside the refusal", () => {
      const r = own(
        [
          origin(choose("pick", "FEAT"), grantPicks("a", "pick")),
          feat("feat.armed", "GENERAL", { level: 2 }, [
            grantFixed("claw", "item.claw"),
          ]),
          claw(),
          item("gem"),
        ],
        {
          choices: [
            { slot: "background.gear/pick", level: 1, picks: ["feat.armed"] },
          ],
          grantedGear: [{ of: "granted:item.claw", state: "carried" }],
        },
      );
      expect(r.items).toEqual([]);
      expect(r.run.problems.map((p) => p.kind)).toEqual(["illegal-pick"]);
      expect(brief(r.problems)).toEqual([
        ["orphaned-pick", "granted:item.claw"],
      ]);
    });
  });
});

describe("build with granted items the graph skips", () => {
  /** The starter character with a class feature that has `effects`. */
  const character = (
    effects: JsonObject[],
    extra: JsonObject[],
    choices: readonly Choice[] = starterChoices(),
  ) => {
    const entities = [
      ...starterEntities().map((e) =>
        e["id"] === "class-feature.fixture-drill"
          ? entity("class-feature.fixture-drill", { classFeature: {}, effects })
          : e,
      ),
      ...extra,
    ];
    const ruleset = fixtureRuleset(fixtureBundle(entities));
    return { ruleset, file: fixtureCharacter(ruleset, { choices }) };
  };
  const played = (
    effects: JsonObject[],
    extra: JsonObject[],
    grantedGear: CharacterFile["grantedGear"],
    choices?: readonly Choice[],
  ) => {
    const { ruleset, file } = character(effects, extra, choices);
    return build({ ...file, grantedGear }, ruleset);
  };
  const gifted = (
    grantedGear: CharacterFile["grantedGear"],
    more: readonly Choice[] = [],
  ) =>
    played(
      [grantFixed("claw", "item.claw")],
      [
        claw({
          effects: [modifier("grip", "AC", 3), choose("edge", "SENSE")],
        }),
        item("talon"),
      ],
      grantedGear,
      [
        ...starterChoices(),
        { slot: "item.claw/edge", level: 1, picks: ["sense.dimsight"] },
        ...more,
      ],
    );
  const acSources = (b: ReturnType<typeof gifted>) =>
    b.sheet.stats.get("ac")?.modifiers.map((m) => m.source);

  it("[BUILD-002][BUILD-003] their effects and choices are gone and their stored picks stay silent", () => {
    const kept = gifted([]);
    expect(kept.problems).toEqual([]);
    expect(acSources(kept)).toContain("item.claw");
    expect(kept.choices.map((c) => c.slot)).toContain("item.claw/edge");
    const replaced = gifted([{ of: "granted:item.claw", item: "item.talon" }]);
    expect(replaced.problems).toEqual([]);
    expect(acSources(replaced)).not.toContain("item.claw");
    expect(replaced.choices.map((c) => c.slot)).not.toContain("item.claw/edge");
  });

  it("[BUILD-002] a fault in the data of a granted item the file replaces is not a problem", () => {
    breaksRule("string.pattern");
    const problems = (grantedGear: CharacterFile["grantedGear"]) =>
      brief(
        played(
          [grantFixed("claw", "item.claw")],
          [claw({ effects: [choose("", "SENSE")] }), item("talon")],
          grantedGear,
        ).problems,
      );
    expect(problems([])).toEqual([["data", "item.claw"]]);
    expect(problems([{ of: "granted:item.claw", item: "item.talon" }])).toEqual(
      [],
    );
  });

  it("[BUILD-003][BUILD-030] an item that stays in the graph reports a stored pick it has no choice for", () => {
    const b = gifted(
      [{ of: "granted:item.claw", state: "carried" }],
      [{ slot: "item.claw/gone", level: 1, picks: ["sense.dimsight"] }],
    );
    expect(b.problems.map((p) => [p.kind, p.key])).toEqual([
      ["orphaned-pick", "item.claw/gone@1"],
    ]);
  });

  it("[CHAR-003][BUILD-003] the choices of a second fixed grant and of a second copy of a picked item are saved and read back", () => {
    const pick = "class-feature.fixture-drill/pick@1";
    const answer = (slot: string, via?: string): Choice => ({
      slot,
      level: 1,
      ...(via === undefined ? {} : { via }),
      picks: ["sense.dimsight"],
    });
    const answers = [
      answer("feat.twin/edge"),
      answer("feat.twin/edge", "class-feature.fixture-drill/second@1"),
      answer("item.claw/edge", pick),
      answer("item.claw/edge", `${pick}>class-feature.fixture-drill/again@1`),
    ];
    const effects = [
      grantFixed("first", "feat.twin"),
      grantFixed("second", "feat.twin"),
      choose("pick", "ITEM"),
      grantPicks("once", "pick"),
      grantPicks("again", "pick", { separate: true }),
    ];
    const extra = [
      feat("feat.twin", "GENERAL", { repeatable: true }, [
        choose("edge", "SENSE"),
      ]),
      claw({ effects: [choose("edge", "SENSE")] }),
    ];
    const { ruleset, file } = character(effects, extra, [
      ...starterChoices(),
      {
        slot: "class-feature.fixture-drill/pick",
        level: 1,
        picks: ["item.claw"],
      },
      ...answers,
    ]);
    const { problems, file: saved } = validateV3(toDocument(file));
    expect(problems).toEqual([]);
    if (saved === undefined) throw new Error("no file");
    expect(toDocument(saved)).toEqual(toDocument(file));
    const b = build(saved, ruleset);
    expect(b.problems).toEqual([]);
    expect(
      b.choices
        .filter((c) => c.slot.endsWith("/edge"))
        .map((c) => [c.slot, c.via, c.picks]),
    ).toEqual(
      expect.arrayContaining(answers.map((c) => [c.slot, c.via, c.picks])),
    );

    const stray = answer("item.claw/edge", "character/nothing@1");
    const read = validateV3(
      toDocument({ ...file, choices: [...file.choices, stray] }),
    );
    expect(read.problems).toEqual([]);
    if (read.file === undefined) throw new Error("no file");
    expect(
      build(read.file, ruleset).problems.map((p) => [p.kind, p.key]),
    ).toEqual([["bad-via", "character/nothing@1>item.claw/edge@1"]]);
  });

  it("[BUILD-002] a copy that takes over the address of a skipped one stays in the graph", () => {
    const b = played(
      [grantFixed("crate", "item.crate"), grantFixed("claw", "item.claw")],
      [
        item(
          "crate",
          {},
          {
            effects: [
              grantFixed("claw", "item.claw", {
                grade: "ITEM_GRADE_TACTICAL",
              }),
            ],
          },
        ),
        item(
          "claw",
          {
            weapon: { category: "WEAPON_CATEGORY_UNARMED" },
            variants: [
              variant("COMMERCIAL"),
              variant("TACTICAL", { effects: [modifier("keen", "AC", 5)] }),
            ],
          },
          { effects: [modifier("grip", "AC", 3), choose("edge", "SENSE")] },
        ),
      ],
      [{ of: "granted:item.crate", state: "elsewhere" }],
    );
    expect(acSources(b)).toContain("item.claw");
    expect(b.choices.map((c) => c.slot)).toContain("item.claw/edge");
  });
});

describe("a change of grade by a stowed item", () => {
  const nine = { kind: "BULK_KIND_VALUE", value: 9 };
  const main = (extra: JsonObject = {}): JsonObject => ({
    id: "main",
    kind: "SLOT_KIND_STORAGE",
    ...extra,
  });
  const VOID = main({ capacityBulk: nine, ignoredBulk: nine });
  const hosts = [
    item("pack", { slots: [main()] }),
    item("void", { slots: [VOID] }),
    item("tool", { variants: [variant("COMMERCIAL"), variant("TACTICAL")] }),
  ];
  const kit = (target: string, extra: JsonObject = {}) =>
    item(
      "kit",
      {},
      {
        effects: [upgrade("TACTICAL", { itemIds: [`item.${target}`] }, extra)],
      },
    );
  /** The build, expected to be the same with the inventory reversed. */
  const both = (
    entities: readonly JsonObject[],
    inventory: readonly InventoryEntry[],
    more: Omit<Play, "inventory"> = {},
  ) => {
    const shape = (b: ReturnType<typeof build>) => ({
      problems: b.problems.map((p) => JSON.stringify(p)).toSorted(),
      items: b.items
        .map((i) => JSON.stringify([i.address, i.placed, i.grade]))
        .toSorted(),
      notes: b.sheet.notes,
    });
    const b = play(entities, { ...more, inventory });
    expect(
      shape(play(entities, { ...more, inventory: inventory.toReversed() })),
    ).toEqual(shape(b));
    const gradeOf = (address: string) =>
      b.items.find((i) => i.address === address)?.grade;
    return { ...b, gradeOf };
  };

  it("[BUILD-048][BUILD-029] counts when it is passive, and not in an extradimensional space", () => {
    const grade = (host: string) => {
      const b = both(
        [...hosts, kit("tool")],
        [
          entry(host, { state: "worn" }),
          entry("kit-1", { in: host }),
          entry("tool-1"),
        ],
      );
      expect(b.problems).toEqual([]);
      return b.gradeOf("tool-1");
    };
    expect(grade("pack-1")).toBe("tactical");
    expect(grade("void-1")).toBe("commercial");
  });

  it.each([false, true])(
    "[BUILD-048][BUILD-029] gives no note when it is toggled, granted %s",
    (granted) => {
      const notes = (host: string, at: object) => {
        const b = both(
          [...hosts, kit("tool", { activation: "ACTIVATION_TOGGLED" })],
          [
            entry(host, { state: "worn" }),
            entry("tool-1"),
            ...(granted ? [] : [entry("kit-1", at)]),
          ],
          granted
            ? {
                background: [grantFixed("give", "item.kit")],
                grantedGear: [{ of: "granted:item.kit", ...at }],
              }
            : {},
        );
        expect(b.problems).toEqual([]);
        return b.sheet.notes.length;
      };
      expect(notes("pack-1", { state: "worn" })).toBe(1);
      expect(notes("pack-1", { in: "pack-1" })).toBe(0);
      expect(notes("void-1", { in: "void-1" })).toBe(0);
    },
  );

  it("[BUILD-048] of the item it is in ends with one problem when only that gives the extradimensional space", () => {
    const bag = (slots: JsonObject[]) =>
      item("bag", {
        variants: [
          variant("COMMERCIAL", { slots }),
          variant("TACTICAL", { slots: [VOID] }),
        ],
      });
    const inventory = [
      entry("bag-1", { state: "worn" }),
      entry("kit-1", { in: "bag-1" }),
    ];
    const problems = (slots: JsonObject[]) => {
      const b = both([bag(slots), kit("bag")], inventory);
      expect(b.gradeOf("bag-1")).toBe("commercial");
      return b.problems.map((p) => [p.kind, p.item, p.message]);
    };
    expect(problems([main()])).toEqual([
      [
        "bad-placement",
        "kit-1",
        "\"kit-1\" is in a slot where its effects don't work once grades change, so the changes of grade it makes don't count.",
      ],
    ]);
    expect(problems([])).toEqual([
      ["bad-placement", "kit-1", expect.any(String)],
    ]);
  });

  it("[BUILD-048] of a bag that another item seals gives no problem", () => {
    const b = both(
      [
        ...hosts,
        item("bag", {
          variants: [
            variant("COMMERCIAL", { slots: [main()] }),
            variant("TACTICAL", { slots: [VOID] }),
          ],
        }),
        kit("tool"),
        item(
          "seal",
          {},
          { effects: [upgrade("TACTICAL", { itemIds: ["item.bag"] })] },
        ),
      ],
      [
        entry("bag-1", { state: "worn" }),
        entry("kit-1", { in: "bag-1" }),
        entry("seal-1"),
        entry("tool-1"),
      ],
    );
    expect(b.problems).toEqual([]);
    expect(b.gradeOf("bag-1")).toBe("tactical");
    expect(b.gradeOf("tool-1")).toBe("commercial");
  });

  describe("beside another that loses its place", () => {
    const changer = (
      id: string,
      target: string,
      grade: "COMMERCIAL" | "TACTICAL" = "TACTICAL",
      extra: JsonObject = {},
    ) =>
      item(
        id,
        {},
        { effects: [upgrade(grade, { itemIds: [`item.${target}`] }, extra)] },
      );
    const slot = (id: string) => ({ id, kind: "SLOT_KIND_STORAGE" });
    const bag = (tactical: JsonObject) =>
      item("bag", {
        variants: [
          variant("COMMERCIAL", { slots: [main()] }),
          variant("TACTICAL", { slots: [tactical] }),
        ],
      });
    const worn = { state: "worn" } as const;
    const inBag = { in: "bag-1", slot: "main" };
    /** `b-1` would change the bag's grade, but nothing works in `void-1`. */
    const sealed = [entry("void-1", worn), entry("b-1", { in: "void-1" })];
    const brief = (b: ReturnType<typeof both>) =>
      b.problems.map((p) => [p.kind, p.item, p.message]);
    const lost = (id: string, why: string) => [
      "bad-placement",
      id,
      `"${id}" ${why} once grades change, so the changes of grade it makes don't count.`,
    ];

    it.each([
      ["takes its slot away", slot("other")],
      ["makes its slot extradimensional", VOID],
    ])(
      "[BUILD-048] counts when only a change that doesn't count %s",
      (_, tactical) => {
        const b = both(
          [...hosts, bag(tactical), changer("a", "tool"), changer("b", "bag")],
          [
            entry("bag-1", worn),
            entry("a-1", inBag),
            entry("tool-1"),
            ...sealed,
          ],
        );
        expect(brief(b)).toEqual([]);
        expect(b.gradeOf("bag-1")).toBe("commercial");
        expect(b.gradeOf("tool-1")).toBe("tactical");
      },
    );

    it("[BUILD-048] counts when only a change of an item without a host takes its place away", () => {
      const b = both(
        [
          ...hosts,
          bag(slot("other")),
          changer("a", "tool"),
          changer("b", "bag"),
        ],
        [
          entry("bag-1", worn),
          entry("a-1", inBag),
          entry("tool-1"),
          entry("b-1", { in: "gone" }),
        ],
      );
      expect(b.problems.map((p) => [p.kind, p.item])).toEqual([
        ["bad-placement", "b-1"],
      ]);
      expect(b.gradeOf("tool-1")).toBe("tactical");
    });

    it("[BUILD-048] counts when only a change of a part that it adds itself takes its place away", () => {
      const b = both(
        [
          ...hosts,
          bag(slot("other")),
          item("host", {
            variants: [
              variant("COMMERCIAL"),
              variant("TACTICAL", { builtIn: [{ id: "p", itemId: "item.b" }] }),
            ],
          }),
          changer("a", "host"),
          changer("b", "bag"),
        ],
        [
          entry("bag-1", worn),
          entry("a-1", inBag),
          entry("void-1", worn),
          entry("host-1", { in: "void-1" }),
        ],
      );
      expect(brief(b)).toEqual([]);
      expect(b.gradeOf("host-1")).toBe("tactical");
      expect(b.gradeOf("bag-1")).toBe("commercial");
    });

    it("[BUILD-048] counts for none of the items whose place one of their own changes takes away", () => {
      const b = both(
        [
          ...hosts,
          bag(slot("other")),
          changer("a", "tool"),
          changer("b", "bag"),
        ],
        [
          entry("bag-1", worn),
          entry("a-1", inBag),
          entry("b-1", inBag),
          entry("tool-1"),
        ],
      );
      expect(brief(b)).toEqual([
        lost("a-1", "has no place"),
        lost("b-1", "has no place"),
      ]);
      expect(b.gradeOf("bag-1")).toBe("commercial");
      expect(b.gradeOf("tool-1")).toBe("commercial");
    });

    it("[BUILD-048] doesn't count again when its place needs its own change", () => {
      const b = both(
        [
          ...hosts,
          bag(slot("other")),
          changer("a", "bag"),
          changer("b", "bag", "COMMERCIAL"),
        ],
        [
          entry("bag-1", worn),
          entry("a-1", { in: "bag-1", slot: "other" }),
          ...sealed,
        ],
      );
      expect(brief(b)).toEqual([
        [
          "bad-placement",
          "a-1",
          '"a-1" can\'t be in "bag-1": it has no slot "other".',
        ],
      ]);
      expect(b.gradeOf("bag-1")).toBe("commercial");
    });

    it("[BUILD-048] doesn't count again when its place needs a change lost with it", () => {
      const b = both(
        [
          ...hosts,
          bag(slot("other")),
          item("rack", {
            variants: [
              variant("COMMERCIAL"),
              variant("TACTICAL", { slots: [slot("x")] }),
            ],
          }),
          changer("a", "rack"),
          changer("k", "tool"),
          changer("b", "bag"),
        ],
        [
          entry("bag-1", worn),
          entry("a-1", inBag),
          entry("rack-1", inBag),
          entry("k-1", { in: "rack-1", slot: "x" }),
          entry("tool-1"),
          ...sealed,
        ],
      );
      expect(brief(b)).toEqual([lost("k-1", "has no place")]);
      expect(b.gradeOf("rack-1")).toBe("tactical");
      expect(b.gradeOf("tool-1")).toBe("commercial");
    });

    it("[BUILD-048] doesn't count again when an item placed by a change lost with it takes its place away", () => {
      const b = both(
        [
          ...hosts,
          bag(slot("other")),
          { ...bag(slot("other")), id: "item.box" },
          changer("a", "tool"),
          changer("c", "box"),
          changer("b", "bag"),
        ],
        [
          entry("bag-1", worn),
          entry("box-1", worn),
          entry("a-1", { in: "box-1", slot: "main" }),
          entry("c-1", { in: "bag-1", slot: "other" }),
          entry("tool-1"),
          ...sealed,
        ],
      );
      expect(b.problems.map((p) => [p.kind, p.item])).toEqual([
        ["bad-placement", "c-1"],
        ["bad-placement", "a-1"],
      ]);
      expect(brief(b)).toContainEqual(lost("a-1", "has no place"));
      expect(b.gradeOf("box-1")).toBe("commercial");
      expect(b.gradeOf("tool-1")).toBe("commercial");
    });

    /**
     * `k0-1` is sealed, and each other `k<i>-1` is in `bag<i>-1`, whose slot the change by the one before it takes away.
     * So the changes by the odd ones count, and the even ones have no place. Each round finds the next even one.
     */
    const staircase = (steps: number) => {
      const indexes = Array.from({ length: steps }, (_, i) => i);
      const b = both(
        [
          ...hosts,
          ...[...indexes, steps].map((i) => ({
            ...bag(slot("other")),
            id: `item.bag${i}`,
          })),
          ...indexes.map((i) => changer(`k${i}`, `bag${i + 1}`)),
        ],
        [
          entry("void-1", worn),
          ...[...indexes, steps].map((i) => entry(`bag${i}-1`, worn)),
          ...indexes.map((i) =>
            entry(
              `k${i}-1`,
              i === 0 ? { in: "void-1" } : { in: `bag${i}-1`, slot: "main" },
            ),
          ),
        ],
      );
      return {
        problems: new Map(b.problems.map((p) => [p.item, p.message])),
        count: b.problems.length,
        /** The indexes of the items whose change counts. */
        counting: indexes.filter(
          (i) => b.gradeOf(`bag${i + 1}-1`) === "tactical",
        ),
      };
    };
    const noSlot = (i: number): [string, string] => [
      `k${i}-1`,
      `"k${i}-1" can't be in "bag${i}-1": it has no slot "main".`,
    ];

    it("[BUILD-048] is right for each item of a chain that takes 8 rounds", () => {
      const { problems, count, counting } = staircase(16);
      expect(counting).toEqual([1, 3, 5, 7, 9, 11, 13, 15]);
      expect(problems).toEqual(new Map([2, 4, 6, 8, 10, 12, 14].map(noSlot)));
      expect(count).toBe(7);
    });

    it("[BUILD-048] leaves out all that are lost from the 9th round on, each with its problem", () => {
      const { problems, count, counting } = staircase(20);
      expect(counting).toEqual([1, 3, 5, 7, 9, 11, 13, 15]);
      expect(problems).toEqual(
        new Map([
          ...[2, 4, 6, 8, 10, 12, 14, 16].map(noSlot),
          ...[17, 18, 19].map((i): [string, string] => [
            `k${i}-1`,
            `"k${i}-1" has no place once grades change, so the changes of grade it makes don't count.`,
          ]),
        ]),
      );
      expect(count).toBe(11);
    });

    it.each([
      ["toggled granted", { activation: "ACTIVATION_TOGGLED" }, true],
      ["toggled bought", { activation: "ACTIVATION_TOGGLED" }, false],
      [
        "situational bought",
        { when: { term: { kind: "TERM_KIND_TOGGLE_ACTIVE", value: "angry" } } },
        false,
      ],
    ])(
      "[BUILD-048] of a %s item gives no problem beside one that takes away the place of both",
      (_, extra, granted) => {
        for (const tactical of [slot("other"), VOID]) {
          const b = both(
            [
              ...hosts,
              bag(tactical),
              changer("a", "tool", "TACTICAL", extra),
              changer("b", "bag"),
            ],
            [
              entry("bag-1", worn),
              ...(granted ? [] : [entry("a-1", inBag)]),
              entry("b-1", inBag),
              entry("tool-1"),
            ],
            granted
              ? {
                  background: [grantFixed("give", "item.a")],
                  grantedGear: [{ of: "granted:item.a", ...inBag }],
                }
              : {},
          );
          expect(b.problems.map((p) => p.item)).toEqual(["b-1"]);
          expect(b.gradeOf("bag-1")).toBe("commercial");
          expect(b.gradeOf("tool-1")).toBe("commercial");
        }
      },
    );
  });
});
