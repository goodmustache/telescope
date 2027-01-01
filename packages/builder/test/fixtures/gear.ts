// Whole made-up characters with gear: the starter character under a progression with starting credits and limits, and
// items with the numbers of common gear of the rulebooks under names of their own.
import type { JsonObject } from "@bufbuild/protobuf";
import { item, variant } from "../../src/owned.testing.ts";
import { build } from "../../src/build.ts";
import type { Build } from "../../src/types.ts";
import { character } from "./activate.ts";
import { speed, suit } from "./armor.ts";
import {
  feat,
  grantFixed,
  modifier,
  PASSIVE,
  starterEntities,
  withGeneralSlot,
} from "./build.ts";
import { bulk } from "./bulk.ts";
import type { Spend } from "./credits.ts";
import { entity, fixtureBundle, fixtureRuleset } from "./index.ts";
import { entry } from "./loadout.ts";
import { blade, gun, trained } from "./strikes.ts";

const cost = (credits: number, weight?: number | "L" | "-"): JsonObject => ({
  price: { credits },
  ...(weight === undefined ? {} : { bulk: bulk(weight) }),
});
export const slot = (
  id: string,
  kind: string,
  extra: JsonObject = {},
): JsonObject => ({ id, kind: `SLOT_KIND_${kind}`, ...extra });

/** `of` (a `slot`), in which `what` of its contents works. */
export const contentsWork = (
  of: JsonObject,
  what: "NOTHING" | "CONSTANT_EFFECTS" | "EVERYTHING",
): JsonObject => ({ ...of, contentsWork: `SLOT_CONTENTS_${what}` });

/** Training with armor of `categories`. */
export const armorTraining = (...categories: string[]): JsonObject => ({
  id: `train-${categories.join("-").toLowerCase()}`,
  activation: PASSIVE,
  grantProficiency: {
    selector: {
      target: "SELECTOR_TARGET_ARMOR_PROFICIENCY",
      armor: {
        categories: categories.map((c) => `ARMOR_CATEGORY_${c}`),
      },
    },
    rank: "PROFICIENCY_RANK_TRAINED",
  },
});

const TRAITS = [
  "agile",
  "automatic",
  "bulwark",
  "grenade",
  "invested",
  "local",
  "reach",
  "resilient",
  "sweep",
  "tracking",
];

/** The sheet needs these beside the starter's entities. */
const SHARED: readonly JsonObject[] = [
  entity("movement.land", { movement: {} }),
  ...TRAITS.map((name) => entity(`trait.${name}`)),
  entity("damage-type.fire", { damageType: {} }),
  entity("damage-type.cold", { damageType: {} }),
  ...["axe", "beam", "polearm"].map((name) =>
    entity(`weapon-group.${name}`, { weaponGroup: {} }),
  ),
  feat("feat.aim", "GENERAL", {}, [
    {
      id: "class-dc",
      activation: PASSIVE,
      grantProficiency: {
        selector: { target: "SELECTOR_TARGET_CLASS_DC" },
        rank: "PROFICIENCY_RANK_TRAINED",
      },
    },
  ]),
];

/** What the character has beside the starter's: training in all but heavy armor, simple weapons, unarmed attacks and the class DC. */
const TRAINING: readonly JsonObject[] = [
  trained("SIMPLE"),
  trained("UNARMED"),
  armorTraining("UNARMORED", "LIGHT", "MEDIUM"),
  speed("land", 25),
  grantFixed("aim", "feat.aim"),
];

interface Whole extends Spend {
  /** Fields of the ancestry. */
  readonly ancestry?: JsonObject;
}

/** The file and ruleset of the trained character, with the limits and starting credits of `spend`. */
export function made(entities: readonly JsonObject[], how: Whole = {}) {
  const background = [...TRAINING, ...(how.background ?? [])];
  const { file } = character([...SHARED, ...entities], { ...how, background });
  const all = withGeneralSlot([
    ...starterEntities(),
    ...SHARED,
    ...entities,
  ]).map((e) => {
    if (e["id"] === "progression.fixture")
      return {
        ...e,
        progression: {
          ...(e["progression"] as JsonObject),
          startingWealth: { credits: 150 },
          implantLimit: 4,
          investedLimit: 10,
          ...how.progression,
        },
      };
    if (e["id"] === "ancestry.fixture")
      return {
        ...e,
        ancestry: { ...(e["ancestry"] as JsonObject), ...how.ancestry },
      };
    return e["id"] === "background.fixture"
      ? { ...e, effects: [...(e["effects"] as JsonObject[]), ...background] }
      : e;
  });
  return {
    file: {
      ...file,
      credits: how.credits ?? [],
      ruleset: { ...file.ruleset, variants: how.variants ?? [] },
    },
    ruleset: fixtureRuleset(fixtureBundle(all)),
  };
}

/** The build of the trained character. */
export function whole(entities: readonly JsonObject[], how?: Whole): Build {
  const { file, ruleset } = made(entities, how);
  return build(file, ruleset);
}

