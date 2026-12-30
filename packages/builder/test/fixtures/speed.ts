// Inventories of any size, and the time their builds take, for the tests of how build time grows.
import type { JsonObject } from "@bufbuild/protobuf";
import type {
  Choice,
  GrantedGearEntry,
  InventoryEntry,
} from "@telescope/character";
import { build } from "../../src/build.ts";
import { item, upgrade, variant } from "../../src/owned.testing.ts";
import { character } from "./activate.ts";
import { feat, grantFixed, PASSIVE, temporarily, trainSkill } from "./build.ts";
import { bulk, sized } from "./bulk.ts";
import { slot } from "./gear.ts";
import { skill } from "./index.ts";
import { entry } from "./loadout.ts";
import { change, COLD, gun } from "./strikes.ts";

export type Sized = (n: number) => ReturnType<typeof character>;

/** Four times the items take less than this many times as long to build (BUILD-046). */
export const BOUND = 10;

/** No round starts after this many ms. */
const LIMIT = 20_000;

/** How many times past `LIMIT` the smallest build may point: a slow machine isn't slow code. */
const SLACK = 2.5;

/** For this many ms, a smallest build that took too long is tried again: a slow moment of the machine isn't slow code. */
const RETRY = 1000;

/**
 * How many times as long a build of `4 * n` takes as one of `n`: the median of several rounds, after one warm-up each.
 * `small` is how long one build of `n` takes in the fastest round, in ms.
 *
 * A round builds the large one once, then the small one again and again for as long. A busy machine interrupts a long
 * build but not a short one, so a single small build would look too fast beside it. Five rounds do, unless the ratio is
 * then near `BOUND`: more rounds, up to 15, tell a slow moment from slow code. No round starts after `LIMIT`.
 *
 * Throws before any large build when the small warm-up took so long that a large one of `BOUND` times as long would go
 * past `LIMIT`, and before any small one when the fastest of two or more builds of an eighth of `n` took so long that
 * growth by `BOUND` for each four times the size would go `SLACK` times past it: slow code fails there instead of
 * holding the run up or filling the memory. A third build and later ones run only while all are too slow, until `RETRY`.
 */
export function growth(
  make: Sized,
  n: number,
): { small: number; ratio: number } {
  const builder = (size: number): (() => void) => {
    const { file, ruleset } = make(size);
    build(file, ruleset);
    return () => void build(file, ruleset);
  };
  const refuse = (size: number, ms: number, most: number): void => {
    if (ms > most)
      throw new Error(
        `A build of size ${size} took ${ms} ms, too long to time one of size ${4 * n}: the code is far too slow.`,
      );
  };
  const timed = (run: () => void): number => {
    const start = Date.now();
    run();
    return Date.now() - start;
  };
  const eighth = Math.ceil(n / 8);
  let buildEighth = (): void => {};
  let fastest = timed(() => {
    buildEighth = builder(eighth);
  });
  // The large one is 4 ** 2.5 times as large.
  const most = (SLACK * LIMIT) / BOUND ** 2.5;
  const retryEnd = Date.now() + RETRY;
  do fastest = Math.min(fastest, timed(buildEighth));
  while (fastest > most && Date.now() < retryEnd);
  refuse(eighth, fastest, most);
  let buildSmall = (): void => {};
  const warmUp = timed(() => {
    buildSmall = builder(n);
  });
  refuse(n, warmUp, LIMIT / BOUND);
  const buildLarge = builder(4 * n);
  const ratios: number[] = [];
  let small = Infinity;
  let ratio = Infinity;
  const isNear = (): boolean => ratio > 0.75 * BOUND && ratio < 2 * BOUND;
  const end = Date.now() + LIMIT;
  do {
    const start = Date.now();
    buildLarge();
    const middle = Date.now();
    const large = middle - start;
    let builds = 0;
    let spent: number;
    do {
      buildSmall();
      builds++;
      spent = Date.now() - middle;
    } while (spent < large);
    small = Math.min(small, spent / builds);
    ratios.push((large * builds) / spent);
    ratios.sort((x, y) => x - y);
    ratio = ratios[Math.floor(ratios.length / 2)] ?? Infinity;
  } while (
    Date.now() < end &&
    (ratios.length < 5 || (ratios.length < 15 && isNear()))
  );
  return { small, ratio };
}

