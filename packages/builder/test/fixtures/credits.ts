// The starter character under a progression with starting credits and limits, for the tests of credits, hands and
// limits.
import type { JsonObject } from "@bufbuild/protobuf";
import type { CharacterFile } from "@telescope/character";
import { build } from "../../src/build.ts";
import type { Build } from "../../src/types.ts";
import { type Play, character } from "./activate.ts";
import { fixtureBundle, fixtureRuleset } from "./index.ts";
import { starterEntities, withGeneralSlot } from "./build.ts";

export interface Spend extends Play {
  readonly credits?: CharacterFile["credits"];
  readonly variants?: readonly string[];
  /** Fields of the progression, in place of its 150 credits, 4 implants and 10 invested items. */
  readonly progression?: JsonObject;
}

const LIMITS: JsonObject = {
  startingWealth: { credits: 150 },
  implantLimit: 4,
  investedLimit: 10,
};

/** The build of the starter character that owns what `how` says. */
export function spend(entities: readonly JsonObject[], how: Spend = {}): Build {
  const { file } = character(entities, how);
  const all = withGeneralSlot([...starterEntities(), ...entities]).map((e) => {
    if (e["id"] === "progression.fixture")
      return {
        ...e,
        progression: {
          ...(e["progression"] as JsonObject),
          ...(how.progression ?? LIMITS),
        },
      };
    if (e["id"] === "background.fixture")
      return {
        ...e,
        effects: [...(e["effects"] as JsonObject[]), ...(how.background ?? [])],
      };
    return e;
  });
  return build(
    {
      ...file,
      credits: how.credits ?? [],
      ruleset: { ...file.ruleset, variants: how.variants ?? [] },
    },
    fixtureRuleset(fixtureBundle(all)),
  );
}

/** The kinds of the problems. */
export const kinds = (b: Build): string[] => b.problems.map((p) => p.kind);
