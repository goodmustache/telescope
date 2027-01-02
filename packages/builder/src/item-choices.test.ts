import type { JsonObject } from "@bufbuild/protobuf";
import { ItemGrade } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { Choice } from "@telescope/character";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import {
  choose,
  feat,
  grantFixed,
  grantPicks,
  modifier,
  temporarily,
} from "../test/fixtures/build.ts";
import { entity, printedInReprint } from "../test/fixtures/index.ts";
import { itemChoices, withItemPicks } from "./item-choices.ts";
import { type Gear, item, origin, own, upgrade } from "./owned.testing.ts";
import { toChoices } from "./slots.ts";
import type { BuildProblem, Pick } from "./types.ts";

const PASSIVE = "ACTIVATION_PASSIVE";
const ITEM = "ENTITY_KIND_ITEM";

const weapon = (name: string, category: string, body: JsonObject = {}) =>
  item(name, { weapon: { category: `WEAPON_CATEGORY_${category}` }, ...body });
const weapons = () => [
  weapon("blade", "MARTIAL"),
  weapon("cannon", "ADVANCED"),
  weapon("club", "SIMPLE"),
  item("lamp"),
];

const set = (id: string, options: JsonObject, extra: JsonObject = {}) => ({
  id,
  activation: PASSIVE,
  choiceSet: { id, ...options },
  ...extra,
});
const options = (...ids: string[]): JsonObject => ({
  optionList: { options: ids.map((id) => ({ id, label: id })) },
});
const listed = (...ids: string[]): JsonObject => ({ explicit: { ids } });

/** An item with the given effects. */
const gadget = (effects: JsonObject[], body: JsonObject = {}) =>
  item("gadget", body, { effects });
const bought = (
  id: string,
  name: string,
  picks: Readonly<Record<string, readonly Pick[]>> = {},
  extra: object = {},
) => ({
  id,
  item: `item.${name}`,
  state: "carried" as const,
  choices: Object.entries(picks).map(([slot, p]) => ({
    slot: `item.${name}/${slot}`,
    level: 0,
    picks: [...p],
  })),
  ...extra,
});

const brief = (problems: readonly BuildProblem[]) =>
  problems.map((p) => [p.kind, p.key, p.pick]);

function choicesOf(
  jsons: readonly JsonObject[],
  gear: Gear,
  address = "gadget-1",
) {
  const r = own(jsons, gear);
  return itemChoices(r.get(address), withItemPicks(r.items, r.run.state));
}

/** The choices of one `item.gadget` with the given effects and stored picks. */
const gadgetWith = (
  effects: JsonObject[],
  picks: Readonly<Record<string, readonly Pick[]>> = {},
  more: JsonObject[] = [],
) =>
  choicesOf([gadget(effects), ...more], {
    inventory: [bought("gadget-1", "gadget", picks)],
  });

