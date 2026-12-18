import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { starterChoices, starterEntities } from "../test/fixtures/build.ts";
import {
  entity,
  fixtureBundle,
  fixtureCharacter,
  fixtureRuleset,
} from "../test/fixtures/index.ts";
import { build } from "./build.ts";
import type { EquipState } from "./types.ts";

const ac = (id: string, activation: string, value: number): JsonObject => ({
  id,
  activation: `ACTIVATION_${activation}`,
  modifier: {
    selector: { target: "SELECTOR_TARGET_AC" },
    bonusType: "BONUS_TYPE_ITEM",
    value: { constant: value },
  },
});

const item = entity("item.fixture-charm", {
  item: {},
  effects: [
    ac("equipped", "WHILE_EQUIPPED", 1),
    ac("invested", "WHILE_INVESTED", 2),
    ac("wielded", "WHILE_WIELDED", 3),
  ],
});

const effectsIn = (state: EquipState | undefined): string[] => {
  const ruleset = fixtureRuleset(fixtureBundle([...starterEntities(), item]));
  const file = fixtureCharacter(ruleset, { choices: starterChoices() });
  const b = build(
    file,
    ruleset,
    state === undefined
      ? {}
      : { equipment: [{ entityId: "item.fixture-charm", state }] },
  );
  expect(b.problems).toEqual([]);
  return (b.sheet.stats.get("ac")?.modifiers ?? [])
    .filter((m) => m.source === "item.fixture-charm")
    .map((m) => m.effectId)
    .toSorted();
};

describe("equipment", () => {
  it("[BUILD-029] WHILE_EQUIPPED applies when worn, held, carried, invested or wielded", () => {
    for (const state of [
      "worn",
      "held",
      "carried",
      "invested",
      "wielded",
    ] as const) {
      expect(effectsIn(state)).toContain("equipped");
    }
  });

  it("[BUILD-029] WHILE_INVESTED applies only when invested, WHILE_WIELDED only when wielded", () => {
    expect(effectsIn("worn")).toEqual(["equipped"]);
    expect(effectsIn("held")).toEqual(["equipped"]);
    expect(effectsIn("carried")).toEqual(["equipped"]);
    expect(effectsIn("invested")).toEqual(["equipped", "invested"]);
    expect(effectsIn("wielded")).toEqual(["equipped", "wielded"]);
  });

  it("[BUILD-029] an unlisted item applies nothing", () => {
    expect(effectsIn(undefined)).toEqual([]);
  });

  it("[BUILD-029] a listed item the ruleset lacks is one data problem", () => {
    const ruleset = fixtureRuleset(fixtureBundle(starterEntities()));
    const b = build(
      fixtureCharacter(ruleset, { choices: starterChoices() }),
      ruleset,
      {
        equipment: [{ entityId: "item.absent", state: "worn" }],
      },
    );
    expect(b.problems).toMatchObject([
      { kind: "data", entityId: "item.absent" },
    ]);
  });
});
