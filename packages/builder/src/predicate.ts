// Three-valued predicates (BUILD-019, BUILD-020).
import {
  EntityKind,
  ProficiencyRank,
  Size,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  CompareOp,
  type Predicate,
  type Term,
  TermKind,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import {
  type Expr,
  RefKind,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import { sizeAt } from "./body.ts";
import { evalExpr } from "./expr.ts";
import { ownerChoiceKey, trainingKey } from "./keys.ts";
import type { Owner, State } from "./state.ts";
import { gearProficiencyAtLeast, keyedTrainings } from "./training.ts";

export type Truth = true | false | "situational";

/**
 * Evaluates `p` on `state`. `before` is the application-order index for before-state terms (`HAS_ENTITY`,
 * `PROFICIENCY_AT_LEAST`, `SIZE` and a hands ref): they see only entries with a smaller `order`. Final-state reads pass `Infinity`.
 * `owner` is the instance that carries `p`: a `CHOICE_EQUALS` or `CHOICE_OPTION` term reads
 * `state.choicePicks` at `ownerChoiceKey(owner, term.choiceId)`.
 *
 * A `Compare` whose expression is situational is situational; one whose expression is an error (division by zero,
 * a cycle) is situational too, so a data fault never drops a pick: whoever owns the expression reports the error
 * as a `data` problem (BUILD-027). An unset predicate, an unknown term kind or an unspecified proficiency rank is
 * situational, so data faults and data from a newer schema minor leave their pick standing, flagged unverified.
 */
export const evaluate = (
  p: Predicate,
  state: State,
  before: number,
  owner: Owner,
): Truth => {
  switch (p.test.case) {
    case "all":
      return all(
        p.test.value.items.map((q) => evaluate(q, state, before, owner)),
      );
    case "any":
      return any(
        p.test.value.items.map((q) => evaluate(q, state, before, owner)),
      );
    case "not":
      return not(evaluate(p.test.value, state, before, owner));
    case "term":
      return evaluateTerm(p.test.value, state, before, owner);
    case "compare": {
      const lhs = evalExpr(
        p.test.value.lhs ?? missing,
        state,
        owner,
        undefined,
        before,
      );
      const rhs = evalExpr(
        p.test.value.rhs ?? missing,
        state,
        owner,
        undefined,
        before,
      );
      if (!("value" in lhs) || !("value" in rhs)) return "situational";
      return compare(lhs.value, p.test.value.op, rhs.value);
    }
    default:
      return "situational";
  }
};

// Kleene's strong three-valued logic: false dominates `all`, true dominates `any`, and situational is unknown.
// Modelling choice: a predicate the build cannot settle stays unknown instead of guessing (BUILD-020).
function all(values: readonly Truth[]): Truth {
  if (values.includes(false)) return false;
  return values.includes("situational") ? "situational" : true;
}

function any(values: readonly Truth[]): Truth {
  if (values.includes(true)) return true;
  return values.includes("situational") ? "situational" : false;
}

function not(value: Truth): Truth {
  return value === "situational" ? "situational" : !value;
}

/** A required `Compare` side left unset, which validation rejects: it evaluates as a situational ref. */
const missing = { value: { case: undefined } } as unknown as Expr;

function compare(lhs: number, op: CompareOp, rhs: number): Truth {
  switch (op) {
    case CompareOp.EQ:
      return lhs === rhs;
    case CompareOp.NE:
      return lhs !== rhs;
    case CompareOp.LT:
      return lhs < rhs;
    case CompareOp.LE:
      return lhs <= rhs;
    case CompareOp.GT:
      return lhs > rhs;
    case CompareOp.GE:
      return lhs >= rhs;
    default:
      return "situational";
  }
}

/** The `Entity.body` case of each entity kind, for `HAS_KIND`. */
function bodyCase(kind: EntityKind): string | undefined {
  const name = EntityKind[kind];
  if (name === undefined || kind === EntityKind.UNSPECIFIED) return undefined;
  return name
    .toLowerCase()
    .replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());
}

function evaluateTerm(
  term: Term,
  state: State,
  before: number,
  owner: Owner,
): Truth {
  switch (term.kind) {
    case TermKind.HAS_ENTITY: {
      const granted = state.granted.get(term.value);
      if (granted !== undefined && granted.order < before) return true;
      const id = state.grantedIds.get(term.value);
      return id !== undefined && id < before;
    }
    case TermKind.HAS_KIND: {
      const wanted = bodyCase(term.entityKind);
      if (wanted === undefined) return "situational";
      for (const { entity } of state.granted.values()) {
        if (entity.body.case === wanted) return true;
      }
      return false;
    }
    case TermKind.SELF_TRAIT:
      return state.selfTraits.has(term.value);
    case TermKind.PROFICIENCY_AT_LEAST: {
      const wanted = trainingRank(term.rank);
      if (wanted === undefined) return "situational";
      if (wanted === 0) return true;
      if (term.selector === undefined) return false;
      const gear = gearProficiencyAtLeast(state, term.selector, wanted, before);
      if (gear !== undefined) return gear;
      const key = trainingKey(term.selector);
      return keyedTrainings(state, before).some(
        (t) => t.selector === key && t.rank >= wanted,
      );
    }
    case TermKind.CHOICE_EQUALS:
      return picksAt(state, owner, term.choiceId).some(
        (pick) => pick === term.value,
      );
    case TermKind.CHOICE_OPTION:
      return picksAt(state, owner, term.choiceId).some(
        (pick) =>
          typeof pick === "object" &&
          "option" in pick &&
          pick.option === term.value,
      );
    case TermKind.SIZE: {
      const size = sizeAt(state, before);
      return term.size === Size.UNSPECIFIED || size === Size.UNSPECIFIED
        ? "situational"
        : size === term.size;
    }
    default:
      // SELF_CONDITION, TOGGLE_ACTIVE, the effect, action, item and target trait terms, weapon group and category,
      // and armor category depend on the moment of play, not on the build.
      return "situational";
  }
}

/**
 * The `Training.rank` of a schema `ProficiencyRank`: the enum counts untrained as 1 and legendary as 5, a training
 * counts them 0 to 4. Undefined for an unspecified or unknown rank, a data fault that validation rejects.
 */
export function trainingRank(rank: ProficiencyRank): number | undefined {
  return rank >= ProficiencyRank.UNTRAINED && rank <= ProficiencyRank.LEGENDARY
    ? rank - ProficiencyRank.UNTRAINED
    : undefined;
}

function picksAt(state: State, owner: Owner, choiceId: string) {
  return state.choicePicks.get(ownerChoiceKey(owner, choiceId)) ?? [];
}

/** The terms whose truth can only be lost as feats and option picks drop out (BUILD-019). */
const MONOTONE_TERMS: ReadonlySet<TermKind> = new Set([
  TermKind.HAS_ENTITY,
  TermKind.HAS_KIND,
  TermKind.SELF_TRAIT,
  TermKind.PROFICIENCY_AT_LEAST,
  TermKind.CHOICE_EQUALS,
  TermKind.CHOICE_OPTION,
]);

/**
 * Whether `p` is monotone (BUILD-019): built under `all`/`any` only from `HAS_ENTITY`, `HAS_KIND`, `SELF_TRAIT`,
 * `PROFICIENCY_AT_LEAST`, `CHOICE_EQUALS`, `CHOICE_OPTION` terms and `Compare`s whose refs are only level, attributes
 * and the key attribute.
 *
 * Modelling choice: phase A fixes level, the attributes and the key attribute before any feat is judged, so such a
 * `Compare` cannot change between passes; a choice ref can, in either direction (RULING-007).
 */
export const isMonotone = (p: Predicate): boolean => {
  switch (p.test.case) {
    case "all":
    case "any":
      return p.test.value.items.every(isMonotone);
    case "term":
      return MONOTONE_TERMS.has(p.test.value.kind);
    case "compare":
      return fixedByPhaseA(p.test.value.lhs) && fixedByPhaseA(p.test.value.rhs);
    default:
      return false;
  }
};

function fixedByPhaseA(e: Expr | undefined): boolean {
  if (e === undefined) return false;
  switch (e.value.case) {
    case "constant":
      return true;
    case "ref":
      return (
        e.value.value.kind === RefKind.LEVEL ||
        e.value.value.kind === RefKind.ATTRIBUTE_MODIFIER ||
        e.value.value.kind === RefKind.KEY_ATTRIBUTE_MODIFIER
      );
    case "op":
      return e.value.value.args.every(fixedByPhaseA);
    case "levelTable":
      return e.value.value.entries.every((entry) => fixedByPhaseA(entry.value));
    default:
      return false;
  }
}
