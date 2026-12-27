import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { character, type Play } from "../test/fixtures/activate.ts";
import {
  BOUND,
  failingChanges,
  gradeChangers,
  grantChain,
  growth,
  maker,
  makersInABox,
  makersInTheirHosts,
  nestedPacks,
  randomChangers,
  randomGear,
  randomSkills,
  replacements,
  shuffled,
} from "../test/fixtures/speed.ts";
import { bulk } from "../test/fixtures/bulk.ts";
import { slot } from "../test/fixtures/gear.ts";
import { entry } from "../test/fixtures/loadout.ts";
import { change } from "../test/fixtures/strikes.ts";
import { build } from "./build.ts";
import { item } from "./owned.testing.ts";
import type { Build } from "./types.ts";

const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);

/** The builds for the inventory in file order and in another. */
const both = (
  { entities, ...gear }: Play & { readonly entities: readonly JsonObject[] },
  seed: number,
): [Build, Build] => {
  const { file, ruleset } = character(entities, gear);
  const inventory = shuffled(file.inventory, seed);
  return [build(file, ruleset), build({ ...file, inventory }, ruleset)];
};

/** The results that placement decides. */
const resultOf = ({ items, problems, sheet }: Build) => ({
  items,
  problems,
  bulk: sheet.bulk,
});

/** A 53-bit hash (cyrb53). */
function hash(texts: readonly string[]): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (const text of texts)
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i);
      a = Math.imul(a ^ code, 2654435761);
      b = Math.imul(b ^ code, 1597334677);
    }
  a =
    Math.imul(a ^ (a >>> 16), 2246822507) ^
    Math.imul(b ^ (b >>> 13), 3266489909);
  b =
    Math.imul(b ^ (b >>> 16), 2246822507) ^
    Math.imul(a ^ (a >>> 13), 3266489909);
  return ((b & 0x1fffff) * 2 ** 32 + (a >>> 0)).toString(16);
}

