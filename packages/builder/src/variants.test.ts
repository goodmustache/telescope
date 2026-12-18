import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import {
  feat,
  modifier,
  starterChoices,
  starterEntities,
} from "../test/fixtures/build.ts";
import {
  entity,
  fixtureBundle,
  fixtureCharacter,
  fixtureRuleset,
} from "../test/fixtures/index.ts";
import { build } from "./build.ts";
import type { Build } from "./types.ts";

const variant = (automation: string | undefined): JsonObject =>
  entity("variant.fixture-paragon", {
    variant: {},
    ...(automation === undefined ? {} : { automation }),
    effects: [
      {
        id: "extra",
        activation: "ACTIVATION_PASSIVE",
        grantFeatSlot: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
      },
    ],
  });

const keen = feat("feat.keen", "GENERAL", {}, [
  modifier("keen", "PERCEPTION", 1),
]);

const run = (v: JsonObject, picks = true): Build => {
  const ruleset = fixtureRuleset(
    fixtureBundle([...starterEntities(), v, keen]),
  );
  const choices = [
    ...starterChoices(),
    ...(picks
      ? [
          {
            slot: "variant.fixture-paragon/extra",
            level: 1,
            picks: ["feat.keen"],
          },
        ]
      : []),
  ];
  return build(
    fixtureCharacter(ruleset, {
      choices,
      variants: ["variant.fixture-paragon"],
    }),
    ruleset,
  );
};

describe("variants", () => {
  it("[BUILD-028] a fully automated variant's grantFeatSlot opens a feat slot whose feat applies", () => {
    const b = run(variant("AUTOMATION_FULL"));
    expect(b.problems).toEqual([]);
    expect(b.sheet.reliable).toBe(true);
    expect(
      b.choices.find((c) => c.key === "variant.fixture-paragon/extra@1"),
    ).toMatchObject({
      grantor: "variant.fixture-paragon",
      picks: ["feat.keen"],
      complete: true,
    });
    expect(
      b.sheet.stats.get("perception")?.modifiers.map((m) => m.source),
    ).toContain("feat.keen");
  });

  it("[BUILD-028] a variant whose automation is partial or unset is one variant-not-automated problem and an unreliable sheet", () => {
    for (const automation of [
      "AUTOMATION_PARTIAL",
      "AUTOMATION_NONE",
      "AUTOMATION_UNSPECIFIED",
    ]) {
      const b = run(variant(automation));
      expect(b.problems).toMatchObject([
        {
          kind: "variant-not-automated",
          severity: "warning",
          entityId: "variant.fixture-paragon",
        },
      ]);
      expect(b.sheet.reliable).toBe(false);
    }
  });

  it("[BUILD-028] an active variant id the ruleset lacks is one data problem", () => {
    const ruleset = fixtureRuleset(fixtureBundle(starterEntities()));
    const b = build(
      fixtureCharacter(ruleset, {
        choices: starterChoices(),
        variants: ["variant.absent"],
      }),
      ruleset,
    );
    expect(b.problems).toMatchObject([
      { kind: "data", entityId: "variant.absent" },
    ]);
    expect(b.sheet.reliable).toBe(true);
  });
});
