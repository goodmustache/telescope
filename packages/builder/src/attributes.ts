// Phase A: attribute boosts and flaws (BUILD-009 to BUILD-011, BUILD-018). Contract stub: the signature is fixed, the body not implemented.
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import type { Attribute, AttributeValue, BuildProblem, OpenChoice, Pick } from "./types.ts";

/** The role of an entity whose `attributeBoosts` effects apply in phase A. */
export type BoostRole = "ancestry" | "heritage" | "background" | "class" | "patron-deity";

export interface BoostSource {
  readonly role: BoostRole;
  readonly entity: Entity;
}

/**
 * What phase A reads (BUILD-002): only entity picks and the stored picks of its own slots, never attribute values.
 * The patron deity's `divineAttributes` serve `fromDeity` choices; without a patron deity those choices stay open.
 */
export interface AttributeInput {
  /** The picked ancestry, heritage, background, class and patron deity, each present only when picked, in that order. */
  readonly sources: readonly BoostSource[];
  /** `ProgressionBody.level1FreeBoosts`, for `character/free-boosts`; 0 without a progression. */
  readonly level1FreeBoosts: number;
  /** `ProgressionBody.alternateAncestryFreeBoosts`, for `character/alternate-ancestry-boosts`; 0 without a progression. */
  readonly alternateAncestryFreeBoosts: number;
  /** The stored picks of the phase-A slots, by slot (`<grantor>/<effect id>` or `character/<name>`). */
  readonly picks: ReadonlyMap<string, readonly Pick[]>;
}

/** Settles every attribute from the phase-A sources and picks, and opens the phase-A slots. */
export const settleAttributes: (input: AttributeInput) => {
  values: Record<Attribute, AttributeValue>;
  choices: OpenChoice[];
  problems: BuildProblem[];
} = () => {
  throw new Error("not implemented");
};
