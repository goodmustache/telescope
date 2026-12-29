import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import {
  feat,
  modifier,
  starterChoices,
  starterEntities,
} from "../test/fixtures/build.ts";
import {
  entity,
  fixtureBundle,
  fixtureCharacter,
  fixtureRuleset,
} from "../test/fixtures/index.ts";
import { kinds, spend } from "../test/fixtures/credits.ts";
import { gun } from "../test/fixtures/strikes.ts";
import { build } from "./build.ts";
import type { State } from "./state.ts";
import { item } from "./owned.testing.ts";
import type {
  AreaAttack,
  Build,
  ModifierLine,
  Sheet,
  SpeedStat,
  Stat,
  Strike,
} from "./types.ts";
import { removedItemBonuses } from "./variants.ts";

const variant = (automation: string | undefined): JsonObject =>
  entity("variant.fixture-paragon", {
    variant: {},
    ...(automation === undefined ? {} : { automation }),
    effects: [
      {
        id: "extra",
        activation: "ACTIVATION_PASSIVE",
        grantFeatSlot: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
      },
    ],
  });

const keen = feat("feat.keen", "GENERAL", {}, [
  modifier("keen", "PERCEPTION", 1),
]);

const run = (v: JsonObject, picks = true): Build => {
  const ruleset = fixtureRuleset(
    fixtureBundle([...starterEntities(), v, keen]),
  );
  const choices = [
    ...starterChoices(),
    ...(picks
      ? [
          {
            slot: "variant.fixture-paragon/extra",
            level: 1,
            picks: ["feat.keen"],
          },
        ]
      : []),
  ];
  return build(
    fixtureCharacter(ruleset, {
      choices,
      variants: ["variant.fixture-paragon"],
    }),
    ruleset,
  );
};

describe("variants", () => {
  it("[BUILD-028] a fully automated variant's grantFeatSlot opens a feat slot whose feat applies", () => {
    const b = run(variant("AUTOMATION_FULL"));
    expect(b.problems).toEqual([]);
    expect(b.sheet.reliable).toBe(true);
    expect(
      b.choices.find((c) => c.key === "variant.fixture-paragon/extra@1"),
    ).toMatchObject({
      grantor: "variant.fixture-paragon",
      picks: ["feat.keen"],
      complete: true,
    });
    expect(
      b.sheet.stats.get("perception")?.modifiers.map((m) => m.source),
    ).toContain("feat.keen");
  });

  it("[BUILD-028] a variant whose automation is partial or unset is one variant-not-automated problem and an unreliable sheet", () => {
    breaksRule("enum.not_in");
    for (const automation of [
      "AUTOMATION_PARTIAL",
      "AUTOMATION_NONE",
      "AUTOMATION_UNSPECIFIED",
    ]) {
      const b = run(variant(automation));
      expect(b.problems).toMatchObject([
        {
          kind: "variant-not-automated",
          severity: "warning",
          entityId: "variant.fixture-paragon",
        },
      ]);
      expect(b.sheet.reliable).toBe(false);
    }
  });

  it("[BUILD-028] an active variant id the ruleset lacks is one data problem", () => {
    const ruleset = fixtureRuleset(fixtureBundle(starterEntities()));
    const b = build(
      fixtureCharacter(ruleset, {
        choices: starterChoices(),
        variants: ["variant.absent"],
      }),
      ruleset,
    );
    expect(b.problems).toMatchObject([
      { kind: "data", entityId: "variant.absent" },
    ]);
    expect(b.sheet.reliable).toBe(true);
  });
});

const plain = (id: string, removesItemBonuses = true): JsonObject =>
  entity(id, {
    automation: "AUTOMATION_FULL",
    variant: { removesItemBonuses },
  });

/** An item bonus on Perception, or whatever `modifier` in `extra` says. */
const sight = (value: number, extra: JsonObject = {}): JsonObject => {
  const m = modifier("sight", "PERCEPTION", value);
  return {
    ...m,
    ...extra,
    modifier: {
      ...(m["modifier"] as JsonObject),
      bonusType: "BONUS_TYPE_ITEM",
    },
  };
};

const REMOVED = ["item-bonus-removed"];

