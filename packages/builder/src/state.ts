// The shared engine state: the build assembles it; attributes, predicates, prerequisites, the pipeline and the
// slot and legality checks read it.
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import type { Attribute, Pick } from "./types.ts";

/**
 * A granted proficiency rank (BUILD-024). `selector` is the training key `trainingKey` gives; `rank` is the
 * `ProficiencyRank` number (0 untrained, 1 trained … 4 legendary); `source` is the granting entity; `order` is the
 * grant's application-order index.
 */
export interface Training {
  readonly selector: string;
  readonly rank: number;
  readonly source: string;
  readonly order: number;
}

/**
 * The entity instance that owns an effect, a predicate or an expression: its entity id, and the `via` its slots
 * carry (BUILD-003). A local `choiceId` in it names the choice keyed `ownerChoiceKey(owner, choiceId)`.
 */
export interface Owner {
  readonly entityId: string;
  /**
   * The key of the nearest choice up the grant chain whose pick granted the entity, directly or through fixed
   * grants and class advancement; unset when that choice is a root or subclass slot, so a class feature, a
   * root-picked ancestry or a progression has none. Two instances of one repeatable feat differ here.
   */
  readonly via?: string;
}

/**
 * The level-1 state after phase B (BUILD-002). Every `order` field is an application-order index; a before-state
 * term (BUILD-020) evaluated with `before` sees only the entries whose `order` is less than `before`.
 */
export interface State {
  readonly level: 1;
  /** Every entity of the resolved ruleset by id, granted or not: slot options and pick checks read it. */
  readonly entities: ReadonlyMap<string, Entity>;
  /** Final attribute modifiers from phase A. */
  readonly attributes: Readonly<Record<Attribute, number>>;
  readonly keyAttribute?: Attribute;
  /** Granted entities by id, with the entity that granted each (unset for a root pick) and its order. */
  readonly granted: ReadonlyMap<
    string,
    { readonly entity: Entity; readonly grantor?: string; readonly order: number }
  >;
  readonly trainings: readonly Training[];
  /** The legal picks that apply, by choice key (CHAR-003), so each instance of a repeatable feat has its own. */
  readonly choicePicks: ReadonlyMap<string, readonly Pick[]>;
  /** Sense, language and movement ids, each with the application-order index of its first grant. */
  readonly grantedIds: ReadonlyMap<string, number>;
  /** Traits of the granted ancestry, heritage and class entities, and of the sanctification pick. */
  readonly selfTraits: ReadonlySet<string>;
  /** The traits whose ancestry feats an ancestry slot may take (BUILD-017). */
  readonly featPoolTraits: ReadonlySet<string>;
}
