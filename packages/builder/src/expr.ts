// Expression evaluation (BUILD-027).
import { Attribute as SchemaAttribute } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  type Expr,
  type LevelTable,
  type LevelTableEntry,
  Operator,
  RefKind,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import { handsAt } from "./body.ts";
import { ownerChoiceKey } from "./keys.ts";
import type { Owner, State } from "./state.ts";
import type { Attribute } from "./types.ts";

export type ExprResult =
  { value: number } | { situational: true } | { error: string };

const DIVIDES_BY_ZERO = { error: "the expression divides by zero" };
const SITUATIONAL = { situational: true } as const;

/**
 * Evaluates `e` on `state`: constants, refs (level, attribute, key attribute, hands, choice count), integer operators and
 * level tables. A situational ref (free hands, condition value, item grade or level) makes it situational; division by zero or
 * a cycle is an error, which the caller reports as one `data` problem. `owner` is the instance that carries `e`: a
 * `REF_KIND_CHOICE` ref counts the picks of `state.choicePicks` at `ownerChoiceKey(owner, ref.choiceId)` (0 when
 * none). `counting` is the id of the choice (`ChoiceSet.id`, or the `grantLanguage` effect id) whose `count`,
 * `budget`, filter `maxLevel` or `choiceCount` `e` is: reading that choice's picks from `e` is a cycle, since the
 * picks a choice allows depend on that value. `before` is the application-order index a hands ref reads the hands
 * before (BUILD-032): the order of the instance that carries `e`. Without it the ref reads the final hands.
 */
export const evalExpr: (
  e: Expr,
  state: State,
  owner: Owner,
  counting?: string,
  before?: number,
) => ExprResult = (
  e,
  state,
  owner,
  counting,
  before = Number.POSITIVE_INFINITY,
) => evaluate(e, state, owner, counting, before);

/** Whether the value of `e` depends on the number of hands: of a level table, only the entry that applies counts. */
export function readsHands(e: Expr, state: State): boolean {
  const { value } = e;
  switch (value.case) {
    case "ref":
      return value.value.kind === RefKind.HANDS;
    case "op":
      return value.value.args.some((arg) => readsHands(arg, state));
    case "levelTable": {
      const entry = levelEntry(value.value, state.level);
      return entry?.value !== undefined && readsHands(entry.value, state);
    }
    default:
      return false;
  }
}

/** The entry of a level table with the highest `minLevel` at or below `level`. */
function levelEntry(
  table: LevelTable,
  level: number,
): LevelTableEntry | undefined {
  let best: LevelTableEntry | undefined;
  for (const entry of table.entries) {
    if (
      entry.minLevel <= level &&
      (best === undefined || entry.minLevel > best.minLevel)
    )
      best = entry;
  }
  return best;
}

function evaluate(
  e: Expr,
  state: State,
  owner: Owner,
  counting: string | undefined,
  before: number,
): ExprResult {
  const { value } = e;
  switch (value.case) {
    case "constant":
      return { value: value.value };
    case "ref":
      return evalRef(value.value, state, owner, counting, before);
    case "op": {
      const args: number[] = [];
      let situational = false;
      for (const arg of value.value.args) {
        const r = evaluate(arg, state, owner, counting, before);
        if ("error" in r) return r;
        if ("situational" in r) situational = true;
        else args.push(r.value);
      }
      if (situational) return SITUATIONAL;
      return applyOperator(value.value.operator, args);
    }
    case "levelTable": {
      const best = levelEntry(value.value, state.level);
      // Modelling choice: a table whose first step is above the character's level gives nothing yet.
      if (best === undefined) return { value: 0 };
      return best.value === undefined
        ? { error: "the expression is unset" }
        : evaluate(best.value, state, owner, counting, before);
    }
    default:
      return { error: "the expression is unset" };
  }
}

function evalRef(
  ref: { kind: RefKind; attribute: SchemaAttribute; choiceId: string },
  state: State,
  owner: Owner,
  counting: string | undefined,
  before: number,
): ExprResult {
  switch (ref.kind) {
    case RefKind.LEVEL:
      return { value: state.level };
    case RefKind.ATTRIBUTE_MODIFIER: {
      const attribute = attributeName(ref.attribute);
      return attribute === undefined
        ? { error: "the expression reads no attribute" }
        : { value: state.attributes[attribute] };
    }
    case RefKind.KEY_ATTRIBUTE_MODIFIER:
      // Modelling choice: before a class sets the key attribute there is none, so it adds nothing.
      return {
        value:
          state.keyAttribute === undefined
            ? 0
            : state.attributes[state.keyAttribute],
      };
    case RefKind.CHOICE:
      if (ref.choiceId === "")
        return { error: "the expression reads no choice" };
      if (ref.choiceId === counting)
        return {
          error: "the expression reads the picks of the choice it counts",
        };
      return {
        value:
          state.choicePicks.get(ownerChoiceKey(owner, ref.choiceId))?.length ??
          0,
      };
    case RefKind.HANDS:
      return { value: handsAt(state, before).total };
    case RefKind.FREE_HANDS:
    case RefKind.ITEM_GRADE:
    case RefKind.ITEM_LEVEL:
    case RefKind.CONDITION_VALUE:
      return SITUATIONAL;
    default:
      return {
        error: `the expression has an unknown ref kind ${String(ref.kind)}`,
      };
  }
}

function applyOperator(
  operator: Operator,
  args: readonly number[],
): ExprResult {
  const [first = 0, ...rest] = args;
  let result: number;
  switch (operator) {
    case Operator.ADD:
      result = args.reduce((a, b) => a + b, 0);
      break;
    case Operator.SUB:
      result = rest.reduce((a, b) => a - b, first);
      break;
    case Operator.MUL:
      result = args.reduce((a, b) => a * b, 1);
      break;
    case Operator.DIV_FLOOR:
    case Operator.DIV_CEIL: {
      if (rest.includes(0)) return DIVIDES_BY_ZERO;
      const round = operator === Operator.DIV_FLOOR ? Math.floor : Math.ceil;
      result = rest.reduce((a, b) => round(a / b), first);
      break;
    }
    case Operator.MIN:
      result = Math.min(...args);
      break;
    case Operator.MAX:
      result = Math.max(...args);
      break;
    default:
      return {
        error: `the expression has an unknown operator ${String(operator)}`,
      };
  }
  return Number.isSafeInteger(result)
    ? { value: result }
    : { error: "the expression's value is outside the safe integers" };
}

/** The builder's attribute name of a schema `Attribute`, unset for `UNSPECIFIED` or an unknown number. */
export function attributeName(a: SchemaAttribute): Attribute | undefined {
  if (a === SchemaAttribute.UNSPECIFIED) return undefined;
  const name = SchemaAttribute[a];
  return name === undefined ? undefined : (name.toLowerCase() as Attribute);
}
