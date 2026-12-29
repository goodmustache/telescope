import schemaPackage from "@goodmustache/sf2e-schema/package.json" with { type: "json" };
import type * as character from "@telescope/character";
import type * as ruleset from "@telescope/ruleset";
import { describe, expect, expectTypeOf, it } from "vitest";
import { fixtureCharacter, fixtureRuleset } from "../test/fixtures/index.ts";
import * as builder from "./index.ts";
import type {
  AttributeValue,
  Build,
  BuildProblem,
  ChoiceKind,
  Granted,
  ItemState,
  ItemSummary,
  ModifierLine,
  OpenChoice,
  Part,
  ProblemKind,
  Sheet,
  Stat,
  Status,
  Worshipped,
} from "./index.ts";
import type { Attribute, Pick } from "./types.ts";

describe("@telescope/builder", () => {
  it("[BUILD-001] exports build as its only value", () => {
    expect(Object.keys(builder).toSorted()).toEqual(["build"]);
  });

  it("[BUILD-001] build takes a character file and a resolved ruleset, and returns a Build", () => {
    type Expected = (
      file: character.CharacterFile,
      ruleset: ruleset.Ruleset,
    ) => Build;
    expectTypeOf<typeof builder.build>().toExtend<Expected>();
    expectTypeOf<Expected>().toExtend<typeof builder.build>();
    expectTypeOf(builder.build).parameters.toEqualTypeOf<
      [character.CharacterFile, ruleset.Ruleset]
    >();
  });

  it("[BUILD-001] picks and attributes are @telescope/character's", () => {
    expectTypeOf<Pick>().toEqualTypeOf<character.Pick>();
    expectTypeOf<Attribute>().toEqualTypeOf<character.Attribute>();
    expectTypeOf<OpenChoice["picks"][number]>().toEqualTypeOf<character.Pick>();
    expectTypeOf<
      keyof Sheet["attributes"]
    >().toEqualTypeOf<character.Attribute>();
  });

  it("[BUILD-001] [BUILD-038] a Build holds choices, problems, the owned items and a sheet", () => {
    expectTypeOf<Build>().toEqualTypeOf<{
      readonly choices: readonly OpenChoice[];
      readonly problems: readonly BuildProblem[];
      readonly items: readonly ItemSummary[];
      readonly sheet: Sheet;
    }>();
    expectTypeOf<Sheet["stats"]>().toEqualTypeOf<ReadonlyMap<string, Stat>>();
    expectTypeOf<Stat["base"]>().toEqualTypeOf<readonly Part[]>();
    expectTypeOf<Stat["modifiers"]>().toEqualTypeOf<readonly ModifierLine[]>();
    expectTypeOf<
      Sheet["attributes"][Attribute]
    >().toEqualTypeOf<AttributeValue>();
    expectTypeOf<Sheet["languages"]>().toEqualTypeOf<readonly Granted[]>();
    expectTypeOf<Sheet["worship"]>().toEqualTypeOf<readonly Worshipped[]>();
    expectTypeOf<ModifierLine["status"]>().toEqualTypeOf<Status>();
  });

  it("[BUILD-030] problem kinds and severities", () => {
    expectTypeOf<ProblemKind>().toEqualTypeOf<
      | "illegal-pick"
      | "too-many-picks"
      | "orphaned-pick"
      | "bad-via"
      | "prerequisite-not-met"
      | "attribute-over-cap"
      | "lineage-limit"
      | "duplicate-feat"
      | "unsupported-level"
      | "variant-not-automated"
      | "data"
      | "ruleset"
      | "over-budget"
      | "not-for-sale"
      | "bad-placement"
      | "bad-state"
      | "too-many-hands"
      | "too-many-implants"
      | "too-many-invested"
      | "two-armors"
      | "not-computed"
      | "item-bonus-removed"
      | "encumbered"
      | "over-maximum"
      | "custom-item"
    >();
    expectTypeOf<BuildProblem["severity"]>().toEqualTypeOf<
      "error" | "warning"
    >();
  });

  it("[BUILD-001] choice kinds and item states", () => {
    expectTypeOf<ChoiceKind>().toEqualTypeOf<
      "entity" | "attribute" | "skill" | "option" | "lore"
    >();
    expectTypeOf<ItemState>().toEqualTypeOf<character.ItemState>();
  });
});

describe("test fixtures", () => {
  it("[BUILD-001] resolve a ruleset without gaps, and a character pinned to it", () => {
    const resolved = fixtureRuleset();
    expect(resolved.gaps).toEqual([]);
    expect(resolved.releases.map((r) => r.schemaVersion)).toEqual([
      schemaPackage.version,
    ]);
    expect(resolved.entities.has("progression.fixture")).toBe(true);
    const file = fixtureCharacter(resolved, {
      choices: [
        { slot: "character/ancestry", level: 1, picks: ["ancestry.fixture"] },
      ],
    });
    expect(file.level).toBe(1);
    expect(file.ruleset.pins).toEqual(resolved.selection.pins);
    expect(file.choices).toEqual([
      { slot: "character/ancestry", level: 1, picks: ["ancestry.fixture"] },
    ]);
  });
});
