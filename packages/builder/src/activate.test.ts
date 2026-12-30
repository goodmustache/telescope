import type { JsonObject } from "@bufbuild/protobuf";
import type { InventoryEntry, ItemState } from "@telescope/character";
import { describe, expect, it } from "vitest";
import { character, linesOf, play, statOf } from "../test/fixtures/activate.ts";
import {
  choose,
  feat,
  grantFixed,
  modifier,
  trainSkill,
  whileStowed,
} from "../test/fixtures/build.ts";
import { contentsWork, slot } from "../test/fixtures/gear.ts";
import { entity } from "../test/fixtures/index.ts";
import { entry } from "../test/fixtures/loadout.ts";
import { build } from "./build.ts";
import { compareStrings } from "./keys.ts";
import { item, variant } from "./owned.testing.ts";
import type { Build } from "./types.ts";

const during = (activation: string): JsonObject => ({
  activation: `ACTIVATION_${activation}`,
});
const gear = (items: JsonObject, extra: JsonObject = {}): JsonObject => ({
  term: { kind: "TERM_KIND_GEAR", items, ...extra },
});
const FREE: JsonObject = {
  compare: {
    lhs: { ref: { kind: "REF_KIND_FREE_HANDS" } },
    op: "COMPARE_OP_GE",
    rhs: { constant: 2 },
  },
};
const PLAY: JsonObject = {
  term: { kind: "TERM_KIND_TOGGLE_ACTIVE", value: "attuned" },
};
const PLAIN = { constant: 1 };
const ZERO = { constant: 0 };
const ERROR: JsonObject = {
  op: { operator: "OPERATOR_DIV_FLOOR", args: [PLAIN, ZERO] },
};

/** An item whose one effect adds 1 to Perception while `activation` holds. */
const charm = (activation: string, extra: JsonObject = {}): JsonObject =>
  item(
    "charm",
    {},
    {
      effects: [
        modifier("m", "PERCEPTION", 1, { ...during(activation), ...extra }),
      ],
    },
  );
const brief = (b: Build) =>
  b.problems.map((p) => [p.kind, p.severity, p.item ?? p.entityId]);
const sorted = (b: Build): string[] =>
  brief(b)
    .map((line) => line.join(" "))
    .toSorted(compareStrings);
/** Perception over the starter character's. */
const plus = (b: Build): number =>
  statOf(b, "perception").total - statOf(play([]), "perception").total;
const one = (
  state: ItemState,
  rest: Partial<InventoryEntry> = {},
): { inventory: InventoryEntry[] } => ({
  inventory: [entry("charm-1", { state, ...rest })],
});
const prerequisite = (id: string, when: JsonObject): JsonObject =>
  feat(id, "GENERAL", { prerequisites: when });
const trainedIn = (key: string): JsonObject => ({
  term: {
    kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
    selector: { target: "SELECTOR_TARGET_SKILL", key },
    rank: "PROFICIENCY_RANK_TRAINED",
  },
});

describe("an item's effects by its state", () => {
  const states: ItemState[] = [
    "worn",
    "held",
    "wielded",
    "carried",
    "implanted",
    "elsewhere",
  ];
  const on = (activation: string) =>
    states.filter((state) => {
      const b = play([charm(activation)], one(state));
      expect(b.problems.filter((p) => p.kind === "data")).toEqual([]);
      return plus(b) === 1;
    });

  it("[BUILD-029] WHILE_HELD applies held and wielded, WHILE_WIELDED only wielded", () => {
    expect(on("WHILE_HELD")).toEqual(["held", "wielded"]);
    expect(on("WHILE_WIELDED")).toEqual(["wielded"]);
  });

  it("[BUILD-029] WHILE_EQUIPPED and PASSIVE apply in every state but elsewhere, implanted included", () => {
    const all = states.filter((s) => s !== "elsewhere");
    expect(on("WHILE_EQUIPPED")).toEqual(all);
    expect(on("PASSIVE")).toEqual(all);
  });

  it("[BUILD-029] WHILE_INVESTED applies only when invested and worn, held, wielded or implanted", () => {
    expect(on("WHILE_INVESTED")).toEqual([]);
    expect(
      states.filter(
        (state) =>
          plus(
            play([charm("WHILE_INVESTED")], one(state, { invested: true })),
          ) === 1,
      ),
    ).toEqual(["worn", "held", "wielded", "implanted"]);
  });

  it("[BUILD-029] a toggled effect is a situational line, and none while the item is elsewhere", () => {
    const line = (state: ItemState) =>
      linesOf(play([charm("TOGGLED")], one(state)), "perception").filter((l) =>
        l.startsWith("item."),
      );
    expect(line("worn")).toEqual(["item.charm/m:situational"]);
    expect(line("elsewhere")).toEqual([]);
  });

  it("[BUILD-029] an unplaced item, one on a companion and an absent one have no effect", () => {
    const misplaced = play([charm("PASSIVE")], {
      inventory: [entry("charm-1", { in: "body" })],
    });
    expect(plus(misplaced)).toBe(0);
    expect(brief(misplaced)).toEqual([["bad-placement", "warning", "charm-1"]]);
    const away = play([charm("PASSIVE")], {
      inventory: [entry("charm-1", { in: "companion:pet" })],
    });
    expect(plus(away)).toBe(0);
    expect(brief(away)).toEqual([["not-computed", "warning", "charm-1"]]);
    const missing = play([], one("worn"));
    expect(plus(missing)).toBe(0);
    expect(brief(missing)).toEqual([["data", "error", "charm-1"]]);
  });
});

