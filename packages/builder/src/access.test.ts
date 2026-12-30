import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { play, type Play } from "../test/fixtures/activate.ts";
import {
  choose,
  feat,
  grantAccess,
  grantFixed,
  grantPicks,
} from "../test/fixtures/build.ts";
import { TEXT_ONLY } from "../test/fixtures/grant-graphs.ts";
import { entry } from "../test/fixtures/loadout.ts";
import { verifiedAccess } from "./access.ts";
import { withItemPicks } from "./item-choices.ts";
import { item, origin, own, variant } from "./owned.testing.ts";

const weapon = (category: string): JsonObject => ({
  weapon: { category: `WEAPON_CATEGORY_${category}` },
});
const UNCOMMON = { rarity: "RARITY_UNCOMMON" };
const MARTIAL = { weapon: [{ categories: ["WEAPON_CATEGORY_MARTIAL"] }] };
const ARMORY = [
  item("plain", weapon("MARTIAL")),
  item("blade", weapon("MARTIAL"), UNCOMMON),
  item("relic", weapon("MARTIAL"), { rarity: "RARITY_RARE" }),
  item("legend", weapon("MARTIAL"), { rarity: "RARITY_UNIQUE" }),
  item("club", weapon("SIMPLE"), UNCOMMON),
];
const ACCESS = grantAccess("access", MARTIAL);

/** The items that the build lists as unverified. */
const unverified = (entities: readonly JsonObject[], how: Play): string[] =>
  play([...ARMORY, ...entities], how).items.flatMap((i) =>
    i.unverified ? [i.address] : [],
  );

/** Whether buying `item.blade` stays unverified with these feats and effects of the background. */
const blade = (feats: readonly JsonObject[], how: Play = {}): boolean =>
  unverified(feats, { ...how, inventory: [entry("blade-1")] }).length > 0;

