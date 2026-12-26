// Three-valued predicates (BUILD-019, BUILD-020, BUILD-036).
import {
  ArmorCategory,
  EntityKind,
  ProficiencyRank,
  Size,
  WeaponCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  CompareOp,
  type Predicate,
  type Term,
  TermKind,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import {
  type Expr,
  type Ref,
  RefKind,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import { ItemState } from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import { sizeAt } from "./body.ts";
import { evalExpr } from "./expr.ts";
import { ownerChoiceKey, trainingKey } from "./keys.ts";
import type { EvalContext, Loadout, LoadoutEntry } from "./loadout.ts";
import { isPicked, itemMatches } from "./match.ts";
import { instanceKey, type Owner, type State } from "./state.ts";
import type { Pick } from "./types.ts";
import { gearProficiencyAtLeast, trainingsOf } from "./training.ts";

export type Truth = true | false | "situational";

const isLoadoutRead = (value: object): boolean => {
  if (!("$typeName" in value)) return false;
  if (value.$typeName === "sf2e.v1.Term") {
    const { kind } = value as Term;
    return kind === TermKind.GEAR || kind === TermKind.ARMOR_CATEGORY;
  }
  return (
    value.$typeName === "sf2e.v1.Ref" &&
    (value as Ref).kind === RefKind.FREE_HANDS
  );
};

/** Whether `value`, a predicate or a part of one, reads what is worn, wielded or held, which needs the final items. */
export const readsLoadout = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  (isLoadoutRead(value) || Object.values(value).some(readsLoadout));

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
 *
 * `ctx` has the loadout and the attack that the gear, armor and attack terms read; without what it reads, such a term
 * is situational, as in a prerequisite (RULING-060).
 */
export const evaluate = (
  p: Predicate,
  state: State,
  before: number,
  owner: Owner,
  ctx: EvalContext = {},
): Truth => {
  switch (p.test.case) {
    case "all":
      return all(
        p.test.value.items.map((q) => evaluate(q, state, before, owner, ctx)),
      );
    case "any":
      return any(
        p.test.value.items.map((q) => evaluate(q, state, before, owner, ctx)),
      );
    case "not":
      return not(evaluate(p.test.value, state, before, owner, ctx));
    case "term":
      return evaluateTerm(
        p.test.value,
        state,
        before,
        owner,
        judging(ctx, state, owner),
      );
    case "compare": {
      const judges = judging(ctx, state, owner);
      const lhs = evalExpr(
        p.test.value.lhs ?? missing,
        state,
        owner,
        undefined,
        before,
        judges,
      );
      const rhs = evalExpr(
        p.test.value.rhs ?? missing,
        state,
        owner,
        undefined,
        before,
        judges,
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

/** `ctx` with the loadout that decides the conditions of `owner`: its own one for an item that isn't in the other. */
function judging(ctx: EvalContext, state: State, owner: Owner): EvalContext {
  const { loadout } = ctx;
  if (loadout?.judged === undefined) return ctx;
  const own = itemOf(owner, state, loadout.entries);
  return own !== undefined &&
    loadout.judged.entries.get(own.item.address)?.item.placed !== true
    ? ctx
    : { ...ctx, loadout: loadout.judged };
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
  ctx: EvalContext = {},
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
      return (
        key !== undefined &&
        trainingsOf(state, key, { before }).some((t) => t.rank >= wanted)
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
    case TermKind.GEAR:
      return ctx.loadout === undefined
        ? "situational"
        : hasGear(term, state, owner, ctx.loadout);
    case TermKind.ARMOR_CATEGORY:
      // Modelling choice: in an attack the term could ask for the target's armor, so it stays open.
      return ctx.loadout === undefined || ctx.attack !== undefined
        ? "situational"
        : term.value === armorCategory(ctx.loadout);
    case TermKind.ITEM_TRAIT:
      return (
        ctx.attack?.traits.some((t) => t.name === term.value) ?? "situational"
      );
    case TermKind.WEAPON_GROUP:
      return ctx.attack === undefined
        ? "situational"
        : ctx.attack.groupId === term.value;
    case TermKind.WEAPON_CATEGORY:
      return ctx.attack === undefined
        ? "situational"
        : `WEAPON_CATEGORY_${WeaponCategory[ctx.attack.category]}` ===
            term.value;
    default:
      // SELF_CONDITION, TOGGLE_ACTIVE and the effect, action and target trait terms depend on the moment of play.
      return "situational";
  }
}

/**
 * Whether the character has gear the term asks for, judged by its printed statistics.
 *
 * Modelling choice: an effect that changes items can itself ask for gear, so the term reads no changed statistic and
 * effects can't depend on each other in a circle.
 */
function hasGear(
  term: Term,
  state: State,
  owner: Owner,
  { entries }: Loadout,
): boolean {
  if (term.items === undefined) return false;
  const picks = (choiceId: string) => picksAt(state, owner, choiceId);
  const picked = term.choiceId === "" ? undefined : picks(term.choiceId);
  const states = term.states.map((s) => ItemState[s]?.toLowerCase());
  const host = itemOf(owner, state, entries)?.item.host;
  for (const { item, view } of entries.values()) {
    const inState =
      states.length === 0
        ? item.effectiveState !== "elsewhere"
        : states.includes(item.effectiveState);
    if (
      inState &&
      (picked === undefined || isPicked(picked, view)) &&
      itemMatches(term.items, view, {
        characterLevel: state.level,
        picks,
        self: item.address === host,
        ...hostOf(item, entries),
      })
    )
      return true;
  }
  return false;
}

const hostOf = (
  { host }: LoadoutEntry["item"],
  entries: Loadout["entries"],
): { host?: LoadoutEntry["view"] } => {
  const entry = host === undefined ? undefined : entries.get(host);
  return entry === undefined ? {} : { host: entry.view };
};

/**
 * The category of the armor that counts, as a term names it.
 *
 * Modelling choice: the printed one while items' statistics are worked out, so that a condition on the category
 * never waits for a change the condition itself decides.
 */
const armorCategory = ({ armor, armorCategory }: Loadout): string =>
  `ARMOR_CATEGORY_${ArmorCategory[armorCategory ?? armor?.body?.armor?.category ?? ArmorCategory.UNARMORED]}`;

/** The owned item that `owner` is, undefined for an entity that is none. */
export function itemOf(
  owner: Owner,
  state: State,
  entries: Loadout["entries"],
): LoadoutEntry | undefined {
  const own = owner.via === undefined ? undefined : entries.get(owner.via);
  if (own?.view.itemId === owner.entityId) return own;
  const key = instanceKey(owner);
  for (const copy of state.copies?.values() ?? []) {
    if (instanceKey(copy.owner) === key) return entries.get(copy.address);
  }
  return undefined;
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

/** The picks of the choice of `owner` that `choiceId` names. */
export function picksAt(
  state: State,
  owner: Owner,
  choiceId: string,
): readonly Pick[] {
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