describe("an item's effects by its place", () => {
  const bulk = (value: number): JsonObject => ({
    kind: "BULK_KIND_VALUE",
    value,
  });
  const storage = (extra: JsonObject = {}): JsonObject => ({
    id: "main",
    kind: "SLOT_KIND_STORAGE",
    capacityBulk: bulk(4),
    ...extra,
  });
  const VOID = storage({ ignoredBulk: bulk(4) });
  const gut = (slot: JsonObject): JsonObject => ({
    id: "gut",
    activation: "ACTIVATION_PASSIVE",
    grantSlot: { slot: { ...slot, id: "gut" }, body: true },
  });
  const hosts = [
    item("pack", { slots: [storage()] }),
    item("box", { slots: [storage()] }),
    item("void", { slots: [VOID] }),
    item("implant", { augmentation: true, slots: [VOID] }),
    item("sack", { slots: [storage({ ignoredBulk: bulk(2) })] }),
    item("gun", {
      weapon: {
        category: "WEAPON_CATEGORY_SIMPLE",
        upgradeSlots: 1,
      },
    }),
    item("frame", { builtIn: [{ id: "part", itemId: "item.charm" }] }),
  ];
  const WORN = { state: "worn" } as const;
  /** Where the charm goes, or the frame that it is a part of, among which gear. */
  interface Place {
    readonly at: Omit<InventoryEntry, "id" | "item">;
    readonly part?: true;
    readonly augmentation?: true;
    readonly gear?: readonly InventoryEntry[];
    readonly background?: readonly JsonObject[];
  }
  const ACTIVATIONS = [
    "PASSIVE",
    "TOGGLED",
    "WHILE_EQUIPPED",
    "WHILE_INVESTED",
  ];
  const all = ACTIVATIONS;
  const passive = ["PASSIVE"];
  const none: string[] = [];
  const places: [string, string[], Place][] = [
    [
      "carried in no container",
      ["PASSIVE", "TOGGLED", "WHILE_EQUIPPED"],
      { at: { state: "carried" } },
    ],
    ["worn", all, { at: WORN }],
    ["held", all, { at: { state: "held" } }],
    ["wielded", all, { at: { state: "wielded" } }],
    ["implanted", all, { at: { state: "implanted" }, augmentation: true }],
    ["elsewhere", none, { at: { state: "elsewhere" } }],
    [
      "in a worn pack",
      passive,
      { at: { in: "pack-1" }, gear: [entry("pack-1", WORN)] },
    ],
    [
      "in a storage slot of the body",
      passive,
      { at: { in: "body", slot: "gut" }, background: [gut(storage())] },
    ],
    [
      "in a body slot that ignores all it holds",
      passive,
      { at: { in: "body", slot: "gut" }, background: [gut(VOID)] },
    ],
    [
      "in a box in a worn pack",
      passive,
      {
        at: { in: "box-1" },
        gear: [entry("pack-1", WORN), entry("box-1", { in: "pack-1" })],
      },
    ],
    [
      "installed in a stowed gun",
      passive,
      {
        at: { in: "gun-1" },
        gear: [entry("pack-1", WORN), entry("gun-1", { in: "pack-1" })],
      },
    ],
    [
      "installed in a wielded gun",
      all,
      { at: { in: "gun-1" }, gear: [entry("gun-1", { state: "wielded" })] },
    ],
    [
      "built into a stowed frame",
      passive,
      { at: { in: "pack-1" }, part: true, gear: [entry("pack-1", WORN)] },
    ],
    [
      "in a worn null space",
      none,
      { at: { in: "void-1" }, gear: [entry("void-1", WORN)] },
    ],
    [
      "in an implanted null space",
      none,
      {
        at: { in: "implant-1" },
        gear: [entry("implant-1", { state: "implanted" })],
      },
    ],
    [
      "in a box in a null space",
      none,
      {
        at: { in: "box-1" },
        gear: [entry("void-1", WORN), entry("box-1", { in: "void-1" })],
      },
    ],
    [
      "in a null space in a worn pack",
      none,
      {
        at: { in: "void-1" },
        gear: [entry("pack-1", WORN), entry("void-1", { in: "pack-1" })],
      },
    ],
    [
      "built into a frame in a null space",
      none,
      { at: { in: "void-1" }, part: true, gear: [entry("void-1", WORN)] },
    ],
    [
      "in a sack whose ignored Bulk an effect raises to its capacity",
      passive,
      {
        at: { in: "sack-1" },
        gear: [entry("sack-1", WORN)],
        background: [modifier("deep", "CONTAINER_IGNORED_BULK", 2)],
      },
    ],
    [
      "in something elsewhere",
      none,
      {
        at: { in: "pack-1" },
        gear: [entry("pack-1", { state: "elsewhere" })],
      },
    ],
    [
      "in a box in something elsewhere",
      none,
      {
        at: { in: "box-1" },
        gear: [
          entry("pack-1", { state: "elsewhere" }),
          entry("box-1", { in: "pack-1" }),
        ],
      },
    ],
    [
      "installed in something elsewhere",
      none,
      { at: { in: "gun-1" }, gear: [entry("gun-1", { state: "elsewhere" })] },
    ],
    [
      "built into something elsewhere",
      none,
      { at: { state: "elsewhere" }, part: true },
    ],
  ];

  describe.each(["bought", "granted"])("%s", (origin) => {
    it.each(places)(
      "[BUILD-029] %s, has %j",
      (_, expected, { at, part, augmentation, gear = [], background = [] }) => {
        const on = (activation: string): boolean => {
          const name = part ? "frame" : "charm";
          const address =
            origin === "bought" ? `${name}-1` : `granted:item.${name}`;
          const own = part ? {} : { invested: true };
          const b = play(
            [
              ...hosts,
              item(
                "charm",
                augmentation
                  ? { augmentation }
                  : { installsInto: ["SLOT_KIND_UPGRADE"] },
                {
                  effects: [modifier("m", "PERCEPTION", 1, during(activation))],
                },
              ),
            ],
            {
              background: [
                ...background,
                ...(origin === "granted"
                  ? [grantFixed("give", `item.${name}`)]
                  : []),
              ],
              inventory: [
                ...gear,
                ...(origin === "bought"
                  ? [entry(address, { ...at, ...own })]
                  : []),
              ],
              grantedGear: [
                ...(origin === "granted"
                  ? [{ of: address, ...at, ...own }]
                  : []),
                ...(part ? [{ of: `${address}+part`, invested: true }] : []),
              ],
            },
          );
          expect(b.problems).toEqual([]);
          const lines = linesOf(b, "perception").filter((l) =>
            l.startsWith("item."),
          );
          if (lines.length > 0)
            expect(lines).toEqual([
              `item.charm/m:${activation === "TOGGLED" ? "situational" : "applied"}`,
            ]);
          return lines.length > 0;
        };
        expect(ACTIVATIONS.filter(on)).toEqual(expected);
      },
    );
  });

  it("[BUILD-029] a GEAR term reads a stowed item as carried", () => {
    const reads = (state: string) =>
      plus(
        play([...hosts, item("tag")], {
          background: [
            modifier("m", "PERCEPTION", 1, {
              when: gear(
                { itemIds: ["item.tag"] },
                { states: [`ITEM_STATE_${state}`] },
              ),
            }),
          ],
          inventory: [entry("pack-1", WORN), entry("tag-1", { in: "pack-1" })],
        }),
      );
    expect(reads("CARRIED")).toBe(1);
    expect(reads("WORN")).toBe(0);
  });

  it("[BUILD-029] what the graph has applied from a granted item stays when it is stowed, in a null space too", () => {
    for (const host of ["pack-1", "void-1"]) {
      const b = play(
        [
          ...hosts,
          item(
            "charm",
            {},
            {
              effects: [
                trainSkill("t", "skill.brawn"),
                {
                  id: "h",
                  activation: "ACTIVATION_PASSIVE",
                  grantHands: { add: 1 },
                },
                grantFixed("g", "feat.given"),
              ],
            },
          ),
          feat("feat.given", "GENERAL", {}, [modifier("f", "PERCEPTION", 8)]),
        ],
        {
          background: [grantFixed("give", "item.charm")],
          inventory: [entry(host, WORN)],
          grantedGear: [{ of: "granted:item.charm", in: host }],
        },
      );
      expect(b.problems).toEqual([]);
      expect(
        statOf(b, "skill.brawn").base.some((p) => p.source === "item.charm"),
      ).toBe(true);
      expect(b.sheet.hands.total).toBe(3);
      expect(plus(b)).toBe(8);
    }
  });

  it("[BUILD-029] a situational passive effect is a line while its item is stowed, not in a null space", () => {
    const line = (host: string) =>
      linesOf(
        play([...hosts, charm("PASSIVE", { when: PLAY })], {
          inventory: [entry(host, WORN), entry("charm-1", { in: host })],
        }),
        "perception",
      ).filter((l) => l.startsWith("item."));
    expect(line("pack-1")).toEqual(["item.charm/m:situational"]);
    expect(line("void-1")).toEqual([]);
  });

  describe("while stowed", () => {
    const EVERY = [
      "PASSIVE",
      "TOGGLED",
      "WHILE_EQUIPPED",
      "WHILE_HELD",
      "WHILE_WIELDED",
      "WHILE_INVESTED",
    ];
    const uninvested = EVERY.filter((a) => a !== "WHILE_INVESTED");
    const constant = EVERY.filter((a) => a !== "TOGGLED");
    const INVESTED = { traits: [{ name: "invested" }] };
    const socket = slot("socket", "UPGRADE");
    const EVERYTHING = "EVERYTHING";
    const CONSTANT = "CONSTANT_EFFECTS";
    const NOTHING = "NOTHING";
    const blade = (name: string, slots: JsonObject[]) =>
      item(name, {
        weapon: { category: "WEAPON_CATEGORY_SIMPLE" },
        slots,
      });
    const gear = [
      ...hosts,
      item("all", { slots: [contentsWork(storage(), EVERYTHING)] }),
      item("some", { slots: [contentsWork(storage(), CONSTANT)] }),
      item("no", { slots: [contentsWork(storage(), NOTHING)] }),
      item("all-void", { slots: [contentsWork(VOID, EVERYTHING)] }),
      item("some-void", { slots: [contentsWork(VOID, CONSTANT)] }),
      blade("aeon", [contentsWork(socket, EVERYTHING)]),
      blade("steady", [contentsWork(socket, CONSTANT)]),
      blade("dead", [contentsWork(socket, NOTHING)]),
      blade("plain", [socket]),
    ];
    type Where = Omit<InventoryEntry, "id" | "item">;
    type Chain = readonly (readonly [string, Where])[];
    /** One item in the next, outermost first, and where the outermost one is. */
    const inside = (at: Where, ...names: string[]): Chain =>
      names.map((name, i) => [
        `${name}-1`,
        i === 0 ? at : { in: `${names[i - 1]}-1` },
      ]);
    const worn = (...names: string[]) => inside(WORN, ...names);
    const idOf = (activation: string) =>
      activation.toLowerCase().replaceAll("_", "-");
    /** The activations with which an effect of the stone applies, or is a line for the player, at the end of `chain`. */
    const working = (
      chain: Chain,
      {
        invested = true,
        body = {},
        top = {},
        change = (e) => e,
        background = [],
        at,
      }: {
        invested?: boolean;
        body?: JsonObject;
        top?: JsonObject;
        change?: (effect: JsonObject) => JsonObject;
        background?: JsonObject[];
        at?: Where;
      } = {},
    ): string[] => {
      const host = chain.at(-1)?.[0];
      const b = play(
        [
          ...gear,
          item("charm"),
          entity("trait.invested", { trait: {} }),
          item(
            "stone",
            { installsInto: ["SLOT_KIND_UPGRADE"], ...body },
            {
              ...top,
              effects: EVERY.map((a) =>
                change(modifier(idOf(a), "PERCEPTION", 1, during(a))),
              ),
            },
          ),
        ],
        {
          background,
          inventory: [
            ...chain.map(([id, where]) => entry(id, where)),
            entry("stone-1", {
              ...(at ?? (host === undefined ? {} : { in: host })),
              invested,
            }),
          ],
        },
      );
      expect(b.problems.map((p) => p.message).join()).toBe("");
      const on = linesOf(b, "perception").flatMap(
        (l) =>
          /^item\.stone\/([\w-]+):(applied|situational)$/.exec(l)?.[1] ?? [],
      );
      return EVERY.filter((a) => on.includes(idOf(a)));
    };

    it("[BUILD-060] an effect with whileStowed applies stowed at any depth and only carried, invested where it must be", () => {
      const change = whileStowed;
      for (const chain of [
        worn("pack"),
        worn("pack", "box"),
        worn("pack", "plain"),
        inside({ state: "carried" }, "plain"),
      ]) {
        expect(working(chain, { change })).toEqual(EVERY);
        expect(working(chain, { change, invested: false })).toEqual(uninvested);
      }
      const at = { state: "carried" } as const;
      expect(working([], { change, at })).toEqual(EVERY);
      expect(working([], { change, at, invested: false })).toEqual(uninvested);
      expect(
        working(worn("pack"), { change, top: INVESTED, invested: false }),
      ).toEqual(uninvested.filter((a) => a !== "TOGGLED"));
    });

    it("[BUILD-060] whileStowed changes nothing in a null space, elsewhere, or while its item is in another state", () => {
      const change = whileStowed;
      expect(working(worn("void"), { change })).toEqual([]);
      expect(working(worn("void", "box"), { change })).toEqual([]);
      expect(working([], { change, at: { state: "elsewhere" } })).toEqual([]);
      const out = EVERY.filter(
        (a) => a !== "WHILE_HELD" && a !== "WHILE_WIELDED",
      );
      expect(working([], { change, at: WORN })).toEqual(out);
      expect(working([], { change, at: { state: "held" } })).toEqual(
        EVERY.filter((a) => a !== "WHILE_WIELDED"),
      );
    });

    it("[BUILD-060] a GEAR term for the item's usage limits an effect with whileStowed", () => {
      const usage = (at: Where, ...states: string[]) =>
        working(at.in === undefined ? [] : worn("pack"), {
          at,
          change: (effect) =>
            whileStowed({
              ...effect,
              when: {
                term: {
                  kind: "TERM_KIND_GEAR",
                  items: { itemIds: ["item.stone"] },
                  states: states.map((s) => `ITEM_STATE_${s}`),
                },
              },
            }),
        }).includes("PASSIVE");
      const HELD = ["HELD", "WIELDED", "CARRIED"];
      const TWO_HANDS = ["WIELDED", "CARRIED"];
      const places: Where[] = [
        { in: "pack-1" },
        { state: "carried" },
        { state: "wielded" },
        { state: "held" },
        WORN,
      ];
      expect(places.map((at) => usage(at, ...HELD))).toEqual([
        true,
        true,
        true,
        true,
        false,
      ]);
      expect(places.map((at) => usage(at, ...TWO_HANDS))).toEqual([
        true,
        true,
        true,
        false,
        false,
      ]);
    });

    it.each<[string, string[], string[], Chain]>([
      ["a storage slot with NOTHING", [], [], worn("no")],
      ["an upgrade slot with NOTHING", [], [], worn("dead")],
      ["a box in a slot with NOTHING", [], [], worn("no", "box")],
      ["EVERYTHING inside NOTHING", [], [], worn("no", "aeon")],
      ["EVERYTHING two slots inside NOTHING", [], [], worn("no", "box", "all")],
      ["EVERYTHING in a null space", [], [], worn("void", "aeon")],
      [
        "EVERYTHING at depth in a null space",
        [],
        [],
        worn("void", "box", "all"),
      ],
      ["CONSTANT_EFFECTS in a null space", [], [], worn("void", "steady")],
      ["EVERYTHING of a worn weapon", EVERY, uninvested, worn("aeon")],
      [
        "EVERYTHING of a carried weapon",
        EVERY,
        uninvested,
        inside({ state: "carried" }, "aeon"),
      ],
      [
        "EVERYTHING of a stowed weapon",
        EVERY,
        uninvested,
        worn("pack", "aeon"),
      ],
      ["EVERYTHING of a pack", EVERY, uninvested, worn("all")],
      ["EVERYTHING of a null space", EVERY, uninvested, worn("all-void")],
      [
        "a plain box in EVERYTHING",
        ["PASSIVE"],
        ["PASSIVE"],
        worn("all", "box"),
      ],
      [
        "a plain weapon in EVERYTHING of a null space",
        ["PASSIVE"],
        ["PASSIVE"],
        worn("all-void", "plain"),
      ],
      ["CONSTANT_EFFECTS of a worn weapon", constant, [], worn("steady")],
      [
        "CONSTANT_EFFECTS of a stowed weapon",
        constant,
        [],
        worn("pack", "steady"),
      ],
      ["CONSTANT_EFFECTS of a pack", constant, [], worn("some")],
      ["CONSTANT_EFFECTS of a null space", constant, [], worn("some-void")],
      ["a plain box in CONSTANT_EFFECTS", ["PASSIVE"], [], worn("some", "box")],
      ["EVERYTHING in CONSTANT_EFFECTS", constant, [], worn("some", "aeon")],
      ["CONSTANT_EFFECTS in EVERYTHING", constant, [], worn("all", "steady")],
      [
        "EVERYTHING of something elsewhere",
        [],
        [],
        inside({ state: "elsewhere" }, "all"),
      ],
    ])(
      "[BUILD-060] in %s, an invested item has %j; one not invested has %j",
      (_, invested, other, chain) => {
        expect(working(chain)).toEqual(invested);
        expect(working(chain, { invested: false })).toEqual(other);
      },
    );

    it("[BUILD-060] NOTHING and CONSTANT_EFFECTS take away effects with whileStowed too", () => {
      const change = whileStowed;
      expect(working(worn("no"), { change })).toEqual([]);
      expect(working(worn("dead"), { change })).toEqual([]);
      expect(working(worn("some"), { change, invested: false })).toEqual([]);
      expect(working(worn("some", "box"), { change })).toEqual(constant);
    });

    it("[BUILD-060] CONSTANT_EFFECTS keeps an augmentation's effects", () => {
      expect(
        working(worn("some"), {
          invested: false,
          body: { augmentation: true },
        }),
      ).toEqual(constant.filter((a) => a !== "WHILE_INVESTED"));
    });

    it("[BUILD-060] a toggled effect of an item with the invested trait needs it invested in EVERYTHING", () => {
      expect(working(worn("all"), { top: INVESTED })).toEqual(EVERY);
      expect(working(worn("all"), { top: INVESTED, invested: false })).toEqual(
        uninvested.filter((a) => a !== "TOGGLED"),
      );
    });

    it.each([
      [NOTHING, [], []],
      [CONSTANT, constant, []],
      [EVERYTHING, EVERY, uninvested],
    ] as const)(
      "[BUILD-060] %s works the same on a storage slot of the body",
      (what, invested, other) => {
        for (const kind of [storage(), VOID]) {
          const at = { in: "body", slot: "gut" };
          const background = [gut(contentsWork(kind, what))];
          expect(working([], { at, background })).toEqual(invested);
          expect(working([], { at, background, invested: false })).toEqual(
            other,
          );
        }
      },
    );

    it("[BUILD-060] a built-in part goes by the slot its host is in", () => {
      const on = (host: string) =>
        plus(
          play([...gear, charm("WHILE_WIELDED")], {
            inventory: [entry(host, WORN), entry("frame-1", { in: host })],
          }),
        );
      expect(["all-1", "pack-1", "no-1"].map(on)).toEqual([1, 0, 0]);
    });

    describe("a GEAR term", () => {
      const asks = (itemId: string, ...states: string[]) => ({
        when: {
          term: {
            kind: "TERM_KIND_GEAR",
            items: { itemIds: [itemId] },
            states: states.map((s) => `ITEM_STATE_${s}`),
          },
        },
      });
      const on = (chain: Chain, when: JsonObject) =>
        working(chain, { change: (e) => ({ ...e, ...when }) });

      it("[BUILD-060] that matches the item itself is met in a slot that keeps the effect on", () => {
        for (const state of ["WORN", "HELD", "WIELDED"]) {
          const own = asks("item.stone", state);
          expect(on(worn("pack", "aeon"), own)).toEqual(EVERY);
          expect(on(inside({ state: "carried" }, "aeon"), own)).toEqual(EVERY);
          expect(on(worn("some"), own)).toEqual(constant);
          expect(on(worn("pack"), own)).toEqual([]);
          expect(on(worn("all", "box"), own)).toEqual([]);
        }
      });

      it("[BUILD-060] for another item reads that one's state", () => {
        const chain = worn("pack", "aeon");
        expect(on(chain, asks("item.aeon", "WORN"))).toEqual([]);
        expect(on(chain, asks("item.aeon", "CARRIED"))).toEqual(EVERY);
        expect(on(chain, asks("item.charm", "WORN"))).toEqual([]);
      });

      it("[BUILD-060] of something else reads the item's own state", () => {
        const reads = (state: string) =>
          plus(
            play([...gear, item("tag")], {
              background: [
                modifier("m", "PERCEPTION", 1, asks("item.tag", state)),
              ],
              inventory: [
                entry("all-1", WORN),
                entry("tag-1", { in: "all-1" }),
              ],
            }),
          );
        expect(reads("CARRIED")).toBe(1);
        expect(reads("WORN")).toBe(0);
      });
    });
  });

  it("[BUILD-029] what isn't a number follows the same rule, for bought and for granted items", () => {
    const charmed = (granted: boolean, host: string) => {
      const b = play(
        [
          ...hosts,
          item(
            "charm",
            {},
            {
              effects: [
                {
                  id: "p",
                  activation: "ACTIVATION_PASSIVE",
                  grantHands: { add: 1 },
                },
                {
                  id: "e",
                  activation: "ACTIVATION_WHILE_EQUIPPED",
                  grantHands: { add: 2 },
                },
              ],
            },
          ),
        ],
        {
          ...(granted
            ? { background: [grantFixed("give", "item.charm")] }
            : {}),
          inventory: [
            entry(host, WORN),
            ...(granted ? [] : [entry("charm-1", { in: host })]),
          ],
          ...(granted
            ? { grantedGear: [{ of: "granted:item.charm", in: host }] }
            : {}),
        },
      );
      expect(b.problems).toEqual([]);
      return b.sheet.hands.total;
    };
    expect(charmed(false, "pack-1")).toBe(3);
    expect(charmed(false, "void-1")).toBe(2);
    expect(charmed(true, "pack-1")).toBe(3);
    // The graph has applied it.
    expect(charmed(true, "void-1")).toBe(3);
  });
});

