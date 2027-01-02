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
import type { Selector } from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import { sizeAt } from "./body.ts";
import { evalExpr } from "./expr.ts";
import { hasGear } from "./gear-term.ts";
import { ownerChoiceKey, trainingKey } from "./keys.ts";
import type { EvalContext, Loadout, LoadoutEntry } from "./loadout.ts";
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

/** The ids in `value`, a predicate or a part of one, of the choices whose picks it reads, at any depth. */
export const choicesRead = (value: unknown): readonly string[] =>
  typeof value !== "object" || value === null
    ? []
    : Object.entries(value).flatMap(([name, v]) => {
        if (typeof v !== "string") return choicesRead(v);
        return v !== "" && (name === "choiceId" || name === "fromChoice")
          ? [v]
          : [];
      });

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
 * `ctx` has the loadout, the attack and its action's traits that the gear, armor, attack and action trait terms read;
 * without what it reads, such a term is situational, as in a prerequisite (RULING-060).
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
      return evaluateTerm(p.test.value, state, before, owner, ctx);
    case "compare": {
      const lhs = evalExpr(
        p.test.value.lhs ?? missing,
        state,
        owner,
        undefined,
        before,
        ctx,
      );
      const rhs = evalExpr(
        p.test.value.rhs ?? missing,
        state,
        owner,
        undefined,
        before,
        ctx,
      );
      if (!("value" in lhs) || !("value" in rhs)) return "situational";
      return compare(lhs.value, p.test.value.op, rhs.value);
    }
    case undefined:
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
    case CompareOp.UNSPECIFIED:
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

/** The keys of the trainings that the proficiency term `term` reads: every trained topic's, for a Lore without one. */
function termKeys(
  state: State,
  term: Term,
  selector: Selector,
): readonly string[] {
  const { body } = state.entities.get(selector.key) ?? {};
  const isLore = body?.case === "skill" && body.value.isLoreTemplate;
  if (isLore && term.loreTopic === "")
    return [
      ...new Set(
        state.trainings.flatMap((t) =>
          t.selector.startsWith("lore.") ? [t.selector] : [],
        ),
      ),
    ];
  const key = trainingKey(selector, isLore ? term.loreTopic : undefined);
  return key === undefined ? [] : [key];
}

/** The trait of the actions that make an area attack. */
const AREA_TRAIT = "area";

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
      return termKeys(state, term, term.selector).some((key) =>
        trainingsOf(state, key, { before }).some((t) => t.rank >= wanted),
      );
    }
    case TermKind.CHOICE_EQUALS:
      return picksAt(state, owner, term.choiceId).some((pick) =>
        picksEntity(pick, term.value),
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
    case TermKind.ACTION_TRAIT:
      // Modelling choice: of an action's traits an attack carries only `area`, the one that tells a Strike from an area
      // attack. A term for another trait could be decided too, but stays open as a simplification: no entry needs one.
      return term.value === AREA_TRAIT
        ? (ctx.actionTraits?.includes(AREA_TRAIT) ?? "situational")
        : "situational";
    case TermKind.UNSPECIFIED:
    case TermKind.SELF_CONDITION:
    case TermKind.EFFECT_TRAIT:
    case TermKind.TARGET_TRAIT:
    case TermKind.TOGGLE_ACTIVE:
    default:
      // SELF_CONDITION, TOGGLE_ACTIVE and the effect and target trait terms depend on the moment of play.
      return "situational";
  }
}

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

/** Whether `pick` names the entity `id`, a spell at any rank. */
export const picksEntity = (pick: Pick, id: string): boolean =>
  pick === id ||
  (typeof pick === "object" && "spell" in pick && pick.spell === id);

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
    case undefined:
    case "not":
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
    case undefined:
    default:
      return false;
  }
}
