// Three-valued predicates (BUILD-020). Contract stub: the signature is fixed, the body not implemented.
import type { Predicate } from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import type { Owner, State } from "./state.ts";

export type Truth = true | false | "situational";

/**
 * Evaluates `p` on `state`. `before` is the application-order index for before-state terms (`HAS_ENTITY`,
 * `PROFICIENCY_AT_LEAST`): they see only entries with a smaller `order`. Final-state reads pass `Infinity`.
 * `owner` is the instance that carries `p`: a `CHOICE_EQUALS` or `CHOICE_OPTION` term reads
 * `state.choicePicks` at `ownerChoiceKey(owner, term.choiceId)`.
 */
export const evaluate: (p: Predicate, state: State, before: number, owner: Owner) => Truth = () => {
  throw new Error("not implemented");
};

/**
 * Whether `p` is monotone (BUILD-019): built under `all`/`any` only from `HAS_ENTITY`, `HAS_KIND`, `SELF_TRAIT`,
 * `PROFICIENCY_AT_LEAST`, `CHOICE_EQUALS`, `CHOICE_OPTION` terms and `Compare`s whose refs are only level and attributes.
 */
export const isMonotone: (p: Predicate) => boolean = () => {
  throw new Error("not implemented");
};
