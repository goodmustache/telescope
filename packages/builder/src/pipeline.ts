// The modifier pipeline (BUILD-021 to BUILD-026). Contract stub: the signature is fixed, the body not implemented.
import type { Effect } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import type { Truth } from "./predicate.ts";
import type { State } from "./state.ts";
import type { Attribute, AttributeValue, Sheet } from "./types.ts";

/** An applied effect and the entity carrying it, with its activation's truth on the build. */
export interface ModifierSource {
  readonly effect: Effect;
  readonly source: string;
  readonly truth: Truth;
  /** The carrying entity stands unverified (an uncommon pick, a situational or text-only prerequisite): every
   * stat line and grant from this source is marked unverified. */
  readonly unverified: boolean;
}

/** What the sheet needs beyond the state and the effects (BUILD-025, BUILD-026). */
export interface SheetExtras {
  /** Phase A's values, with each boost and flaw as a part. */
  readonly attributes: Readonly<Record<Attribute, AttributeValue>>;
  /** False when an active variant is not fully automated (BUILD-028). */
  readonly reliable: boolean;
  /** The picked ancestry, for its `hp` and `size`. */
  readonly ancestry?: Entity;
  /** The picked class, for its `hpPerLevel`. */
  readonly class?: Entity;
  /** Every skill entity of the ruleset that is not a Lore template, in id order: one stat each. */
  readonly skills: readonly Entity[];
  /** Every worshipped deity and philosophy in worship order, and the patron deity's id (RULING-024). */
  readonly worship: readonly Entity[];
  readonly patronDeity?: string;
}

/** Computes every stat with its breakdown, and collects the other effects, from the applied sources. */
export const computeSheet: (
  state: State,
  sources: readonly ModifierSource[],
  extras: SheetExtras,
) => Sheet = () => {
  throw new Error("not implemented");
};
