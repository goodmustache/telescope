// A character with Strength +2 and gear, for the tests of what it carries.
import type { JsonObject } from "@bufbuild/protobuf";
import type { Choice } from "@telescope/character";
import { build } from "../../src/build.ts";
import type { Build } from "../../src/types.ts";
import { character, type Play } from "./activate.ts";

/** A Bulk: a number, light or negligible. */
export const bulk = (b: number | "L" | "-"): JsonObject => {
  if (b === "L") return { kind: "BULK_KIND_LIGHT" };
  return b === "-"
    ? { kind: "BULK_KIND_NEGLIGIBLE" }
    : { kind: "BULK_KIND_VALUE", value: b };
};

/** An effect on the background that sets the character's size. */
export const sized = (size: string): JsonObject => ({
  id: `size-${size.toLowerCase()}`,
  activation: "ACTIVATION_PASSIVE",
  setSize: { size: `SIZE_${size}` },
});

/** The file and ruleset of the starter character, whose background boosts Wisdom in place of Strength. */
function weaker(entities: readonly JsonObject[], how: Play) {
  const { file, ruleset } = character(entities, how);
  const choices = file.choices.map((c): Choice =>
    c.slot === "background.fixture/boosts"
      ? {
          ...c,
          picks: [{ attribute: "wisdom" }, { attribute: "constitution" }],
        }
      : c,
  );
  return { file: { ...file, choices }, ruleset };
}

/** The build of a character with Strength +2. */
export function carry(entities: readonly JsonObject[], how: Play = {}): Build {
  const { file, ruleset } = weaker(entities, how);
  return build(file, ruleset);
}

/** The same without an ancestry, so of no size. */
export function sizeless(
  entities: readonly JsonObject[],
  how: Play = {},
): Build {
  const { file, ruleset } = weaker(entities, how);
  const choices = file.choices.filter((c) => c.slot !== "character/ancestry");
  return build({ ...file, choices }, ruleset);
}

/** The same with another ancestry, one of `entities`. */
export function ofAncestry(
  id: string,
  entities: readonly JsonObject[],
  how: Play = {},
): Build {
  const { file, ruleset } = weaker(entities, how);
  const choices = file.choices.map((c): Choice =>
    c.slot === "character/ancestry" ? { ...c, picks: [id] } : c,
  );
  return build({ ...file, choices }, ruleset);
}