describe("the results of placement", () => {
  // What placement decides for made-up gear, in two file orders. Only a change of the rules or of the shape of `Build`
  // may change them.
  it.each([
    ["tight", "16a195e10eb9c2"],
    ["roomy", "10b25258087014"],
  ] as const)(
    "[BUILD-034] %s inventories keep their results",
    (kind, known) => {
      const results = SEEDS.flatMap((seed) =>
        both(randomGear(kind, seed), seed).map((r) =>
          JSON.stringify(resultOf(r)),
        ),
      );
      expect(hash(results)).toBe(known);
    },
  );

  it("[BUILD-034] the file order of items that don't compete changes nothing", () => {
    const sorted = (r: Build) => {
      const { items, problems, bulk } = resultOf(r);
      const inOrder = (values: readonly unknown[]) =>
        values.map((v) => JSON.stringify(v)).toSorted();
      return {
        items: inOrder(
          items.map((i) => ({
            ...i,
            slots: i.slots.map((s) => ({
              ...s,
              occupants: s.occupants.toSorted(),
            })),
          })),
        ),
        problems: inOrder(problems),
        bulk: { ...bulk, lines: inOrder(bulk.lines) },
      };
    };
    for (const seed of SEEDS) {
      const [inFileOrder, reordered] = both(randomGear("roomy", seed), seed);
      expect(sorted(reordered), `seed ${seed}`).toEqual(sorted(inFileOrder));
    }
  });

  it("[BUILD-034] a slot given to an item is given to those based on it too, and to no other", () => {
    const { file, ruleset } = character(
      [
        item("rack"),
        item("finerack", { baseItemId: "item.rack" }),
        item("shelf"),
        maker("smith", "rack", slot("main", "STORAGE")),
      ],
      {
        inventory: ["smith", "rack", "finerack", "shelf"].map((name) =>
          entry(`${name}-1`, { state: "worn" }),
        ),
      },
    );
    const slots = build(file, ruleset).items.map((i) => [
      i.address,
      i.slots.length,
    ]);
    expect(Object.fromEntries(slots)).toEqual({
      "smith-1": 0,
      "rack-1": 1,
      "finerack-1": 1,
      "shelf-1": 0,
    });
  });

  it.each([
    ["the item its giver is in", { host: true }, [1, 0, 0]],
    ["the weapon its giver is in", { weapon: [{ host: true }] }, [1, 0, 0]],
    [
      "the weapon its giver is in and those of a category",
      {
        weapon: [{ host: true }, { categories: ["WEAPON_CATEGORY_MARTIAL"] }],
      },
      [1, 1, 0],
    ],
  ])("[BUILD-034] a slot given to %s, and to no other", (_, items, given) => {
    const weapon = (category: string) => ({
      weapon: { category: `WEAPON_CATEGORY_${category}` },
    });
    const { file, ruleset } = character(
      [
        item("staff", {
          ...weapon("SIMPLE"),
          slots: [slot("grip", "STORAGE")],
        }),
        item("blade", weapon("MARTIAL")),
        item("club", weapon("SIMPLE")),
        item(
          "charm",
          {},
          {
            effects: [
              {
                id: "gives",
                activation: "ACTIVATION_PASSIVE",
                grantSlot: { slot: slot("main", "STORAGE"), items },
              },
            ],
          },
        ),
      ],
      {
        inventory: [
          entry("staff-1", { state: "worn" }),
          entry("blade-1", { state: "worn" }),
          entry("club-1", { state: "worn" }),
          entry("charm-1", { in: "staff-1", slot: "grip" }),
        ],
      },
    );
    const mains = build(file, ruleset).items.map(
      (i) => i.slots.filter(({ id }) => id === "main").length,
    );
    expect(mains.slice(0, 3)).toEqual(given);
  });

  it("[BUILD-034] [BUILD-047] an empty slot that is replaced counts in the slots around it from then on", () => {
    const main = (value: number, ignored?: number) =>
      slot("main", "STORAGE", {
        capacityBulk: bulk(value),
        ...(ignored === undefined ? {} : { ignoredBulk: bulk(ignored) }),
      });
    const { file, ruleset } = character(
      [
        item("pack", { slots: [main(2)] }),
        item("rack", { slots: [main(1, 1)] }),
        item("box", { slots: [slot("main", "STORAGE")] }),
        maker("smith", "rack", main(9)),
        item("brick", { bulk: bulk(3) }),
      ],
      {
        // The rack refuses the brick by its own slot before the smith has a place.
        inventory: [
          entry("pack-1", { state: "worn" }),
          entry("rack-1", { in: "pack-1" }),
          entry("brick-1", { in: "rack-1" }),
          entry("box-1", { state: "worn" }),
          entry("box-2", { in: "box-1" }),
          entry("box-3", { in: "box-2" }),
          entry("box-4", { in: "box-3" }),
          entry("smith-1", { in: "box-4" }),
        ],
      },
    );
    const { items, problems } = build(file, ruleset);
    expect(items.find((i) => i.address === "rack-1")?.slots).toEqual([
      expect.objectContaining({ id: "main", occupants: [] }),
    ]);
    expect(problems).toEqual([
      expect.objectContaining({ kind: "bad-placement", item: "brick-1" }),
    ]);
  });

  it.each([
    ["an item of negligible Bulk", {}],
    ["a part of the body", { weapon: { category: "WEAPON_CATEGORY_UNARMED" } }],
  ])(
    "[BUILD-034] an empty slot of negative capacity refuses %s",
    (_, thing) => {
      const { file, ruleset } = character(
        [
          item("pit", {
            slots: [slot("main", "STORAGE", { capacityBulk: bulk(-1) })],
          }),
          item("thing", thing),
        ],
        {
          inventory: [
            entry("pit-1", { state: "worn" }),
            entry("thing-1", { in: "pit-1" }),
          ],
        },
      );
      const { problems } = build(file, ruleset);
      expect(problems.map(({ message }) => message)).toEqual([
        `"thing-1" can't be in "pit-1": its slot "main" has no room for its Bulk.`,
      ]);
    },
  );
});

describe("the results of changes of grade", () => {
  // Made-up items that change each other's grade, slots and parts, in two file orders. Only a change of the rules or of
  // the shape of `Build` may change them.
  it("[BUILD-048] inventories full of items that change grades keep their results", () => {
    const results = SEEDS.flatMap((seed) =>
      both(randomChangers(seed), seed).map((r) =>
        JSON.stringify({ ...resultOf(r), notes: r.sheet.notes }),
      ),
    );
    expect(hash(results)).toBe("19666e9770c47f");
  });
});

