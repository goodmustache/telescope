import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it, vi } from "vitest";
import { play, statOf, type Play } from "../test/fixtures/activate.ts";
import {
  choose,
  feat,
  grantAccess,
  grantFixed,
  grantPicks,
  modifier,
  temporarily,
  trainSkill,
} from "../test/fixtures/build.ts";
import { TEXT_ONLY } from "../test/fixtures/grant-graphs.ts";
import { entry } from "../test/fixtures/loadout.ts";
import { verifiedAccess } from "./access.ts";
import * as assemble from "./assemble.ts";
import * as second from "./graph-second.ts";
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

  it("[BUILD-058] [BUILD-059] the access of a permanent feat may rest on what is held only temporarily", () => {
    const pass = feat("feat.pass", "GENERAL", {}, [
      {
        ...ACCESS,
        when: { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.base" } },
      },
    ]);
    const feats = [feat("feat.base", "GENERAL"), pass];
    const passes = grantFixed("pass", "feat.pass");
    const base = temporarily(grantFixed("base", "feat.base"));
    expect(blade(feats, { background: [passes] })).toBe(true);
    expect(blade(feats, { background: [base, passes] })).toBe(false);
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

  it("[BUILD-049] [BUILD-058] [BUILD-059] a feat that a verified grant gives too counts by that one, in any order", () => {
    const giver = feat("feat.giver", "GENERAL", {}, [
      ACCESS,
      modifier("ac", "AC", 1),
      trainSkill("train", "skill.one"),
      grantFixed("more", "feat.more"),
    ]);
    const more = feat("feat.more", "GENERAL", {}, [modifier("more", "AC", 1)]);
    const doubted = feat("feat.doubted", "GENERAL", TEXT_ONLY, [
      grantFixed("give", "feat.giver"),
    ]);
    const skill = {
      id: "skill.one",
      name: "One",
      skill: { attribute: "ATTRIBUTE_INTELLIGENCE" },
    };
    const doubt = grantFixed("doubt", "feat.doubted");
    const sure = grantFixed("sure", "feat.giver");
    const marks = (background: readonly JsonObject[]) => {
      const { items, sheet } = play([...ARMORY, skill, giver, more, doubted], {
        background,
        inventory: [entry("blade-1")],
      });
      const { stats } = sheet;
      return {
        blade: items.map((i) => i.unverified),
        ac: stats
          .get("ac")
          ?.modifiers.filter((m) => m.source.startsWith("feat."))
          .map((m) => [m.source, m.unverified === true]),
        training: stats
          .get("skill.one")
          ?.base.some((p) => p.unverified === true),
      };
    };
    const verified = {
      blade: [false],
      ac: [
        ["feat.giver", false],
        ["feat.more", false],
      ],
      training: false,
    };
    for (const by of [sure, temporarily(sure)])
      for (const background of [[by], [by, doubt], [doubt, by]])
        expect(marks(background)).toEqual(verified);
    expect(marks([doubt])).toEqual({
      blade: [true],
      ac: [
        ["feat.giver", true],
        ["feat.more", true],
      ],
      training: true,
    });
  });

  it("[BUILD-059] a further grant gives no access when it is unverified itself or stands through itself", () => {
    const giver = feat("feat.giver", "GENERAL", {}, [
      ACCESS,
      grantFixed("back", "feat.back"),
    ]);
    const back = feat("feat.back", "GENERAL", {}, [
      grantFixed("again", "feat.giver"),
    ]);
    const doubted = ["one", "two"].map((name) =>
      feat(`feat.${name}`, "GENERAL", TEXT_ONLY, [
        grantFixed("give", "feat.giver"),
      ]),
    );
    const grants = [grantFixed("a", "feat.one"), grantFixed("b", "feat.two")];
    const by = (entities: readonly JsonObject[], ...more: JsonObject[]) =>
      blade([...entities, ...doubted], { background: [...grants, ...more] });
    expect(by([giver, back])).toBe(true);
    // A verified way to what stands above the feat again.
    expect(by([giver, back], grantFixed("c", "feat.back"))).toBe(false);

    const textOnly = feat("feat.giver", "GENERAL", TEXT_ONLY, [ACCESS]);
    expect(by([textOnly], grantFixed("c", "feat.giver"))).toBe(true);
    expect(
      by([textOnly], {
        id: "c",
        activation: "ACTIVATION_PASSIVE",
        grantEntity: { entityId: "feat.giver", ignorePrerequisites: true },
      }),
    ).toBe(false);
  });

  it("[BUILD-059] a further pick gives no access when it is of an uncommon feat", () => {
    const by = (top: JsonObject): boolean =>
      blade(
        [
          feat("feat.doubted", "GENERAL", TEXT_ONLY, [
            grantFixed("give", "feat.giver"),
          ]),
          feat(
            "feat.giver",
            "GENERAL",
            { repeatable: true },
            [ACCESS, grantFixed("back", "feat.back")],
            top,
          ),
          feat("feat.back", "GENERAL", {}, [
            choose("which", "FEAT"),
            grantPicks("give", "which"),
          ]),
        ],
        {
          background: [
            grantFixed("a", "feat.doubted"),
            grantFixed("b", "feat.back"),
          ],
          choices: [
            { slot: "feat.back/which", level: 1, picks: ["feat.giver"] },
          ],
        },
      );
    expect(by({})).toBe(false);
    expect(by(UNCOMMON)).toBe(true);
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

  describe("an uncommon item that a grant gives from a choice", () => {
    const graded = item(
      "coil",
      {
        weapon: { category: "WEAPON_CATEGORY_MARTIAL" },
        variants: [variant("COMMERCIAL"), variant("TACTICAL")],
      },
      UNCOMMON,
    );
    const TACTICAL = { grade: "ITEM_GRADE_TACTICAL" };
    const coil = (...grants: JsonObject[]) =>
      play([graded], {
        background: [
          grantAccess("access", { grades: ["ITEM_GRADE_TACTICAL"] }),
          choose("which", "ITEM"),
          ...grants,
        ],
        choices: [
          { slot: "background.fixture/which", level: 1, picks: ["item.coil"] },
        ],
      }).items.map(({ unverified: isUnverified }) => isUnverified);

    it("[BUILD-059] is matched at the grade that the grant gives it", () => {
      expect(coil(grantPicks("give", "which", TACTICAL))).toEqual([false]);
      expect(coil(grantPicks("give", "which"))).toEqual([true]);
    });

    it("[BUILD-059] is unverified when one of two grants gives it at a grade without access", () => {
      const at = (...grades: JsonObject[]) =>
        coil(
          ...grades.map((extra, i) => grantPicks(`give-${i}`, "which", extra)),
        );
      expect(at(TACTICAL, {})).toEqual([true, true]);
      expect(at({}, TACTICAL)).toEqual([true, true]);
      expect(at(TACTICAL, TACTICAL)).not.toContain(true);
    });

    it("[BUILD-059] is matched only at the grades of the grants that apply", () => {
      const when = (value: string) => ({
        when: {
          term: { kind: "TERM_KIND_CHOICE_EQUALS", choiceId: "which", value },
        },
      });
      const second = (extra: JsonObject) =>
        coil(grantPicks("give", "which", TACTICAL), {
          ...grantPicks("other", "which"),
          ...extra,
        });
      expect(second(when("item.none"))).toEqual([false]);
      expect(second(when("item.coil"))).toEqual([true, true]);
    });

    it.each(["the file", "a preset"])(
      "[BUILD-049] [BUILD-059] what reads the pick of %s is judged by that grade too",
      (by) => {
        const maker = feat("feat.maker", "GENERAL", {}, [
          choose("which", "ITEM"),
          grantPicks("give", "which", TACTICAL),
          choose("other", "ITEM"),
          grantPicks("give-other", "other"),
          modifier("read", "PERCEPTION", 1, {
            when: {
              term: {
                kind: "TERM_KIND_CHOICE_EQUALS",
                choiceId: "which",
                value: "item.coil",
              },
            },
          }),
        ]);
        const isDoubted = (grade: string, feats: readonly string[]) => {
          const b = play(
            [
              graded,
              maker,
              feat(
                "feat.odd",
                "GENERAL",
                {},
                [modifier("m", "AC", 1)],
                UNCOMMON,
              ),
            ],
            {
              background: [
                grantAccess("access", { grades: [`ITEM_GRADE_${grade}`] }),
                grantFixed(
                  "make",
                  "feat.maker",
                  by === "a preset"
                    ? {
                        presets: [
                          {
                            choiceId: "which",
                            picks: { picks: [{ entityId: "item.coil" }] },
                          },
                        ],
                      }
                    : {},
                ),
              ],
              choices:
                by === "a preset"
                  ? []
                  : [
                      {
                        slot: "feat.maker/which",
                        level: 1,
                        picks: ["item.coil"],
                      },
                    ],
              feats,
            },
          );
          return statOf(b, "perception").modifiers.flatMap((m) =>
            m.source === "feat.maker" ? [m.unverified === true] : [],
          );
        };
        // Another uncommon pick asks for a second walk whatever the access covers.
        for (const feats of [[], ["feat.odd"]]) {
          expect(isDoubted("TACTICAL", feats)).toEqual([false]);
          expect(isDoubted("COMMERCIAL", feats)).toEqual([true]);
        }
      },
    );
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

  describe("what reads the one access of a build", () => {
    const worn = { state: "worn" } as const;
    const ring = (rarity: JsonObject = UNCOMMON) =>
      item("ring", {}, { ...rarity, effects: [modifier("ac", "AC", 1)] });
    const RING = grantAccess("access", { itemIds: ["item.ring"] });

    it("[BUILD-045] [BUILD-049] [BUILD-059] there is no second walk or sheet when access covers every uncommon pick", () => {
      const sheets = vi.spyOn(assemble, "sheetOf");
      const walks = vi.spyOn(second, "verifiedRun");
      const holder = item("holder", {}, { effects: [choose("which", "ITEM")] });
      /** How many sheets a build makes, and whether it walks the graph again. */
      const made = (
        rarity: JsonObject,
        background: readonly JsonObject[],
      ): readonly [number, boolean] => {
        sheets.mockClear();
        walks.mockClear();
        play([ring(rarity), holder], {
          background: [
            ...background,
            choose("which", "ITEM"),
            grantPicks("give", "which"),
          ],
          choices: [
            {
              slot: "background.fixture/which",
              level: 1,
              picks: ["item.ring"],
            },
          ],
          inventory: [
            entry("ring-1", worn),
            entry("holder-1", {
              choices: [
                { slot: "item.holder/which", level: 0, picks: ["item.ring"] },
              ],
            }),
          ],
        });
        return [
          sheets.mock.calls.length,
          walks.mock.results.some(({ value }) => value !== undefined),
        ];
      };
      expect(made({}, [RING])).toEqual([1, false]);
      expect(made(UNCOMMON, [RING])).toEqual([1, false]);
      expect(made(UNCOMMON, [])).toEqual([2, true]);
      vi.restoreAllMocks();
    });

    it("[BUILD-059] the sheet reads the access of the first walk, also where the second one finds more", () => {
      const entities = [
        ring(),
        feat("feat.giver", "GENERAL", {}, [RING]),
        feat("feat.mid", "GENERAL", {}, [grantFixed("give", "feat.giver")]),
        feat("feat.doubted", "GENERAL", TEXT_ONLY, [
          grantFixed("give", "feat.mid"),
        ]),
      ];
      const marks = (...background: JsonObject[]) => {
        const b = play(entities, {
          background,
          inventory: [entry("ring-1", worn)],
        });
        return [
          b.items.map((i) => i.unverified),
          statOf(b, "ac").modifiers.flatMap((m) =>
            m.source === "item.ring" ? [m.unverified === true] : [],
          ),
        ];
      };
      const sure = temporarily(grantFixed("sure", "feat.mid"));
      const doubt = grantFixed("doubt", "feat.doubted");
      expect(marks(sure)).toEqual([[false], [false]]);
      expect(marks(sure, doubt)).toEqual([[true], [true]]);
      expect(marks(doubt, sure)).toEqual([[true], [true]]);
    });

    it("[BUILD-059] access changes neither what is offered nor what is legal", () => {
      const legality = (...background: JsonObject[]) => {
        const b = play(ARMORY, {
          background: [
            ...background,
            choose("common", "ITEM", { rarity: "RARITY_COMMON" }),
            choose("any", "ITEM"),
          ],
          choices: ["common", "any"].map((name) => ({
            slot: `background.fixture/${name}`,
            level: 1,
            picks: ["item.blade"],
          })),
        });
        return {
          options: b.choices.map(({ key, options }) => [key, options]),
          problems: b.problems,
        };
      };
      const plain = legality();
      expect(plain.problems).not.toEqual([]);
      expect(plain.options.flat(2)).toContain("item.blade");
      expect(legality(ACCESS)).toEqual(plain);
    });
  });

  it("[BUILD-048] [BUILD-059] an item that the walk skips gives no access", () => {
    const { run } = own([...ARMORY, origin(ACCESS)], {});
    const given = (skipped: boolean) =>
      verifiedAccess(
        { ...run, instances: run.instances.map((i) => ({ ...i, skipped })) },
        run.instances.map(() => false),
      );
    expect(given(false)).toHaveLength(1);
    expect(given(true)).toEqual([]);
  });
});