/** Numbers from 0 up to 1, the same for one seed (mulberry32). */
export function random(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), state | 1);
    t = (t + Math.imul(t ^ (t >>> 7), t | 61)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

/** The items in a fixed pseudo-random order. */
export function shuffled<T>(items: readonly T[], seed: number): T[] {
  const next = random(seed);
  return items
    .map((value) => ({ value, key: next() }))
    .toSorted((a, b) => a.key - b.key)
    .map(({ value }) => value);
}

/**
 * `n` packs, each in the one before: of negligible Bulk and with a capacity, or of 1 Bulk each and without one, in a
 * trunk with room for all.
 */
export const nestedPacks =
  (kind: "negligible" | "no-capacity"): Sized =>
  (n) =>
    character(
      [
        kind === "negligible"
          ? item("pack", {
              bulk: bulk("-"),
              slots: [slot("main", "STORAGE", { capacityBulk: bulk(4) })],
            })
          : item("pack", { bulk: bulk(1), slots: [slot("main", "STORAGE")] }),
        item("trunk", {
          slots: [slot("main", "STORAGE", { capacityBulk: bulk(n) })],
        }),
      ],
      {
        inventory: [
          entry("trunk-1", { state: "worn" }),
          ...Array.from({ length: n }, (_, i) =>
            entry(`pack-${i}`, { in: i === 0 ? "trunk-1" : `pack-${i - 1}` }),
          ),
        ],
      },
    );

/** An item whose effect gives `item.<target>` the slot. */
export const maker = (
  name: string,
  target: string,
  given: JsonObject,
  body: JsonObject = {},
): JsonObject =>
  item(name, body, {
    effects: [
      {
        id: "gives",
        activation: PASSIVE,
        grantSlot: { slot: given, items: { itemIds: [`item.${target}`] } },
      },
    ],
  });

/** `n` makers in one box, each replacing the slot of its own rack, which holds a stone. */
export const makersInABox: Sized = (n) => {
  const each = Array.from({ length: n }, (_, i) => i);
  const main = (value: number): JsonObject =>
    slot("main", "STORAGE", { capacityBulk: bulk(value) });
  return character(
    [
      item("box", { slots: [slot("main", "STORAGE")] }),
      item("stone", { bulk: bulk(1) }),
      ...each.flatMap((i) => [
        item(`rack${i}`, { slots: [main(2)] }),
        maker(`maker${i}`, `rack${i}`, main(4)),
      ]),
    ],
    {
      inventory: [
        entry("box-1", { state: "worn" }),
        ...each.flatMap((i) => [
          entry(`rack${i}-1`, { state: "worn" }),
          entry(`stone-${i}`, { in: `rack${i}-1` }),
          entry(`maker${i}-1`, { in: "box-1" }),
        ]),
      ],
    },
  );
};

/** `n` racks, each with a stone and a maker that replaces the slot of the rack it is in, as `items` matches it. */
export const makersInTheirHosts =
  (items: JsonObject): Sized =>
  (n) => {
    const main = (value: number): JsonObject =>
      slot("main", "STORAGE", { capacityBulk: bulk(value) });
    return character(
      [
        item("stone", { bulk: bulk(1) }),
        item("rack", {
          weapon: { category: "WEAPON_CATEGORY_SIMPLE" },
          slots: [main(2), slot("side", "STORAGE")],
        }),
        item(
          "maker",
          {},
          {
            effects: [
              {
                id: "gives",
                activation: PASSIVE,
                grantSlot: { slot: main(4), items },
              },
            ],
          },
        ),
      ],
      {
        inventory: Array.from({ length: n }, (_, i) => [
          entry(`rack-${i}`, { state: "worn" }),
          entry(`stone-${i}`, { in: `rack-${i}`, slot: "main" }),
          entry(`maker-${i}`, { in: `rack-${i}`, slot: "side" }),
        ]).flat(),
      },
    );
  };

/** `n` worn items, each of which raises the grade of its own gun. */
export const gradeChangers: Sized = (n) => {
  const each = Array.from({ length: n }, (_, i) => i);
  return character(
    each.flatMap((i) => [
      item(
        `kit${i}`,
        {},
        { effects: [upgrade("TACTICAL", { itemIds: [`item.gun${i}`] })] },
      ),
      gun(
        `gun${i}`,
        {},
        { body: { variants: [variant("COMMERCIAL"), variant("TACTICAL")] } },
      ),
    ]),
    {
      inventory: each.flatMap((i) => [
        entry(`kit${i}-1`, { state: "worn" }),
        entry(`gun${i}-1`, { state: "worn" }),
      ]),
    },
  );
};

/** `n` effects on one gun, which each hold without an attack and can't be computed for this one, then `others`. */
export const failingChanges =
  (others: JsonObject[] = []): Sized =>
  (n) => {
    const one = { constant: 1 };
    const atLeastOne = (lhs: JsonObject): JsonObject => ({
      compare: { lhs, op: "COMPARE_OP_GE", rhs: one },
    });
    const byDice = {
      op: {
        operator: "OPERATOR_DIV_FLOOR",
        args: [
          one,
          {
            op: {
              operator: "OPERATOR_SUB",
              args: [{ ref: { kind: "REF_KIND_WEAPON_DICE" } }, one],
            },
          },
        ],
      },
    };
    const when = { any: { items: [atLeastOne(one), atLeastOne(byDice)] } };
    return character([gun()], {
      background: [
        ...Array.from({ length: n }, (_, i) =>
          change(
            `c${i}`,
            {
              addTraits: [{ name: "agile" }],
              extraDamage: [{ dice: 1, die: 4, damageTypeId: COLD }],
            },
            undefined,
            { when },
          ),
        ),
        ...others,
      ],
      inventory: [entry("gun-1", { state: "wielded" })],
    });
  };

const HOSTS = [
  "pack",
  "sack",
  "pouch",
  "vault",
  "quiver",
  "frame",
  "rack",
] as const;
const MAKERS = ["smith", "tailor"] as const;
const LOADS = ["dust", "pen", "stone", "brick", "crate", "chip"] as const;
const SIZES = ["tiny", undefined, "large"] as const;

/** The hosts, makers and loads of `randomGear`, every capacity, slot count and too heavy item `scale` times as big. */
const catalogue = (scale: number): JsonObject[] => {
  const main = (capacity?: number, extra: JsonObject = {}): JsonObject =>
    slot("main", "STORAGE", {
      ...(capacity === undefined
        ? {}
        : { capacityBulk: bulk(capacity * scale) }),
      ...extra,
    });
  return [
    item("pack", { bulk: bulk(1), slots: [main(4)] }),
    item("sack", { bulk: bulk("-"), slots: [main(3)] }),
    item("pouch", { bulk: bulk("L"), slots: [main()] }),
    item("vault", {
      bulk: bulk(1),
      slots: [main(5, { ignoredBulk: bulk(5 * scale) })],
    }),
    item("quiver", {
      bulk: bulk("L"),
      slots: [main(2, { bulkIncluded: true })],
    }),
    item("frame", {
      bulk: bulk(2),
      slots: [
        main(6),
        { ...main(2, { ignoredBulk: bulk(1) }), id: "side" },
        slot("dock", "UPGRADE", { count: scale }),
      ],
    }),
    item("rack", { bulk: bulk(1), slots: [main(4)] }),
    maker("smith", "rack", main(2), { bulk: bulk(1) }),
    maker("tailor", "rack", main(5, { ignoredBulk: bulk(5 * scale) }), {
      bulk: bulk("-"),
    }),
    item("dust", { bulk: bulk("-") }),
    item("pen", { bulk: bulk("L") }),
    item("stone", { bulk: bulk(1) }),
    item("brick", { bulk: bulk(3) }),
    item("crate", { bulk: bulk(20 * scale) }),
    item("chip", { bulk: bulk("L"), installsInto: ["SLOT_KIND_UPGRADE"] }),
  ];
};

/**
 * An inventory of 10 to 40 entries nested in each other. `tight`: items compete for room, so what fits depends on the
 * file order. `roomy`: only crates are ever refused, and by any slot with a capacity.
 */
export function randomGear(
  kind: "tight" | "roomy",
  seed: number,
): {
  entities: JsonObject[];
  background: JsonObject[];
  inventory: InventoryEntry[];
} {
  const next = random(seed);
  const chance = (p: number): boolean => next() < p;
  const pick = <T>(from: readonly [T, ...T[]]): T =>
    from[Math.floor(next() * from.length)] ?? from[0];
  const states = ["worn", "carried", "worn", "elsewhere", "worn"] as const;
  const inventory: InventoryEntry[] = [];
  const hosts: string[] = [];
  const count = 10 + Math.floor(next() * 31);
  for (let i = 0; i < count; i++) {
    const top = i < 3;
    const isHost = top || chance(0.45);
    const name = isHost
      ? pick(HOSTS)
      : chance(0.15)
        ? pick(MAKERS)
        : pick(LOADS);
    const id = `${name}-${i}`;
    const size = pick(SIZES);
    const last = hosts.slice(-4);
    const host = last[Math.floor(next() * last.length)];
    const inside =
      top || host === undefined || chance(0.08)
        ? { state: pick(states) }
        : {
            // Now and then a host that comes later, or never.
            in: chance(0.03) ? `pack-${i + 1}` : host,
            ...(host.startsWith("frame") && chance(0.8)
              ? { slot: name === "chip" ? "dock" : pick(["main", "side"]) }
              : {}),
          };
    inventory.push(
      entry(id, {
        ...inside,
        ...(size === undefined ? {} : { size }),
        ...(!isHost && chance(0.2) ? { quantity: 3 } : {}),
      }),
    );
    if (isHost) hosts.push(id);
  }
  const size = pick(["TINY", "MEDIUM", "MEDIUM", "LARGE"]);
  return {
    entities: catalogue(kind === "tight" ? 1 : 100),
    background: [sized(size)],
    inventory,
  };
}

/** An item that changes the grade of what `items` matches. */
const changer = (
  name: string,
  grade: string,
  items: JsonObject,
  extra: JsonObject = {},
): JsonObject => item(name, {}, { effects: [upgrade(grade, items, extra)] });

/**
 * The hosts, guns and changers of `randomChangers`. What a grade adds or takes away: the slots of the gun and the crate,
 * the parts of the box, and what the pupil changes itself.
 */
const changerCatalogue = (): JsonObject[] => {
  const main = (extra: JsonObject = {}): JsonObject =>
    slot("main", "STORAGE", extra);
  const sealed = main({ capacityBulk: bulk(9), ignoredBulk: bulk(9) });
  const dock = (count: number): JsonObject =>
    slot("dock", "UPGRADE", { count });
  const named = (...names: string[]): JsonObject => ({
    itemIds: names.map((name) => `item.${name}`),
  });
  const part = (id: string, name = id): JsonObject => ({
    id,
    itemId: `item.${name}`,
  });
  return [
    item("bag", { slots: [main()] }),
    item("void", { slots: [sealed] }),
    item("crate", {
      variants: [
        variant("COMMERCIAL", { slots: [main()] }),
        variant("TACTICAL", { slots: [{ ...main(), id: "other" }] }),
        variant("ADVANCED", { slots: [sealed] }),
      ],
    }),
    item("box", {
      variants: [
        variant("COMMERCIAL", { builtIn: [part("grip", "chip")] }),
        variant("TACTICAL", { builtIn: [part("relay"), part("gone")] }),
        variant("ADVANCED", {
          builtIn: [part("relay"), part("relay"), part("coach"), part("box")],
        }),
      ],
    }),
    gun(
      "gun",
      {},
      {
        body: {
          variants: [
            variant("COMMERCIAL", { slots: [dock(1)] }),
            variant("TACTICAL", { level: 2, slots: [dock(2)] }),
            variant("ADVANCED", {
              level: 4,
              slots: [slot("rail", "UPGRADE")],
              builtIn: [part("scope", "chip")],
            }),
          ],
        },
      },
    ),
    gun(
      "carbine",
      {},
      {
        body: {
          baseItemId: "item.gun",
          variants: [variant("COMMERCIAL"), variant("TACTICAL", { level: 3 })],
        },
      },
    ),
    item("chip", { installsInto: ["SLOT_KIND_UPGRADE"] }),
    changer("smith", "TACTICAL", named("gun")),
    changer("relay", "ADVANCED", named("carbine", "crate")),
    changer("tutor", "ADVANCED", {
      kinds: ["ITEM_KIND_WEAPON"],
      grades: ["ITEM_GRADE_TACTICAL"],
    }),
    changer("clerk", "COMMERCIAL", { weapon: [{}], maxLevel: 2 }),
    changer("loader", "TACTICAL", named("crate", "box")),
    changer("sealer", "ADVANCED", { kinds: ["ITEM_KIND_CONTAINER"] }),
    {
      ...changer("smuggler", "ADVANCED", named("box", "gun")),
      rarity: "RARITY_UNCOMMON",
    },
    changer("coach", "TACTICAL", named("pupil")),
    item("pupil", {
      variants: [
        variant("COMMERCIAL"),
        variant("TACTICAL", { effects: [upgrade("TACTICAL", named("box"))] }),
        variant("ADVANCED"),
      ],
    }),
    changer("dial", "ADVANCED", named("pupil"), {
      activation: "ACTIVATION_TOGGLED",
    }),
    changer("loop", "TACTICAL", named("gun"), {
      activation: "ACTIVATION_WHILE_EQUIPPED",
    }),
    item(
      "fan",
      {},
      {
        effects: [
          {
            id: "pick",
            activation: PASSIVE,
            choiceSet: {
              id: "favorite",
              filter: { kind: "ENTITY_KIND_ITEM", owned: true },
            },
          },
          upgrade("TACTICAL", { weapon: [{ fromChoice: "favorite" }] }),
        ],
      },
    ),
  ];
};

/**
 * An inventory of 8 to 24 entries and up to three granted items, some of them upgraded by the file, with many changes
 * of grade that raise, lower, add or take away each other.
 */
export function randomChangers(seed: number): {
  entities: JsonObject[];
  background: JsonObject[];
  inventory: InventoryEntry[];
  grantedGear: GrantedGearEntry[];
} {
  const next = random(seed);
  const chance = (p: number): boolean => next() < p;
  const pick = <T>(from: readonly [T, ...T[]]): T =>
    from[Math.floor(next() * from.length)] ?? from[0];
  const hosts = ["bag", "crate", "crate", "void", "gun", "box"] as const;
  const loads = [
    ...(["smith", "relay", "tutor", "clerk", "loader", "sealer"] as const),
    ...(["smuggler", "coach", "pupil", "dial", "loop", "fan"] as const),
    ...(["chip", "chip", "carbine", "pupil", "coach", "loader"] as const),
  ] as const;
  const grades = ["commercial", "tactical", "advanced"] as const;
  const inventory: InventoryEntry[] = [];
  const guns: string[] = [];
  const places: string[] = [];
  const one = (from: readonly string[]): string | undefined =>
    from[Math.floor(next() * from.length)];
  const inside = (name: string): Omit<InventoryEntry, "id" | "item"> => {
    const rifle = name === "chip" ? one(guns) : undefined;
    if (rifle !== undefined && chance(0.8)) return { in: rifle, slot: "dock" };
    const place = one(places);
    return place === undefined || chance(0.45)
      ? { state: chance(0.1) ? "elsewhere" : "worn" }
      : { in: place, slot: chance(0.1) ? "other" : "main" };
  };
  const count = 8 + Math.floor(next() * 17);
  for (let i = 0; i < count; i++) {
    const name = i < 3 || chance(0.3) ? pick(hosts) : pick(loads);
    // The number decides the address order, which is not the file order.
    const id = `${name}-${10 + Math.floor(next() * 90)}${i}`;
    const favorite = name === "fan" ? one(guns) : undefined;
    inventory.push(
      entry(id, {
        ...inside(name),
        ...(chance(0.15) ? { grade: pick(grades) } : {}),
        ...(favorite === undefined
          ? {}
          : {
              choices: [
                {
                  slot: "item.fan/favorite",
                  level: 0,
                  picks: [{ owned: favorite }],
                },
              ],
            }),
      }),
    );
    if (name === "gun" || name === "carbine") guns.push(id);
    if (name === "bag" || name === "crate" || name === "void") places.push(id);
  }
  const given = [
    ...new Set(
      Array.from({ length: Math.floor(next() * 4) }, () =>
        chance(0.4) ? pick(["box", "gun", "crate"]) : pick(loads),
      ),
    ),
  ];
  return {
    entities: changerCatalogue(),
    background: given.map((name) => grantFixed(`give-${name}`, `item.${name}`)),
    inventory,
    grantedGear: given
      .filter(() => chance(0.5))
      .map((name) => ({
        of: `granted:item.${name}`,
        ...inside(name),
        ...(chance(0.4) ? { grade: pick(grades) } : {}),
        ...(chance(0.2) ? { item: `item.${pick(loads)}` } : {}),
      })),
  };
}

/**
 * `n` skills, each trained twice; the slot that replaces the second training holds a skill that nothing else trains.
 * Beside them are two feats whose choices are filled for the player, one with an option and one with a Lore topic.
 */
export const replacements: Sized = (n) => {
  const each = Array.from({ length: n }, (_, i) => i);
  return character(
    each
      .flatMap((i) => [
        skill(`twice${i}`, "ATTRIBUTE_WISDOM"),
        skill(`instead${i}`, "ATTRIBUTE_WISDOM"),
      ])
      .concat(
        feat("feat.color", "GENERAL", {}, [
          {
            id: "color",
            activation: PASSIVE,
            choiceSet: {
              id: "color",
              count: { constant: 1 },
              optionList: {
                options: [
                  { id: "red", label: "Red" },
                  { id: "blue", label: "Blue" },
                ],
              },
            },
          },
        ]),
        feat("feat.topic", "GENERAL", {}, [
          {
            id: "topic",
            activation: PASSIVE,
            choiceSet: {
              id: "topic",
              count: { constant: 1 },
              explicit: { ids: ["skill.lore"] },
              allowLoreTopic: true,
            },
          },
        ]),
      ),
    {
      background: [
        grantFixed("color", "feat.color", {
          presets: [
            { choiceId: "color", picks: { picks: [{ option: "red" }] } },
          ],
        }),
        grantFixed("topic", "feat.topic", {
          presets: [
            { choiceId: "topic", picks: { picks: [{ lore: "Docking" }] } },
          ],
        }),
        ...each.flatMap((i) => [
          trainSkill(`first${i}`, `skill.twice${i}`),
          trainSkill(
            `second${i}`,
            `skill.twice${i}`,
            "ON_REDUNDANT_CHOOSE_SKILL",
          ),
        ]),
      ],
      choices: each.map((i) => ({
        slot: `background.fixture/second${i}`,
        level: 1,
        picks: [`skill.instead${i}`],
      })),
    },
  );
};

/**
 * `n` feats without prerequisites, the first granted by the background and each other one by the feat before it. Each
 * also grants 14 feats of its own that grant nothing: more to judge without a deeper walk.
 */
export const grantChain: Sized = (n) => {
  const leaves = Array.from({ length: 14 }, (_, j) => j);
  return character(
    Array.from({ length: n }, (_, i) => [
      feat(`feat.link${i}`, "GENERAL", {}, [
        ...leaves.map((j) => grantFixed(`leaf${j}`, `feat.leaf${i}-${j}`)),
        ...(i + 1 < n ? [grantFixed("next", `feat.link${i + 1}`)] : []),
      ]),
      ...leaves.map((j) => feat(`feat.leaf${i}-${j}`, "GENERAL")),
    ]).flat(),
    { background: [grantFixed("chain", "feat.link0")] },
  );
};

/**
 * `n` feats, granted by the background, that each train a skill when another one is trained; with `lent`, the character
 * has one more feat for a time.
 */
export const conditions =
  ({ lent = false } = {}): Sized =>
  (n) => {
    const feats = Array.from({ length: n }, (_, i) => `feat.reader${i}`);
    const extra = grantFixed("extra", "feat.extra");
    return character(
      [
        skill("read", "ATTRIBUTE_INTELLIGENCE"),
        skill("given", "ATTRIBUTE_INTELLIGENCE"),
        feat("feat.extra", "GENERAL"),
        ...feats.map((id) =>
          feat(id, "GENERAL", {}, [
            {
              ...trainSkill("train", "skill.given", "ON_REDUNDANT_NONE"),
              when: {
                term: {
                  kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
                  selector: {
                    target: "SELECTOR_TARGET_SKILL",
                    key: "skill.read",
                  },
                  rank: "PROFICIENCY_RANK_TRAINED",
                },
              },
            },
          ]),
        ),
      ],
      {
        background: [
          trainSkill("read", "skill.read"),
          lent ? temporarily(extra) : extra,
          ...feats.map((id, i) => grantFixed(`reader${i}`, id)),
        ],
      },
    );
  };

/**
 * A character whose background and feats train a few skills again and again, read them in conditions, mirrors and
 * prerequisites, and hold picks in their replacement slots, some of them illegal.
 */
export function randomSkills(seed: number): ReturnType<typeof character> {
  const next = random(seed);
  const chance = (p: number): boolean => next() < p;
  const pick = <T>(values: readonly [T, ...T[]]): T =>
    values[Math.floor(next() * values.length)] ?? values[0];
  const names = [
    "one",
    "two",
    "three",
    "four",
    "five",
    "six",
    "seven",
    "eight",
  ] as const;
  const anySkill = (): string => `skill.${pick(names)}`;
  const isTrained = (key: string): JsonObject => ({
    term: {
      kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
      selector: { target: "SELECTOR_TARGET_SKILL", key },
      rank: "PROFICIENCY_RANK_TRAINED",
    },
  });
  const choices: Choice[] = [];
  const effects = (from: string, size: number, via?: string): JsonObject[] =>
    Array.from({ length: size }, (_, i) => {
      const id = `a${i}`;
      const kind = next();
      const another = `a${Math.floor(next() * size)}`;
      const replaces = chance(0.8);
      const training = trainSkill(
        id,
        anySkill(),
        replaces ? "ON_REDUNDANT_CHOOSE_SKILL" : "ON_REDUNDANT_NONE",
      );
      const effect: JsonObject =
        kind < 0.75
          ? training
          : kind < 0.85
            ? {
                id,
                activation: PASSIVE,
                mirrorProficiency: {
                  from: { target: "SELECTOR_TARGET_SKILL", key: anySkill() },
                  to: { target: "SELECTOR_TARGET_SKILL", key: anySkill() },
                },
              }
            : kind < 0.9
              ? {
                  id,
                  activation: PASSIVE,
                  grantProficiency: {
                    selector: { target: "SELECTOR_TARGET_SKILL" },
                    rank: "PROFICIENCY_RANK_TRAINED",
                    choiceId: another,
                    onRedundant: "ON_REDUNDANT_CHOOSE_SKILL",
                  },
                }
              : grantFixed(id, "feat.inner");
      if (chance(0.85))
        choices.push({
          slot: `${from}/${id}`,
          level: 1,
          ...(via === undefined ? {} : { via }),
          picks: chance(0.1) ? [anySkill(), anySkill()] : [anySkill()],
        });
      const reads = chance(0.7)
        ? isTrained(anySkill())
        : {
            term: {
              kind: "TERM_KIND_CHOICE_EQUALS",
              choiceId: another,
              value: anySkill(),
            },
          };
      return chance(0.2)
        ? { ...effect, when: chance(0.3) ? { not: reads } : reads }
        : effect;
    });
  const background = effects("background.fixture", Math.floor(next() * 6));
  const general = "character/general-feat-1@1";
  const outer = effects("feat.outer", 4 + Math.floor(next() * 5), general);
  const inner = effects("feat.inner", 2 + Math.floor(next() * 3), general);
  return character(
    [
      ...names.map((name) => skill(name, "ATTRIBUTE_INTELLIGENCE")),
      feat(
        "feat.outer",
        "GENERAL",
        chance(0.3) ? { prerequisites: isTrained(anySkill()) } : {},
        outer,
      ),
      feat("feat.inner", "SKILL", {}, inner),
    ],
    {
      background,
      choices,
      feats: ["feat.outer"],
    },
  );
}