describe("item choices", () => {
  it("[BUILD-035] a choice opens with the item's slot and address, and takes the entry's picks", () => {
    const r = gadgetWith([set("mode", options("loud", "quiet"))], {
      mode: [{ option: "loud" }],
    });
    expect(r.problems).toEqual([]);
    expect(r.choices).toHaveLength(1);
    expect(r.choices[0]).toMatchObject({
      key: "gadget-1>item.gadget/mode@1",
      slot: "item.gadget/mode",
      via: "gadget-1",
      options: [{ option: "loud" }, { option: "quiet" }],
      picks: [{ option: "loud" }],
      complete: true,
    });
    expect([...r.picks]).toEqual([
      ["gadget-1>item.gadget/mode@1", [{ option: "loud" }]],
    ]);
  });

  describe("languages already known", () => {
    const talk = (id: string, grantLanguage: JsonObject): JsonObject => ({
      id,
      activation: PASSIVE,
      grantLanguage,
    });
    const one = { choiceCount: { constant: 1 } };
    /** The choices of one gadget whose language pick is Hum, beside a background with `effects` and a feat's `guest`. */
    const beside = (
      effects: JsonObject[],
      picked = "language.hum",
      guest: JsonObject[] = [],
      gadgetBody: JsonObject = {},
      gadgetEffects = [talk("talk", one)],
      entry: object = {},
    ) =>
      choicesOf(
        [
          origin(...effects),
          feat("feat.guest", "SKILL", {}, guest),
          gadget(gadgetEffects, gadgetBody),
          item("radio", {}, { effects: [talk("talk", one)] }),
          ...["hum", "tap"].map((name) =>
            entity(`language.${name}`, { language: {} }),
          ),
        ],
        {
          inventory: [
            bought("a-radio", "radio", { talk: ["language.hum"] }),
            bought("gadget-1", "gadget", { talk: ["language.hum"] }, entry),
          ],
          choices: [
            {
              slot:
                guest.length === 0 ? "background.gear/more" : "feat.guest/more",
              level: 1,
              picks: [picked],
            },
          ],
        },
      );
    const refused = [["illegal-pick", "gadget-1>item.gadget/talk@1", 0]];

    it("[BUILD-063] an item's pick is refused when a fixed grant or a pick gives the language for good", () => {
      const fixed = beside([talk("gift", { fixed: ["language.hum"] })]);
      expect(brief(fixed.problems)).toEqual(refused);
      expect(fixed.choices.map((c) => c.picks)).toEqual([[]]);
      expect(brief(beside([talk("more", one)]).problems)).toEqual(refused);
      expect(
        brief(beside([talk("more", one)], "language.tap").problems),
      ).toEqual([]);
    });

    it("[BUILD-063] an item offers no permanent language that the character knows or picks, and one that another item picks", () => {
      const offered = (...args: Parameters<typeof beside>) =>
        beside(...args).choices.map((c) => c.options);
      const both = ["language.hum", "language.tap"];
      expect(offered([talk("gift", { fixed: ["language.hum"] })])).toEqual([
        ["language.tap"],
      ]);
      expect(offered([talk("more", one)], "language.tap")).toEqual([
        ["language.hum"],
      ]);
      expect(offered([])).toEqual([both]);
      expect(
        offered(
          [temporarily(grantFixed("guest", "feat.guest"))],
          "language.tap",
          [talk("more", one)],
        ),
      ).toEqual([both]);
    });

    it("[BUILD-026] [BUILD-049] an uncommon pick of an item is verified where the effect allows it", () => {
      const verified = (grant: JsonObject) => {
        const r = own(
          [
            gadget([talk("talk", { ...one, ...grant })]),
            entity("language.secret", {
              language: {},
              rarity: "RARITY_UNCOMMON",
            }),
          ],
          {
            inventory: [
              bought("gadget-1", "gadget", { talk: ["language.secret"] }),
            ],
          },
        );
        return withItemPicks(r.items, r.run.state, true).choicePicks.get(
          "gadget-1>item.gadget/talk@1",
        );
      };
      expect(verified({ allowsUncommon: true })).toEqual(["language.secret"]);
      expect(verified({})).toEqual([]);
    });

    it("[BUILD-063] a temporary language refuses no item's pick", () => {
      const guest = [temporarily(grantFixed("guest", "feat.guest"))];
      for (const lent of [
        talk("gift", { fixed: ["language.hum"] }),
        talk("more", one),
      ])
        expect(brief(beside(guest, "language.hum", [lent]).problems)).toEqual(
          [],
        );
    });

    it("[BUILD-063] a language slot of the item's grade is judged too", () => {
      const graded = beside(
        [talk("gift", { fixed: ["language.hum"] })],
        "language.tap",
        [],
        {
          variants: [
            {
              grade: "ITEM_GRADE_ADVANCED",
              level: 1,
              effects: [talk("talk", one)],
            },
          ],
        },
        [],
        { grade: "advanced" },
      );
      expect(brief(graded.problems)).toEqual(refused);
    });
  });

  it("[BUILD-026] an open language pick neither offers nor takes a reprinted language", () => {
    const tongues = [
      entity("language.hum", { language: {} }),
      printedInReprint(entity("language.old", { language: {} })),
    ];
    const talk = (grantLanguage: JsonObject) => ({
      id: "talk",
      activation: PASSIVE,
      grantLanguage,
    });
    const r = gadgetWith(
      [talk({ choiceCount: { constant: 1 } })],
      { talk: ["language.old"] },
      tongues,
    );
    expect(r.choices.map((c) => [c.options, c.picks])).toEqual([
      [["language.hum"], []],
    ]);
    expect(brief(r.problems)).toEqual([
      ["illegal-pick", "gadget-1>item.gadget/talk@1", 0],
    ]);
  });

  it("[BUILD-035] options that stand for a trait keep their picks", () => {
    const traits = {
      optionList: {
        options: ["agile", "reach"].map((name) => ({
          id: name,
          label: name,
          trait: { name },
        })),
      },
    };
    const r = gadgetWith([set("trait", traits)], {
      trait: [{ option: "reach" }],
    });
    expect(r.problems).toEqual([]);
    expect(r.choices[0]?.picks).toEqual([{ option: "reach" }]);
  });

  it("[BUILD-035] an unanswered choice is open and incomplete, without a problem", () => {
    const r = gadgetWith([set("mode", options("loud"))]);
    expect(r.problems).toEqual([]);
    expect(r.choices.map((c) => [c.picks, c.complete])).toEqual([[[], false]]);
  });

  it("[BUILD-035] each choice of a chain listed in reverse reads the pick of the next", () => {
    const among = (id: string, matchesChoice: string) =>
      set(id, { filter: { kind: ITEM, matchesChoice } });
    const r = gadgetWith(
      [
        among("third", "second"),
        among("second", "first"),
        set("first", { filter: { kind: ITEM } }),
      ],
      { first: ["item.club"], second: ["item.club"], third: ["item.club"] },
      weapons(),
    );
    expect(r.problems).toEqual([]);
    expect(r.choices.map((c) => c.picks)).toEqual([
      ["item.club"],
      ["item.club"],
      ["item.club"],
    ]);
  });

  it("[BUILD-035][BUILD-016] a choice that waits for one with no option is complete", () => {
    const martial = { weapon: [{ categories: ["WEAPON_CATEGORY_MARTIAL"] }] };
    const r = gadgetWith([
      set("second", { filter: { kind: ITEM, matchesChoice: "first" } }),
      set("first", { filter: { kind: ITEM, item: martial } }),
    ]);
    expect(r.choices.map((c) => [c.options, c.complete])).toEqual([
      [[], true],
      [[], true],
    ]);
  });

  it("[BUILD-035] two copies of one item keep their own picks", () => {
    const r = own([gadget([set("mode", options("loud", "quiet"))])], {
      inventory: [
        bought("a", "gadget", { mode: [{ option: "loud" }] }),
        bought("b", "gadget", { mode: [{ option: "quiet" }] }),
      ],
    });
    const picked = (address: string) => [
      ...itemChoices(r.get(address), r.run.state).picks,
    ];
    expect(picked("a")).toEqual([
      ["a>item.gadget/mode@1", [{ option: "loud" }]],
    ]);
    expect(picked("b")).toEqual([
      ["b>item.gadget/mode@1", [{ option: "quiet" }]],
    ]);
  });

  it("[BUILD-035] an illegal pick is one problem with the item's address", () => {
    const r = gadgetWith([set("mode", options("loud"))], {
      mode: [{ option: "bright" }],
    });
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatchObject({
      kind: "illegal-pick",
      item: "gadget-1",
      key: "gadget-1>item.gadget/mode@1",
      pick: 0,
    });
    expect([...r.picks.values()]).toEqual([[]]);
  });

  it("[BUILD-035] a choice opens for an item that is not in use, unless its `when` is false", () => {
    const worn = set("mode", options("loud"), {
      activation: "ACTIVATION_WHILE_EQUIPPED",
    });
    const when = (id: string) => ({
      term: { kind: "TERM_KIND_HAS_ENTITY", value: id },
    });
    const open = (effect: JsonObject, picks = {}) => {
      const r = gadgetWith([effect], picks, [
        origin(),
        entity("feat.lost", { feat: {} }),
      ]);
      return [r.choices.length, brief(r.problems)];
    };
    expect(open(worn)).toEqual([1, []]);
    expect(open({ ...worn, when: when("background.gear") })).toEqual([1, []]);
    expect(
      open({ ...worn, when: { term: { kind: "TERM_KIND_TOGGLE_ACTIVE" } } }),
    ).toEqual([1, []]);
    expect(open({ ...worn, when: when("feat.lost") })).toEqual([0, []]);
    expect(
      open(
        { ...worn, when: when("feat.lost") },
        { mode: [{ option: "loud" }] },
      ),
    ).toEqual([0, [["orphaned-pick", "item.gadget/mode@0", undefined]]]);
  });

  it("[BUILD-035] a choice reads the item's other picks, whichever comes first", () => {
    const all = set("all", listed("item.blade", "item.club"));
    const one = set("one", {
      filter: { kind: ITEM, matchesChoice: "all" },
    });
    for (const effects of [
      [all, one],
      [one, all],
    ]) {
      const r = gadgetWith(
        effects,
        { all: ["item.club"], one: ["item.club"] },
        weapons(),
      );
      expect(r.problems).toEqual([]);
      expect(r.choices.find((c) => c.slot === "item.gadget/one")).toMatchObject(
        { options: ["item.club"], picks: ["item.club"] },
      );
    }
    const chosen = {
      term: {
        kind: "TERM_KIND_CHOICE_OPTION",
        choiceId: "mode",
        value: "loud",
      },
    };
    const extra = set("extra", options("x"), { when: chosen });
    const mode = set("mode", options("loud", "quiet"));
    const slots = (option: string) =>
      gadgetWith([extra, mode], { mode: [{ option }] }).choices.map(
        (c) => c.slot,
      );
    expect(slots("loud")).toEqual(["item.gadget/extra", "item.gadget/mode"]);
    expect(slots("quiet")).toEqual(["item.gadget/mode"]);

    const closed = gadgetWith(
      [set("extra", options("x"), { when: { not: chosen } }), mode],
      { mode: [{ option: "loud" }], extra: [{ option: "x" }] },
    );
    expect([...closed.picks.keys()]).toEqual(["gadget-1>item.gadget/mode@1"]);
    expect(brief(closed.problems)).toEqual([
      ["orphaned-pick", "item.gadget/extra@0", undefined],
    ]);
  });

  it("[BUILD-035] a choice without an id, or with another's, does not open: one data problem", () => {
    breaksRule("string.pattern");
    const nameless = gadgetWith([set("", options("x"))]);
    expect(nameless.choices).toEqual([]);
    expect(brief(nameless.problems)).toEqual([["data", undefined, undefined]]);
    expect(nameless.problems[0]?.item).toBe("gadget-1");

    const twice = gadgetWith(
      [set("mode", options("x")), set("mode", options("y"))],
      { mode: [{ option: "x" }] },
    );
    expect(twice.choices).toEqual([]);
    expect(brief(twice.problems)).toEqual([
      ["data", "gadget-1>item.gadget/mode@1", undefined],
    ]);
  });

  it("[BUILD-035] a custom item, and one the ruleset lacks, open nothing and add no problem", () => {
    const r = own([], {
      inventory: [
        { id: "own-1", custom: { name: "Thing" } },
        bought("gone-1", "gone", { mode: [{ option: "x" }] }),
      ],
    });
    for (const address of ["own-1", "gone-1"])
      expect(itemChoices(r.get(address), r.run.state)).toEqual({
        choices: [],
        picks: new Map(),
        problems: [],
      });
  });

  it("[BUILD-035] an item on a companion opens nothing", () => {
    const r = choicesOf([gadget([set("mode", options("loud"))])], {
      inventory: [
        {
          id: "gadget-1",
          item: "item.gadget",
          in: "companion:rex",
          choices: [
            { slot: "item.gadget/mode", level: 0, picks: [{ option: "loud" }] },
          ],
        },
      ],
    });
    expect(r).toEqual({ choices: [], picks: new Map(), problems: [] });
  });

  describe("stored picks no choice takes", () => {
    it("[BUILD-035] a stored pick of a custom item is one orphaned-pick", () => {
      const r = own([], {
        inventory: [
          {
            id: "own-1",
            custom: { name: "Thing" },
            choices: [
              { slot: "item.gadget/mode", level: 0, picks: [{ option: "x" }] },
            ],
          },
        ],
      });
      const { choices, picks, problems } = itemChoices(
        r.get("own-1"),
        r.run.state,
      );
      expect([choices, picks.size]).toEqual([[], 0]);
      expect(problems).toMatchObject([
        {
          kind: "orphaned-pick",
          key: "item.gadget/mode@0",
          item: "own-1",
        },
      ]);
    });

    it("[BUILD-035] an entry at another level answers nothing and is one orphaned-pick", () => {
      const at = (level: number, option: string): Choice => ({
        slot: "item.gadget/mode",
        level,
        picks: [{ option }],
      });
      const answered = (...choices: Choice[]) => {
        const r = choicesOf([gadget([set("mode", options("loud", "quiet"))])], {
          inventory: [{ ...bought("gadget-1", "gadget"), choices }],
        });
        return [r.choices[0]?.picks, brief(r.problems)];
      };
      const orphan = ["orphaned-pick", "item.gadget/mode@1", undefined];
      expect(answered(at(1, "loud"))).toEqual([[], [orphan]]);
      for (const both of [
        [at(0, "quiet"), at(1, "loud")],
        [at(1, "loud"), at(0, "quiet")],
      ])
        expect(answered(...both)).toEqual([[{ option: "quiet" }], [orphan]]);
      // The problem of the entry at level 0 does not hide the other entry.
      expect(answered(at(0, "bright"), at(1, "loud"))).toEqual([
        [],
        [["illegal-pick", "gadget-1>item.gadget/mode@1", 0], orphan],
      ]);
    });

    it("[BUILD-035] a chain of entries is read in step with its length, whatever its order", () => {
      const reads = (length: number) => {
        let count = 0;
        let via = "item.gadget/pick@0";
        const chain: Choice[] = [];
        for (let i = 0; i < length; i++) {
          const own = via;
          chain.unshift({
            slot: "feat.x/y",
            level: 0,
            get via() {
              count += 1;
              return own;
            },
            picks: [{ option: "x" }],
          });
          via = `${own}>feat.x/y@0`;
        }
        expect(withVia(...chain).map(([kind]) => kind)).toEqual(
          chain.map(() => "orphaned-pick"),
        );
        return count;
      };
      expect(reads(80)).toBeLessThanOrEqual(2 * reads(40));
    });

    it("[BUILD-035] picks of a choice the item lacks are one orphaned-pick, and an empty entry is none", () => {
      const r = gadgetWith([], { mode: [{ option: "a" }, { option: "b" }] });
      expect(brief(r.problems)).toEqual([
        ["orphaned-pick", "item.gadget/mode@0", undefined],
      ]);
      expect(r.problems[0]).toMatchObject({
        severity: "error",
        item: "gadget-1",
      });
      expect(gadgetWith([], { mode: [] }).problems).toEqual([]);
    });

    const withVia = (...more: Choice[]) =>
      brief(
        choicesOf([gadget([set("pick", listed("item.blade"))]), ...weapons()], {
          inventory: [
            {
              ...bought("gadget-1", "gadget"),
              choices: [
                ...more,
                { slot: "item.gadget/pick", level: 0, picks: ["item.blade"] },
              ],
            },
          ],
        }).problems,
      );
    const under = (via: string, slot = "item.blade/mode"): Choice => ({
      slot,
      level: 0,
      via,
      picks: [{ option: "x" }],
    });

    it("[BUILD-035] a via that names no open choice is one bad-via", () => {
      expect(withVia(under("item.gadget/none@0"))).toEqual([
        ["bad-via", "item.gadget/none@0>item.blade/mode@0", undefined],
      ]);
      // An entry with a via never answers the item's own choice of the same slot.
      expect(withVia(under("item.gadget/none@0", "item.gadget/pick"))).toEqual([
        ["bad-via", "item.gadget/none@0>item.gadget/pick@0", undefined],
      ]);
    });

    it("[BUILD-035] a via that names an open choice, or one under it, is one orphaned-pick", () => {
      expect(withVia(under("item.gadget/pick@0"))).toEqual([
        ["orphaned-pick", "item.gadget/pick@0>item.blade/mode@0", undefined],
      ]);
      const first = under("item.gadget/pick@0");
      const second = under("item.gadget/pick@0>item.blade/mode@0", "feat.x/y");
      const third = under(`${second.via}>feat.x/y@0`, "feat.z/y");
      for (const order of [
        [first, second, third],
        [third, second, first],
      ])
        expect(withVia(...order).map(([kind]) => kind)).toEqual([
          "orphaned-pick",
          "orphaned-pick",
          "orphaned-pick",
        ]);
    });

    it("[BUILD-035] what depends on a choice with a problem gets none of its own", () => {
      const r = choicesOf(
        [gadget([set("mode", options("x")), set("mode", options("y"))])],
        {
          inventory: [
            {
              ...bought("gadget-1", "gadget", { mode: [{ option: "x" }] }),
              choices: [
                {
                  slot: "item.gadget/mode",
                  level: 0,
                  picks: [{ option: "x" }],
                },
                under("item.gadget/mode@0"),
                under("item.gadget/mode@0>item.blade/mode@0", "feat.x/y"),
              ],
            },
          ],
        },
      );
      expect(brief(r.problems)).toEqual([
        ["data", "gadget-1>item.gadget/mode@1", undefined],
      ]);
    });
  });

  describe("presets", () => {
    const preset = (choiceId: string, value: JsonObject) => ({
      presets: [{ choiceId, ...value }],
    });
    const fixed = { picks: { picks: [{ entityId: "item.club" }] } };
    /** A box with a gadget built in; both have the choice `favorite`. */
    const box = (value: JsonObject) => [
      item(
        "box",
        {
          builtIn: [
            {
              id: "part",
              itemId: "item.gadget",
              ...preset("favorite", value),
            },
          ],
        },
        { effects: [choose("favorite", "ITEM")] },
      ),
      gadget([choose("favorite", "ITEM")]),
      ...weapons(),
    ];

    it("[BUILD-035] a preset answers its choice, and a pick for that choice is one illegal-pick", () => {
      const open = (choices: Choice[]) =>
        choicesOf(
          box(fixed),
          {
            inventory: [bought("box-1", "box")],
            grantedGear: [{ of: "box-1+part", choices }],
          },
          "box-1+part",
        );
      const filled = open([]);
      expect(filled.problems).toEqual([]);
      expect(filled.choices[0]).toMatchObject({
        picks: ["item.club"],
        complete: true,
      });
      const refused = open([
        { slot: "item.gadget/favorite", level: 0, picks: ["item.blade"] },
      ]);
      expect(brief(refused.problems)).toEqual([
        ["illegal-pick", "box-1+part>item.gadget/favorite@1", 0],
      ]);
      expect([...refused.picks.values()]).toEqual([["item.club"]]);
    });

    it("[BUILD-035] a preset that reads an unanswered choice leaves its own open", () => {
      expect(
        choicesOf(
          box({ fromChoice: "favorite" }),
          { inventory: [bought("box-1", "box")] },
          "box-1+part",
        ).choices,
      ).toMatchObject([{ picks: [], complete: false }]);
    });

    describe("a preset that reads a choice with no pick", () => {
      const reads = { fromChoice: "favorite" };
      const none = { kind: ITEM, item: { itemIds: ["item.none"] } };
      const divided = {
        op: {
          operator: "OPERATOR_DIV_FLOOR",
          args: [{ constant: 1 }, { constant: 0 }],
        },
      };
      /** A box with `effects`, whose gadget part takes its choice from the box's `favorite`. */
      const boxWith = (effects: JsonObject[]) => [
        item(
          "box",
          {
            builtIn: [
              {
                id: "part",
                itemId: "item.gadget",
                ...preset("favorite", reads),
              },
            ],
          },
          { effects },
        ),
        gadget([
          choose("favorite", "ITEM"),
          set("second", { filter: { kind: ITEM, matchesChoice: "favorite" } }),
        ]),
        ...weapons(),
      ];
      const hosts: [string, JsonObject[], boolean][] = [
        ["has an option", [choose("favorite", "ITEM")], false],
        ["has no option", [set("favorite", { filter: none })], true],
        [
          "has a count of 0",
          [set("favorite", { filter: { kind: ITEM }, count: { constant: 0 } })],
          true,
        ],
        [
          "has a count that cannot be computed",
          [set("favorite", { filter: { kind: ITEM }, count: divided })],
          false,
        ],
        [
          "shares its id with another",
          [choose("favorite", "ITEM"), choose("favorite", "ITEM")],
          false,
        ],
        [
          "waits for one that has no option",
          [
            set("favorite", { filter: { kind: ITEM, matchesChoice: "first" } }),
            set("first", { filter: none }),
          ],
          true,
        ],
        [
          "waits for one that has an option",
          [
            set("favorite", { filter: { kind: ITEM, matchesChoice: "first" } }),
            choose("first", "ITEM"),
          ],
          false,
        ],
        ["is not open", [], true],
      ];

      it.each(hosts)(
        "[BUILD-016][BUILD-035] of a host: that choice %s",
        (_, effects, complete) => {
          const r = choicesOf(
            boxWith(effects),
            { inventory: [bought("box-1", "box")] },
            "box-1+part",
          );
          expect(r.problems).toEqual([]);
          expect(r.choices.map((c) => [c.picks, c.complete])).toEqual([
            [[], complete],
            [[], complete],
          ]);
        },
      );

      it.each(hosts)(
        "[BUILD-016][BUILD-035] of a granted host: that choice %s",
        (_, effects, complete) => {
          const r = choicesOf(
            [origin(grantFixed("give", "item.box")), ...boxWith(effects)],
            {},
            "granted:item.box+part",
          );
          expect(r.choices.map((c) => [c.picks, c.complete])).toEqual([
            [[], complete],
            [[], complete],
          ]);
        },
      );

      it.each(hosts)(
        "[BUILD-016] of the grantor, in the graph: that choice %s",
        (_, effects, complete) => {
          const r = own([
            origin(
              ...effects,
              grantFixed("give", "item.gadget", preset("favorite", reads)),
            ),
            ...boxWith([]),
          ]);
          expect(
            toChoices(r.run.defs, r.run.state)
              .filter((c) => c.grantor === "item.gadget")
              .map((c) => [c.picks, c.complete]),
          ).toEqual([
            [[], complete],
            [[], complete],
          ]);
        },
      );

      it("[BUILD-016][BUILD-035] a part of a part follows the presets up to the first choice", () => {
        const chain = (effects: JsonObject[]) =>
          choicesOf(
            [
              item(
                "crate",
                {
                  builtIn: [
                    {
                      id: "box",
                      itemId: "item.box",
                      ...preset("favorite", reads),
                    },
                  ],
                },
                { effects },
              ),
              ...boxWith([choose("favorite", "ITEM")]),
            ],
            { inventory: [bought("crate-1", "crate")] },
            "crate-1+box+part",
          ).choices.map((c) => c.complete);
        expect(chain([choose("favorite", "ITEM")])).toEqual([false, false]);
        expect(chain([set("favorite", { filter: none })])).toEqual([
          true,
          true,
        ]);
      });
    });

    it("[BUILD-035][BUILD-016] a choice that waits for a preset is complete once the preset is settled", () => {
      breaksRule("repeated.min_items");
      const waits = (value: JsonObject) =>
        choicesOf(
          [
            ...box(value).filter((json) => json["id"] !== "item.gadget"),
            gadget([
              choose("favorite", "ITEM"),
              set("second", {
                filter: { kind: ITEM, matchesChoice: "favorite" },
              }),
            ]),
          ],
          { inventory: [bought("box-1", "box")] },
          "box-1+part",
        ).choices.map((c) => [c.options, c.complete]);
      expect(waits({ fromChoice: "favorite" })).toEqual([
        [[], false],
        [[], false],
      ]);
      expect(waits({ deityDivineSkill: true })).toEqual([
        [[], false],
        [[], false],
      ]);
      expect(waits({ picks: { picks: [] } })).toEqual([
        [[], true],
        [[], true],
      ]);
    });

    it("[BUILD-035] a part of a granted item reads the choice the graph opened for that item", () => {
      const r = own(
        [
          origin(grantFixed("give", "item.box")),
          ...box({ fromChoice: "favorite" }),
        ],
        {
          choices: [
            {
              slot: "item.box/favorite",
              level: 1,
              picks: ["item.club"],
            },
          ],
        },
      );
      expect(r.run.problems).toEqual([]);
      const part = r.get("granted:item.box+part");
      expect(itemChoices(part, r.run.state).choices).toMatchObject([
        { picks: ["item.club"], complete: true },
      ]);
    });

    it("[BUILD-035] a part's preset reads the choice of its host, and changes the grade of what was picked there", () => {
      const grade = (picked: string) => {
        const [host = {}, , ...rest] = box({ fromChoice: "favorite" });
        return own(
          [
            host,
            gadget([
              choose("favorite", "ITEM"),
              upgrade("TACTICAL", { weapon: [{ fromChoice: "favorite" }] }),
            ]),
            ...rest,
          ],
          {
            inventory: [
              bought("box-1", "box", { favorite: [picked] }),
              bought("blade-1", "blade"),
            ],
          },
        ).get("blade-1").grade;
      };
      expect(grade("item.blade")).toBe(ItemGrade.TACTICAL);
      expect(grade("item.club")).not.toBe(ItemGrade.TACTICAL);
    });
  });

  describe("a granted item", () => {
    const choiceSets = [set("mode", options("loud", "quiet"))];
    const granted = (gear: Gear, more: JsonObject[] = []) =>
      own(
        [
          origin(grantFixed("give", "item.gadget")),
          gadget(choiceSets),
          item("widget", {}, { effects: choiceSets }),
          ...more,
        ],
        gear,
      );

    it("[BUILD-035] an item of the graph does not open its choices again", () => {
      const r = granted({});
      expect(r.run.defs.map((d) => d.slot)).toContain("item.gadget/mode");
      expect(itemChoices(r.get("granted:item.gadget"), r.run.state)).toEqual({
        choices: [],
        picks: new Map(),
        problems: [],
      });
    });

    it("[BUILD-035] a replaced item opens the choices of its replacement, and a pick nothing uses is no problem", () => {
      const r = granted({
        grantedGear: [
          {
            of: "granted:item.gadget",
            item: "item.widget",
            choices: [
              {
                slot: "item.widget/mode",
                level: 0,
                picks: [{ option: "quiet" }],
              },
              {
                slot: "item.gadget/mode",
                level: 0,
                picks: [{ option: "loud" }],
              },
            ],
          },
        ],
      });
      const open = itemChoices(r.get("granted:item.gadget"), r.run.state);
      expect(open.problems).toEqual([]);
      expect(open.choices.map((c) => [c.key, c.picks])).toEqual([
        ["granted:item.gadget>item.widget/mode@1", [{ option: "quiet" }]],
      ]);
    });
  });
});