/** All of a build as text, its maps and sets included. */
const textOf = (b: Build): string =>
  JSON.stringify(b, (_, value: unknown) =>
    value instanceof Map || value instanceof Set ? [...value] : value,
  );

describe("the results of skill picks", () => {
  // Whole builds of made-up characters, in two orders of their choices. Only a change of the rules or of the shape of
  // `Build` may change them.
  it("[BUILD-014] characters whose skills are trained again and again keep their results", () => {
    const results = SEEDS.flatMap((seed) => {
      const { file, ruleset } = randomSkills(seed);
      const choices = shuffled(file.choices, seed);
      return [build(file, ruleset), build({ ...file, choices }, ruleset)];
    });
    expect(
      results.filter((b) => b.problems.some((p) => p.kind === "illegal-pick"))
        .length,
    ).toBeGreaterThan(100);
    expect(hash(results.map(textOf))).toBe("111d8d964280ea");
  });

  it("[BUILD-014] characters with gear keep all of their results", () => {
    const results = SEEDS.flatMap((seed) => [
      ...both(randomGear("tight", seed), seed),
      ...both(randomGear("roomy", seed), seed),
      ...both(randomChangers(seed), seed),
    ]);
    expect(hash(results.map(textOf))).toBe("116d03fa8789c9");
  });
});

describe("how build time grows", () => {
  // Each `n` leaves a machine several times as fast above the 5 ms that BUILD-046 asks for.
  it.each([
    ["nested packs of negligible Bulk", nestedPacks("negligible"), 2000],
    ["nested packs without a capacity", nestedPacks("no-capacity"), 2000],
    ["makers of slots in one box", makersInABox, 600],
    [
      "makers of a slot of the item they are in",
      makersInTheirHosts({ host: true }),
      600,
    ],
    [
      "makers of a slot of the named item they are in",
      makersInTheirHosts({ host: true, itemIds: ["item.rack"] }),
      600,
    ],
    [
      "makers of a slot of the weapon they are in",
      makersInTheirHosts({ weapon: [{ host: true }] }),
      600,
    ],
    ["items that each raise the grade of another", gradeChangers, 500],
    ["replacement slots", replacements, 1024],
    ["a chain of grants without prerequisites", grantChain, 200],
    ["effects that can't be computed for a gun", failingChanges(), 600],
    [
      "effects that can't be computed for a gun, beside a match by another trait",
      failingChanges([
        change(
          "other",
          { dieSteps: 1 },
          { itemIds: ["item.other"], traits: [{ name: "sweep" }] },
        ),
      ]),
      600,
    ],
  ] as const)("[BUILD-046] %s", (_, make, n) => {
    const { small, ratio } = growth(make, n);
    expect(small).toBeGreaterThanOrEqual(5);
    expect(ratio).toBeLessThan(BOUND);
  });

  it("[BUILD-046] one uncommon item makes a build take less than three times as long", () => {
    const { entities, ...gear } = randomGear("roomy", 1);
    const [common, uncommon] = ["RARITY_COMMON", "RARITY_UNCOMMON"].map(
      (rarity) => {
        const { file, ruleset } = character(
          [...entities, item("oddity", { bulk: bulk(1) }, { rarity })],
          {
            ...gear,
            inventory: [
              ...gear.inventory,
              entry("oddity-1", { state: "worn" }),
            ],
          },
        );
        return (): Build => build(file, ruleset);
      },
    ) as [() => Build, () => Build];
    expect(common().sheet.bulk.unverified).toBe(false);
    expect(uncommon().sheet.bulk.unverified).toBe(true);
    // Rounds that take turns, so that a slow moment of the machine doesn't fall on one of them alone.
    const time = (run: () => Build): number => {
      const start = Date.now();
      for (let i = 0; i < 50; i++) run();
      return Date.now() - start;
    };
    const ratios = Array.from(
      { length: 21 },
      () => time(uncommon) / time(common),
    ).sort((a, b) => a - b);
    expect(ratios[10]).toBeLessThan(3);
  });
});