describe("GrantAccess [BUILD-059]", () => {
  it("[BUILD-059] a bought uncommon item that it matches is verified; a rarer one and one it doesn't match aren't", () => {
    const inventory = ["plain", "blade", "relic", "legend", "club"].map(
      (name) => entry(`${name}-1`),
    );
    expect(unverified([], { inventory })).toEqual([
      "blade-1",
      "relic-1",
      "legend-1",
      "club-1",
    ]);
    expect(unverified([], { inventory, background: [ACCESS] })).toEqual([
      "relic-1",
      "legend-1",
      "club-1",
    ]);
  });

  it("[BUILD-059] a picked uncommon item that it matches is verified; a rarer one and one it doesn't match aren't", () => {
    const picked = (name: string, ...background: JsonObject[]): string[] =>
      unverified([], {
        background: [
          ...background,
          choose("which", "ITEM"),
          grantPicks("give", "which"),
        ],
        choices: [
          {
            slot: "background.fixture/which",
            level: 1,
            picks: [`item.${name}`],
          },
        ],
      });
    expect(picked("plain")).toEqual([]);
    expect(picked("blade")).toEqual(["granted:item.blade"]);
    expect(picked("blade", ACCESS)).toEqual([]);
    for (const name of ["relic", "legend", "club"])
      expect(picked(name, ACCESS)).toEqual([`granted:item.${name}`]);
  });

  it("[BUILD-059] an uncommon pick of another kind stays unverified", () => {
    const b = play(
      [
        feat(
          "feat.odd",
          "GENERAL",
          {},
          [grantFixed("give", "item.plain")],
          UNCOMMON,
        ),
        ...ARMORY,
      ],
      { background: [grantAccess("access", {})], feats: ["feat.odd"] },
    );
    expect(b.items.map((i) => i.unverified)).toEqual([true]);
  });

  it("[BUILD-059] an uncommon item in place of a granted one is verified with access", () => {
    const upgraded = (...background: JsonObject[]): string[] =>
      unverified([], {
        background: [...background, grantFixed("give", "item.plain")],
        grantedGear: [{ of: "granted:item.plain", item: "item.blade" }],
      });
    expect(upgraded()).toEqual(["granted:item.plain"]);
    expect(upgraded(ACCESS)).toEqual([]);
  });

  it("[BUILD-059] a feat that is uncommon or unverified, or stands through such a one, gives none", () => {
    const how = { feats: ["feat.giver"] };
    const giver = (body: JsonObject = {}, top: JsonObject = {}) =>
      feat("feat.giver", "GENERAL", body, [ACCESS], top);
    expect(blade([giver()], how)).toBe(false);
    expect(blade([giver({}, UNCOMMON)], how)).toBe(true);
    expect(blade([giver(TEXT_ONLY)], how)).toBe(true);

    const through = (body: JsonObject = {}, top: JsonObject = {}) => [
      feat("feat.giver", "GENERAL", body, [grantFixed("a", "feat.mid")], top),
      feat("feat.mid", "GENERAL", {}, [grantFixed("b", "feat.end")]),
      feat("feat.end", "GENERAL", {}, [ACCESS]),
    ];
    expect(blade(through(), how)).toBe(false);
    expect(blade(through({}, UNCOMMON), how)).toBe(true);
    expect(blade(through(TEXT_ONLY), how)).toBe(true);
  });

  it("[BUILD-059] an uncommon feat that a fixed grant gives does give access", () => {
    expect(
      blade([feat("feat.giver", "GENERAL", {}, [ACCESS], UNCOMMON)], {
        background: [grantFixed("give", "feat.giver")],
      }),
    ).toBe(false);
  });

  it("[BUILD-059] it gives none when its condition is false", () => {
    const when = (level: number): JsonObject => ({
      ...ACCESS,
      when: {
        compare: {
          lhs: { ref: { kind: "REF_KIND_LEVEL" } },
          op: "COMPARE_OP_GE",
          rhs: { constant: level },
        },
      },
    });
    expect(blade([], { background: [when(1)] })).toBe(false);
    expect(blade([], { background: [when(2)] })).toBe(true);
  });

  it("[BUILD-059] it covers the uncommon item that its own match reads", () => {
    const own = grantAccess("access", { weapon: [{ fromChoice: "which" }] });
    const how = (name: string): Play => ({
      background: [own, choose("which", "ITEM")],
      choices: [
        { slot: "background.fixture/which", level: 1, picks: [`item.${name}`] },
      ],
    });
    expect(blade([], how("blade"))).toBe(false);
    expect(blade([], how("club"))).toBe(true);
  });

  it("[BUILD-059] an item is matched at the grade the file gives it, not one an effect changes it to", () => {
    const graded = item(
      "coil",
      {
        weapon: { category: "WEAPON_CATEGORY_MARTIAL" },
        variants: [variant("COMMERCIAL"), variant("TACTICAL")],
      },
      UNCOMMON,
    );
    const coil = (grade: string | undefined, ...more: JsonObject[]) =>
      unverified([graded], {
        background: [
          grantAccess("access", { grades: ["ITEM_GRADE_TACTICAL"] }),
          ...more,
        ],
        inventory: [entry("coil-1", grade === undefined ? {} : { grade })],
      });
    const upgrade = {
      id: "upgrade",
      activation: "ACTIVATION_PASSIVE",
      modifyItem: {
        items: { itemIds: ["item.coil"] },
        grade: "ITEM_GRADE_TACTICAL",
      },
    };
    expect(coil(undefined)).toEqual(["coil-1"]);
    expect(coil("tactical")).toEqual([]);
    expect(coil(undefined, upgrade)).toEqual(["coil-1"]);
  });

  it("[BUILD-059] an uncommon pick in a choice of an owned item is verified with access", () => {
    const holder = item("holder", {}, { effects: [choose("which", "ITEM")] });
    const picks = (name: string, ...effects: JsonObject[]) => {
      const r = own([...ARMORY, holder, origin(...effects)], {
        inventory: [
          entry("holder-1", {
            choices: [
              { slot: "item.holder/which", level: 0, picks: [`item.${name}`] },
            ],
          }),
        ],
      });
      const access = verifiedAccess(
        r.run,
        r.run.instances.map(() => false),
      );
      const state = withItemPicks(r.items, r.run.state, true, access);
      return [...state.choicePicks.values()].flat();
    };
    expect(picks("blade")).not.toContain("item.blade");
    expect(picks("blade", ACCESS)).toContain("item.blade");
    expect(picks("club", ACCESS)).not.toContain("item.club");
  });
});
