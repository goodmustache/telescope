// Area attacks of made-up weapons; the class DC of the character is 17 (key attribute Strength +4, trained).
import type { JsonObject } from "@bufbuild/protobuf";
import type { Choice } from "@telescope/character";
import { build } from "../../src/build.ts";
import type { AreaAttack, Build } from "../../src/types.ts";
import { character, type Play } from "./activate.ts";
import { feat, grantFixed, PASSIVE } from "./build.ts";
import { FIRE, gun, trained, type Weapon } from "./strikes.ts";

export const CONE = { shape: "AREA_SHAPE_CONE" };
export const BURST = { shape: "AREA_SHAPE_BURST", size: 10 };

/** A thrown weapon with a burst of 10 feet, the grenade trait and one action. */
export const grenade = (
  name = "grenade",
  weapon: JsonObject = {},
  { traits = [], ...more }: Weapon = {},
): JsonObject =>
  gun(
    name,
    {
      range: 70,
      area: { ...BURST, actions: 1 },
      damage: { dice: 2, die: 8, damageTypeId: FIRE },
      ...weapon,
    },
    { traits: ["grenade", ...traits], ...more },
  );

/** A launcher of grenades with a range increment of 120 feet. */
export const launcher = (
  name = "launcher",
  weapon: JsonObject = {},
  more: Weapon = {},
): JsonObject =>
  gun(
    name,
    {
      range: 120,
      damage: null,
      launches: { items: { traits: [{ name: "grenade" }] } },
      ...weapon,
    },
    more,
  );

/** The build of the character with class DC 17. */
export const aiming = (
  entities: readonly JsonObject[],
  { background = [], ...how }: Play = {},
): Build => {
  const { file, ruleset } = character(
    [
      ...entities,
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
    ],
    {
      ...how,
      background: [
        trained("SIMPLE"),
        trained("UNARMED"),
        grantFixed("aim", "feat.aim"),
        ...background,
      ],
    },
  );
  const choices = file.choices.map((c): Choice =>
    c.slot === "ancestry.fixture/boosts"
      ? { ...c, picks: [{ attribute: "strength" }] }
      : c,
  );
  return build({ ...file, choices }, ruleset);
};

/** An area attack as `<item> <with?> <mode?> <action> <shape> <size> <range?>`. */
export const areaOf = (a: AreaAttack): string =>
  [a.item, a.with, a.modeId, a.action, a.shape, a.size, a.range]
    .filter((p) => p !== undefined)
    .join(" ");