describe("a toggled effect of an item with the invested trait", () => {
  const toggled = during("TOGGLED");
  const TAG = { items: { itemIds: ["item.tag"] } };
  const effects: JsonObject[] = [
    modifier("number", "PERCEPTION", 1, toggled),
    {
      ...toggled,
      id: "item",
      label: "Item",
      modifyItem: { ...TAG, addTraits: [{ name: "tech" }] },
    },
    {
      ...toggled,
      id: "grade",
      label: "Grade",
      modifyItem: { ...TAG, grade: "ITEM_GRADE_TACTICAL" },
    },
    { ...toggled, id: "hands", label: "Hands", grantHands: { add: 1 } },
    {
      ...toggled,
      id: "slot",
      label: "Slot",
      grantSlot: { slot: { id: "eye", kind: "SLOT_KIND_STORAGE" }, body: true },
    },
  ];
  const ATTUNED = { traits: [{ name: "invested" }] };
  const tag = item("tag", {
    variants: [variant("COMMERCIAL"), variant("TACTICAL")],
  });
  type At = Omit<InventoryEntry, "id" | "item">;
  const having = (
    json: JsonObject,
    at: At,
    origin = "bought",
    background: readonly JsonObject[] = [],
  ): Build => {
    const address = origin === "bought" ? "charm-1" : "granted:item.charm";
    return play(
      [
        json,
        tag,
        entity("trait.invested", { trait: {} }),
        entity("trait.tech", { trait: {} }),
        item("pack", { slots: [{ id: "main", kind: "SLOT_KIND_STORAGE" }] }),
      ],
      {
        background: [
          ...background,
          ...(origin === "bought" ? [] : [grantFixed("give", "item.charm")]),
        ],
        inventory: [
          entry("tag-1", { state: "carried" }),
          entry("pack-1", { state: "worn" }),
          ...(origin === "bought" ? [entry(address, at)] : []),
        ],
        ...(origin === "bought"
          ? {}
          : { grantedGear: [{ of: address, ...at }] }),
      },
    );
  };
  /** Which of its effects the build shows, as a line or a note. */
  const shown = (b: Build): string[] => {
    expect(b.problems).toEqual([]);
    const texts = [
      ...linesOf(b, "perception")
        .filter((l) => l === "item.charm/number:situational")
        .map(() => "Number"),
      ...b.items.flatMap((i) => i.notes),
      ...b.sheet.notes.map((n) => n.id),
    ].join("\n");
    return ["Number", "Item", "Grade", "Hands", "Slot"].filter((name) =>
      texts.includes(name),
    );
  };
  const EVERY = ["Number", "Item", "Grade", "Hands", "Slot"];
  const charmOf = (extra: JsonObject, body: JsonObject = {}): JsonObject =>
    item("charm", body, { effects, ...extra });
  const IN_USE = ["worn", "held", "wielded", "implanted"] as const;
  const bodyAt = (state: ItemState): JsonObject =>
    state === "implanted" ? { augmentation: true } : {};

  describe.each(["bought", "granted"])("%s", (origin) => {
    it.each(IN_USE)("[BUILD-029] applies while invested and %s", (state) => {
      const at = { state, invested: true };
      expect(
        shown(having(charmOf(ATTUNED, bodyAt(state)), at, origin)),
      ).toEqual(EVERY);
    });

    it.each(IN_USE)("[BUILD-029] adds nothing while only %s", (state) => {
      const at = { state, invested: false };
      expect(
        shown(having(charmOf(ATTUNED, bodyAt(state)), at, origin)),
      ).toEqual([]);
    });

    it.each<[string, At]>([
      ["carried", { state: "carried" }],
      ["stowed", { in: "pack-1" }],
      ["elsewhere", { state: "elsewhere" }],
    ])("[BUILD-029] adds nothing while invested and %s", (_, at) => {
      expect(
        shown(having(charmOf(ATTUNED), { ...at, invested: true }, origin)),
      ).toEqual([]);
    });

    it("[BUILD-029] of an item without the trait, applies while carried and not invested", () => {
      expect(shown(having(charmOf({}), { state: "carried" }, origin))).toEqual(
        EVERY,
      );
    });
  });

  it("[BUILD-029] leaves the item's effects of other activations on while it is not invested", () => {
    const charm = charmOf({
      ...ATTUNED,
      effects: [
        modifier("passive", "PERCEPTION", 1, during("PASSIVE")),
        modifier("equipped", "PERCEPTION", 1, during("WHILE_EQUIPPED")),
      ],
    });
    const lines = linesOf(having(charm, { state: "carried" }), "perception");
    expect(lines.filter((l) => l.startsWith("item.charm/"))).toHaveLength(2);
  });

  it("[BUILD-029] goes by the traits the item prints, not by those an effect gives or takes", () => {
    const changed = (json: JsonObject, field: "addTraits" | "removeTraits") =>
      shown(
        having(json, { state: "carried" }, "bought", [
          {
            id: "retrait",
            activation: "ACTIVATION_PASSIVE",
            modifyItem: {
              items: { itemIds: ["item.charm"] },
              [field]: ATTUNED.traits,
            },
          },
        ]),
      );
    expect(changed(charmOf({}), "addTraits")).toEqual(EVERY);
    expect(changed(charmOf(ATTUNED), "removeTraits")).toEqual([]);
  });

  it("[BUILD-029] goes by the traits of the item's grade where the grade prints its own", () => {
    const at = (grade: "commercial" | "tactical") =>
      shown(
        having(
          charmOf(
            {},
            {
              variants: [variant("COMMERCIAL"), variant("TACTICAL", ATTUNED)],
            },
          ),
          { state: "carried", grade },
        ),
      );
    expect(at("commercial")).toEqual(EVERY);
    expect(at("tactical")).toEqual([]);
  });

  it("[BUILD-029] [BUILD-049] an unverified one marks its note, and adds none while not invested", () => {
    const rare = charmOf({ ...ATTUNED, rarity: "RARITY_UNCOMMON" });
    const at = (invested: boolean) =>
      having(rare, { state: "worn", invested }).sheet.notes;
    expect(at(true).length).toBeGreaterThan(0);
    expect(at(true).every((n) => n.unverified)).toBe(true);
    expect(at(false)).toEqual([]);
  });
});

