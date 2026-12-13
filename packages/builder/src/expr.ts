// Expression evaluation (BUILD-027). Contract stub: the signature is fixed, the body not implemented.
import type { Expr } from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import type { Owner, State } from "./state.ts";

/**
 * Evaluates `e` on `state`: constants, refs (level, attribute, key attribute, choice count), integer operators and
 * level tables. A situational ref (condition value, item grade or level) makes it situational; division by zero or
 * a cycle is an error, which the caller reports as one `data` problem. `owner` is the instance that carries `e`: a
 * `REF_KIND_CHOICE` ref counts the picks of `state.choicePicks` at `ownerChoiceKey(owner, ref.choiceId)` (0 when
 * none).
 */
export const evalExpr: (
  e: Expr,
  state: State,
  owner: Owner,
) => { value: number } | { situational: true } | { error: string } = () => {
  throw new Error("not implemented");
};
