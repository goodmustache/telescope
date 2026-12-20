// The starter character (`build.ts`) with gear, for the tests of what owned items do to a build.
import type { JsonObject } from "@bufbuild/protobuf";
import type { CharacterFile, Choice } from "@telescope/character";
import { build } from "../../src/build.ts";
import type { Build, Stat } from "../../src/types.ts";
import { starterChoices, starterEntities, withGeneralSlot } from "./build.ts";
import { fixtureBundle, fixtureCharacter, fixtureRuleset } from "./index.ts";

export interface Play {
  /** Effects added to the background. */
  readonly background?: readonly JsonObject[];
  readonly inventory?: CharacterFile["inventory"];
  readonly grantedGear?: CharacterFile["grantedGear"];
  readonly hands?: number;
  readonly choices?: readonly Choice[];
  /** Picks for the open general feat slot. */
  readonly feats?: readonly string[];
}

/** The file and ruleset of the starter character with a general feat slot, `entities` and the gear. */
export function character(entities: readonly JsonObject[], play: Play = {}) {
  const all = withGeneralSlot([...starterEntities(), ...entities]).map((e) =>
    e["id"] === "background.fixture"
      ? {
          ...e,
          effects: [
            ...(e["effects"] as JsonObject[]),
            ...(play.background ?? []),
          ],
        }
      : e,
  );
  const ruleset = fixtureRuleset(fixtureBundle(all));
  const choices = [
    ...starterChoices(),
    ...(play.choices ?? []),
    ...(play.feats === undefined
      ? []
      : [{ slot: "character/general-feat-1", level: 1, picks: play.feats }]),
  ];
  const file: CharacterFile = {
    ...fixtureCharacter(ruleset, { choices }),
    inventory: play.inventory ?? [],
    grantedGear: play.grantedGear ?? [],
    hands: play.hands,
  };
  return { file, ruleset };
}

export const play = (entities: readonly JsonObject[], how?: Play): Build => {
  const { file, ruleset } = character(entities, how);
  return build(file, ruleset);
};

export const statOf = (b: Build, id: string): Stat => {
  const s = b.sheet.stats.get(id);
  if (s === undefined) throw new Error(`no stat ${id}`);
  return s;
};

/** A stat's lines from items and what gear decides, as `<source>/<effect id>:<status>`. */
export const linesOf = (b: Build, id: string): string[] =>
  statOf(b, id).modifiers.map((m) => `${m.source}/${m.effectId}:${m.status}`);
