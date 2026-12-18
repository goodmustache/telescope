// The feat stage of phase B: the order its feat slots apply in (BUILD-002).
import { FeatCategory } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { Instance } from "./graph.ts";
import { compareStrings } from "./keys.ts";

/** A feat slot waiting for the feat stage: its rank, its choice key, and what applying it does. */
export interface FeatStageItem {
  readonly rank: number;
  readonly key: string;
  readonly run: () => void;
}

/** The rank of a feat slot in the feat stage: ancestry, background-granted, class, skill, general, variant, other. */
const CATEGORY_RANK: ReadonlyMap<string, number> = new Map([
  ["ancestry", 0],
  ["class", 2],
  ["skill", 3],
  ["general", 4],
]);
const BACKGROUND_RANK = 1;
const VARIANT_RANK = 5;
const OTHER_RANK = 6;

/** The rank of a progression feat slot of `category` (the lowercased `FeatCategory` name). */
export const categoryRank = (category: string): number =>
  CATEGORY_RANK.get(category) ?? OTHER_RANK;

/** The rank of a feat slot an entity opens: variant- or background-granted, else its category's. */
export function slotRank(inst: Instance, category: FeatCategory): number {
  let top = inst;
  while (top.parent !== undefined) top = top.parent;
  if (top.entity.body.case === "variant") return VARIANT_RANK;
  if (top.entity.body.case === "background") return BACKGROUND_RANK;
  return categoryRank((FeatCategory[category] ?? "").toLowerCase());
}

/**
 * The feat stage's slots in the order they apply: by rank, then by choice key.
 *
 * Modelling choice: within a rank, slots apply in choice-key order (RULING-014).
 */
export const featStageOrder = (
  items: readonly FeatStageItem[],
): FeatStageItem[] =>
  items.toSorted((a, b) => a.rank - b.rank || compareStrings(a.key, b.key));
