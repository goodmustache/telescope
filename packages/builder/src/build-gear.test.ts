import type { JsonObject } from "@bufbuild/protobuf";
import type { InventoryEntry } from "@telescope/character";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import { linesOf, play, statOf } from "../test/fixtures/activate.ts";
import {
  choose,
  feat,
  grantFixed,
  grantPicks,
  modifier,
  trainSkill,
} from "../test/fixtures/build.ts";
import { entity } from "../test/fixtures/index.ts";
import { entry } from "../test/fixtures/loadout.ts";
import { item } from "./owned.testing.ts";
import { casterJson } from "./spellcasting.testing.ts";
import type { Build } from "./types.ts";

const PASSIVE = "ACTIVATION_PASSIVE";
const WORN = { activation: "ACTIVATION_WHILE_EQUIPPED" };
const UNCOMMON = { rarity: "RARITY_UNCOMMON" };
const PLAIN = { constant: 1 };
const HANDS = { ref: { kind: "REF_KIND_HANDS" } };
const FREE_HANDS = { ref: { kind: "REF_KIND_FREE_HANDS" } };
const atLeast = (lhs: JsonObject, n: number): JsonObject => ({
  compare: { lhs, op: "COMPARE_OP_GE", rhs: { constant: n } },
});
const gear = (itemId: string): JsonObject => ({
  term: { kind: "TERM_KIND_GEAR", items: { itemIds: [itemId] } },
});
const brief = (b: Build) =>
  b.problems.map((p) => [p.kind, p.severity, p.item ?? p.entityId]);
const perception = (b: Build) => {
  const { total, unverified } = statOf(b, "perception");
  return { plus: total - statOf(play([]), "perception").total, unverified };
};
/** Perception worth `value`. */
const worth = (
  id: string,
  value: JsonObject,
  extra: JsonObject = {},
): JsonObject => ({
  id,
  activation: PASSIVE,
  modifier: {
    selector: { target: "SELECTOR_TARGET_PERCEPTION" },
    bonusType: "BONUS_TYPE_UNTYPED",
    value,
  },
  ...extra,
});
const addHands = (id: string, grantHands: JsonObject, extra = {}) => ({
  id,
  activation: PASSIVE,
  grantHands,
  ...extra,
});
const charm = (effects: JsonObject[], top: JsonObject = {}): JsonObject =>
  item("charm", {}, { effects, ...top });
const worn = (...names: string[]): { inventory: InventoryEntry[] } => ({
  inventory: names.map((n) => entry(`${n}-1`, { state: "worn" })),
});
/** An uncommon general feat with `effects`, and its pick. */
const rareFeat = (...effects: JsonObject[]): JsonObject =>
  feat("feat.rare", "GENERAL", {}, effects, UNCOMMON);
const RARE = { feats: ["feat.rare"] };
const rifle = item("rifle", {
  hands: 2,
  weapon: { category: "WEAPON_CATEGORY_SIMPLE" },
});
const WIELDED = entry("rifle-1", { state: "wielded" });
const flags = (b: Build) =>
  b.items.map((i) => [i.address, i.unverified] as const);

