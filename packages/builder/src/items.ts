/** The list of the owned items that a build gives (BUILD-038). */

import { SlotKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import { ItemGrade } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { PlacedItem } from "./place.ts";
import { capMessage } from "./problems.ts";
import { show } from "./slots.ts";
import type { BuildProblem, ItemSummary, OpenChoice } from "./types.ts";

export const summaryOf = (
  item: PlacedItem,
  choices: readonly OpenChoice[],
  notes: readonly string[],
  unverified: boolean,
): ItemSummary => ({
  address: item.address,
  origin: item.origin,
  ...(item.entity === undefined ? {} : { entityId: item.entity.id }),
  ...(item.custom === undefined ? {} : { name: item.custom.name }),
  state: item.effectiveState,
  invested: item.invested,
  placed: item.placed,
  notComputed: item.notComputed,
  unverified,
  quantity: item.quantity,
  ...(item.grade === undefined
    ? {}
    : { grade: ItemGrade[item.grade].toLowerCase() }),
  slots: item.slots.map(({ slot, occupants }) => ({
    id: slot.id,
    kind: SlotKind[slot.kind].toLowerCase(),
    occupants,
  })),
  choices,
  notes,
});

/** One warning for each custom entry: the builder knows no statistics of it beyond what its entry gives. */
export const customProblems = (items: readonly PlacedItem[]): BuildProblem[] =>
  items.flatMap(({ address, custom }) =>
    custom === undefined
      ? []
      : [
          {
            kind: "custom-item",
            severity: "warning",
            item: address,
            message: capMessage(
              `${show(custom.name)} is a custom item, so the builder knows no statistics of it beyond what its entry gives (name, price, Bulk).`,
            ),
          },
        ],
  );