const jacket = suit(
  "MEDIUM",
  {
    acBonus: 4,
    dexCap: 1,
    checkPenalty: 2,
    speedPenalty: 5,
    strengthRequirement: 3,
  },
  [],
  {},
  "jacket",
);
const plate = suit(
  "HEAVY",
  {
    acBonus: 5,
    dexCap: 1,
    checkPenalty: 3,
    speedPenalty: 10,
    strengthRequirement: 4,
  },
  ["bulwark"],
  {},
  "plate",
);
/** `json`, an item, with more fields in its body. */
const having = (json: JsonObject, body: JsonObject): JsonObject => ({
  ...json,
  item: { ...(json["item"] as JsonObject), ...body },
});

const BOMB = {
  range: 70,
  area: { shape: "AREA_SHAPE_BURST", size: 5, actions: 1 },
};
const FIRE = "damage-type.fire";

export const GEAR: readonly JsonObject[] = [
  having(jacket, {
    ...cost(65, 2),
    slots: [slot("port", "UPGRADE"), slot("second", "UPGRADE")],
  }),
  having(plate, cost(285, 3)),
  item("plank", { ...cost(25, 1), hands: 1, shield: { acBonus: 2 } }),
  gun(
    "pistol",
    {},
    {
      body: {
        ...cost(30, "L"),
        variants: [
          variant("COMMERCIAL", cost(30)),
          variant("TACTICAL", {
            ...cost(110),
            level: 2,
            traits: [{ name: "tracking", value: "1" }],
          }),
        ],
      },
    },
  ),
  item("pack", {
    ...cost(1, "-"),
    lightWhenNotWorn: true,
    slots: [
      slot("main", "STORAGE", { capacityBulk: bulk(4), ignoredBulk: bulk(2) }),
    ],
  }),
  item("tin", cost(1, "L")),
  item("toolbox", cost(3, 2)),
  gun(
    "cannon",
    {
      category: "WEAPON_CATEGORY_MARTIAL",
      range: 50,
      damage: { dice: 1, die: 10, damageTypeId: FIRE },
      area: { shape: "AREA_SHAPE_BURST", size: 10 },
    },
    { body: { ...cost(40, 2), hands: 2 } },
  ),
  gun(
    "chaingun",
    {
      category: "WEAPON_CATEGORY_MARTIAL",
      range: 40,
      damage: { dice: 1, die: 8, damageTypeId: FIRE },
    },
    { traits: ["automatic"], body: { ...cost(80, 2), hands: 2 } },
  ),
  gun(
    "launcher",
    {
      category: "WEAPON_CATEGORY_MARTIAL",
      range: 280,
      damage: null,
      launches: { items: { traits: [{ name: "grenade" }] }, actions: 2 },
    },
    { body: { ...cost(110, 3), hands: 2 } },
  ),
  gun(
    "bomb",
    { ...BOMB, damage: { dice: 1, die: 8, damageTypeId: FIRE } },
    {
      traits: ["grenade"],
      body: {
        ...cost(10, "L"),
        variants: [
          variant("COMMERCIAL", cost(10)),
          variant("TACTICAL", {
            ...cost(80),
            level: 2,
            weapon: {
              ...BOMB,
              category: "WEAPON_CATEGORY_SIMPLE",
              groupId: "weapon-group.beam",
              damage: { dice: 2, die: 8, damageTypeId: FIRE },
              area: { ...BOMB.area, size: 10 },
            },
          }),
        ],
      },
    },
  ),
  blade(
    "glaive",
    {
      category: "WEAPON_CATEGORY_MARTIAL",
      damage: { dice: 1, die: 10, damageTypeId: FIRE },
    },
    { traits: ["reach:10"], body: { ...cost(30, 1), hands: 2 } },
  ),
  having(suit("UNARMORED", { dexCap: 5 }, [], {}, "overall"), cost(10, "L")),
  suit(
    "MEDIUM",
    {
      acBonus: 3,
      dexCap: 1,
      checkPenalty: 2,
      strengthRequirement: 3,
      exclusive: true,
      allowedBeside: { categories: ["ARMOR_CATEGORY_UNARMORED"] },
    },
    [],
    {},
    "scales",
  ),
];

const WIELDED = { state: "wielded" } as const;

/** Armor, a weapon, a shield, and a container of a tool and nine tins. */
export const outfit = (armor = "jacket"): NonNullable<Spend["inventory"]> => [
  entry(`${armor}-1`, { state: "worn" }),
  entry("pistol-1", WIELDED),
  entry("plank-1", WIELDED),
  entry("pack-1", { state: "worn" }),
  entry("tin-1", { in: "pack-1", quantity: 9 }),
  entry("toolbox-1", { in: "pack-1" }),
];