describe("uncommon items", () => {
  const plain = modifier("m", "PERCEPTION", 1, WORN);

  it("[BUILD-033] [BUILD-049] an uncommon item that was bought stands unverified, with what its effects reach", () => {
    const b = play([charm([plain], UNCOMMON)], worn("charm"));
    expect(perception(b)).toEqual({ plus: 1, unverified: true });
    expect(flags(b)).toEqual([["charm-1", true]]);
    expect(b.problems).toEqual([]);
    const common = play([charm([plain])], worn("charm"));
    expect(perception(common)).toEqual({ plus: 1, unverified: false });
    expect(flags(common)).toEqual([["charm-1", false]]);
  });

  it("[BUILD-033] [BUILD-049] so does an uncommon item that replaces a granted one, but not one a grant names", () => {
    const entities = [
      item("plain"),
      charm([plain], UNCOMMON),
      item("badge", {}, { effects: [plain] }),
    ];
    const background = [grantFixed("give", "item.plain")];
    const swapped = (id: string) =>
      play(entities, {
        background,
        grantedGear: [{ of: "granted:item.plain", item: id, state: "worn" }],
      });
    expect(flags(swapped("item.charm"))).toEqual([
      ["granted:item.plain", true],
    ]);
    expect(perception(swapped("item.charm"))).toEqual({
      plus: 1,
      unverified: true,
    });
    expect(flags(swapped("item.badge"))).toEqual([
      ["granted:item.plain", false],
    ]);
    // The grade that the file gives it makes it no other item.
    const graded = play([charm([plain], UNCOMMON)], {
      background: [grantFixed("give", "item.charm")],
      grantedGear: [
        { of: "granted:item.charm", state: "worn", grade: "tactical" },
      ],
    });
    expect(flags(graded)).toEqual([["granted:item.charm", false]]);
    const given = play(entities, {
      background: [grantFixed("give", "item.charm")],
    });
    expect(flags(given)).toEqual([["granted:item.charm", false]]);
    expect(perception(given).unverified).toBe(false);
  });

  it("[BUILD-033] one that is granted stays verified beside one that was bought", () => {
    const b = play([charm([worth("m", PLAIN, WORN)], UNCOMMON)], {
      background: [grantFixed("give", "item.charm")],
      ...worn("charm"),
    });
    expect(flags(b)).toEqual([
      ["granted:item.charm", false],
      ["charm-1", true],
    ]);
  });

  it("[BUILD-033] what an uncommon host is made with stands unverified with it", () => {
    const b = play(
      [
        item(
          "suit",
          {
            armor: { category: "ARMOR_CATEGORY_LIGHT" },
            builtIn: [{ id: "part", itemId: "item.charm" }],
          },
          UNCOMMON,
        ),
        charm([plain]),
      ],
      worn("suit"),
    );
    expect(flags(b).every(([, u]) => u)).toBe(true);
    expect(b.items).toHaveLength(2);
  });

  it("[BUILD-049] every kind of thing an uncommon item gives is marked", () => {
    const kinds: JsonObject[] = [
      {
        note: {
          text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "a" },
          selector: { target: "SELECTOR_TARGET_PERCEPTION" },
        },
      },
      { grantLanguage: { fixed: ["language.trade"] } },
      {
        setSpeed: { movementId: "movement.fly", value: { constant: 20 } },
      },
      { grantSense: { senseId: "sense.keen" } },
      {
        resistance: {
          damageTypeId: "damage-type.fire",
          value: { constant: 2 },
        },
      },
    ];
    for (const kind of kinds) {
      const effects = [{ id: "x", ...WORN, ...kind }];
      const extra = [
        entity("language.trade", { language: {} }),
        entity("damage-type.fire", { damageType: {} }),
        entity("movement.fly", { movement: {} }),
        entity("sense.keen", { sense: {} }),
      ];
      const at = (top: JsonObject) =>
        JSON.stringify(
          play([...extra, charm(effects, top)], worn("charm")).sheet,
          (k, v: unknown) =>
            v instanceof Map
              ? [...v.entries()]
              : k === "effect"
                ? undefined
                : v,
        ).split('"unverified":true').length - 1;
      expect([Object.keys(kind)[0], at({})]).toEqual([Object.keys(kind)[0], 0]);
      expect([Object.keys(kind)[0], at(UNCOMMON) > 0]).toEqual([
        Object.keys(kind)[0],
        true,
      ]);
    }
  });
});

