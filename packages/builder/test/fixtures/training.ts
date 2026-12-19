// Invented gear trainings, familiarity and mirrors, as the state holds them, for the training and predicate tests.
import { fromJson, type JsonObject } from "@bufbuild/protobuf";
import { SelectorSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import type { State } from "../../src/state.ts";
import type {
  GearTraining,
  Mirror,
  WeaponFamiliarityEntry,
} from "../../src/training.ts";
import { armorMatch, weaponMatch } from "./match.ts";

/** What the state holds about gear; every list is optional, as in the state. */
export type GearState = Pick<
  State,
  "gearTrainings" | "weaponFamiliarity" | "armorFamiliarity" | "mirrors"
>;

type Grant = { readonly source?: string; readonly order?: number };

/** A weapon training; `rank` counts trained as 1. */
export const weaponTraining = (
  match: JsonObject,
  rank: number,
  { source = "class.sample", order = 0 }: Grant = {},
): GearTraining => ({
  target: "weapon",
  match: weaponMatch(match),
  rank,
  source,
  order,
});

export const armorTraining = (
  match: JsonObject,
  rank: number,
  { source = "class.sample", order = 0 }: Grant = {},
): GearTraining => ({
  target: "armor",
  match: armorMatch(match),
  rank,
  source,
  order,
});

export const weaponFamiliarity = (
  match: JsonObject,
  { source = "feat.familiar", order = 0 }: Grant = {},
): WeaponFamiliarityEntry => ({
  matches: [weaponMatch(match)],
  source,
  order,
  owner: { entityId: source },
});

/** A mirror between selectors whose `target` comes without its enum prefix. */
export const mirror = (
  from: JsonObject & { target: string },
  to: JsonObject & { target: string },
  over: Partial<Omit<Mirror, "from" | "to">> = {},
): Mirror => {
  const selector = (json: JsonObject & { target: string }) =>
    fromJson(SelectorSchema, {
      ...json,
      target: `SELECTOR_TARGET_${json.target}`,
    });
  return {
    from: selector(from),
    to: selector(to),
    minRank: 1,
    classFeaturesOnly: false,
    source: "feat.mirror",
    order: 5,
    owner: { entityId: "feat.mirror" },
    ...over,
  };
};
