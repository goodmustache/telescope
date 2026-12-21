// The placed items and the loadout of a made-up character, for the tests of what reads them.
import type { JsonObject } from "@bufbuild/protobuf";
import { Activation } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { InventoryEntry } from "@telescope/character";
import { handsAt } from "../../src/body.ts";
import { withItemPicks } from "../../src/item-choices.ts";
import { loadoutOf } from "../../src/loadout.ts";
import { type Gear, own } from "../../src/owned.testing.ts";
import type { ModifierSource } from "../../src/pipeline.ts";
import { type PlacedItem, placeOwned } from "../../src/place.ts";
import { evaluate } from "../../src/predicate.ts";
import { entity } from "./index.ts";

/** Inventory entry `<name>-1`, or with any id, of `item.<name>`. */
export const entry = (
  id: string,
  rest: Omit<InventoryEntry, "id" | "item"> = {},
): InventoryEntry => ({ id, item: `item.${id.split("-")[0]}`, ...rest });

export const ancestry = (body: JsonObject = {}): JsonObject =>
  entity("ancestry.large", { ancestry: { size: "SIZE_MEDIUM", ...body } });

/** Every step up to the loadout, as `build` takes them. */
export function equip(
  jsons: readonly JsonObject[],
  gear: Gear & { readonly hands?: number } = {},
) {
  const { run, items } = own(jsons, gear);
  const sources: ModifierSource[] = run.instances
    .filter((i) => i.skipped !== true)
    .flatMap(({ entity: { id, effects }, order, owner }) =>
      effects
        .filter(
          (e) =>
            e.activation === Activation.PASSIVE ||
            e.activation === Activation.TOGGLED,
        )
        .map((effect) => ({
          effect,
          source: id,
          truth:
            effect.when === undefined ||
            evaluate(effect.when, run.state, order, owner),
          unverified: false,
          order,
          ...(owner.via === undefined ? {} : { via: owner.via }),
        })),
    );
  const state = withItemPicks(items, {
    ...run.state,
    ...(gear.hands === undefined ? {} : { fileHands: gear.hands }),
  });
  const placed = placeOwned(items, state, sources);
  const loadout = loadoutOf(
    placed.items,
    [...handsAt(state).parts, ...placed.hands],
    gear.hands,
    state,
  );
  const get = (address: string): PlacedItem => {
    const found = placed.items.find((i) => i.address === address);
    if (found === undefined) throw new Error(`no ${address}`);
    return found;
  };
  return { state, sources, placed: placed.items, loadout, get };
}