describe("owned picks", () => {
  const owned = { filter: { kind: ITEM, owned: true } };
  const blades = (): JsonObject[] => weapons();

  it("[BUILD-035][BUILD-016] an owned pick of an item's choice changes that copy alone; an item pick every copy", () => {
    const grades = (choice: JsonObject, pick: Pick) => {
      const r = own(
        [
          gadget([
            set("favorite", choice),
            upgrade("TACTICAL", { weapon: [{ fromChoice: "favorite" }] }),
          ]),
          ...blades(),
        ],
        {
          inventory: [
            bought("blade-1", "blade"),
            bought("blade-2", "blade"),
            bought("gadget-1", "gadget", { favorite: [pick] }),
          ],
        },
      );
      expect(r.problems.map((p) => p.kind)).not.toContain("data");
      return ["blade-1", "blade-2"].map(
        (a) => r.get(a).grade === ItemGrade.TACTICAL,
      );
    };
    expect(grades(owned, { owned: "blade-2" })).toEqual([false, true]);
    expect(grades({ filter: { kind: ITEM } }, "item.blade")).toEqual([
      true,
      true,
    ]);
  });

  it("[BUILD-035][BUILD-048] an owned pick of the character's choice changes that copy alone", () => {
    const r = own(
      [
        origin(
          set("favorite", owned),
          upgrade("TACTICAL", { weapon: [{ fromChoice: "favorite" }] }),
        ),
        ...blades(),
      ],
      {
        inventory: [bought("blade-1", "blade"), bought("blade-2", "blade")],
        choices: [
          {
            slot: "background.gear/favorite",
            level: 1,
            picks: [{ owned: "blade-2" }],
          },
        ],
      },
    );
    expect(r.run.problems).toEqual([]);
    expect(r.get("blade-1").grade).not.toBe(ItemGrade.TACTICAL);
    expect(r.get("blade-2").grade).toBe(ItemGrade.TACTICAL);
  });

  it("[BUILD-035] of two copies whose picks must differ, the first by address keeps a shared one", () => {
    const r = own(
      [
        gadget([
          set("favorite", {
            ...listed("item.blade", "item.club"),
            distinctAcrossInstances: true,
          }),
        ]),
        ...blades(),
      ],
      {
        inventory: [
          bought("b", "gadget", { favorite: ["item.club"] }),
          bought("a", "gadget", { favorite: ["item.club"] }),
        ],
      },
    );
    const { choicePicks } = withItemPicks(r.items, r.run.state);
    expect(choicePicks.get("a>item.gadget/favorite@1")).toEqual(["item.club"]);
    expect(choicePicks.get("b>item.gadget/favorite@1")).toEqual([]);
  });

  describe("the order of copies", () => {
    const distinct = gadget([
      set("favorite", {
        ...listed("item.blade", "item.club"),
        distinctAcrossInstances: true,
      }),
    ]);
    /** What each item keeps on the state that holds every item's picks, which is what its effects read. */
    const settled = (r: ReturnType<typeof own>) => {
      const state = withItemPicks(r.items, r.run.state);
      return Object.fromEntries(
        r.items
          .filter((i) => !i.viaGraph && i.entity?.id === "item.gadget")
          .map((i) => {
            const { picks, problems } = itemChoices(i, state);
            for (const [key, kept] of picks)
              expect(state.choicePicks.get(key)).toEqual(kept);
            return [i.address, [...picks.values(), brief(problems)]];
          }),
      );
    };
    const refused = (kind: string, address: string) => [
      [],
      [[kind, `${address}>item.gadget/favorite@1`, 0]],
    ];

    it.each(["saber-2", "saber+grip", "saber0"])(
      "[BUILD-035][BUILD-016] of saber and %s, the address that sorts first keeps a shared pick",
      (second) => {
        const r = own([distinct, ...blades()], {
          inventory: [
            bought(second, "gadget", { favorite: ["item.club"] }),
            bought("saber", "gadget", { favorite: ["item.club"] }),
          ],
        });
        expect(settled(r)).toEqual({
          saber: [["item.club"], []],
          [second]: refused("illegal-pick", second),
        });
      },
    );

    it("[BUILD-035][BUILD-017] a feat two items pick stays with the first address", () => {
      const r = own(
        [gadget([choose("favorite", "FEAT")]), feat("feat.x", "GENERAL")],
        {
          inventory: [
            bought("saber-2", "gadget", { favorite: ["feat.x"] }),
            bought("saber", "gadget", { favorite: ["feat.x"] }),
          ],
        },
      );
      expect(settled(r)).toEqual({
        saber: [["feat.x"], []],
        "saber-2": refused("duplicate-feat", "saber-2"),
      });
    });

    it("[BUILD-035][BUILD-016] a granted copy keeps its pick before a bought one, whatever the address", () => {
      const r = own(
        [origin(grantFixed("give", "item.gadget")), distinct, ...blades()],
        {
          inventory: [bought("a", "gadget", { favorite: ["item.club"] })],
          choices: [
            { slot: "item.gadget/favorite", level: 1, picks: ["item.club"] },
          ],
        },
      );
      expect(r.run.state.choicePicks.get("item.gadget/favorite@1")).toEqual([
        "item.club",
      ]);
      expect(settled(r)).toEqual({ a: refused("illegal-pick", "a") });
    });
  });

  it("[BUILD-035] an item's picks are judged as often for many matched items as for one", () => {
    const judgings = (blades: number) => {
      let reads = 0;
      const r = own(
        [
          gadget([
            set("favorite", { filter: { kind: ITEM } }),
            upgrade("TACTICAL", { weapon: [{ fromChoice: "favorite" }] }),
          ]),
          ...weapons(),
        ],
        {
          inventory: [
            {
              ...bought("gadget-1", "gadget"),
              choices: [
                {
                  slot: "item.gadget/favorite",
                  level: 0,
                  get picks() {
                    reads += 1;
                    return ["item.blade"];
                  },
                },
              ],
            },
            ...Array.from({ length: blades }, (_, i) =>
              bought(`blade-${i}`, "blade"),
            ),
          ],
        },
      );
      expect(r.get("blade-0").grade).toBe(ItemGrade.TACTICAL);
      return reads;
    };
    expect(judgings(50)).toBe(judgings(1));
  });
});

