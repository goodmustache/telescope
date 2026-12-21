import type { JsonObject } from "@bufbuild/protobuf";
import { expect, it, vi } from "vitest";
import { play } from "../test/fixtures/activate.ts";
import { modifier } from "../test/fixtures/build.ts";
import { entry } from "../test/fixtures/loadout.ts";
import type { Gear } from "./gear.ts";
import { item } from "./owned.testing.ts";
import { strikes } from "./strikes.ts";

vi.mock(import("./strikes.ts"), async (original) => {
  const actual = await original();
  return { ...actual, strikes: vi.fn(actual.strikes) };
});

/** What the stages after the loadout are given for a worn charm and a wielded blade, each with `extra`. */
const gearOf = (extra: JsonObject): Gear => {
  vi.mocked(strikes).mockClear();
  play(
    [
      item("charm", {}, { effects: [modifier("m", "PERCEPTION", 1)] }),
      item(
        "blade",
        { hands: 1, weapon: { category: "WEAPON_CATEGORY_SIMPLE" } },
        extra,
      ),
    ],
    {
      inventory: [
        entry("charm-1", { state: "worn" }),
        entry("blade-1", { state: "wielded" }),
      ],
    },
  );
  const gear = vi.mocked(strikes).mock.lastCall?.[0];
  if (gear === undefined) throw new Error("no Strikes were worked out");
  return gear;
};

it("[BUILD-033] the stages learn which items are unverified", () => {
  const gear = gearOf({ rarity: "RARITY_UNCOMMON" });
  expect([...gear.unverifiedItems]).toEqual(["blade-1"]);
  expect(
    [...gear.items].map(([address, i]) => [
      address,
      i.unverified,
      i.modes.map((m) => m.unverified),
    ]),
  ).toEqual([
    ["charm-1", false, []],
    ["blade-1", true, [true]],
  ]);
  expect(gearOf({}).unverifiedItems.size).toBe(0);
});