describe("expressions that read the loadout", () => {
  const DIVIDES: JsonObject = {
    op: {
      operator: "OPERATOR_DIV_FLOOR",
      args: [{ constant: 10 }, FREE_HANDS],
    },
  };
  const bought = (effect: JsonObject): Build =>
    play([rifle, charm([effect])], {
      inventory: [WIELDED, entry("charm-1", { state: "worn" })],
    });
  const granted = (effect: JsonObject): Build =>
    play([rifle], { background: [effect], inventory: [WIELDED] });

  it("[BUILD-027] a value that divides by no free hands is one data problem", () => {
    for (const activation of ["PASSIVE", "TOGGLED", "WHILE_EQUIPPED"]) {
      const b = bought(
        worth("m", DIVIDES, { activation: `ACTIVATION_${activation}` }),
      );
      expect(brief(b)).toEqual([["data", "error", "item.charm"]]);
      expect(perception(b).plus).toBe(0);
    }
    for (const activation of ["PASSIVE", "TOGGLED"]) {
      const b = granted(
        worth("m", DIVIDES, { activation: `ACTIVATION_${activation}` }),
      );
      expect(brief(b)).toEqual([["data", "error", "background.fixture"]]);
      expect(perception(b).plus).toBe(0);
    }
    const free = play([], { background: [worth("m", DIVIDES)] });
    expect(free.problems).toEqual([]);
    expect(perception(free).plus).toBe(5);
  });

  it("[BUILD-027] so is a condition that does", () => {
    const effect = modifier("m", "PERCEPTION", 1, {
      when: atLeast(DIVIDES, 1),
    });
    for (const b of [bought(effect), granted(effect)]) {
      expect(b.problems.map((p) => [p.kind, p.severity])).toEqual([
        ["data", "error"],
      ]);
      expect(linesOf(b, "perception").filter((l) => l.endsWith("/m"))).toEqual(
        [],
      );
      expect(perception(b).plus).toBe(0);
    }
  });

  it("[BUILD-027] so is one on a granted item, and the fault of a plain value is still one problem", () => {
    const give = { background: [grantFixed("give", "item.charm")] };
    const ERROR = {
      op: {
        operator: "OPERATOR_DIV_FLOOR",
        args: [PLAIN, { constant: 0 }],
      },
    };
    for (const activation of ["PASSIVE", "WHILE_EQUIPPED"])
      for (const value of [DIVIDES, ERROR]) {
        const b = play(
          [
            rifle,
            charm([
              worth("m", value, { activation: `ACTIVATION_${activation}` }),
            ]),
          ],
          { ...give, inventory: [WIELDED] },
        );
        expect(brief(b)).toEqual([["data", "error", "item.charm"]]);
      }
  });

  it("[BUILD-027] a condition inside another is judged with the loadout too", () => {
    const fault = atLeast(DIVIDES, 1);
    for (const when of [
      { not: fault },
      { all: { items: [atLeast(HANDS, 1), fault] } },
      { any: { items: [{ not: { all: { items: [fault] } } }] } },
    ]) {
      const effect = modifier("m", "PERCEPTION", 1, { when });
      expect(brief(bought(effect))).toEqual([["data", "error", "item.charm"]]);
      expect(brief(granted(effect))).toEqual([
        ["data", "error", "background.fixture"],
      ]);
    }
  });

  it("[BUILD-027] a WHILE_* value of a granted item is judged with the hands of the loadout only", () => {
    const b = play(
      [
        item("arm", {}, { effects: [addHands("h", { add: 1 }, WORN)] }),
        charm([
          worth(
            "m",
            {
              op: {
                operator: "OPERATOR_DIV_FLOOR",
                args: [
                  { constant: 6 },
                  {
                    op: {
                      operator: "OPERATOR_SUB",
                      args: [HANDS, { constant: 2 }],
                    },
                  },
                ],
              },
            },
            WORN,
          ),
        ]),
      ],
      {
        background: [grantFixed("give", "item.charm")],
        ...worn("arm"),
      },
    );
    expect(b.problems).toEqual([]);
    expect(perception(b).plus).toBe(6);
  });

  it("[BUILD-027] a fault in an effect without an activation is reported", () => {
    breaksRule("enum.not_in");
    const effect = worth(
      "m",
      {
        op: {
          operator: "OPERATOR_DIV_FLOOR",
          args: [PLAIN, { constant: 0 }],
        },
      },
      { activation: "ACTIVATION_UNSPECIFIED" },
    );
    expect(brief(play([], { background: [effect] }))).toContainEqual([
      "data",
      "error",
      "background.fixture",
    ]);
  });

  it("[BUILD-036][BUILD-027] a prerequisite that divides by the free hands is still situational", () => {
    const b = play(
      [
        rifle,
        feat("feat.ready", "GENERAL", { prerequisites: atLeast(DIVIDES, 1) }),
      ],
      { feats: ["feat.ready"], inventory: [WIELDED] },
    );
    expect(b.problems.filter((p) => p.kind === "data")).toEqual([]);
  });
});