describe("an effect that reads the loadout", () => {
  const WORN = { states: ["ITEM_STATE_WORN"] };
  const suit = item("suit", {
    armor: { category: "ARMOR_CATEGORY_LIGHT", upgradeSlots: 1 },
  });
  /** An armor upgrade that works while worn, at the two grades it has. */
  const pad = item("pad", {
    installsInto: ["SLOT_KIND_UPGRADE"],
    installHost: [{ armor: [{}] }],
    variants: ["COMMERCIAL", "TACTICAL"].map((grade, i) =>
      variant(grade, {
        effects: [
          modifier("m", "PERCEPTION", i + 1, {
            ...during("WHILE_EQUIPPED"),
            when: gear(
              { itemIds: ["item.pad"], grades: [`ITEM_GRADE_${grade}`] },
              WORN,
            ),
          }),
        ],
      }),
    ),
  });

  it("[BUILD-037] an upgrade with its own id, grade and state applies while its armor is worn, not while that is carried", () => {
    const at = (state: ItemState, grade: string) => {
      const b = play([suit, pad], {
        inventory: [
          entry("suit-1", { state }),
          entry("pad-1", { in: "suit-1", grade }),
        ],
      });
      expect(b.problems).toEqual([]);
      return plus(b);
    };
    expect(at("worn", "commercial")).toBe(1);
    expect(at("worn", "tactical")).toBe(2);
    expect(at("carried", "tactical")).toBe(0);
  });

  it("[BUILD-037] an upgrade in a body slot that stands for armor applies", () => {
    const skin: JsonObject = {
      id: "gives",
      activation: "ACTIVATION_PASSIVE",
      grantSlot: {
        slot: {
          id: "skin",
          kind: "SLOT_KIND_UPGRADE",
          standsFor: "ITEM_KIND_ARMOR",
        },
        body: true,
      },
    };
    const b = play([pad], {
      background: [skin],
      inventory: [entry("pad-1", { in: "body", grade: "tactical" })],
    });
    expect(b.problems).toEqual([]);
    expect(plus(b)).toBe(2);
  });

  it("[BUILD-037] a feat's effect applies once, from here and not from the graph", () => {
    const ready = (when: JsonObject) =>
      feat("feat.ready", "GENERAL", {}, [
        modifier("m", "PERCEPTION", 1, { when }),
      ]);
    const tool = item("tool");
    const holds = (when: JsonObject, inventory: InventoryEntry[]) => {
      const b = play([ready(when), tool], { feats: ["feat.ready"], inventory });
      expect(b.problems).toEqual([]);
      return linesOf(b, "perception").filter((l) => l.startsWith("feat.ready"));
    };
    const on = ["feat.ready/m:applied"];
    const held = gear(
      { itemIds: ["item.tool"] },
      { states: ["ITEM_STATE_HELD"] },
    );
    expect(holds(held, [entry("tool-1", { state: "held" })])).toEqual(on);
    expect(holds(held, [entry("tool-1", { state: "worn" })])).toEqual([]);
    expect(holds(FREE, [])).toEqual(on);
    const armor: JsonObject = {
      term: {
        kind: "TERM_KIND_ARMOR_CATEGORY",
        value: "ARMOR_CATEGORY_LIGHT",
      },
    };
    expect(holds({ not: armor }, [])).toEqual(on);
    // Something else it needs is still the player's to say.
    expect(holds({ all: { items: [FREE, PLAY] } }, [])).toEqual([
      "feat.ready/m:situational",
    ]);
  });

  it("[BUILD-037] nothing it gives reaches the graph, even when the rest of its condition holds", () => {
    const anyway: JsonObject = {
      any: {
        items: [
          { term: { kind: "TERM_KIND_HAS_ENTITY", value: "ancestry.fixture" } },
          gear({ itemIds: ["item.tool"] }),
        ],
      },
    };
    const entities = [
      item("gift"),
      item("tool"),
      feat("feat.needy", "GENERAL", {
        prerequisites: trainedIn("skill.finesse"),
      }),
    ];
    const granted = play(entities, {
      background: [{ ...grantFixed("give", "item.gift"), when: anyway }],
    });
    expect(granted.items).toEqual([]);
    expect(brief(granted)).toEqual([["data", "warning", "background.fixture"]]);
    const trainedWisdom = statOf(play([]), "skill.insight").total;
    const trained = play(
      [
        item("tool"),
        prerequisite("feat.needy", trainedIn("skill.spare")),
        entity("skill.spare", { skill: { attribute: "ATTRIBUTE_WISDOM" } }),
      ],
      {
        background: [{ ...trainSkill("t", "skill.spare"), when: anyway }],
        feats: ["feat.needy"],
      },
    );
    expect(brief(trained)).toEqual([
      ["prerequisite-not-met", "error", "feat.needy"],
    ]);
    expect(statOf(trained, "skill.spare").total).toBe(trainedWisdom);
  });

  it("[BUILD-020] a prerequisite that reads gear, the armor category or free hands stands, flagged unverified", () => {
    for (const when of [
      gear({ itemIds: ["item.tool"] }),
      {
        term: {
          kind: "TERM_KIND_ARMOR_CATEGORY",
          value: "ARMOR_CATEGORY_LIGHT",
        },
      },
      FREE,
    ] as JsonObject[]) {
      const b = play(
        [
          feat("feat.ready", "GENERAL", { prerequisites: when }, [
            modifier("m", "PERCEPTION", 1),
          ]),
          item("tool"),
        ],
        { feats: ["feat.ready"] },
      );
      expect(b.problems).toEqual([]);
      expect(statOf(b, "perception").unverified).toBe(true);
      expect(plus(b)).toBe(1);
    }
  });
});

