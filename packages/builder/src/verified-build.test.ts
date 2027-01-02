// What the comparison with a build without what is unverified marks (BUILD-049), on whole characters.
import type { JsonObject } from "@bufbuild/protobuf";
import { Rarity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { InventoryEntry } from "@telescope/character";
import { describe, expect, it, vi } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import {
  character,
  play,
  type Play,
  statOf,
} from "../test/fixtures/activate.ts";
import {
  own,
  strength,
  suit,
  wear,
  type Wearer,
  WORN,
} from "../test/fixtures/armor.ts";
import {
  choose,
  feat,
  grantFixed,
  grantPicks,
  modifier,
  trainSkill,
} from "../test/fixtures/build.ts";
import { bulk, carry } from "../test/fixtures/bulk.ts";
import { armorTraining, slot } from "../test/fixtures/gear.ts";
import { entity } from "../test/fixtures/index.ts";
import { entry } from "../test/fixtures/loadout.ts";
import { armed, change, gun } from "../test/fixtures/strikes.ts";
import * as assemble from "./assemble.ts";
import { build } from "./build.ts";
import * as graph from "./graph.ts";
import { item, upgrade, variant } from "./owned.testing.ts";
import * as spells from "./spellcasting.ts";
import type { Build, BuildProblem, ModifierLine, Part } from "./types.ts";
import { markDifferences } from "./verified.ts";

const UNCOMMON: JsonObject = { rarity: "RARITY_UNCOMMON" };
const PASSIVE = "ACTIVATION_PASSIVE";
const SPARE = entity("skill.spare", {
  skill: { attribute: "ATTRIBUTE_WISDOM" },
});
const wornItem = (name: string): InventoryEntry => entry(`${name}-1`, WORN);
/** `check` on the build of `inventory` in the file's order and in the reverse. */
const inBothOrders = (
  make: (inventory: readonly InventoryEntry[]) => Build,
  inventory: readonly InventoryEntry[],
  check: (b: Build) => void,
): void => {
  check(make(inventory));
  check(make(inventory.toReversed()));
};
const plays =
  (entities: readonly JsonObject[], how: Play = {}) =>
  (inventory: readonly InventoryEntry[]): Build =>
    play(entities, { ...how, inventory: [...inventory] });
const wears =
  (entities: readonly JsonObject[], how: Wearer = {}) =>
  (inventory: readonly InventoryEntry[]): Build =>
    wear(entities, { ...how, inventory: [...inventory] });
const carries =
  (entities: readonly JsonObject[], how: Play = {}) =>
  (inventory: readonly InventoryEntry[]): Build =>
    carry(entities, { ...how, inventory: [...inventory] });

/** Every place on the sheet that is marked, by its path. */
const marked = (b: Build): string[] => {
  const found: string[] = [];
  const walk = (at: string, value: unknown): void => {
    if (value instanceof Map)
      for (const [k, v] of value) walk(`${at}/${String(k)}`, v);
    else if (typeof value === "object" && value !== null)
      for (const [k, v] of Object.entries(value)) {
        if ((k === "unverified" || k === "upbUnverified") && v === true)
          found.push(at);
        walk(`${at}/${k}`, v);
      }
  };
  walk("", b.sheet);
  return found;
};
const line = (b: Build, id: string, source: string) =>
  statOf(b, id).modifiers.find((m) => m.source === source);
const RARE = { feats: ["feat.rare"] };
const rare = (...effects: JsonObject[]): JsonObject =>
  feat("feat.rare", "GENERAL", {}, effects, UNCOMMON);

describe("a rank that a verified and an unverified source give", () => {
  const trains = (name: string, effect: JsonObject, top: JsonObject = {}) =>
    item(name, {}, { effects: [effect], ...top });
  const proficiency = (b: Build, id: string): Part | undefined =>
    statOf(b, id).base.at(-1);

  it("[BUILD-026] [BUILD-049] is verified and names the verified item", () => {
    const skill = trainSkill("t", "skill.spare");
    const all = [SPARE, trains("known", skill), trains("odd", skill, UNCOMMON)];
    inBothOrders(plays(all), [wornItem("known"), wornItem("odd")], (b) => {
      expect(statOf(b, "skill.spare").unverified).toBe(false);
      expect(proficiency(b, "skill.spare")).toEqual({
        label: "trained",
        value: 3,
        source: "item.known",
      });
    });
    const alone = plays(all)([wornItem("odd")]);
    expect(statOf(alone, "skill.spare").unverified).toBe(true);
    expect(proficiency(alone, "skill.spare")).toEqual({
      label: "trained",
      value: 3,
      source: "item.odd",
      unverified: true,
    });
  });

  it("[BUILD-031] [BUILD-049] so is one with weapons and one with armor", () => {
    const blades: JsonObject = {
      id: "b",
      activation: PASSIVE,
      grantProficiency: {
        selector: {
          target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
          weapon: { categories: ["WEAPON_CATEGORY_MARTIAL"] },
        },
        rank: "PROFICIENCY_RANK_EXPERT",
      },
    };
    const plates: JsonObject = {
      ...armorTraining("HEAVY"),
      grantProficiency: {
        ...(armorTraining("HEAVY")["grantProficiency"] as JsonObject),
        rank: "PROFICIENCY_RANK_EXPERT",
      },
    };
    const both = { effects: [blades, plates] };
    const all = [
      item("known", {}, both),
      item("odd", {}, { ...both, ...UNCOMMON }),
      suit("HEAVY", { acBonus: 1 }),
      item("edge", {
        weapon: {
          category: "WEAPON_CATEGORY_MARTIAL",
          damage: { dice: 1, die: 6, damageTypeId: "damage-type.fire" },
        },
      }),
    ];
    const gear = [
      wornItem("suit"),
      entry("edge-1", { state: "wielded" }),
      wornItem("odd"),
    ];
    const ranks = (b: Build) =>
      [
        statOf(b, "ac"),
        b.sheet.strikes.find((s) => s.item === "edge-1")?.attack,
      ].map((s) => [
        s?.unverified,
        s?.base.find((p) => p.label === "expert")?.source,
      ]);
    inBothOrders(wears(all), [...gear, wornItem("known")], (b) => {
      expect(ranks(b)).toEqual([
        [false, "item.known"],
        [false, "item.known"],
      ]);
    });
    inBothOrders(wears(all), gear, (b) => {
      expect(ranks(b)).toEqual([
        [true, "item.odd"],
        [true, "item.odd"],
      ]);
    });
  });

  it("[BUILD-026] [BUILD-049] a skill that an uncommon feat and a common class train is verified", () => {
    const b = play([rare(trainSkill("t", "skill.brawn"))], RARE);
    expect(statOf(b, "skill.brawn")).toMatchObject({ unverified: false });
    expect(proficiency(b, "skill.brawn")).toMatchObject({
      source: "class.fixture",
    });
  });

  it("[BUILD-026] [BUILD-049] a skill that an uncommon ancestry and a common class train is verified", () => {
    const { file, ruleset } = character(
      [
        SPARE,
        feat("feat.donor", "GENERAL", {}, [
          trainSkill("t", "skill.brawn"),
          trainSkill("u", "skill.spare"),
        ]),
      ],
      {},
    );
    // The fixture's ancestry with the two trainings, as an uncommon one.
    const at = (id: string) => {
      const found = ruleset.entities.get(id);
      if (found === undefined) throw new Error(`no entity ${id}`);
      return found;
    };
    const ancestry = at("ancestry.fixture");
    const b = build(file, {
      ...ruleset,
      entities: new Map(ruleset.entities).set("ancestry.fixture", {
        ...ancestry,
        entity: {
          ...ancestry.entity,
          rarity: Rarity.UNCOMMON,
          effects: [
            ...ancestry.entity.effects,
            ...at("feat.donor").entity.effects,
          ],
        },
      }),
    });
    expect(proficiency(b, "skill.spare")).toMatchObject({
      source: "ancestry.fixture",
      unverified: true,
    });
    expect(statOf(b, "skill.brawn")).toMatchObject({ unverified: false });
    expect(proficiency(b, "skill.brawn")).toMatchObject({
      source: "class.fixture",
    });
  });
});

describe("a pick of an uncommon language", () => {
  const languages = [
    entity("language.trade", { language: {} }),
    entity("language.secret", { language: {}, ...UNCOMMON }),
  ];
  const tongues: JsonObject = {
    id: "l",
    activation: PASSIVE,
    grantLanguage: { choiceCount: { constant: 1 } },
  };
  const given = (b: Build) =>
    b.sheet.languages.filter((l) => l.unverified).map((l) => l.id);

  it("[BUILD-045] [BUILD-049] in the graph marks the language alone", () => {
    const b = play(languages, {
      background: [tongues],
      choices: [
        { slot: "background.fixture/l", level: 1, picks: ["language.secret"] },
      ],
    });
    expect(given(b)).toEqual(["language.secret"]);
    expect(marked(b)).toHaveLength(1);
  });

  it("[BUILD-035] [BUILD-045] [BUILD-049] in a common item marks the language alone", () => {
    const all = [...languages, item("charm", {}, { effects: [tongues] })];
    inBothOrders(
      plays([...all, item("other")]),
      [
        entry("charm-1", {
          ...WORN,
          choices: [
            { slot: "item.charm/l", level: 0, picks: ["language.secret"] },
          ],
        }),
        wornItem("other"),
      ],
      (b) => {
        expect(given(b)).toEqual(["language.secret"]);
        expect(marked(b)).toHaveLength(1);
        expect(b.items.some((i) => i.unverified)).toBe(false);
      },
    );
  });
});

describe("numbers that an unverified source reaches", () => {
  it("[BUILD-026] [BUILD-049] one whose condition only an uncommon item meets is unverified", () => {
    const holds: JsonObject = {
      term: { kind: "TERM_KIND_GEAR", items: { itemIds: ["item.odd"] } },
    };
    const all = [
      item(
        "charm",
        {},
        { effects: [modifier("m", "PERCEPTION", 1, { when: holds })] },
      ),
      item("odd", {}, UNCOMMON),
    ];
    inBothOrders(plays(all), [wornItem("charm"), wornItem("odd")], (b) => {
      expect(statOf(b, "perception").unverified).toBe(true);
      expect(line(b, "perception", "item.charm")).toMatchObject({
        value: 1,
        unverified: true,
      });
    });
  });

  it("[BUILD-034] [BUILD-044] [BUILD-049] a slot swapped for an equal one leaves the Bulk verified", () => {
    const main = slot("main", "STORAGE", {
      capacityBulk: bulk(4),
      ignoredBulk: bulk(2),
    });
    const all = [
      item("pack", { slots: [main] }),
      item(
        "odd",
        {},
        {
          ...UNCOMMON,
          effects: [
            {
              id: "swap",
              activation: PASSIVE,
              grantSlot: {
                slot: main,
                items: { itemIds: ["item.pack"] },
              },
            },
          ],
        },
      ),
      item("brick", { bulk: bulk(3) }),
    ];
    inBothOrders(
      carries(all),
      [
        wornItem("pack"),
        wornItem("odd"),
        entry("brick-1", { in: "pack-1", slot: "main" }),
      ],
      (b) => {
        expect(b.problems).toEqual([]);
        expect(b.sheet.bulk).toMatchObject({ carried: 1, unverified: false });
        const pack = b.sheet.bulk.lines.find((l) =>
          l.ignored.some((i) => i.value !== 0),
        );
        expect(pack).toMatchObject({ unverified: false });
      },
    );
  });

  it("[BUILD-041] [BUILD-049] two changes of a Strength threshold that end at one number leave it verified", () => {
    const eases = { bonus: 1 };
    const all = [
      suit("LIGHT", { acBonus: 1, strengthRequirement: 2, checkPenalty: 1 }),
      item("known", {}, { effects: [strength("s", eases)] }),
      item("odd", {}, { ...UNCOMMON, effects: [strength("s", eases)] }),
    ];
    const gear = ["suit", "known", "odd"].map(wornItem);
    inBothOrders(wears(all, { attributes: { strength: 1 } }), gear, (b) => {
      expect(statOf(b, "skill.athletics").unverified).toBe(false);
      expect(own(b, "skill.athletics")).toEqual(
        own(
          wears(all, { attributes: { strength: 1 } })(gear.slice(0, 2)),
          "skill.athletics",
        ),
      );
    });
  });

  it("[BUILD-044] [BUILD-049] tenths that round to one Bulk leave what is carried verified", () => {
    const all = [
      item("brick", { bulk: bulk(1) }),
      item("odd", { bulk: bulk("L") }, UNCOMMON),
    ];
    inBothOrders(carries(all), [wornItem("brick"), wornItem("odd")], (b) => {
      expect(b.sheet.bulk).toMatchObject({ carried: 1, unverified: false });
      expect(
        b.sheet.bulk.lines.filter((l) => l.unverified).map((l) => l.item),
      ).toEqual(["odd-1"]);
    });
  });

  it("[BUILD-024] [BUILD-036] [BUILD-049] a line of an unverified source is marked though the total is equal", () => {
    const status = (value: number): JsonObject => ({
      id: "m",
      activation: PASSIVE,
      modifier: {
        selector: { target: "SELECTOR_TARGET_PERCEPTION" },
        bonusType: "BONUS_TYPE_STATUS",
        value: { constant: value },
      },
    });
    const all = [
      item("known", {}, { effects: [status(1)] }),
      item("also", {}, { effects: [status(1)], ...UNCOMMON }),
    ];
    inBothOrders(plays(all), [wornItem("known"), wornItem("also")], (b) => {
      expect(statOf(b, "perception").unverified).toBe(false);
      expect(line(b, "perception", "item.known")).toEqual({
        value: 1,
        bonusType: "status",
        source: "item.known",
        effectId: "m",
        status: "applied",
      } satisfies ModifierLine);
      expect(line(b, "perception", "item.also")).toMatchObject({
        status: "suppressed",
        unverified: true,
      });
    });
  });

  it("[BUILD-024] [BUILD-036] [BUILD-049] what counts only without the unverified source is an unverified line of 0", () => {
    const lacks: JsonObject = {
      not: {
        term: { kind: "TERM_KIND_GEAR", items: { itemIds: ["item.odd"] } },
      },
    };
    const all = [
      item(
        "charm",
        {},
        { effects: [modifier("m", "PERCEPTION", 1, { when: lacks })] },
      ),
      item(
        "odd",
        {},
        { ...UNCOMMON, effects: [modifier("m", "PERCEPTION", 1)] },
      ),
    ];
    inBothOrders(plays(all), [wornItem("charm"), wornItem("odd")], (b) => {
      expect(statOf(b, "perception").unverified).toBe(false);
      expect(line(b, "perception", "item.odd")?.unverified).toBe(true);
      expect(line(b, "perception", "item.charm")).toMatchObject({
        value: 0,
        unverified: true,
      });
    });
  });
});

describe("items that the second build lacks", () => {
  const flags = (b: Build) =>
    b.items
      .map((i) => [i.address, i.unverified] as const)
      .toSorted(([a], [z]) => (a < z ? -1 : 1));

  it("[BUILD-033] [BUILD-049] only the unverified copy of an item is marked", () => {
    const all = [item("charm", {}, UNCOMMON)];
    const b = play(all, {
      background: [grantFixed("give", "item.charm")],
      inventory: [wornItem("charm")],
    });
    expect(flags(b)).toEqual([
      ["charm-1", true],
      ["granted:item.charm", false],
    ]);
  });

  it("[BUILD-033] [BUILD-049] a part of a grade that only something unverified gives is marked, with its own parts", () => {
    const holder = (itemId: string): JsonObject => ({
      builtIn: [{ id: "p", itemId }],
    });
    const all = [
      item("kit", {
        variants: [
          variant("COMMERCIAL"),
          variant("TACTICAL", holder("item.part")),
        ],
      }),
      item("part", holder("item.chip")),
      item("chip"),
      rare(upgrade("TACTICAL", { itemIds: ["item.kit"] })),
    ];
    const b = play(all, { ...RARE, inventory: [wornItem("kit")] });
    const [kit, ...parts] = flags(b);
    expect(kit).toEqual(["kit-1", false]);
    expect(parts.map(([, u]) => u)).toEqual([true, true]);
  });

  it("[BUILD-033] a part is marked with its host, though the second build has the same item at its address", () => {
    const holder = (itemId: string): JsonObject => ({
      builtIn: [{ id: "p", itemId }],
    });
    const all = [
      item("kit", {
        variants: [
          variant("COMMERCIAL", holder("item.other")),
          variant("TACTICAL", holder("item.part")),
        ],
      }),
      item("part", holder("item.chip")),
      item("other", holder("item.chip")),
      item("chip"),
      rare(upgrade("TACTICAL", { itemIds: ["item.kit"] })),
    ];
    const b = play(all, { ...RARE, inventory: [wornItem("kit")] });
    expect(flags(b)).toEqual([
      ["kit-1", false],
      ["kit-1+p", true],
      ["kit-1+p+p", true],
    ]);
  });
});

describe("a line of a breakdown", () => {
  const holds: JsonObject = {
    term: { kind: "TERM_KIND_GEAR", items: { itemIds: ["item.odd"] } },
  };
  const lacks: JsonObject = { not: holds };
  const status = (id: string, value: number, extra: JsonObject = {}) => {
    const { modifier: m, ...rest } = modifier(id, "PERCEPTION", value, extra);
    return {
      ...rest,
      modifier: { ...(m as JsonObject), bonusType: "BONUS_TYPE_STATUS" },
    };
  };

  it("[BUILD-020] [BUILD-049] that counts only in the first build is unverified", () => {
    const all = [
      item("low", {}, { effects: [status("low", 1)] }),
      item("high", {}, { effects: [status("high", 2, { when: lacks })] }),
      item("odd", {}, UNCOMMON),
    ];
    const worn = ["low", "high", "odd"].map(wornItem);
    inBothOrders(plays(all), worn, (b) => {
      expect(statOf(b, "perception").unverified).toBe(true);
      expect(line(b, "perception", "item.low")).toMatchObject({
        status: "applied",
        value: 1,
        unverified: true,
      });
    });
    const sure = plays(all)(worn.slice(0, 2));
    expect(line(sure, "perception", "item.low")?.status).toBe("suppressed");
  });

  it("[BUILD-026] [BUILD-049] a base part that only the first build has is unverified", () => {
    const all = [
      SPARE,
      item(
        "coach",
        {},
        { effects: [{ ...trainSkill("t", "skill.spare"), when: lacks }] },
      ),
      item("odd", {}, UNCOMMON),
    ];
    const rankOf = (b: Build) => statOf(b, "skill.spare").base.at(-1);
    const coach = wornItem("coach");
    expect(rankOf(plays(all)([coach]))?.label).toBe("trained");
    inBothOrders(plays(all), [coach, wornItem("odd")], (b) => {
      expect(rankOf(b)).toMatchObject({ value: 0, unverified: true });
    });
  });

  it("[BUILD-026] [BUILD-049] of two alike from one entity, only that of the unverified copy is unverified", () => {
    const twin = feat("feat.twin", "GENERAL", { repeatable: true }, [
      modifier("m", "PERCEPTION", 1),
      trainSkill("t", "skill.spare"),
    ]);
    const all = [SPARE, twin, rare(grantFixed("g", "feat.twin"))];
    const ways = [grantPicks("picked", "c"), grantFixed("known", "feat.twin")];
    for (const grants of [ways, ways.toReversed()]) {
      const b = play(all, {
        background: [choose("c", "FEAT"), ...grants],
        choices: [
          { slot: "background.fixture/c", level: 1, picks: ["feat.rare"] },
        ],
      });
      const lines = statOf(b, "perception").modifiers.filter(
        (m) => m.source === "feat.twin",
      );
      expect(lines).toHaveLength(2);
      expect(lines.filter((m) => m.unverified === true)).toHaveLength(1);
      expect(statOf(b, "skill.spare").unverified).toBe(false);
      expect(statOf(b, "skill.spare").base.at(-1)).toEqual({
        label: "trained",
        value: 3,
        source: "feat.twin",
      });
    }
  });
});

describe("a line of what is spent", () => {
  it("[BUILD-039] [BUILD-049] is unverified when it costs something else in the second build", () => {
    const lucky = feat("feat.lucky", "GENERAL", { repeatable: true }, [
      {
        id: "gift",
        activation: PASSIVE,
        grantEntity: {
          entityId: "item.chip",
          separate: true,
          charge: "ITEM_CHARGE_FREE_FIRST_INSTANCE",
        },
      },
    ]);
    const chip = item("chip", {
      variants: [
        variant("COMMERCIAL", { price: { credits: 20 }, level: 1 }),
        variant("TACTICAL", { price: { credits: 50 }, level: 1 }),
      ],
    });
    const crate = item("crate", { price: { credits: 5 } });
    const known = feat("feat.known", "GENERAL", {}, [
      grantFixed("w", "feat.lucky"),
    ]);
    const at = (how: Play) =>
      play([lucky, chip, crate, known, rare(grantFixed("w", "feat.lucky"))], {
        ...how,
        background: [
          choose("c", "FEAT"),
          grantPicks("picked", "c"),
          grantFixed("g", "feat.known"),
        ],
        choices: [
          { slot: "background.fixture/c", level: 1, picks: ["feat.rare"] },
        ],
        inventory: [entry("crate-1")],
      });
    const b = at({});
    const { spent, unverified, lines } = b.sheet.wealth;
    expect({ spent, unverified }).toEqual({ spent: 25, unverified: true });
    const paid = b.items.find(
      (i) => i.address !== "crate-1" && !i.unverified,
    )?.address;
    expect(lines).toHaveLength(2);
    expect(lines).toEqual(
      expect.arrayContaining([
        { item: "crate-1", credits: 5, unverified: false },
        { item: paid, credits: 20, unverified: true },
      ]),
    );
    // The better grade costs 30 credits in both builds, and only one of them charges for the gift itself too.
    if (paid === undefined) throw new Error("No chip.");
    const better = at({ grantedGear: [{ of: paid, grade: "tactical" }] });
    expect(better.sheet.wealth.lines).toContainEqual({
      item: paid,
      credits: 50,
      unverified: true,
    });
  });
});

describe("what counts only in the second build", () => {
  const lacks: JsonObject = {
    not: { term: { kind: "TERM_KIND_GEAR", items: { itemIds: ["item.odd"] } } },
  };
  const odd = item("odd", {}, UNCOMMON);
  const giving = (name: string, effect: JsonObject, top: JsonObject = {}) =>
    item(name, {}, { effects: [effect], ...top });
  const hands = (value: JsonObject): JsonObject => ({
    id: "h",
    activation: PASSIVE,
    grantHands: value,
  });

  it("[BUILD-026] [BUILD-049] is a base part of 0 beside the higher rank that counts instead", () => {
    const { grantProficiency, ...rest } = trainSkill("t", "skill.spare");
    const expert: JsonObject = {
      ...rest,
      grantProficiency: {
        ...(grantProficiency as JsonObject),
        rank: "PROFICIENCY_RANK_EXPERT",
      },
    };
    const all = [
      SPARE,
      giving("coach", trainSkill("t", "skill.spare")),
      giving("master", expert, UNCOMMON),
    ];
    inBothOrders(plays(all), ["coach", "master"].map(wornItem), (b) => {
      const { base, total } = statOf(b, "skill.spare");
      expect(base.filter((p) => p.source !== undefined)).toEqual([
        { label: "expert", value: 5, source: "item.master", unverified: true },
        { label: "trained", value: 0, source: "item.coach", unverified: true },
      ]);
      expect(base.reduce((sum, p) => sum + p.value, 0)).toBe(total);
    });
  });

  it("[BUILD-026] [BUILD-049] is a base part of 0 beside an equal one of another source", () => {
    const speed = (extra: JsonObject = {}): JsonObject => ({
      id: "s",
      activation: PASSIVE,
      setSpeed: { movementId: "movement.land", value: { constant: 35 } },
      ...extra,
    });
    const when = {
      term: { kind: "TERM_KIND_GEAR", items: { itemIds: ["item.odd"] } },
    };
    const all = [giving("a", speed({ when })), giving("b", speed()), odd];
    const b = plays(all)(["a", "b", "odd"].map(wornItem));
    const land = b.sheet.speeds.get("movement.land");
    expect(land).toMatchObject({ total: 35, unverified: false });
    expect(
      land?.base.map((p) => [p.source, p.value, p.unverified === true]),
    ).toEqual([
      ["item.a", 35, true],
      ["item.b", 0, true],
    ]);
  });

  it("[BUILD-040] [BUILD-049] is a part of 0 hands", () => {
    const all = [
      giving("adds", hands({ add: 2 })),
      giving("sets", hands({ set: 4 }), UNCOMMON),
    ];
    const { total, parts } = plays(all)(["adds", "sets"].map(wornItem)).sheet
      .hands;
    expect(total).toBe(4);
    expect(parts.reduce((sum, p) => sum + p.value, 0)).toBe(4);
    expect(parts.find((p) => p.source === "item.adds")).toMatchObject({
      value: 0,
      unverified: true,
    });
  });

  it("[BUILD-039] [BUILD-049] is a part of 0 credits of the budget", () => {
    const gift = modifier("m", "STARTING_WEALTH", 50, { when: lacks });
    const all = [giving("aid", gift), odd];
    inBothOrders(plays(all), ["aid", "odd"].map(wornItem), (b) => {
      expect(
        b.sheet.wealth.budgetParts.filter((p) => p.source === "item.aid"),
      ).toMatchObject([{ value: 0, unverified: true }]);
      expect(b.sheet.wealth.unverified).toBe(true);
    });
  });

  const angry: JsonObject = {
    term: { kind: "TERM_KIND_TOGGLE_ACTIVE", value: "angry" },
  };
  it.each<[string, JsonObject, JsonObject, boolean]>([
    ["dice", { dice: 1, die: 4 }, lacks, false],
    ["a flat number", { value: { constant: 2 } }, lacks, false],
    [
      "dice that only play decides",
      { dice: 1, die: 4 },
      { all: { items: [lacks, angry] } },
      true,
    ],
  ])(
    "[BUILD-042] [BUILD-049] is extra damage of 0: %s",
    (_, extra, when, situational) => {
      const dealt = (area: JsonObject): Build =>
        armed(
          [
            gun("gun", area),
            giving(
              "aid",
              change("c", { extraDamage: [extra] }, { weapon: [{}] }, { when }),
            ),
            odd,
          ],
          {
            inventory: [
              entry("gun-1", { state: "wielded" }),
              wornItem("aid"),
              wornItem("odd"),
            ],
          },
        );
      const zero = {
        unverified: false,
        damage: {
          bonus: { unverified: false },
          extra: [
            {
              dice: 0,
              value: 0,
              source: "item.aid",
              situational,
              unverified: true,
            },
          ],
        },
      };
      expect(dealt({}).sheet.strikes).toMatchObject([zero]);
      const cone = dealt({ area: { shape: "AREA_SHAPE_CONE" } });
      expect(cone.sheet.areaAttacks).toMatchObject([zero]);
    },
  );

  it("[BUILD-049] and is worth nothing there has no line", () => {
    const none = change(
      "c",
      { extraDamage: [{ value: { constant: 0 } }] },
      { weapon: [{}] },
      { when: lacks },
    );
    const all = [
      gun(),
      item(
        "aid",
        {},
        {
          effects: [
            none,
            modifier("m", "STARTING_WEALTH", 0, { when: lacks }),
            { ...hands({ add: 0 }), when: lacks },
          ],
        },
      ),
      odd,
    ];
    const b = armed(all, {
      inventory: [
        entry("gun-1", { state: "wielded" }),
        wornItem("aid"),
        wornItem("odd"),
      ],
    });
    expect(b.sheet.strikes).toHaveLength(1);
    expect(marked(b)).toEqual([]);
  });

  it("[BUILD-021] [BUILD-049] adds a part of 0 for another label, and none for another value", () => {
    const { sheet } = plays([])([]);
    const withPart = (label: string, value: number) => ({
      ...sheet,
      stats: new Map([
        [
          "ac",
          { ...statOf({ sheet } as Build, "ac"), base: [{ label, value }] },
        ],
      ]),
    });
    const base = (label: string) =>
      markDifferences(withPart("x", 3), withPart(label, 2)).stats.get("ac")
        ?.base;
    const x = { label: "x", value: 3, unverified: true };
    expect(base("x")).toEqual([x]);
    expect(base("y")).toEqual([x, { label: "y", value: 0, unverified: true }]);
  });
});

describe("what only play decides in one of the builds", () => {
  const odd: JsonObject = {
    term: { kind: "TERM_KIND_GEAR", items: { itemIds: ["item.odd"] } },
  };
  const angry: JsonObject = {
    term: { kind: "TERM_KIND_TOGGLE_ACTIVE", value: "angry" },
  };
  const met: JsonObject = { any: { items: [odd, angry] } };
  const unmet: JsonObject = { any: { items: [{ not: odd }, angry] } };
  const kit = (weapon: JsonObject, ...effects: JsonObject[]) =>
    armed(
      [
        gun("gun", weapon),
        item("aid", {}, { effects }),
        item("odd", {}, UNCOMMON),
      ],
      {
        inventory: [
          entry("gun-1", { state: "wielded" }),
          wornItem("aid"),
          wornItem("odd"),
        ],
      },
    );

  it.each([
    ["met", met, false],
    ["kept from being met", unmet, true],
  ] as const)(
    "[BUILD-042] [BUILD-049] a Strike, an area attack, extra damage or a line whose condition is %s by something unverified is unverified",
    (_, when, situational) => {
      const [strike] = kit({}, change("c", { strikeWhen: when })).sheet.strikes;
      expect(strike).toMatchObject({ situational, unverified: true });
      expect(strike?.attack.unverified).toBe(false);

      const [cone] = kit(
        { area: { shape: "AREA_SHAPE_CONE" } },
        change("c", { strikeWhen: when }),
      ).sheet.areaAttacks;
      expect(cone).toMatchObject({
        unverified: true,
        dc: { unverified: false },
      });

      const dice = { extraDamage: [{ dice: 1, die: 4 }] };
      const more = kit({}, change("c", dice, { weapon: [{}] }, { when }));
      expect(more.sheet.strikes).toMatchObject([
        {
          unverified: false,
          damage: { extra: [{ situational, unverified: true }] },
        },
      ]);

      const seen = kit({}, modifier("p", "PERCEPTION", 1, { when }));
      expect(line(seen, "perception", "item.aid")).toMatchObject({
        status: situational ? "situational" : "applied",
        value: 1,
        unverified: true,
      });
    },
  );

  it.each([
    ["met", met],
    ["kept from being met", unmet],
  ] as const)(
    "[BUILD-049] a line worth 0 whose condition is %s by something unverified stays verified",
    (_, when) => {
      const b = kit({}, modifier("p", "PERCEPTION", 0, { when }));
      expect(line(b, "perception", "item.aid")).toMatchObject({ value: 0 });
      expect(marked(b)).toEqual([]);
    },
  );

  it("[BUILD-042] [BUILD-049] in both leaves them verified", () => {
    const all = kit(
      { area: { shape: "AREA_SHAPE_CONE" } },
      change("c", { strikeWhen: angry }),
      change(
        "d",
        { extraDamage: [{ dice: 1, die: 4 }] },
        { weapon: [{}] },
        { when: angry },
      ),
      modifier("p", "PERCEPTION", 1, { when: angry }),
    );
    expect(all.sheet.areaAttacks).toHaveLength(1);
    expect(marked(all)).toEqual([]);
  });
});

describe("the second build", () => {
  it("[BUILD-045] [BUILD-049] a class alone that is uncommon marks the numbers it gives", () => {
    const { file, ruleset } = character([], {});
    const klass = ruleset.entities.get("class.fixture");
    if (klass === undefined) throw new Error("no class");
    const b = build(file, {
      ...ruleset,
      entities: new Map(ruleset.entities).set("class.fixture", {
        ...klass,
        entity: { ...klass.entity, rarity: Rarity.UNCOMMON },
      }),
    });
    expect(statOf(b, "hp.max").total).toBe(statOf(play([]), "hp.max").total);
    expect(statOf(b, "hp.max").unverified).toBe(true);
  });

  it("[BUILD-035] [BUILD-045] [BUILD-049] is there for an uncommon pick of a common item alone, unless its effect allows it", () => {
    const tongue = entity("language.secret", { language: {}, ...UNCOMMON });
    for (const [allowsUncommon, builds, unverified] of [
      [false, 2, true],
      [true, 1, false],
    ] as const) {
      const charm = item(
        "charm",
        {},
        {
          effects: [
            {
              id: "l",
              activation: PASSIVE,
              grantLanguage: { choiceCount: { constant: 1 }, allowsUncommon },
            },
          ],
        },
      );
      const sheets = vi.spyOn(assemble, "sheetOf");
      const b = play([tongue, charm], {
        inventory: [
          entry("charm-1", {
            ...WORN,
            choices: [
              { slot: "item.charm/l", level: 0, picks: ["language.secret"] },
            ],
          }),
        ],
      });
      expect(sheets.mock.calls).toHaveLength(builds);
      vi.restoreAllMocks();
      expect(
        b.sheet.languages
          .filter((l) => l.id === "language.secret")
          .map((l) => l.unverified),
      ).toEqual([unverified]);
    }
  });

  it("[BUILD-030] [BUILD-049] lists each problem of spellcasting once, and marks one that only unverified content has", () => {
    const problem = (entityId: string): BuildProblem => ({
      kind: "data",
      severity: "error",
      entityId,
      message: `A made-up problem of ${entityId}.`,
    });
    // The first build's, then the second's.
    const resolved = vi
      .spyOn(spells, "resolveSpellcasting")
      .mockReturnValueOnce({
        entries: [],
        problems: [problem("item.known"), problem("item.odd")],
      })
      .mockReturnValueOnce({
        entries: [],
        problems: [problem("item.known"), problem("item.gone")],
      });
    const b = play([item("odd", {}, UNCOMMON)], {
      inventory: [wornItem("odd")],
    });
    expect(resolved.mock.calls).toHaveLength(2);
    vi.restoreAllMocks();
    expect(b.problems).toEqual([
      problem("item.known"),
      { ...problem("item.odd"), unverified: true },
    ]);
  });

  it("[BUILD-045] [BUILD-049] has no ancestry or class when every root is uncommon, and the sheet keeps its numbers", () => {
    const { file, ruleset } = character([], {});
    const roots = new Set(file.choices.flatMap((c) => c.picks));
    const common = build(file, ruleset);
    const { ruleset: odd } = character([], {});
    const b = build(file, {
      ...odd,
      entities: new Map(
        [...odd.entities].map(([id, e]) => [
          id,
          roots.has(id)
            ? { ...e, entity: { ...e.entity, rarity: Rarity.UNCOMMON } }
            : e,
        ]),
      ),
    });
    const totals = ({ sheet }: Build) =>
      [...sheet.stats, ...sheet.speeds].map(([id, s]) => [id, s.total]);
    expect(totals(b)).toEqual(totals(common));
    expect(statOf(b, "hp.max").unverified).toBe(true);
    expect(statOf(common, "hp.max").unverified).toBe(false);
    expect(b.sheet.attributes).toEqual(common.sheet.attributes);
  });

  it("[BUILD-045] [BUILD-049] is there only when something would be left out", () => {
    const sheets = vi.spyOn(assemble, "sheetOf");
    const walks = vi.spyOn(graph, "runGraph");
    const count = (make: () => Build): readonly [number, number] => {
      sheets.mockClear();
      walks.mockClear();
      make();
      return [sheets.mock.calls.length, walks.mock.calls.length];
    };
    const all = [item("known"), item("odd", {}, UNCOMMON)];
    const plain = count(() => play(all, { inventory: [wornItem("known")] }));
    expect(plain[0]).toBe(1);
    // Nothing of the graph is unverified, so no second walk.
    const bought = count(() => play(all, { inventory: [wornItem("odd")] }));
    expect(bought).toEqual([2, plain[1]]);
    vi.restoreAllMocks();
  });

  it("[BUILD-045] [BUILD-049] doesn't judge the picks again, so a feat that only an uncommon one qualifies for stays verified", () => {
    const needs = feat(
      "feat.ready",
      "GENERAL",
      {
        prerequisites: {
          term: {
            kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
            selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.spare" },
            rank: "PROFICIENCY_RANK_TRAINED",
          },
        },
      },
      [modifier("m", "PERCEPTION", 1)],
    );
    const b = play([SPARE, rare(trainSkill("t", "skill.spare")), needs], {
      background: [choose("c", "FEAT"), grantPicks("g", "c")],
      choices: [
        { slot: "background.fixture/c", level: 1, picks: ["feat.rare"] },
      ],
      feats: ["feat.ready"],
    });
    expect(statOf(b, "skill.spare").unverified).toBe(true);
    expect(line(b, "perception", "feat.ready")).toMatchObject({ value: 1 });
    expect(line(b, "perception", "feat.ready")?.unverified).toBeFalsy();
    expect(statOf(b, "perception").unverified).toBe(false);
    expect(b.problems).toEqual([]);
  });

  it("[BUILD-045] [BUILD-049] leaves the attribute modifiers alone after a prerequisite that is only text", () => {
    const texts = feat(
      "feat.rare",
      "GENERAL",
      {
        prerequisitesText: {
          origin: "TEXT_ORIGIN_ORIGINAL",
          markdown: "a kind heart",
        },
      },
      [modifier("m", "PERCEPTION", 1)],
    );
    const b = play([texts], RARE);
    expect(statOf(b, "perception").unverified).toBe(true);
    const marks = marked(b);
    expect(marks.filter((at) => at.startsWith("/attributes"))).toEqual([]);
    expect(b.sheet.attributes).toEqual(play([]).sheet.attributes);
  });
});

describe("problems of the items and the sheet", () => {
  const give = (add: number): JsonObject => ({
    id: "h",
    activation: PASSIVE,
    grantHands: { add },
  });
  const gun = item("gun", {
    hands: 1,
    weapon: { category: "WEAPON_CATEGORY_SIMPLE" },
  });
  const odd = item(
    "odd",
    { hands: 1, weapon: { category: "WEAPON_CATEGORY_SIMPLE" } },
    UNCOMMON,
  );
  const wielded = (id: string): InventoryEntry =>
    entry(id, { state: "wielded" });
  const found = (b: Build, kind: string) =>
    b.problems.filter((p) => p.kind === kind);

  it("[BUILD-030] [BUILD-049] one that only the first build has is unverified", () => {
    const guns = ["gun-1", "gun-2"].map(wielded);
    inBothOrders(plays([gun, odd]), [...guns, wielded("odd-1")], (b) => {
      expect(found(b, "too-many-hands")).toEqual([
        expect.objectContaining({ unverified: true }),
      ]);
    });
  });

  it("[BUILD-030] [BUILD-049] one that both have is verified, whatever its numbers", () => {
    const guns = ["gun-1", "gun-2", "gun-3"].map(wielded);
    inBothOrders(plays([gun, odd]), [...guns, wielded("odd-1")], (b) => {
      const [problem, ...rest] = found(b, "too-many-hands");
      expect(problem?.message).toContain("4");
      expect(problem).not.toHaveProperty("unverified");
      expect(rest).toEqual([]);
    });
  });

  it("[BUILD-030] [BUILD-049] one that only the second has isn't listed", () => {
    const arms = item("arms", {}, { effects: [give(1)], ...UNCOMMON });
    const guns = ["gun-1", "gun-2"].map(wielded);
    const less = item("less", {}, { effects: [give(-1)] });
    const all = plays([gun, arms, less]);
    expect(
      found(all([...guns, wornItem("less")]), "too-many-hands"),
    ).toHaveLength(1);
    inBothOrders(all, [...guns, wornItem("less"), wornItem("arms")], (b) => {
      expect(b.sheet.hands).toMatchObject({ total: 2, unverified: true });
      expect(found(b, "too-many-hands")).toEqual([]);
    });
  });

  it("[BUILD-030] [BUILD-049] of two effects of one entity that can't be computed, only the one that something unverified makes apply is unverified", () => {
    // One divided by the number of hands less `n`.
    const over = (id: string, n: number): JsonObject => {
      const { modifier: m, ...rest } = modifier(id, "PERCEPTION", 1);
      const hands = {
        op: {
          operator: "OPERATOR_ADD",
          args: [{ ref: { kind: "REF_KIND_HANDS" } }, { constant: -n }],
        },
      };
      return {
        ...rest,
        modifier: {
          ...(m as JsonObject),
          value: {
            op: {
              operator: "OPERATOR_DIV_FLOOR",
              args: [{ constant: 1 }, hands],
            },
          },
        },
      };
    };
    const arms = item("arms", {}, { effects: [give(1)], ...UNCOMMON });
    const bad = (n: number, m: number) =>
      item("bad", {}, { effects: [over("a", n), over("b", m)] });
    const problems = (hurt: JsonObject) => {
      const b = plays([hurt, arms])([wornItem("bad"), wornItem("arms")]);
      return b.problems.map((p) => [p.effectId, p.unverified]);
    };
    expect(problems(bad(3, 9))).toEqual([["a", true]]);
    expect(problems(bad(9, 2))).toEqual([]);
    // Each effect has its own problem.
    const zero = over("a", 3);
    const always = {
      ...over("b", 3),
      modifier: {
        ...(over("b", 3)["modifier"] as JsonObject),
        value: {
          op: {
            operator: "OPERATOR_DIV_FLOOR",
            args: [{ constant: 1 }, { constant: 0 }],
          },
        },
      },
    };
    const hurt = item("bad", {}, { effects: [always, zero] });
    expect(problems(hurt)).toEqual([
      ["b", undefined],
      ["a", true],
    ]);
  });

  it("[BUILD-030] [BUILD-049] the value and the condition of one effect have a problem each, marked on its own", () => {
    // What can't be computed with `n` hands.
    const fails = (n: number): JsonObject => ({
      op: {
        operator: "OPERATOR_DIV_FLOOR",
        args: [
          { constant: 1 },
          {
            op: {
              operator: "OPERATOR_ADD",
              args: [{ ref: { kind: "REF_KIND_HANDS" } }, { constant: -n }],
            },
          },
        ],
      },
    });
    const { modifier: m, ...rest } = modifier("m", "PERCEPTION", 1);
    const bad = (value: number, when: number) =>
      item(
        "bad",
        {},
        {
          effects: [
            {
              ...rest,
              modifier: { ...(m as JsonObject), value: fails(value) },
              when: {
                compare: {
                  lhs: fails(when),
                  op: "COMPARE_OP_GE",
                  rhs: { constant: -9 },
                },
              },
            },
          ],
        },
      );
    const arms = item("arms", {}, { effects: [give(1)], ...UNCOMMON });
    // Three hands, and two in the second build.
    const problems = (value: number, when: number) =>
      plays([bad(value, when), arms])([
        wornItem("bad"),
        wornItem("arms"),
      ]).problems.map((p) => [p.effectId, p.part, p.unverified]);
    expect(problems(3, 2)).toEqual([["m", "value", true]]);
    expect(problems(2, 3)).toEqual([["m", "when", true]]);
    expect(problems(3, 3)).toEqual([
      ["m", "value", true],
      ["m", "when", true],
    ]);
  });

  it.each([
    ["part-id", "part-item"],
    ["part-item", "part-id"],
  ])(
    "[BUILD-049] a built-in %s fault of a verified host doesn't vouch for its %s fault",
    (verified, unverified) => {
      breaksRule("item_variant.built_in_ids_unique");
      const parts: Record<string, JsonObject[]> = {
        "part-id": [
          { id: "a", itemId: "item.chip" },
          { id: "a", itemId: "item.chip" },
        ],
        "part-item": [{ id: "b", itemId: "skill.spare" }],
      };
      const all = [
        item("kit", {
          variants: [
            variant("COMMERCIAL", { builtIn: parts[verified] as JsonObject[] }),
            variant("TACTICAL", {
              builtIn: [verified, unverified].flatMap(
                (p) => parts[p] as JsonObject[],
              ),
            }),
          ],
        }),
        item("chip"),
        SPARE,
        rare(upgrade("TACTICAL", { itemIds: ["item.kit"] })),
      ];
      const b = play(all, { ...RARE, inventory: [wornItem("kit")] });
      expect(b.problems.map((p) => [p.part, p.unverified])).toEqual([
        [verified, undefined],
        [unverified, true],
      ]);
    },
  );

  it("[BUILD-034] [BUILD-049] of two items that the second build has room for one of, the same one is flagged in any order of the file", () => {
    const swapped = (room: number, name: string): JsonObject =>
      item(
        name,
        {},
        {
          effects: [
            {
              id: "swap",
              activation: PASSIVE,
              grantSlot: {
                slot: slot("main", "STORAGE", { capacityBulk: bulk(room) }),
                items: { itemIds: ["item.pack"] },
              },
            },
          ],
          ...UNCOMMON,
        },
      );
    const main = slot("main", "STORAGE", { capacityBulk: bulk(3) });
    const all = (room: number) =>
      carries([
        item("pack", { slots: [main] }),
        swapped(room, "odd"),
        item("brick", { bulk: bulk(3) }),
        item("block", { bulk: bulk(2) }),
      ]);
    const into = (id: string) => entry(id, { in: "pack-1", slot: "main" });
    const flags = (b: Build) =>
      found(b, "bad-placement")
        .map((p) => [p.item, p.unverified])
        .toSorted(([a], [z]) => (String(a) < String(z) ? -1 : 1));
    const worn = [wornItem("pack"), wornItem("odd")];
    // Neither has room in the first build, so the address decides.
    inBothOrders(all(1), [...worn, into("brick-1"), into("brick-2")], (b) => {
      expect(flags(b)).toEqual([
        ["brick-1", true],
        ["brick-2", undefined],
      ]);
    });
    // The first build has room for the block alone, which goes before the brick in the second.
    inBothOrders(
      all(2),
      [...worn, into("block-1"), { ...into("a-1"), item: "item.brick" }],
      (b) => {
        expect(flags(b)).toEqual([["a-1", undefined]]);
        expect(b.items.find((i) => i.address === "block-1")).toMatchObject({
          placed: true,
        });
      },
    );
  });

  it("[BUILD-034] [BUILD-049] don't come from slots that apply in another order than in the first build", () => {
    // Both givers go into the body in one round, in the file's order, and the brick into the first slot that takes it.
    const giver = (name: string, room: number) =>
      item(
        name,
        {},
        {
          effects: [
            {
              id: "gives",
              activation: PASSIVE,
              grantSlot: {
                slot: slot("room", "STORAGE", { capacityBulk: bulk(room) }),
                body: true,
              },
            },
          ],
        },
      );
    const all = plays([
      giver("a", 3),
      giver("z", 1),
      item("odd", {}, UNCOMMON),
      item("brick", { bulk: bulk(3) }),
      item("vest", {
        slots: [slot("main", "STORAGE", {})],
      }),
    ]);
    const b = all([
      wornItem("odd"),
      wornItem("vest"),
      entry("z-1", { in: "vest-1", slot: "main" }),
      entry("a-1", { in: "vest-1", slot: "main" }),
      entry("brick-1", { in: "body" }),
    ]);
    expect(
      found(b, "bad-placement").map((p) => [p.item, p.unverified]),
    ).toEqual([["brick-1", undefined]]);
  });

  describe("of the worn armor", () => {
    const light = (name: string, armor: JsonObject, top: JsonObject = {}) =>
      suit("LIGHT", armor, [], top, name);
    /** Three armors, of which x is uncommon, and what gives a slot to the one that counts. */
    const wearing = (x: JsonObject = {}) =>
      wears([
        light("a", { acBonus: 3 }),
        light("b", { acBonus: 2 }),
        light("x", { acBonus: 3, ...x }, UNCOMMON),
        item("odd", {}, UNCOMMON),
        item(
          "strap",
          {},
          {
            effects: [
              {
                id: "gives",
                activation: PASSIVE,
                grantSlot: {
                  slot: slot("pocket", "STORAGE", { capacityBulk: bulk(3) }),
                  wornArmor: true,
                },
              },
            ],
          },
        ),
        item("brick", { bulk: bulk(1) }),
      ]);
    const brickIn = (host: string) =>
      entry("brick-1", { in: host, slot: "pocket" });
    const flags = (b: Build, kind: BuildProblem["kind"]) =>
      found(b, kind)
        .map((p) => [p.item, p.unverified])
        .toSorted(([a], [z]) => (String(a) < String(z) ? -1 : 1));

    it("[BUILD-041] [BUILD-049] don't depend on the file order when what the first build chose is left out", () => {
      // Without x, a counts by its address: it has the slot and the same AC.
      for (const names of [
        ["a", "b", "x", "strap"],
        ["b", "a", "x", "strap"],
      ])
        inBothOrders(
          wearing({ exclusive: true }),
          [...names.map(wornItem), brickIn("a-1")],
          (b) => {
            expect(flags(b, "two-armors")).toEqual([
              ["a-1", true],
              ["b-1", undefined],
            ]);
            expect(flags(b, "bad-placement")).toEqual([["brick-1", true]]);
            expect(statOf(b, "ac").unverified).toBe(false);
          },
        );
    });

    it("[BUILD-041] [BUILD-049] come from an exclusive armor first when what the first build chose is left out", () => {
      const all = wears([
        light("a", { acBonus: 3 }),
        light("x", { acBonus: 3, exclusive: true }, UNCOMMON),
        light("z", { acBonus: 3, exclusive: true }),
      ]);
      // Without x, z counts, though a comes first by address.
      for (const names of [
        ["a", "x", "z"],
        ["x", "z", "a"],
      ])
        expect(flags(all(names.map(wornItem)), "two-armors")).toEqual([
          ["a-1", undefined],
          ["z-1", true],
        ]);
    });

    it("[BUILD-041] [BUILD-049] stay the one that got the slots, when one in them can't be removed", () => {
      const strap = item(
        "strap",
        {},
        {
          effects: [
            {
              id: "gives",
              activation: PASSIVE,
              grantSlot: { slot: slot("eye", "STONE"), wornArmor: true },
            },
          ],
        },
      );
      for (const [uncommon, exclusive] of [
        ["late", false],
        ["late", true],
        ["early", false],
        ["early", true],
      ] as const) {
        const armor = (
          name: string,
          acBonus: number,
          rest: JsonObject,
          body: JsonObject = {},
        ): JsonObject =>
          item(
            name,
            {
              armor: { category: "ARMOR_CATEGORY_LIGHT", acBonus, ...rest },
              ...body,
            },
            name === uncommon ? UNCOMMON : {},
          );
        inBothOrders(
          plays([
            armor("early", 1, {}),
            armor(
              "late",
              3,
              { exclusive },
              {
                installsInto: ["SLOT_KIND_STONE"],
              },
            ),
            strap,
          ]),
          [
            wornItem("early"),
            wornItem("strap"),
            entry("late-1", { in: "early-1" }),
          ],
          (b) => {
            expect(statOf(b, "ac")).toMatchObject({
              total: 14,
              unverified: uncommon === "early",
            });
          },
        );
      }
    });

    it("[BUILD-041] [BUILD-049] stay the one that got the slots before an exclusive one, when neither is left out", () => {
      const armor = { category: "ARMOR_CATEGORY_LIGHT" };
      inBothOrders(
        plays([
          item("early", { armor: { ...armor, acBonus: 1 } }),
          item("late", {
            armor: { ...armor, acBonus: 3, exclusive: true },
            installsInto: ["SLOT_KIND_STONE"],
          }),
          item(
            "strap",
            {},
            {
              effects: [
                {
                  id: "gives",
                  activation: PASSIVE,
                  grantSlot: { slot: slot("eye", "STONE"), wornArmor: true },
                },
              ],
            },
          ),
          item("odd", {}, UNCOMMON),
        ]),
        [
          wornItem("early"),
          wornItem("strap"),
          entry("late-1", { in: "early-1" }),
          entry("odd-1"),
        ],
        (b) => {
          expect(statOf(b, "ac")).toMatchObject({
            total: 14,
            unverified: false,
          });
          expect(flags(b, "two-armors")).toEqual([["late-1", undefined]]);
        },
      );
    });

    it("[BUILD-034] [BUILD-041] [BUILD-049] don't come from another choice of armor than the first build's", () => {
      for (const [chosen, other] of [
        ["a", "b"],
        ["b", "a"],
      ] as const) {
        const b = wearing()([
          ...[chosen, other, "strap", "odd"].map(wornItem),
          brickIn(`${chosen}-1`),
        ]);
        expect(flags(b, "two-armors")).toEqual([[`${other}-1`, undefined]]);
        expect(flags(b, "bad-placement")).toEqual([]);
        expect(marked(b)).toEqual([]);
      }
    });
  });

  it("[BUILD-030] two effects of one entity that read what is worn each have their own", () => {
    const when = {
      term: {
        kind: "TERM_KIND_ARMOR_CATEGORY",
        value: "ARMOR_CATEGORY_UNARMORED",
      },
    };
    const gives = (id: string, kind: JsonObject): JsonObject => ({
      id,
      activation: PASSIVE,
      when,
      ...kind,
    });
    const hands = { grantHands: { add: 1 } };
    const grade = {
      modifyItem: {
        items: { itemIds: ["item.brick"] },
        grade: "ITEM_GRADE_ADVANCED",
      },
    };
    for (const [first, second] of [
      [hands, { grantSlot: { slot: slot("s", "STORAGE"), body: true } }],
      [grade, grade],
    ] as const) {
      const b = plays([
        item(
          "rig",
          {},
          { effects: [gives("one", first), gives("two", second)] },
        ),
        item("brick"),
      ])([wornItem("rig"), entry("brick-1")]);
      expect(
        found(b, "data")
          .map((p) => [p.entityId, p.effectId])
          .toSorted(([, a = ""], [, z = ""]) => (a < z ? -1 : 1)),
      ).toEqual([
        ["item.rig", "one"],
        ["item.rig", "two"],
      ]);
    }
  });

  it("[BUILD-030] [BUILD-049] one of the graph is never flagged", () => {
    const b = play(
      [rare(choose("twice", "FEAT"), choose("twice", "FEAT"))],
      RARE,
    );
    expect(b.problems.length).toBeGreaterThan(0);
    for (const p of b.problems) expect(p).not.toHaveProperty("unverified");
  });
});