describe("values that read the hands", () => {
  const twoMore = rareFeat(addHands("h", { add: 2 }));

  it("[BUILD-049] an item's value is unverified when an unverified source gives some of the hands it reads", () => {
    for (const value of [HANDS, FREE_HANDS]) {
      const glove = charm([worth("m", value, WORN)]);
      for (const how of [
        worn("charm"),
        { background: [grantFixed("give", "item.charm")] },
      ]) {
        expect(perception(play([glove, twoMore], { ...how, ...RARE }))).toEqual(
          { plus: 4, unverified: true },
        );
        expect(perception(play([glove], how))).toEqual({
          plus: 2,
          unverified: false,
        });
      }
    }
  });

  it("[BUILD-027] [BUILD-049] a granted value reads the hands from before it, and the free hands at the end", () => {
    const of = (value: JsonObject) =>
      perception(play([twoMore], { background: [worth("m", value)], ...RARE }));
    expect(of(HANDS)).toEqual({ plus: 2, unverified: false });
    expect(of(FREE_HANDS)).toEqual({ plus: 4, unverified: true });
  });

  it("[BUILD-049] an uncommon item that gives or takes hands marks what reads them", () => {
    const arm = item(
      "arm",
      {},
      { effects: [addHands("h", { add: 1 }, WORN)], ...UNCOMMON },
    );
    const of = (
      value: JsonObject,
      entities: JsonObject[],
      inventory: InventoryEntry[],
    ) =>
      perception(
        play([charm([worth("m", value, WORN)]), ...entities], {
          inventory: [entry("charm-1", { state: "worn" }), ...inventory],
        }),
      );
    const armed = [entry("arm-1", { state: "worn" })];
    expect(of(HANDS, [arm], armed)).toEqual({ plus: 3, unverified: true });
    expect(of(FREE_HANDS, [arm], armed)).toEqual({ plus: 3, unverified: true });
    const rare = { ...rifle, ...UNCOMMON };
    expect(of(HANDS, [rare], [WIELDED])).toEqual({
      plus: 2,
      unverified: false,
    });
    expect(of(FREE_HANDS, [rare], [WIELDED])).toEqual({
      plus: 0,
      unverified: true,
    });
    expect(
      of(FREE_HANDS, [rare], [entry("rifle-1", { state: "carried" })]),
    ).toEqual({ plus: 2, unverified: false });
  });

  it("[BUILD-049] so does a hand that only a level table or a sum reads", () => {
    const rare = { ...rifle, ...UNCOMMON };
    const zero = { constant: 0 };
    for (const value of [
      { op: { operator: "OPERATOR_ADD", args: [zero, FREE_HANDS] } },
      { levelTable: { entries: [{ minLevel: 1, value: FREE_HANDS }] } },
    ])
      expect(
        perception(
          play([charm([worth("m", value, WORN)]), rare], {
            inventory: [entry("charm-1", { state: "worn" }), WIELDED],
          }),
        ),
      ).toEqual({ plus: 0, unverified: true });
  });

  it("[BUILD-049] a later value is in doubt by the graph's hands before it, not by those of an item or of the file", () => {
    // The background's pick comes before the general feat that reads the hands.
    const at = (effect: JsonObject, hands?: number) =>
      play(
        [
          charm([addHands("w", { add: 1 }, WORN)]),
          rareFeat(effect),
          feat("feat.zed", "GENERAL", {}, [worth("m", HANDS)]),
        ],
        {
          background: [choose("pick", "FEAT"), grantPicks("picked", "pick")],
          choices: [
            {
              slot: "background.fixture/pick",
              level: 1,
              picks: ["feat.rare"],
            },
          ],
          feats: ["feat.zed"],
          ...(hands === undefined ? {} : { hands }),
        },
      );
    const inGraph = addHands("h", { add: 1 });
    expect(perception(at(inGraph))).toEqual({ plus: 3, unverified: true });
    expect(perception(at(inGraph, 5))).toEqual({ plus: 5, unverified: false });
    const byItem = at(grantFixed("give", "item.charm"));
    expect(flags(byItem)).toEqual([["granted:item.charm", true]]);
    expect(byItem.sheet.hands.total).toBe(3);
    expect(perception(byItem)).toEqual({ plus: 2, unverified: false });
  });

  it("[BUILD-049] a total that a verified source or the file sets is not in doubt", () => {
    const glove = charm([worth("m", HANDS, WORN)]);
    const set = item(
      "frame",
      {},
      { effects: [addHands("h", { set: 3 }, WORN)] },
    );
    expect(
      perception(
        play([glove, set, twoMore], { ...worn("charm", "frame"), ...RARE }),
      ),
    ).toEqual({ plus: 3, unverified: false });
    expect(
      perception(
        play([glove, twoMore], { ...worn("charm"), ...RARE, hands: 5 }),
      ),
    ).toEqual({ plus: 5, unverified: false });
  });

  it("[BUILD-049] other values that read the hands are marked too", () => {
    const kinds: JsonObject[] = [
      { setSpeed: { movementId: "movement.fly", value: HANDS } },
      { resistance: { damageTypeId: "damage-type.fire", value: HANDS } },
    ];
    for (const kind of kinds) {
      const b = play(
        [
          entity("damage-type.fire", { damageType: {} }),
          entity("movement.fly", { movement: {} }),
          charm([{ id: "x", ...WORN, ...kind }]),
          twoMore,
        ],
        { ...worn("charm"), ...RARE },
      );
      const found = [...b.sheet.speeds.values(), ...b.sheet.resistances].some(
        (s) => s.unverified,
      );
      expect([Object.keys(kind)[0], found]).toEqual([
        Object.keys(kind)[0],
        true,
      ]);
    }
  });
});

describe("the file's number of hands", () => {
  it("[BUILD-032] it is the number every value reads", () => {
    for (const value of [HANDS, FREE_HANDS]) {
      const b = play([], { background: [worth("m", value)], hands: 4 });
      expect(perception(b)).toEqual({ plus: 4, unverified: false });
    }
    const more = play([], {
      background: [addHands("h", { add: 3 }), worth("m", HANDS)],
      hands: 1,
    });
    expect(perception(more).plus).toBe(1);
  });

  it("[BUILD-032] it is the number conditions and prerequisites read", () => {
    const four = feat("feat.four", "GENERAL", {
      prerequisites: atLeast(HANDS, 4),
    });
    const of = (hands?: number) =>
      play([four], {
        background: [
          modifier("m", "PERCEPTION", 1, { when: atLeast(HANDS, 4) }),
          modifier("n", "PERCEPTION", 2, { when: atLeast(FREE_HANDS, 4) }),
        ],
        feats: ["feat.four"],
        ...(hands === undefined ? {} : { hands }),
      });
    expect(perception(of(4)).plus).toBe(3);
    expect(of(4).problems).toEqual([]);
    expect(perception(of()).plus).toBe(0);
    expect(of().problems).toHaveLength(1);
  });
});