describe("a training from gear", () => {
  const spare = entity("skill.spare", {
    skill: { attribute: "ATTRIBUTE_WISDOM" },
  });

  it("[BUILD-037] a bought item raises the rank shown, and a feat that needs it still fails", () => {
    const manual = item(
      "manual",
      {},
      { effects: [trainSkill("t", "skill.spare")] },
    );
    const b = play(
      [spare, manual, prerequisite("feat.needy", trainedIn("skill.spare"))],
      {
        feats: ["feat.needy"],
        inventory: [entry("manual-1", { state: "carried" })],
      },
    );
    expect(brief(b)).toEqual([["prerequisite-not-met", "error", "feat.needy"]]);
    expect(statOf(b, "skill.spare").base).toEqual([
      { label: "wisdom", value: 1 },
      { label: "trained", value: 3, source: "item.manual" },
    ]);
  });

  it("[BUILD-037] neither does the training of a granted item that depends on its state meet a prerequisite", () => {
    const manual = item(
      "manual",
      {},
      {
        effects: [
          { ...trainSkill("t", "skill.spare"), ...during("WHILE_EQUIPPED") },
        ],
      },
    );
    const b = play(
      [spare, manual, prerequisite("feat.needy", trainedIn("skill.spare"))],
      {
        background: [grantFixed("give", "item.manual")],
        feats: ["feat.needy"],
      },
    );
    expect(brief(b)).toEqual([["prerequisite-not-met", "error", "feat.needy"]]);
    expect(statOf(b, "skill.spare").total).toBe(4);
  });

  it("[BUILD-037] a granted, implanted augmentation's training in the Lore its choice names raises that Lore only", () => {
    const node = item(
      "node",
      { augmentation: true },
      {
        effects: [
          {
            id: "topic",
            activation: "ACTIVATION_PASSIVE",
            choiceSet: {
              id: "topic",
              count: { constant: 1 },
              allowLoreTopic: true,
              filter: { kind: "ENTITY_KIND_SKILL" },
            },
          },
          { ...trainSkill("t", "skill.lore"), ...during("WHILE_EQUIPPED") },
        ],
      },
    );
    const how = {
      background: [grantFixed("give", "item.node")],
      choices: [
        { slot: "item.node/topic", level: 1, picks: [{ lore: "Comets" }] },
      ],
    };
    const b = play([node], how);
    expect(brief(b)).toEqual([]);
    expect(statOf(b, "lore.comets").base.map((p) => p.source)).toContain(
      "item.node",
    );
    expect(statOf(b, "lore.docking").base.map((p) => p.source)).not.toContain(
      "item.node",
    );
  });

  it("[BUILD-037] meets no predicate, isn't already trained and makes nothing redundant", () => {
    const manual = item(
      "manual",
      {},
      { effects: [trainSkill("t", "skill.spare")] },
    );
    const b = play([spare, manual], {
      background: [
        modifier("m", "PERCEPTION", 1, { when: trainedIn("skill.spare") }),
      ],
      inventory: [entry("manual-1", { state: "carried" })],
    });
    expect(plus(b)).toBe(0);
    const open = b.choices.find(
      (c) => c.slot === "character/additional-skills",
    );
    expect(open?.options).toContain("skill.spare");
    expect(b.choices).toEqual(
      play([spare, manual], {
        background: [
          modifier("m", "PERCEPTION", 1, { when: trainedIn("skill.spare") }),
        ],
      }).choices,
    );
  });

  it("[BUILD-037] a higher rank from the character stays, and a toggled or situational one gives nothing", () => {
    const manual = (extra: JsonObject) =>
      item(
        "manual",
        {},
        {
          effects: [{ ...trainSkill("t", "skill.spare"), ...extra }],
        },
      );
    const total = (extra: JsonObject, background: JsonObject[] = []) =>
      statOf(
        play([spare, manual(extra)], {
          background,
          inventory: [entry("manual-1", { state: "worn" })],
        }),
        "skill.spare",
      );
    expect(total({}).total).toBe(4);
    expect(total(during("TOGGLED")).total).toBe(1);
    expect(total({ when: PLAY }).total).toBe(1);
    const expert: JsonObject = {
      id: "expert",
      activation: "ACTIVATION_PASSIVE",
      grantProficiency: {
        selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.spare" },
        rank: "PROFICIENCY_RANK_EXPERT",
      },
    };
    expect(total({}, [expert]).base[1]).toEqual({
      label: "expert",
      value: 5,
      source: "background.fixture",
    });
  });

  it("[BUILD-037] in unarmored defense and a save raises those numbers", () => {
    const trains = (id: string, selector: JsonObject): JsonObject => ({
      id,
      activation: "ACTIVATION_WHILE_HELD",
      grantProficiency: { selector, rank: "PROFICIENCY_RANK_TRAINED" },
    });
    const ward = item(
      "ward",
      {},
      {
        effects: [
          trains("a", {
            target: "SELECTOR_TARGET_ARMOR_PROFICIENCY",
            armor: { categories: ["ARMOR_CATEGORY_UNARMORED"] },
          }),
          trains("b", { target: "SELECTOR_TARGET_SAVE", key: "reflex" }),
        ],
      },
    );
    const at = (state: ItemState) =>
      play([ward], { inventory: [entry("ward-1", { state })] });
    for (const id of ["ac", "save.reflex"])
      expect(statOf(at("held"), id).total).toBe(
        statOf(at("worn"), id).total + 3,
      );
  });
});

describe("whose effects apply where", () => {
  it("[BUILD-037] a granted item's passive effect counts once, and its WHILE_* ones too", () => {
    const badge = item(
      "badge",
      {},
      {
        effects: [
          modifier("a", "PERCEPTION", 1),
          modifier("b", "PERCEPTION", 2, during("WHILE_EQUIPPED")),
        ],
      },
    );
    const b = play([badge], { background: [grantFixed("give", "item.badge")] });
    expect(
      linesOf(b, "perception").filter((l) => l.startsWith("item.badge")),
    ).toEqual(["item.badge/a:applied", "item.badge/b:applied"]);
    expect(plus(b)).toBe(3);
  });

  it("[BUILD-037] a granted item the file replaces or sends away keeps no effect of the original", () => {
    const badge = item(
      "badge",
      {},
      { effects: [modifier("a", "PERCEPTION", 1)] },
    );
    const better = item(
      "better",
      {},
      {
        effects: [modifier("a", "PERCEPTION", 3)],
      },
    );
    const with_ = (rest: JsonObject) =>
      plus(
        play([badge, better], {
          background: [grantFixed("give", "item.badge")],
          grantedGear: [{ of: "granted:item.badge", ...rest }],
        }),
      );
    expect(with_({ item: "item.better" })).toBe(3);
    expect(with_({ state: "elsewhere" })).toBe(0);
  });

  it("[BUILD-037] two copies of an item each apply, with their own choices", () => {
    const orb = item(
      "orb",
      {},
      {
        effects: [
          choose("way", "SKILL"),
          modifier("a", "PERCEPTION", 1, {
            when: {
              term: {
                kind: "TERM_KIND_CHOICE_EQUALS",
                choiceId: "way",
                value: "skill.brawn",
              },
            },
          }),
        ],
      },
    );
    const pick = (skill: string) => [
      { slot: "item.orb/way", level: 0, picks: [skill] },
    ];
    const b = play([orb], {
      inventory: [
        entry("orb-1", { state: "worn", choices: pick("skill.brawn") }),
        entry("orb-2", { state: "worn", choices: pick("skill.finesse") }),
      ],
    });
    expect(b.problems).toEqual([]);
    expect(plus(b)).toBe(1);
  });

  it("[BUILD-037] senses, languages, speeds, resistances, resources and notes of an item reach the sheet", () => {
    const kit = item(
      "kit",
      {},
      {
        effects: [
          {
            id: "s",
            activation: "ACTIVATION_PASSIVE",
            grantSense: { senseId: "sense.dimsight" },
          },
          {
            id: "r",
            ...during("WHILE_EQUIPPED"),
            resistance: {
              damageTypeId: "damage-type.fire",
              value: { constant: 2 },
            },
          },
          {
            id: "v",
            ...during("WHILE_EQUIPPED"),
            setSpeed: { movementId: "movement.fly", value: { constant: 15 } },
          },
        ],
      },
    );
    const b = play([kit, entity("movement.fly"), entity("damage-type.fire")], {
      inventory: [entry("kit-1", { state: "worn" })],
    });
    expect(b.sheet.senses.map((s) => s.source)).toContain("item.kit");
    expect(b.sheet.resistances).toEqual([
      {
        id: "damage-type.fire",
        value: 2,
        source: "item.kit",
        unverified: false,
      },
    ]);
    expect(b.sheet.speeds.get("movement.fly")?.total).toBe(15);
  });
});

