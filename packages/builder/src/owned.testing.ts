// Test helpers for the owned item tests: invented items, and the owned items of a character that has them.
import { fromJson, type JsonObject } from "@bufbuild/protobuf";
import {
  type Entity,
  EntitySchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import type { CharacterFile, Choice } from "@telescope/character";
import {
  entity,
  fixtureCharacter,
  fixtureRuleset,
} from "../test/fixtures/index.ts";
import { runGraph } from "./graph.ts";
import {
  collectOwned,
  type OwnedItem,
  ownedEntries,
  skippedOriginals,
} from "./owned.ts";
import type { Pick } from "./types.ts";

export const item = (
  name: string,
  body: JsonObject = {},
  top: JsonObject = {},
): JsonObject => entity(`item.${name}`, { item: body, ...top });

export const claw = (top: JsonObject = {}): JsonObject =>
  item("claw", { weapon: { category: "WEAPON_CATEGORY_UNARMED" } }, top);

export const variant = (grade: string, extra: JsonObject = {}): JsonObject => ({
  grade: `ITEM_GRADE_${grade}`,
  ...extra,
});

/** A background that grants what `effects` say. */
export const origin = (...effects: JsonObject[]): JsonObject =>
  entity("background.gear", { background: {}, effects });

/** A passive change of the grade of the items `items` matches. */
export const upgrade = (
  grade: string,
  items: JsonObject,
  extra: JsonObject = {},
): JsonObject => ({
  id: "upgrade",
  activation: "ACTIVATION_PASSIVE",
  modifyItem: { items, grade: `ITEM_GRADE_${grade}` },
  ...extra,
});

export interface Gear {
  readonly inventory?: CharacterFile["inventory"];
  readonly grantedGear?: CharacterFile["grantedGear"];
  readonly choices?: readonly Choice[];
  readonly gaps?: readonly string[];
}

/** The owned items of a character whose background is `background.gear` and whose ancestry, when there, is Large. */
export function own(jsons: readonly JsonObject[], gear: Gear = {}) {
  const entities = new Map<string, Entity>(
    jsons.map((json) => {
      const e = fromJson(EntitySchema, json);
      return [e.id, e];
    }),
  );
  const file: CharacterFile = {
    ...fixtureCharacter(fixtureRuleset(), { choices: gear.choices ?? [] }),
    inventory: gear.inventory ?? [],
    grantedGear: gear.grantedGear ?? [],
  };
  const root = (id: string, key: string): [string, Pick[]][] =>
    entities.has(id) ? [[key, [id]]] : [];
  const prog = entities.get("progression.fixture");
  const run = runGraph(
    {
      entities,
      attributes: {
        strength: 0,
        dexterity: 0,
        constitution: 0,
        intelligence: 0,
        wisdom: 0,
        charisma: 0,
      },
      stored: new Map(
        file.choices.map((c) => [
          `${c.via === undefined ? "" : `${c.via}>`}${c.slot}@${c.level}`,
          c.picks,
        ]),
      ),
      rootPicks: new Map([
        ...root("ancestry.large", "character/ancestry@1"),
        ...root("background.gear", "character/background@1"),
      ]),
      ...(prog === undefined ? {} : { progression: prog }),
      variants: [],
      phaseA: new Set(),
      gaps: new Set(gear.gaps ?? []),
      owned: ownedEntries(file, entities),
      skipped: skippedOriginals(file, entities),
    },
    new Set(),
  );
  const { items, problems, notes } = collectOwned(file, run.state);
  const get = (address: string): OwnedItem => {
    const found = items.find((i) => i.address === address);
    if (found === undefined)
      throw new Error(
        `no ${address} in ${items.map((i) => i.address).join(", ")}`,
      );
    return found;
  };
  return {
    run,
    items,
    problems,
    notes,
    get,
    addresses: items.map((i) => i.address),
  };
}