describe("language choices of items", () => {
  const tongues = (count: JsonObject, extra: JsonObject = {}): JsonObject => ({
    id: "l",
    activation: PASSIVE,
    grantLanguage: { choiceCount: count },
    ...extra,
  });
  const languages = [
    entity("language.trade", { language: {} }),
    entity("language.secret", { language: {}, rarity: "RARITY_UNCOMMON" }),
    entity("language.lost", { language: {}, rarity: "RARITY_RARE" }),
  ];
  const pick = (slot: string, ...picks: string[]) => ({
    slot,
    level: 0 as const,
    picks,
  });
  const wornWith = (...choices: ReturnType<typeof pick>[]) => ({
    inventory: [entry("charm-1", { state: "worn", choices })],
  });

  it("[BUILD-035] a bought item's language count opens a choice", () => {
    const all = [...languages, charm([tongues(PLAIN)])];
    const open = play(all, wornWith());
    expect(open.problems).toEqual([]);
    expect(open.items[0]?.choices).toMatchObject([
      { slot: "item.charm/l", count: 1, complete: false, optional: false },
    ]);
    const done = play(all, wornWith(pick("item.charm/l", "language.trade")));
    expect(done.problems).toEqual([]);
    expect(done.items[0]?.choices).toMatchObject([
      { picks: ["language.trade"], complete: true },
    ]);
    expect(done.sheet.languages).toContainEqual(
      expect.objectContaining({ id: "language.trade", unverified: false }),
    );
  });

  it("[BUILD-035] its picks are judged as those of a granted item", () => {
    const all = [...languages, charm([tongues(PLAIN)])];
    const bad = play(all, wornWith(pick("item.charm/l", "language.lost")));
    expect(brief(bad)).toEqual([["illegal-pick", "error", "charm-1"]]);
    expect(bad.sheet.languages.map((l) => l.id)).not.toContain("language.lost");
    const uncommon = play(
      all,
      wornWith(pick("item.charm/l", "language.secret")),
    );
    expect(uncommon.problems).toEqual([]);
    expect(uncommon.sheet.languages).toContainEqual(
      expect.objectContaining({ id: "language.secret", unverified: true }),
    );
    const many = play(
      all,
      wornWith(pick("item.charm/l", "language.trade", "language.secret")),
    );
    expect(many.problems).toHaveLength(1);
  });

  it("[BUILD-035] it opens while its condition holds, beside a choice set, and an id used twice is a data problem", () => {
    const when = { when: atLeast(HANDS, 5) };
    expect(
      play([...languages, charm([tongues(PLAIN, when)])], wornWith()).items[0]
        ?.choices,
    ).toEqual([]);
    const both = charm([choose("way", "SKILL"), tongues(PLAIN)]);
    expect(
      play([...languages, both], wornWith()).items[0]?.choices.map(
        (c) => c.slot,
      ),
    ).toEqual(["item.charm/way", "item.charm/l"]);
    const twice = charm([choose("l", "SKILL"), tongues(PLAIN)]);
    expect(brief(play([...languages, twice], wornWith()))).toEqual([
      ["data", "error", "charm-1"],
    ]);
  });

  it("[BUILD-037] a count the loadout decides, or behind WHILE_* on a granted item, is one data warning", () => {
    const b = play(languages, {
      background: [tongues(PLAIN, { when: atLeast(FREE_HANDS, 1) })],
    });
    expect(brief(b)).toEqual([["data", "warning", "background.fixture"]]);
    const w = play([...languages, charm([tongues(PLAIN, WORN)])], {
      background: [grantFixed("give", "item.charm")],
    });
    expect(brief(w)).toEqual([["data", "warning", "item.charm"]]);
    const fixed = play(
      [
        ...languages,
        charm([
          { id: "l", ...WORN, grantLanguage: { fixed: ["language.trade"] } },
        ]),
      ],
      { background: [grantFixed("give", "item.charm")] },
    );
    expect(fixed.problems).toEqual([]);
  });

  it("[BUILD-035] a redundant training that lets the player choose is not lost silently on a bought item", () => {
    const b = play(
      [charm([trainSkill("t", "skill.brawn", "ON_REDUNDANT_CHOOSE_SKILL")])],
      {
        background: [trainSkill("first", "skill.brawn")],
        ...worn("charm"),
      },
    );
    expect(brief(b)).toEqual([["data", "warning", "item.charm"]]);
    expect(b.items[0]?.choices).toEqual([]);
  });

  it.each(["ON_REDUNDANT_CHOOSE_SKILL", "ON_REDUNDANT_CHOOSE_ANY_SKILL"])(
    "[BUILD-037] a skill grant that gives something else when redundant is one warning per item entity, in any file order: %s",
    (CHOOSE) => {
      const spare = entity("skill.spare", {
        skill: { attribute: "ATTRIBUTE_WISDOM" },
      });
      const GRANT = "ON_REDUNDANT_GRANT_ENTITY";
      const training = (onRedundant: string): JsonObject => {
        const effect = trainSkill("t", "skill.spare", onRedundant);
        if (onRedundant !== GRANT) return effect;
        return {
          ...effect,
          grantProficiency: {
            ...(effect["grantProficiency"] as JsonObject),
            redundantGrant: { entityId: "skill.spare" },
          },
        };
      };
      const trainer = (name: string, onRedundant: string) =>
        item(name, {}, { effects: [training(onRedundant)] });
      const two = [spare, trainer("one", CHOOSE), trainer("two", GRANT)];
      // Nothing has trained the skill, so only the second of two is redundant.
      expect(
        play([spare, trainer("one", CHOOSE)], worn("one")).problems,
      ).toEqual([]);
      for (const names of [
        ["one", "two"],
        ["two", "one"],
      ])
        expect(brief(play(two, worn(...names)))).toEqual([
          ["data", "warning", "item.two"],
        ]);
      expect(
        brief(
          play(two, {
            background: [trainSkill("first", "skill.spare")],
            inventory: ["one-1", "one-2", "two-1"].map((id) =>
              entry(id, { state: "worn" }),
            ),
          }),
        ),
      ).toEqual([
        ["data", "warning", "item.one"],
        ["data", "warning", "item.two"],
      ]);
      // One that gives nothing in exchange loses nothing.
      const plain = trainer("one", "ON_REDUNDANT_NONE");
      const background = [trainSkill("first", "skill.spare")];
      expect(
        play([spare, plain], { background, ...worn("one") }).problems,
      ).toEqual([]);
    },
  );

  it("[BUILD-037] a grant without a replacement, of an item or of a feat that waits for gear, trains before it", () => {
    const spare = entity("skill.spare", {
      skill: { attribute: "ATTRIBUTE_WISDOM" },
    });
    const picky = charm([
      trainSkill("t", "skill.spare", "ON_REDUNDANT_CHOOSE_SKILL"),
    ]);
    const plain = item(
      "plain",
      {},
      { effects: [trainSkill("t", "skill.spare")] },
    );
    const ready = feat("feat.ready", "GENERAL", {}, [
      { ...trainSkill("t", "skill.spare"), when: gear("item.charm") },
    ]);
    for (const b of [
      play([spare, picky, plain], worn("charm", "plain")),
      play([spare, picky, ready], { feats: ["feat.ready"], ...worn("charm") }),
    ])
      expect(brief(b)).toEqual([["data", "warning", "item.charm"]]);
  });

  it("[BUILD-037] a training that the graph gives later makes no waiting grant redundant", () => {
    const b = play(
      [
        entity("skill.spare", { skill: { attribute: "ATTRIBUTE_WISDOM" } }),
        charm([]),
        feat("feat.late", "GENERAL", {}, [trainSkill("t", "skill.spare")]),
      ],
      {
        background: [
          {
            ...trainSkill("t", "skill.spare", "ON_REDUNDANT_CHOOSE_SKILL"),
            when: gear("item.charm"),
          },
        ],
        feats: ["feat.late"],
        ...worn("charm"),
      },
    );
    expect(b.problems).toEqual([]);
  });

  it("[BUILD-037] so is one of a feat that waits for gear", () => {
    const ready = feat("feat.ready", "GENERAL", {}, [
      {
        ...trainSkill("t", "skill.spare", "ON_REDUNDANT_CHOOSE_SKILL"),
        when: gear("item.charm"),
      },
    ]);
    const at = (background: JsonObject[]) =>
      play(
        [
          entity("skill.spare", { skill: { attribute: "ATTRIBUTE_WISDOM" } }),
          charm([]),
          ready,
        ],
        {
          background,
          feats: ["feat.ready"],
          ...worn("charm"),
        },
      );
    expect(brief(at([trainSkill("first", "skill.spare")]))).toEqual([
      ["data", "warning", "feat.ready"],
    ]);
    expect(at([]).problems).toEqual([]);
  });
});