describe("what can't work on an item", () => {
  it("[BUILD-037] a grant on an inventory item is one data warning, however many are owned and whatever their state", () => {
    const box = item(
      "box",
      {},
      { effects: [grantFixed("give", "feat.observant")] },
    );
    const b = play([box], {
      inventory: [
        entry("box-1", { state: "worn" }),
        entry("box-2", { state: "carried" }),
        entry("box-3", { state: "elsewhere" }),
      ],
    });
    expect(brief(b)).toEqual([["data", "warning", "item.box"]]);
    expect(plus(b)).toBe(0);
  });

  it("[BUILD-037] each other kind the graph alone can apply is one data warning", () => {
    const kinds: JsonObject[] = [
      { grantFeatSlot: { category: "FEAT_CATEGORY_GENERAL" } },
      { grantFeatPool: { traits: ["fixture"] } },
      { grantSanctification: {} },
      {
        armorFamiliarity: {
          armor: [{ categories: ["ARMOR_CATEGORY_LIGHT"] }],
        },
      },
      {
        mirrorProficiency: {
          from: { target: "SELECTOR_TARGET_PERCEPTION" },
          to: { target: "SELECTOR_TARGET_CLASS_DC" },
        },
      },
      { attributeBoosts: { fixed: ["ATTRIBUTE_STRENGTH"] } },
      { setSize: { size: "SIZE_LARGE" } },
      {
        weaponFamiliarity: {
          weapon: [{ categories: ["WEAPON_CATEGORY_MARTIAL"] }],
        },
      },
    ];
    for (const kind of kinds) {
      const effect = { id: "x", activation: "ACTIVATION_PASSIVE", ...kind };
      const traits = [entity("trait.holy"), entity("trait.unholy")];
      const b = play([...traits, item("box", {}, { effects: [effect] })], {
        inventory: [entry("box-1", { state: "worn" })],
      });
      expect(brief(b)).toEqual([["data", "warning", "item.box"]]);
      const whileOn = { ...effect, ...during("WHILE_EQUIPPED") };
      expect(
        brief(
          play([...traits, item("box", {}, { effects: [whileOn] })], {
            background: [grantFixed("give", "item.box")],
          }),
        ),
      ).toEqual([
        // The graph reports the attribute boosts of every granted entity.
        ["data", "attributeBoosts" in kind ? "error" : "warning", "item.box"],
      ]);
    }
  });

  it("[BUILD-037] a choice behind a loadout term on a feat is one data warning and opens no slot", () => {
    const b = play(
      [
        feat("feat.ready", "GENERAL", {}, [
          { ...choose("way", "SKILL"), when: FREE },
        ]),
      ],
      { feats: ["feat.ready"] },
    );
    expect(brief(b)).toEqual([["data", "warning", "feat.ready"]]);
    expect(b.choices.map((c) => c.slot)).not.toContain("feat.ready/way");
  });

  it("[BUILD-037] an effect that can't be computed is one data problem for a worn item, its value or its when", () => {
    const bad = (effect: JsonObject) =>
      play(
        [
          item(
            "box",
            {},
            { effects: [{ ...modifier("x", "PERCEPTION", 1), ...effect }] },
          ),
        ],
        {
          inventory: [
            entry("box-1", { state: "worn" }),
            entry("box-2", { state: "worn" }),
          ],
        },
      );
    for (const b of [
      bad({
        modifier: {
          selector: { target: "SELECTOR_TARGET_PERCEPTION" },
          bonusType: "BONUS_TYPE_UNTYPED",
          value: ERROR,
        },
      }),
      bad({
        when: { compare: { lhs: ERROR, op: "COMPARE_OP_GE", rhs: PLAIN } },
      }),
    ]) {
      expect(brief(b)).toEqual([["data", "error", "item.box"]]);
      expect(plus(b)).toBe(0);
    }
  });
});

describe("the output of owned items", () => {
  it("[BUILD-038] lists each item with its state, grade, slots with what is in them, and open choices", () => {
    const suit = item("suit", {
      armor: { category: "ARMOR_CATEGORY_LIGHT", upgradeSlots: 1 },
      variants: [variant("TACTICAL")],
    });
    const chip = item(
      "chip",
      {
        installsInto: ["SLOT_KIND_UPGRADE"],
        installHost: [{ armor: [{}] }],
      },
      { effects: [choose("way", "SKILL")] },
    );
    const b = play([suit, chip], {
      inventory: [
        entry("suit-1", { state: "worn", grade: "tactical", invested: true }),
        entry("chip-1", { in: "suit-1" }),
        { id: "thing", custom: { name: "Lucky sock" }, state: "carried" },
      ],
    });
    expect(brief(b)).toEqual([["custom-item", "warning", "thing"]]);
    expect(b.problems.find((p) => p.kind === "custom-item")?.message).toBe(
      '"Lucky sock" is a custom item, so the builder knows no statistics of it beyond what its entry gives (name, price, Bulk).',
    );
    expect(b.items).toMatchObject([
      {
        address: "suit-1",
        origin: "inventory",
        entityId: "item.suit",
        state: "worn",
        invested: true,
        placed: true,
        quantity: 1,
        grade: "tactical",
        slots: [{ kind: "upgrade", occupants: ["chip-1"] }],
        choices: [],
      },
      {
        address: "chip-1",
        entityId: "item.chip",
        state: "worn",
        invested: false,
        slots: [],
        choices: [{ slot: "item.chip/way", complete: false }],
      },
      { address: "thing", name: "Lucky sock", state: "carried", slots: [] },
    ]);
    expect(b.items[1]?.choices[0]?.options).toContain("skill.brawn");
    expect(b.items[2]).not.toHaveProperty("entityId");
    expect(b.choices.map((c) => c.slot)).not.toContain("item.chip/way");
  });

  it("[BUILD-038] an item's illegal pick and two suits of armor are problems, each once", () => {
    const suit = item("suit", { armor: { category: "ARMOR_CATEGORY_LIGHT" } });
    const orb = item("orb", {}, { effects: [choose("way", "SKILL")] });
    const b = play([suit, orb], {
      inventory: [
        entry("suit-1", { state: "worn" }),
        entry("suit-2", { state: "worn" }),
        entry("orb-1", {
          state: "worn",
          choices: [
            { slot: "item.orb/way", level: 0, picks: ["feat.observant"] },
          ],
        }),
      ],
    });
    expect(sorted(b)).toEqual([
      "illegal-pick error orb-1",
      "two-armors warning suit-2",
    ]);
  });

  it("[BUILD-038] an item effect that places or changes things only sometimes is a note, once", () => {
    const orb = item(
      "orb",
      {},
      {
        effects: [
          {
            id: "arm",
            label: "Extra arm",
            ...during("TOGGLED"),
            grantHands: { add: 1 },
          },
        ],
      },
    );
    const b = play([orb], { inventory: [entry("orb-1", { state: "worn" })] });
    expect(b.problems).toEqual([]);
    expect(b.sheet.notes).toEqual([
      {
        id: expect.stringContaining("Extra arm"),
        source: "item.orb",
        unverified: false,
      },
    ]);
  });

  it("[BUILD-038] a bad proficiency term on a bought item is one data problem, however many are owned", () => {
    const bad = modifier("m", "PERCEPTION", 1, {
      when: {
        term: {
          kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
          selector: {
            target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
            weapon: {
              categories: ["WEAPON_CATEGORY_SIMPLE"],
              groupIds: ["weapon-group.axe"],
            },
          },
          rank: "PROFICIENCY_RANK_TRAINED",
        },
      },
    });
    const axes = entity("weapon-group.axe", { weaponGroup: {} });
    const b = play([item("box", {}, { effects: [bad] }), axes], {
      inventory: [
        entry("box-1", { state: "worn" }),
        entry("box-2", { state: "carried" }),
      ],
    });
    expect(brief(b)).toEqual([["data", "error", "item.box"]]);
    expect(plus(b)).toBe(0);
  });

  it("[BUILD-038] a character who owns nothing has an empty list and neutral sections", () => {
    const b = play([]);
    expect(b.problems).toEqual([]);
    expect(b.items).toEqual([]);
    expect(b.sheet.notes).toEqual([]);
    expect(b.sheet.wealth.spent).toBe(0);
    expect(b.sheet.bulk.carried).toBe(0);
    expect(b.sheet.strikes).toEqual([]);
    expect(b.sheet.areaAttacks).toEqual([]);
  });

  it("[BUILD-001] the order of unrelated gear changes neither the sheet nor the problems' set", () => {
    const entities = [
      charm("PASSIVE"),
      item("manual", {}, { effects: [trainSkill("t", "skill.brawn")] }),
      item("box", {}, { effects: [grantFixed("g", "feat.observant")] }),
    ];
    const { file, ruleset } = character(entities, {
      inventory: [
        entry("charm-1", { state: "worn" }),
        entry("manual-1", { state: "carried" }),
        entry("box-1", { state: "worn" }),
        entry("gone-1", { state: "worn" }),
      ],
    });
    const a = build(file, ruleset);
    const b = build(
      { ...file, inventory: file.inventory.toReversed() },
      ruleset,
    );
    const numbers = (x: Build) =>
      [...x.sheet.stats].map(([id, s]) => [id, s.total, s.base]);
    expect(numbers(b)).toEqual(numbers(a));
    expect(sorted(b)).toEqual(sorted(a));
  });
});