describe("owned filters of the character's choices", () => {
  const favorite = (filter: JsonObject, extra: JsonObject = {}) =>
    origin(set("favorite", { filter: { kind: ITEM, ...filter }, ...extra }));
  const inventory = [
    bought("club-1", "club"),
    bought("blade-2", "blade"),
    bought("blade-1", "blade"),
    { id: "own-1", custom: { name: "Thing" } },
    bought("gone-1", "gone"),
  ];
  const judged = (background: JsonObject, pick?: Pick) => {
    const r = own([background, ...weapons()], {
      inventory,
      choices:
        pick === undefined
          ? []
          : [{ slot: "background.gear/favorite", level: 1, picks: [pick] }],
    });
    const def = r.run.defs.find((d) => d.slot === "background.gear/favorite");
    return {
      options: def?.options(),
      picks: r.run.state.choicePicks.get("background.gear/favorite@1"),
      kinds: r.run.problems.map((p) => p.kind),
      messages: r.run.problems.map((p) => p.message),
    };
  };

  it("[BUILD-016] an owned filter offers the entries it fits, in file order, and no custom or missing item", () => {
    expect(judged(favorite({ owned: true })).options).toEqual([
      { owned: "club-1" },
      { owned: "blade-2" },
      { owned: "blade-1" },
    ]);
    const martial = { weapon: [{ categories: ["WEAPON_CATEGORY_MARTIAL"] }] };
    expect(judged(favorite({ owned: true, item: martial })).options).toEqual([
      { owned: "blade-2" },
      { owned: "blade-1" },
    ]);
  });

  it("[BUILD-017] a pick of a deleted entry is one orphaned-pick; one the filter or the choice refuses one illegal-pick", () => {
    const martial = favorite({
      owned: true,
      item: { weapon: [{ categories: ["WEAPON_CATEGORY_MARTIAL"] }] },
    });
    expect(judged(martial, { owned: "blade-1" })).toMatchObject({
      picks: [{ owned: "blade-1" }],
      kinds: [],
    });
    const refused = (background: JsonObject, pick: Pick) => {
      const { picks, kinds } = judged(background, pick);
      expect(picks).toEqual([]);
      return kinds;
    };
    expect(refused(martial, { owned: "sold-1" })).toEqual(["orphaned-pick"]);
    expect(refused(martial, { owned: "club-1" })).toEqual(["illegal-pick"]);
    expect(refused(martial, { owned: "own-1" })).toEqual(["illegal-pick"]);
    expect(judged(martial, { owned: "own-1" }).messages).toEqual([
      expect.stringContaining("custom item"),
    ]);
    expect(refused(martial, "item.blade")).toEqual(["illegal-pick"]);
    expect(refused(favorite({}), { owned: "blade-1" })).toEqual([
      "illegal-pick",
    ]);
    expect(refused(favorite({}), { owned: "sold-1" })).toEqual([
      "illegal-pick",
    ]);
    // collectOwned reports the missing item (BUILD-033).
    expect(refused(martial, { owned: "gone-1" })).toEqual([]);
  });

  it("[BUILD-016] an entry is judged at the grade of the file, else its default, with what it holds", () => {
    const graded = item("blade", {
      builtIn: [{ id: "grip", itemId: "item.grip" }],
      variants: [
        { grade: "ITEM_GRADE_COMMERCIAL", level: 1 },
        {
          grade: "ITEM_GRADE_ADVANCED",
          level: 9,
          traits: [{ name: "fixture" }],
        },
      ],
    });
    const offered = (filter: JsonObject) => {
      const r = own(
        [
          origin(
            set("favorite", { filter: { kind: ITEM, owned: true, ...filter } }),
          ),
          graded,
          item("lamp"),
          item("grip"),
        ],
        {
          inventory: [
            bought("blade-1", "blade"),
            bought("blade-2", "blade", {}, { grade: "advanced" }),
            { id: "lamp-1", item: "item.lamp", in: "blade-2" },
          ],
        },
      );
      return r.run.defs[0]?.options();
    };
    expect(offered({ maxLevel: { constant: 1 } })).not.toContainEqual({
      owned: "blade-2",
    });
    expect(offered({ maxLevel: { constant: 1 } })).toContainEqual({
      owned: "blade-1",
    });
    const advanced = { item: { grades: ["ITEM_GRADE_ADVANCED"] } };
    expect(offered(advanced)).toEqual([{ owned: "blade-2" }]);
    const commercial = { item: { grades: ["ITEM_GRADE_COMMERCIAL"] } };
    expect(offered(commercial)).toEqual([{ owned: "blade-1" }]);
    expect(offered({ traits: ["fixture"] })).toEqual([{ owned: "blade-2" }]);
    const holds = (id: string) => ({ item: { hasInstalledIds: [id] } });
    expect(offered(holds("item.lamp"))).toEqual([{ owned: "blade-2" }]);
    expect(offered(holds("item.grip"))).toEqual([
      { owned: "blade-1" },
      { owned: "blade-2" },
    ]);
  });

  it("[BUILD-016] matchesChoice reads owned picks by entry", () => {
    const r = own(
      [
        origin(
          set("two", {
            count: { constant: 2 },
            filter: { kind: ITEM, owned: true },
          }),
          set("favorite", {
            filter: { kind: ITEM, owned: true, matchesChoice: "two" },
          }),
        ),
        ...weapons(),
      ],
      {
        inventory,
        choices: [
          {
            slot: "background.gear/two",
            level: 1,
            picks: [{ owned: "blade-1" }],
          },
        ],
      },
    );
    expect(
      r.run.defs.find((d) => d.slot === "background.gear/favorite")?.options(),
    ).toEqual([{ owned: "blade-1" }]);
  });

  it("[BUILD-017] a refused owned pick grants nothing", () => {
    const r = own(
      [
        origin(choose("favorite", "FEAT"), grantPicks("give", "favorite")),
        feat("feat.x", "GENERAL", {}, [modifier("m", "AC", 1)]),
        ...weapons(),
      ],
      {
        inventory,
        choices: [
          {
            slot: "background.gear/favorite",
            level: 1,
            picks: [{ owned: "blade-1" }],
          },
        ],
      },
    );
    expect(r.run.problems.map((p) => p.kind)).toEqual(["illegal-pick"]);
  });
});