describe("the order in which effects see the build", () => {
  it("[BUILD-037] a granted effect behind a gear term sees only what is granted before it", () => {
    const late = feat("feat.late", "GENERAL");
    const at = (extra: JsonObject): Build =>
      play([charm([]), late], {
        background: [
          modifier("m", "PERCEPTION", 1, {
            when: {
              all: {
                items: [
                  gear("item.charm"),
                  {
                    term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.late" },
                  },
                ],
              },
            },
            ...extra,
          }),
        ],
        ...worn("charm"),
        feats: ["feat.late"],
      });
    expect(perception(at({})).plus).toBe(0);
    expect(
      perception(
        play([charm([]), late], {
          background: [
            modifier("m", "PERCEPTION", 1, { when: gear("item.charm") }),
          ],
          ...worn("charm"),
          feats: ["feat.late"],
        }),
      ).plus,
    ).toBe(1);
  });

  it("[BUILD-032] an item's hands come after those of the graph", () => {
    const b = play(
      [
        item("frame", {}, { effects: [addHands("h", { set: 1 }, WORN)] }),
        charm([worth("m", HANDS, WORN)]),
      ],
      {
        background: [addHands("h", { add: 1 })],
        ...worn("charm", "frame"),
      },
    );
    expect(perception(b).plus).toBe(1);
  });

  it("[BUILD-032] a granted item's hands count where its item was granted", () => {
    const b = play(
      [
        charm([addHands("h", { set: 1 }, WORN)]),
        feat("feat.late", "GENERAL", {}, [addHands("h", { add: 2 })]),
      ],
      {
        background: [grantFixed("give", "item.charm")],
        feats: ["feat.late"],
      },
    );
    expect(b.sheet.hands.total).toBe(3);
  });

  it("[BUILD-037] a granted item's WHILE_* line stands where its item was granted", () => {
    const b = play(
      [
        charm([modifier("w", "PERCEPTION", 1, WORN)]),
        feat("feat.late", "GENERAL", {}, [modifier("f", "PERCEPTION", 1)]),
      ],
      {
        background: [grantFixed("give", "item.charm")],
        feats: ["feat.late"],
      },
    );
    const lines = linesOf(b, "perception");
    expect(lines).toContain("item.charm/w:applied");
    expect(lines.at(-1)).toBe("feat.late/f:applied");
  });
});