/** Items, a feat and a variant rule of which each changes one number, and that `everyKey` uses. */
export const PARTS: readonly JsonObject[] = [
  item(
    "ring",
    { ...cost(20), usage: "worn" },
    {
      traits: [{ name: "invested" }],
      effects: [
        modifier("sees", "PERCEPTION", 1, {
          activation: "ACTIVATION_WHILE_INVESTED",
        }),
      ],
    },
  ),
  blade("knife", {}, { body: cost(4, "L") }),
  item("rope", cost(1, 1)),
  item("kit", cost(5), {
    effects: [
      pickOf("form", "sharp", "dull"),
      whenPicked(
        "form",
        "sharp",
        modifier("nimble", "SKILL", 1, {}, "skill.finesse"),
      ),
    ],
  }),
  item(
    "lamp",
    {
      ...cost(0),
      variants: [
        variant("COMMERCIAL", cost(0)),
        variant("TACTICAL", {
          ...cost(30),
          level: 2,
          effects: [
            modifier("glow", "SKILL", 2, {}, "skill.insight"),
            pickOf("hue", "red", "blue"),
            whenPicked("hue", "red", modifier("warmth", "HP_MAX", 3)),
          ],
        }),
      ],
    },
    { traits: [{ name: "invested" }] },
  ),
  item(
    "chip",
    { ...cost(0), installsInto: ["SLOT_KIND_UPGRADE"] },
    {
      effects: [
        modifier(
          "grip",
          "SKILL",
          1,
          { activation: "ACTIVATION_WHILE_EQUIPPED" },
          "skill.brawn",
        ),
      ],
    },
  ),
  item("gem", cost(10)),
  item("jewel", cost(18)),
  feat("feat.study", "GENERAL", {}, [
    pickOf("topic", "runs", "walks"),
    whenPicked("topic", "runs", modifier("runs", "SPEED", 5)),
  ]),
  entity("variant.house", {
    variant: {},
    automation: "AUTOMATION_FULL",
    effects: [modifier("swift", "SPEED", 5)],
  }),
];

/** A choice of one of two options. */
export function pickOf(id: string, ...options: string[]): JsonObject {
  return {
    id,
    activation: PASSIVE,
    choiceSet: {
      id,
      count: { constant: 1 },
      optionList: { options: options.map((o) => ({ id: o, label: o })) },
    },
  };
}

/** `effect` while `option` is picked at `choiceId`. */
export function whenPicked(
  choiceId: string,
  option: string,
  effect: JsonObject,
): JsonObject {
  return {
    ...effect,
    when: {
      term: { kind: "TERM_KIND_CHOICE_OPTION", choiceId, value: option },
    },
  };
}

/** What the background grants for `everyKey`. */
export const GIFTS: readonly JsonObject[] = ["lamp", "chip", "gem"].map((n) =>
  grantFixed(`gift-${n}`, `item.${n}`),
);

const SHINY = { id: "material.shiny", grade: "low" };

/** The keys of a format 3 document that a document without gear leaves out, each with a value that says something. */
export const everyKey: Readonly<Record<string, unknown>> = {
  details: { player: "Sam", notes: "Owes a favour." },
  inventory: [
    { id: "jacket-1", item: "item.jacket", state: "worn" },
    {
      id: "pistol-1",
      item: "item.pistol",
      state: "wielded",
      grade: "tactical",
      acquired: "bought",
    },
    { id: "ring-1", item: "item.ring", state: "worn", invested: true },
    {
      id: "knife-1",
      item: "item.knife",
      state: "held",
      material: SHINY,
      shoddy: true,
    },
    { id: "pack-1", item: "item.pack", state: "worn" },
    {
      id: "part-1",
      custom: { name: "Spare part", bulk: 2, price: 7, note: "For the boat." },
      in: "pack-1",
      slot: "main",
    },
    {
      id: "plug-1",
      custom: {
        name: "Plug",
        bulk: "L",
        price: 3,
        installsInto: ["upgrade"],
      },
      in: "jacket-1",
      slot: "port",
    },
    {
      id: "toolbox-1",
      item: "item.toolbox",
      state: "carried",
      size: "large",
      acquired: "found",
    },
    { id: "bomb-1", item: "item.bomb", state: "carried", quantity: 2 },
    {
      id: "kit-1",
      item: "item.kit",
      state: "worn",
      choices: [
        { slot: "item.kit/form", level: 0, picks: [{ option: "sharp" }] },
      ],
    },
    { id: "rope-1", item: "item.rope", state: "elsewhere", in: "none" },
  ],
  grantedGear: [
    {
      of: "granted:item.chip",
      in: "jacket-1",
      slot: "second",
    },
    { of: "granted:item.gem", item: "item.jewel" },
    {
      of: "granted:item.lamp",
      state: "worn",
      invested: true,
      grade: "tactical",
      material: SHINY,
      acquired: "found",
      choices: [
        { slot: "item.lamp/hue", level: 0, picks: [{ option: "red" }] },
      ],
    },
  ],
  credits: [
    { amount: -10, note: "Fare" },
    { amount: 150, note: "Fee" },
  ],
  hands: 3,
  history: [
    {
      at: "2026-12-11T18:04:05Z",
      key: "character/heritage@1",
      before: null,
      after: ["heritage.fixture"],
    },
    { at: "2026-12-20T09:00:00Z", field: "name", before: "Kit", after: "Kira" },
  ],
};