describe("a variant that removes item bonuses", () => {
  const lens = (...effects: JsonObject[]) => item("lens", {}, { effects });
  const at = (
    entities: readonly JsonObject[],
    variants: readonly string[] = ["variant.plain"],
  ): Build =>
    spend(
      [plain("variant.plain"), plain("variant.keeps", false), ...entities],
      {
        inventory: [{ id: "lens-1", item: "item.lens", quantity: 1 }],
        variants,
      },
    );

  it("[BUILD-028] one problem and an unreliable sheet, with the numbers as they are", () => {
    const b = at(
      [
        lens(sight(1), modifier("sharp", "PERCEPTION", 1), {
          ...sight(2),
          id: "more",
        }),
        plain("variant.other"),
      ],
      ["variant.plain", "variant.other"],
    );
    expect(b.problems).toEqual([
      {
        kind: "item-bonus-removed",
        severity: "warning",
        entityId: "variant.other",
        message: expect.stringMatching(/item bonus/i),
      },
    ]);
    expect(b.sheet.reliable).toBe(false);
    expect(
      b.sheet.stats
        .get("perception")
        ?.modifiers.find((m) => m.effectId === "more"),
    ).toMatchObject({ value: 2, status: "applied" });
  });

  it("[BUILD-028] nothing without such a variant or without an item bonus", () => {
    for (const b of [
      at([lens(sight(1))], []),
      at([lens(sight(1))], ["variant.keeps"]),
      at([lens(modifier("sharp", "PERCEPTION", 1), sight(-1))]),
    ]) {
      expect(kinds(b)).toEqual([]);
      expect(b.sheet.reliable).toBe(true);
    }
  });

  it("[BUILD-028] a situational item bonus counts, and one without a known value", () => {
    const toggled = { activation: "ACTIVATION_TOGGLED", toggleId: "sight" };
    expect(kinds(at([lens(sight(1, toggled))]))).toEqual(REMOVED);
    const b = at([lens(sight(0, toggled))]);
    expect(kinds(b)).toEqual(REMOVED);
    expect(kinds(at([lens(sight(-1, toggled))]))).toEqual([]);
    expect(kinds(at([lens(sight(0))]))).toEqual([]);
  });

  const bonusTo = (
    target: string,
    value: number,
    extra: JsonObject = {},
  ): JsonObject => {
    const m = sight(value, extra);
    return {
      ...m,
      modifier: {
        ...(m["modifier"] as JsonObject),
        selector: { target: `SELECTOR_TARGET_${target}` },
      },
    };
  };

  it("[BUILD-028] an item bonus to initiative counts, and a penalty doesn't", () => {
    const quick = (value: number, extra?: JsonObject) =>
      lens(bonusTo("INITIATIVE", value, extra));
    const toggled = { activation: "ACTIVATION_TOGGLED", toggleId: "sight" };
    const b = at([quick(1)]);
    expect(kinds(b)).toEqual(REMOVED);
    expect(b.sheet.reliable).toBe(false);
    expect(kinds(at([quick(1, toggled)]))).toEqual(REMOVED);
    expect(kinds(at([quick(-1)]))).toEqual([]);
    expect(kinds(at([quick(-1, toggled)]))).toEqual([]);
    expect(kinds(at([quick(1)], []))).toEqual([]);
  });

  it("[BUILD-028] a Strike's item bonus counts, and armor's own AC doesn't", () => {
    const suit = { armor: { category: "ARMOR_CATEGORY_LIGHT", acBonus: 2 } };
    const wearing = (...effects: JsonObject[]) => {
      const b = spend(
        [
          plain("variant.plain"),
          gun("gun", { damage: { dice: 1, die: 6 } }),
          item("suit", suit, { effects }),
          entity("weapon-group.beam", { weaponGroup: {} }),
        ],
        {
          inventory: [
            { id: "gun-1", item: "item.gun", quantity: 1, state: "wielded" },
            { id: "suit-1", item: "item.suit", quantity: 1, state: "worn" },
          ],
          variants: ["variant.plain"],
        },
      );
      expect(b.sheet.strikes.length).toBeGreaterThan(0);
      expect(
        b.sheet.stats
          .get("ac")
          ?.modifiers.filter((m) => m.source === "item.suit")
          .map((m) => m.effectId),
      ).toContain("item:ac-bonus");
      return kinds(b);
    };
    expect(wearing()).toEqual([]);
    for (const target of ["STRIKE_ATTACK", "STRIKE_DAMAGE", "AC"])
      expect([target, wearing(bonusTo(target, 3))]).toEqual([target, REMOVED]);
    // Hit Points are neither a roll nor a DC.
    const hp = spend(
      [
        plain("variant.plain"),
        item("suit", suit, { effects: [bonusTo("HP_MAX", 3)] }),
      ],
      {
        inventory: [
          { id: "suit-1", item: "item.suit", quantity: 1, state: "worn" },
        ],
        variants: ["variant.plain"],
      },
    );
    expect(
      hp.sheet.stats
        .get("hp.max")
        ?.modifiers.filter((m) => m.source === "item.suit")
        .map((m) => `${m.value} ${m.bonusType} ${m.status}`),
    ).toEqual(["3 item applied"]);
    expect(kinds(hp)).toEqual([]);
  });

  // Each number alone, which a whole build can't give, so these sheets are made by hand.
  const line = (more: Partial<ModifierLine> = {}): ModifierLine => ({
    value: 1,
    bonusType: "item",
    source: "item.lens",
    effectId: "aim",
    status: "applied",
    ...more,
  });
  const stat = (id: string, ...modifiers: ModifierLine[]): Stat => ({
    id,
    total: 0,
    base: [],
    modifiers,
    notes: [],
    unverified: false,
  });
  const base = spend([plain("variant.plain")]).sheet;
  const state = {
    granted: new Map([["variant.plain", {}]]),
    entities: new Map(
      [
        ...fixtureRuleset(
          fixtureBundle([...starterEntities(), plain("variant.plain")]),
        ).entities,
      ].map(([id, r]) => [id, r.entity]),
    ),
  } as unknown as State;
  const check = (change: Partial<Sheet>) => {
    const { problems, reliable } = removedItemBonuses(
      { ...base, ...change },
      state,
    );
    expect(reliable).toBe(problems.length === 0);
    return problems.map((p) => p.kind);
  };
  const strike = (attack: Stat, bonus: Stat) =>
    ({ attack, damage: { dice: 1, die: 6, bonus } }) as unknown as Strike;

  it("[BUILD-028] reads every stat, initiative, Strike and area attack, and no maximum Hit Points, Speed or limit", () => {
    const none = stat("none", line({ bonusType: "status" }));
    const some = stat("some", line());
    const speed = (s: Stat) => new Map([["s", s as SpeedStat]]);
    const area = (a: Partial<AreaAttack>) => ({
      areaAttacks: [{ name: "Sample", ...a } as AreaAttack],
    });
    const damage = (bonus: Stat) =>
      ({ damage: { bonus } }) as unknown as Partial<AreaAttack>;
    const limits = (max: Stat) => ({
      limits: {
        ...base.limits,
        implants: { ...base.limits.implants, max },
      },
    });
    const changes = (s: Stat): Partial<Sheet>[] => [
      { stats: new Map([["s", s]]) },
      { initiative: s.modifiers.map((m) => ({ ...m, unverified: false })) },
      { strikes: [strike(none, none), strike(s, none)] },
      { strikes: [strike(none, s)] },
      area({ dc: s }),
      area(damage(s)),
    ];
    // Only bonuses to rolls and DCs are item bonuses the variant replaces.
    const ignored = (s: Stat): Partial<Sheet>[] => [
      { speeds: speed(s) },
      { stats: new Map([["hp.max", { ...s, id: "hp.max" }]]) },
      limits(s),
      { bulk: { ...base.bulk, encumbered: s } },
      { bulk: { ...base.bulk, maximum: s } },
    ];
    expect(changes(some).map(check)).toEqual(changes(some).map(() => REMOVED));
    expect(ignored(some).map(check)).toEqual(ignored(some).map(() => []));
    expect(changes(none).map(check)).toEqual(changes(none).map(() => []));
    expect(check(Object.assign({}, ...changes(some)))).toEqual(REMOVED);
    expect(check(area({}))).toEqual([]);
  });

  it("[BUILD-028] armor's own AC is kept, and no other item bonus", () => {
    const own = line({ value: 4, effectId: "item:ac-bonus" });
    const ac = (...lines: ModifierLine[]) =>
      check({ stats: new Map([["ac", stat("ac", ...lines)]]) });
    expect(ac(own)).toEqual([]);
    expect(ac(own, line({ status: "suppressed" }))).toEqual([]);
    expect(ac(own, line({ value: 5 }))).toEqual(REMOVED);
    expect(ac(own, line({ status: "situational" }))).toEqual(REMOVED);
    expect(
      check({ strikes: [strike(stat("attack", own), stat("damage"))] }),
    ).toEqual(REMOVED);
    expect(
      check({ stats: new Map([["save.reflex", stat("save.reflex", own)]]) }),
    ).toEqual(REMOVED);
  });
});