/** A modifier of Perception whose value is `value`. */
const counts = (id: string, value: JsonObject, extra: JsonObject = {}) => ({
  ...modifier(id, "PERCEPTION", 1, extra),
  modifier: {
    selector: { target: "SELECTOR_TARGET_PERCEPTION" },
    bonusType: "BONUS_TYPE_UNTYPED",
    value,
  },
});
const HANDS: JsonObject = { ref: { kind: "REF_KIND_HANDS" } };
const picked = (choiceId: string, value: string): JsonObject => ({
  term: { kind: "TERM_KIND_CHOICE_EQUALS", choiceId, value },
});
const all = (...items: JsonObject[]): JsonObject => ({ all: { items } });
const any = (...items: JsonObject[]): JsonObject => ({ any: { items } });
const extraArm = (extra: JsonObject): JsonObject => ({
  id: "arm",
  label: "Extra arm",
  activation: "ACTIVATION_PASSIVE",
  grantHands: { add: 1 },
  ...extra,
});

describe("what each step hands to the next", () => {
  const wayIs = (skill: string) => picked("way", skill);
  const bought = (id: string, way?: string): InventoryEntry =>
    entry(id, {
      state: "worn",
      ...(way === undefined
        ? {}
        : {
            choices: [
              { slot: `item.${id.split("-")[0]}/way`, level: 0, picks: [way] },
            ],
          }),
    });

  it("[BUILD-037] a bought item reads its own choice when it gives hands, and an item's value counts those hands", () => {
    const rig = item(
      "rig",
      {},
      {
        effects: [
          choose("way", "SKILL"),
          extraArm({ when: wayIs("skill.brawn") }),
          counts("n", HANDS),
        ],
      },
    );
    const at = (way: string) => {
      const b = play([rig], { inventory: [bought("rig-1", way)] });
      expect(b.problems).toEqual([]);
      return plus(b);
    };
    expect(at("skill.brawn")).toBe(3);
    expect(at("skill.finesse")).toBe(2);
  });

  it("[BUILD-037] a feat's value and condition read the free hands, of the number the file sets too", () => {
    const b = (hands?: number) =>
      play(
        [
          feat("feat.ready", "GENERAL", {}, [
            counts("n", { ref: { kind: "REF_KIND_FREE_HANDS" } }),
          ]),
          item("tool"),
        ],
        {
          feats: ["feat.ready"],
          inventory: [entry("tool-1", { state: "held" })],
          ...(hands === undefined ? {} : { hands }),
        },
      );
    expect(b().problems).toEqual([]);
    expect(plus(b())).toBe(1);
    expect(plus(b(4))).toBe(3);
  });

  it("[BUILD-038] what changes an item only sometimes is a note of that item, by the item's own choice too", () => {
    const keen = (when: JsonObject): JsonObject => ({
      id: "keen",
      label: "Keen",
      activation: "ACTIVATION_PASSIVE",
      when,
      modifyItem: {
        items: { itemIds: ["item.tool"] },
        addTraits: [{ name: "fixture" }],
      },
    });
    const notes = (entities: JsonObject[], how: Parameters<typeof play>[1]) => {
      const b = play([item("tool"), ...entities], how);
      expect(b.problems).toEqual([]);
      return b.items.find((i) => i.address === "tool-1")?.notes;
    };
    const tool = entry("tool-1", { state: "held" });
    expect(
      notes([feat("feat.keen", "GENERAL", {}, [keen(PLAY)])], {
        feats: ["feat.keen"],
        inventory: [tool],
      }),
    ).toEqual([expect.stringContaining("Keen")]);
    const orb = item(
      "orb",
      {},
      {
        effects: [
          choose("way", "SKILL"),
          keen(all(wayIs("skill.brawn"), PLAY)),
        ],
      },
    );
    const with_ = (way: string) =>
      notes([orb], { inventory: [tool, bought("orb-1", way)] });
    expect(with_("skill.brawn")).toEqual([expect.stringContaining("Keen")]);
    expect(with_("skill.finesse")).toEqual([]);
  });

  it("[BUILD-038] an item's change that can't be computed is one data problem", () => {
    const orb = item(
      "orb",
      {},
      {
        effects: [
          {
            id: "burn",
            activation: "ACTIVATION_PASSIVE",
            modifyItem: {
              items: { itemIds: ["item.blade"] },
              extraDamage: [{ value: ERROR, damageTypeId: "damage-type.fire" }],
            },
          },
        ],
      },
    );
    const blade = item("blade", {
      weapon: {
        category: "WEAPON_CATEGORY_SIMPLE",
        damage: { dice: 1, die: 6, damageTypeId: "damage-type.fire" },
      },
    });
    const b = play([orb, blade, entity("damage-type.fire")], {
      inventory: [bought("orb-1"), entry("blade-1", { state: "wielded" })],
    });
    expect(brief(b)).toEqual([["data", "error", "item.orb"]]);
  });

  it("[BUILD-038] a grade that changes only sometimes is a note, once", () => {
    const b = play([item("tool", { variants: [variant("TACTICAL")] })], {
      background: [
        {
          id: "better",
          label: "Better tools",
          activation: "ACTIVATION_PASSIVE",
          when: PLAY,
          modifyItem: {
            items: { itemIds: ["item.tool"] },
            grade: "ITEM_GRADE_TACTICAL",
          },
        },
      ],
      inventory: [entry("tool-1", { state: "worn" })],
    });
    expect(b.problems).toEqual([]);
    expect(b.sheet.notes).toEqual([
      {
        id: expect.stringContaining("Better tools"),
        source: "background.fixture",
        unverified: false,
      },
    ]);
  });

  it("[BUILD-035] a built-in part whose preset waits for its host's choice stays open", () => {
    const gadget = item(
      "gadget",
      {},
      { effects: [choose("favorite", "SKILL")] },
    );
    const box = item(
      "box",
      {
        builtIn: [
          {
            id: "part",
            itemId: "item.gadget",
            presets: [{ choiceId: "favorite", fromChoice: "way" }],
          },
        ],
      },
      { effects: [choose("way", "SKILL")] },
    );
    const part = (way?: string) =>
      play([box, gadget], { inventory: [bought("box-1", way)] }).items.find(
        (i) => i.address === "box-1+part",
      )?.choices;
    expect(part()).toMatchObject([{ picks: [], complete: false }]);
    expect(part("skill.brawn")).toMatchObject([
      { picks: ["skill.brawn"], complete: true },
    ]);
  });

  it("[BUILD-037] a bought item's training and modifier reach only the Lore picked in its grade's own choice", () => {
    const lore: JsonObject = {
      id: "topic",
      activation: "ACTIVATION_PASSIVE",
      choiceSet: {
        id: "topic",
        count: { constant: 1 },
        allowLoreTopic: true,
        filter: { kind: "ENTITY_KIND_SKILL" },
      },
    };
    const bonus: JsonObject = {
      id: "b",
      activation: "ACTIVATION_PASSIVE",
      modifier: {
        selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.lore" },
        bonusType: "BONUS_TYPE_ITEM",
        value: PLAIN,
      },
    };
    const node = item("node", {
      variants: [
        variant("TACTICAL", {
          effects: [lore, trainSkill("t", "skill.lore"), bonus],
        }),
      ],
    });
    const b = play([node], {
      inventory: [
        entry("node-1", {
          state: "worn",
          grade: "tactical",
          choices: [
            { slot: "item.node/topic", level: 0, picks: [{ lore: "Comets" }] },
          ],
        }),
      ],
    });
    expect(b.problems).toEqual([]);
    expect(statOf(b, "lore.comets").base[1]).toMatchObject({
      label: "trained",
      source: "item.node",
    });
    expect(linesOf(b, "lore.comets")).toEqual(["item.node/b:applied"]);
    expect(linesOf(b, "lore.docking")).toEqual([]);
  });
});