describe("a granted item with a placement problem", () => {
  it("[BUILD-029] it adds nothing to the sheet, and what the graph applied stays", () => {
    const b = play(
      [
        charm([
          modifier("p", "PERCEPTION", 1),
          modifier("w", "PERCEPTION", 2, WORN),
          modifier("g", "PERCEPTION", 4, { when: gear("item.charm") }),
          modifier("n", "PERCEPTION", 4, { when: { not: gear("item.charm") } }),
          trainSkill("t", "skill.brawn"),
          addHands("h", { add: 1 }),
          grantFixed("g", "feat.given"),
        ]),
        feat("feat.given", "GENERAL", {}, [modifier("f", "PERCEPTION", 8)]),
      ],
      {
        background: [
          grantFixed("give", "item.charm"),
          modifier("hands", "PERCEPTION", 16, { when: atLeast(HANDS, 3) }),
        ],
        grantedGear: [{ of: "granted:item.charm", in: "nothing" }],
      },
    );
    expect(b.problems.map((p) => p.kind)).toEqual(["bad-placement"]);
    expect(b.items[0]?.placed).toBe(false);
    expect(perception(b).plus).toBe(8);
    expect(linesOf(b, "perception")).not.toContain("item.charm/p:applied");
    expect(
      statOf(b, "skill.brawn").base.some((p) => p.source === "item.charm"),
    ).toBe(true);
    expect(b.sheet.hands.total).toBe(3);
  });
});

describe("boosts that gear decides", () => {
  const boost = (extra: JsonObject): JsonObject => ({
    id: "b",
    activation: PASSIVE,
    attributeBoosts: { fixed: ["ATTRIBUTE_STRENGTH"] },
    ...extra,
  });
  it("[BUILD-037] a background's boost behind a gear term is one data warning and no boost", () => {
    for (const when of [gear("item.charm"), atLeast(FREE_HANDS, 1)]) {
      const b = play([charm([])], {
        background: [boost({ when })],
        ...worn("charm"),
      });
      expect(brief(b)).toEqual([["data", "warning", "background.fixture"]]);
      expect(b.sheet.attributes).toEqual(play([]).sheet.attributes);
    }
  });

  it("[BUILD-037] an item with a boost that is both granted and bought is one problem", () => {
    const b = play([charm([boost({})])], {
      background: [grantFixed("give", "item.charm")],
      ...worn("charm"),
    });
    expect(brief(b)).toEqual([["data", "error", "item.charm"]]);
  });
});

