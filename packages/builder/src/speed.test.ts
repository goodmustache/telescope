import { describe, expect, it } from "vitest";
import { character } from "../test/fixtures/activate.ts";
import {
  BOUND,
  conditions,
  failingChanges,
  gradeChangers,
  grantChain,
  growth,
  makersInABox,
  makersInTheirHosts,
  nestedPacks,
  randomGear,
  replacements,
} from "../test/fixtures/speed.ts";
import { bulk } from "../test/fixtures/bulk.ts";
import { entry } from "../test/fixtures/loadout.ts";
import { change } from "../test/fixtures/strikes.ts";
import { build } from "./build.ts";
import { item } from "./owned.testing.ts";
import type { Build } from "./types.ts";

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
    ["replacement slots", replacements, 1024],
    ["a chain of grants without prerequisites", grantChain, 200],
    ["effects that read a proficiency", conditions(), 200],
    [
      "effects that read a proficiency, beside one temporary gain",
      conditions({ lent: true }),
      200,
    ],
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
    // The closest to its bound, so it runs last of these, after the heaviest other files are done.
    ["items that each raise the grade of another", gradeChangers, 500],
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