describe("the effects of what is granted", () => {
  const unproven = (grant: string): JsonObject =>
    feat("feat.ready", "GENERAL", { prerequisites: FREE }, [
      grantFixed("give", grant),
    ]);

  it("[BUILD-037] an item from an unverified feat gives unverified numbers and notes, its parts too", () => {
    const lens = item(
      "lens",
      {},
      {
        effects: [
          modifier("m", "PERCEPTION", 1),
          { ...extraArm(during("TOGGLED")), label: "Lens arm" },
        ],
      },
    );
    const plain = item(
      "box",
      { builtIn: [{ id: "part", itemId: "item.lens" }] },
      { effects: [extraArm(during("TOGGLED"))] },
    );
    const b = play([unproven("item.box"), plain, lens], {
      feats: ["feat.ready"],
    });
    expect(b.problems).toEqual([]);
    expect(plus(b)).toBe(1);
    expect(statOf(b, "perception").unverified).toBe(true);
    expect(b.sheet.notes).toEqual([
      {
        id: expect.stringContaining("Extra arm"),
        source: "item.box",
        unverified: true,
      },
      {
        id: expect.stringContaining("Lens arm"),
        source: "item.lens",
        unverified: true,
      },
    ]);
    const own = item(
      "box",
      {},
      { effects: [modifier("m", "PERCEPTION", 1, during("WHILE_EQUIPPED"))] },
    );
    const direct = play([unproven("item.box"), own], { feats: ["feat.ready"] });
    expect(plus(direct)).toBe(1);
    expect(statOf(direct, "perception").unverified).toBe(true);
    const bought = play([own], {
      inventory: [entry("box-1", { state: "worn" })],
    });
    expect(statOf(bought, "perception").unverified).toBe(false);
  });

  it("[BUILD-037] a value that counts hands from an unverified item is unverified", () => {
    const harness = item(
      "harness",
      {},
      { effects: [extraArm(during("WHILE_EQUIPPED"))] },
    );
    const counter = item("counter", {}, { effects: [counts("n", HANDS)] });
    const b = play([unproven("item.harness"), harness, counter], {
      feats: ["feat.ready"],
      inventory: [entry("counter-1", { state: "worn" })],
    });
    expect(plus(b)).toBe(3);
    expect(statOf(b, "perception").unverified).toBe(true);
  });

  it("[BUILD-037] a toggled effect of a granted item is one line", () => {
    const badge = item(
      "badge",
      {},
      { effects: [modifier("a", "PERCEPTION", 1, during("TOGGLED"))] },
    );
    const b = play([badge], { background: [grantFixed("give", "item.badge")] });
    expect(
      linesOf(b, "perception").filter((l) => l.startsWith("item.")),
    ).toEqual(["item.badge/a:situational"]);
  });

  it("[BUILD-037] a training in unarmored defense behind free hands raises AC", () => {
    const ac = (inventory: InventoryEntry[]) => {
      const b = play(
        [
          feat("feat.ready", "GENERAL", {}, [
            {
              id: "t",
              activation: "ACTIVATION_PASSIVE",
              when: FREE,
              grantProficiency: {
                selector: {
                  target: "SELECTOR_TARGET_ARMOR_PROFICIENCY",
                  armor: { categories: ["ARMOR_CATEGORY_UNARMORED"] },
                },
                rank: "PROFICIENCY_RANK_TRAINED",
              },
            },
          ]),
          item("tool"),
        ],
        { feats: ["feat.ready"], inventory },
      );
      expect(b.problems).toEqual([]);
      return statOf(b, "ac").total;
    };
    expect(ac([]) - ac([entry("tool-1", { state: "held" })])).toBe(3);
  });

  it("[BUILD-037] a WHILE_* effect reads only the entities granted before its item, as a passive one does", () => {
    const charmed = (activation: string, value: string) =>
      plus(
        play(
          [
            charm(activation, {
              when: {
                term: { kind: "TERM_KIND_HAS_ENTITY", value },
              },
            }),
            feat("feat.late", "GENERAL"),
          ],
          {
            background: [grantFixed("give", "item.charm")],
            feats: ["feat.late"],
          },
        ),
      );
    for (const activation of ["PASSIVE", "WHILE_EQUIPPED"]) {
      expect(charmed(activation, "feat.late")).toBe(0);
      expect(charmed(activation, "ancestry.fixture")).toBe(1);
    }
  });

  it("[BUILD-037] a rank the character has keeps its source when an item gives the same", () => {
    const spare = entity("skill.spare", {
      skill: { attribute: "ATTRIBUTE_WISDOM" },
    });
    const manual = item(
      "manual",
      {},
      { effects: [trainSkill("t", "skill.spare")] },
    );
    const b = play([spare, manual], {
      background: [trainSkill("t", "skill.spare")],
      inventory: [entry("manual-1", { state: "worn" })],
    });
    expect(statOf(b, "skill.spare").base[1]?.source).toBe("background.fixture");
  });

  it("[BUILD-037] each copy of a granted item reads its own choice in a condition with a loadout term", () => {
    const orb = item(
      "orb",
      {},
      {
        effects: [
          choose("way", "SKILL"),
          modifier("a", "PERCEPTION", 1, {
            when: all(picked("way", "skill.brawn"), FREE),
          }),
        ],
      },
    );
    const entities = [
      orb,
      feat("feat.ready", "GENERAL", {}, [
        grantFixed("again", "item.orb", { separate: true }),
      ]),
    ];
    const how = {
      background: [grantFixed("give", "item.orb")],
      feats: ["feat.ready"],
    };
    const open = play(entities, how).choices.filter(
      (c) => c.slot === "item.orb/way",
    );
    expect(open).toHaveLength(2);
    const b = play(entities, {
      ...how,
      choices: open.map(({ slot, level, via }, i) => ({
        slot,
        level,
        ...(via === undefined ? {} : { via }),
        picks: [i === 0 ? "skill.brawn" : "skill.finesse"],
      })),
    });
    expect(b.problems).toEqual([]);
    expect(
      linesOf(b, "perception").filter((l) => l.startsWith("item.")),
    ).toEqual(["item.orb/a:applied"]);
  });
});

describe("faults beside a condition that holds", () => {
  const fault: JsonObject = {
    compare: { lhs: ERROR, op: "COMPARE_OP_GE", rhs: PLAIN },
  };
  const holds: JsonObject = {
    compare: { lhs: PLAIN, op: "COMPARE_OP_GE", rhs: PLAIN },
  };

  it("[BUILD-037] an effect with a fault in its condition adds nothing, even when the rest holds", () => {
    const b = play(
      [charm("PASSIVE", { when: any(holds, fault) })],
      one("worn"),
    );
    expect(brief(b)).toEqual([["data", "error", "item.charm"]]);
    expect(plus(b)).toBe(0);
    const f = play(
      [
        feat("feat.ready", "GENERAL", {}, [
          modifier("m", "PERCEPTION", 1, { when: any(FREE, fault) }),
        ]),
      ],
      { feats: ["feat.ready"] },
    );
    expect(brief(f)).toEqual([["data", "error", "feat.ready"]]);
    expect(plus(f)).toBe(0);
  });

  it("[BUILD-037] attribute boosts and a choice that gear decides are one problem each", () => {
    const boosts = play(
      [
        feat("feat.ready", "GENERAL", {}, [
          {
            id: "x",
            activation: "ACTIVATION_PASSIVE",
            when: FREE,
            attributeBoosts: { fixed: ["ATTRIBUTE_STRENGTH"] },
          },
        ]),
      ],
      { feats: ["feat.ready"] },
    );
    expect(brief(boosts)).toEqual([["data", "error", "feat.ready"]]);
    const orb = item(
      "orb",
      {},
      { effects: [{ ...choose("way", "SKILL"), ...during("WHILE_EQUIPPED") }] },
    );
    const choice = play([orb], {
      background: [grantFixed("give", "item.orb")],
    });
    expect(brief(choice)).toEqual([["data", "warning", "item.orb"]]);
  });
});

describe("dangling and refused gear", () => {
  it("[BUILD-038] lists what isn't placed or counted, and how many there are", () => {
    const b = play([charm("PASSIVE")], {
      inventory: [
        entry("charm-1", { in: "body" }),
        entry("charm-2", { in: "companion:pet" }),
        entry("charm-3", { state: "carried", quantity: 3 }),
      ],
    });
    expect(b.items.map((i) => [i.placed, i.notComputed, i.quantity])).toEqual([
      [false, false, 1],
      [false, true, 1],
      [true, false, 3],
    ]);
  });

  it("[BUILD-038] each reference to nothing is one problem and changes no number", () => {
    const b = play([charm("PASSIVE")], {
      inventory: [
        entry("charm-1", { state: "worn" }),
        entry("gone-1", { state: "worn" }),
        entry("charm-2", { in: "nowhere" }),
      ],
      grantedGear: [{ of: "granted:item.none", state: "worn" }],
    });
    expect(plus(b)).toBe(1);
    expect(b.problems).toHaveLength(3);
  });

  it("[BUILD-038] a granted item whose feat is refused reports what the file says of it and what is in it, once each", () => {
    const sack = item("sack", {
      slots: [{ id: "main", kind: "SLOT_KIND_STORAGE", count: 1 }],
    });
    const b = play(
      [
        feat(
          "feat.ready",
          "GENERAL",
          { prerequisites: trainedIn("skill.spare") },
          [grantFixed("give", "item.sack")],
        ),
        entity("skill.spare", { skill: { attribute: "ATTRIBUTE_WISDOM" } }),
        sack,
        charm("PASSIVE"),
      ],
      {
        feats: ["feat.ready"],
        inventory: [entry("charm-1", { in: "granted:item.sack" })],
        grantedGear: [{ of: "granted:item.sack", state: "worn" }],
      },
    );
    expect(plus(b)).toBe(0);
    expect(sorted(b)).toEqual([
      "bad-placement warning charm-1",
      "orphaned-pick error granted:item.sack",
      "prerequisite-not-met error feat.ready",
    ]);
  });
});