describe("spellcasting entries of items", () => {
  const EMBER = "tradition.ember";
  const casting = (id: string, kind: string, more: JsonObject): JsonObject => ({
    id,
    ...WORN,
    grantSpellcasting: {
      id,
      kind: `SPELLCASTING_KIND_${kind}`,
      traditionId: EMBER,
      ...more,
    },
  });
  const cantrip = (id: string, more: JsonObject = {}): JsonObject =>
    choose(id, "SPELL", { spell: { cantrip: true, ...more } });
  // A choice joins the spontaneous entry, so `pickedIn` would read its pick if the entry were granted.
  const gifts = (activation: JsonObject): JsonObject[] => [
    { ...casting("gift", "INNATE", {}), ...activation },
    {
      id: "gift-spells",
      ...activation,
      grantSpells: {
        entry: { entryId: "gift" },
        spells: [{ spellId: "spell.spark" }],
      },
    },
    {
      ...casting("song", "SPONTANEOUS", {
        spellIds: ["spell.warmth"],
        choiceIds: ["known"],
      }),
      ...activation,
    },
    cantrip("known"),
  ];
  const readers = [
    cantrip("by-tradition", { traditionOf: { entryId: "gift" } }),
    cantrip("by-pick", { pickedIn: { entryId: "gift" } }),
    cantrip("by-song", { pickedIn: { entryId: "song" } }),
  ];
  // A choice of the background for the spontaneous entry.
  const joining = [
    {
      id: "more-spells",
      activation: PASSIVE,
      grantSpells: { entry: { entryId: "song" }, choiceIds: ["more"] },
    },
    cantrip("more"),
  ];
  const stored = (id: string, pick: string) => ({
    slot: `background.fixture/${id}`,
    level: 1 as const,
    picks: [pick],
  });
  const choiceAt = (b: Build, id: string) =>
    b.choices.find((c) => c.slot === `background.fixture/${id}`);
  const everyCantrip = [
    "spell.cinder",
    "spell.drip",
    "spell.mist",
    "spell.spark",
    "spell.steam",
    "spell.warmth",
  ];
  const wearing = (...choices: ReturnType<typeof stored>[]) =>
    play([...casterJson(), charm(gifts(WORN))], {
      background: [...readers, ...joining],
      inventory: [
        entry("charm-1", {
          state: "worn",
          choices: [
            { slot: "item.charm/known", level: 0, picks: ["spell.cinder"] },
          ],
        }),
      ],
      choices,
    });

  it("[BUILD-052] a worn item's innate entry is on the sheet with its statistics and its fixed spell", () => {
    const b = wearing();
    expect(b.problems).toEqual([]);
    expect(b.sheet.spellcasting.find((e) => e.id === "gift")).toMatchObject({
      tradition: EMBER,
      attribute: "charisma",
      attack: "spell-attack.gift",
      dc: "spell-dc.gift",
      spells: [{ spell: "spell.spark" }],
    });
    // Trained at level 1, with the ancestry's flaw to Charisma.
    expect(statOf(b, "spell-attack.gift").total).toBe(2);
    expect(statOf(b, "spell-dc.gift").total).toBe(12);
  });

  it("[BUILD-056] a choice that names it by `traditionOf` or `pickedIn` reads it as absent", () => {
    const b = wearing(stored("by-tradition", "spell.drip"));
    expect(b.problems).toEqual([]);
    expect(choiceAt(b, "by-tradition")).toMatchObject({
      options: [],
      complete: false,
    });
    for (const id of ["by-pick", "by-song"])
      expect(choiceAt(b, id)).toMatchObject({
        options: everyCantrip,
        picks: [],
        complete: true,
      });
  });

  it("[BUILD-056] a pick for an item's entry is no repeat of what the entry has", () => {
    // The first is the entry's fixed spell, the second the pick of the item's own choice.
    for (const spell of ["spell.warmth", "spell.cinder"]) {
      const b = wearing(stored("more", spell));
      expect(b.problems).toEqual([]);
      expect(choiceAt(b, "more")).toMatchObject({
        picks: [spell],
        complete: true,
      });
      const song = b.sheet.spellcasting.find((e) => e.id === "song");
      expect(song?.spells.find((s) => s.spell === spell)?.sources).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ source: "item.charm" }),
          expect.objectContaining({
            source: "background.fixture",
            picked: true,
          }),
        ]),
      );
    }
  });

  it("[BUILD-056] such a pick is a repeat when the background grants the entry", () => {
    for (const spell of ["spell.warmth", "spell.cinder"]) {
      const b = play(casterJson(), {
        background: [...gifts({ activation: PASSIVE }), ...joining],
        choices: [stored("known", "spell.cinder"), stored("more", spell)],
      });
      expect(b.problems.map((p) => [p.kind, p.key])).toEqual([
        ["illegal-pick", "background.fixture/more@1"],
      ]);
      expect(choiceAt(b, "more")).toMatchObject({ picks: [], complete: false });
    }
  });

  it("[BUILD-056] the same choices read the entries when the background grants them", () => {
    const b = play(casterJson(), {
      background: [...gifts({ activation: PASSIVE }), ...readers],
      choices: [stored("known", "spell.cinder")],
    });
    expect(choiceAt(b, "by-tradition")?.options).toEqual([
      "spell.cinder",
      "spell.spark",
      "spell.steam",
      "spell.warmth",
    ]);
    expect(choiceAt(b, "by-song")).toMatchObject({
      options: ["spell.cinder"],
      complete: false,
    });
  });
});

describe("WHILE_* on an entity that isn't an item", () => {
  it("[BUILD-029] it does nothing, with one data warning per entity", () => {
    const b = play(
      [
        feat("feat.odd", "GENERAL", {}, [
          modifier("a", "PERCEPTION", 1, WORN),
          modifier("b", "PERCEPTION", 1, {
            activation: "ACTIVATION_WHILE_WIELDED",
          }),
        ]),
      ],
      { feats: ["feat.odd"] },
    );
    expect(brief(b)).toEqual([["data", "warning", "feat.odd"]]);
    expect(perception(b).plus).toBe(0);
  });

  it("[BUILD-029] a change of items on it is one warning too, a change of grade included", () => {
    for (const modify of [
      { extraDamage: [{ dice: 1, die: 4 }] },
      { grade: "ITEM_GRADE_TACTICAL" },
    ]) {
      const odd = feat("feat.odd", "GENERAL", {}, [
        { id: "x", ...WORN, modifyItem: { items: {}, ...modify } },
      ]);
      expect(brief(play([odd], { feats: ["feat.odd"] }))).toEqual([
        ["data", "warning", "feat.odd"],
      ]);
    }
  });
});
