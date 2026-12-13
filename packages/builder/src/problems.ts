// Problems (BUILD-030): their order, and the data problems the build finds in expressions and the ruleset.
import type { Effect } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Expr } from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import type { Predicate } from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import type { Gap } from "@telescope/ruleset";
import { evalExpr } from "./expr.ts";
import { compareStrings } from "./keys.ts";
import { dataProblem, show } from "./slots.ts";
import type { Owner, State } from "./state.ts";
import type { BuildProblem } from "./types.ts";

/** The longest message a problem carries (BUILD-030). */
export const MAX_MESSAGE = 1000;

/** `message` cut to `MAX_MESSAGE` code units with a closing ellipsis, never splitting a surrogate pair. */
export function capMessage(message: string): string {
  if (message.length <= MAX_MESSAGE) return message;
  let end = MAX_MESSAGE - 1;
  const last = message.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return `${message.slice(0, end)}…`;
}

/**
 * Problems without repeats, sorted by choice key (none first), then pick index (none first); ties keep their order.
 * A message longer than `MAX_MESSAGE` is cut.
 */
export function sortProblems(problems: readonly BuildProblem[]): BuildProblem[] {
  const seen = new Set<string>();
  const unique: BuildProblem[] = [];
  for (const p of problems) {
    const message = capMessage(p.message);
    const id = JSON.stringify([p.kind, p.severity, p.key, p.pick, p.entityId, message]);
    if (seen.has(id)) continue;
    seen.add(id);
    unique.push(message === p.message ? p : { ...p, message });
  }
  return unique
    .map((p, i) => ({ p, i }))
    .toSorted(
      (a, b) =>
        compareStrings(a.p.key ?? "", b.p.key ?? "") ||
        (a.p.pick ?? -1) - (b.p.pick ?? -1) ||
        a.i - b.i,
    )
    .map(({ p }) => p);
}

/** One `data` problem per entity the ruleset reports missing (BUILD-030). */
export function gapProblems(gaps: readonly Gap[]): BuildProblem[] {
  const seen = new Set<string>();
  const out: BuildProblem[] = [];
  for (const gap of gaps) {
    if (seen.has(gap.entityId)) continue;
    seen.add(gap.entityId);
    const by = gap.referrerId === undefined ? "" : `, which ${show(gap.referrerId)} refers to,`;
    out.push(
      dataProblem(
        gap.entityId,
        `${show(gap.entityId)}${by} is missing from the ruleset (${show(gap.kind)}).`,
      ),
    );
  }
  return out;
}

/** The value expressions of an effect that the sheet evaluates. */
function valueExprs(effect: Effect): Expr[] {
  const k = effect.kind;
  switch (k.case) {
    case "modifier":
    case "setSpeed":
    case "resistance":
    case "weakness":
      return k.value.value === undefined ? [] : [k.value.value];
    case "resource":
      return k.value.max === undefined ? [] : [k.value.max];
    default:
      return [];
  }
}

/** The first error of a `Compare` inside `p`, evaluated on `state` for `owner`. */
function compareError(p: Predicate | undefined, state: State, owner: Owner): string | undefined {
  if (p === undefined) return undefined;
  const t = p.test;
  switch (t.case) {
    case "all":
    case "any":
      for (const q of t.value.items) {
        const e = compareError(q, state, owner);
        if (e !== undefined) return e;
      }
      return undefined;
    case "not":
      return compareError(t.value, state, owner);
    case "compare":
      for (const side of [t.value.lhs, t.value.rhs]) {
        if (side === undefined) continue;
        const r = evalExpr(side, state, owner);
        if ("error" in r) return r.error;
      }
      return undefined;
    default:
      return undefined;
  }
}

/**
 * One `data` problem per effect expression, effect condition or prerequisite whose expression is an error
 * (BUILD-027). Such an effect adds nothing to the sheet, and such a `Compare` reads as situational (BUILD-020).
 */
export function expressionProblems(
  state: State,
  instances: readonly {
    readonly entity: { readonly id: string; readonly effects: readonly Effect[] };
    readonly owner: Owner;
  }[],
  prerequisites: readonly {
    readonly featId: string;
    readonly predicate?: Predicate;
    readonly owner: Owner;
  }[],
): BuildProblem[] {
  const out: BuildProblem[] = [];
  for (const { entity, owner } of instances) {
    for (const effect of entity.effects) {
      for (const e of valueExprs(effect)) {
        const r = evalExpr(e, state, owner);
        if ("error" in r) {
          out.push(
            dataProblem(
              entity.id,
              `Effect ${show(effect.id)} of ${show(entity.id)} cannot be computed: ${show(r.error)}.`,
            ),
          );
        }
      }
      const err = compareError(effect.when, state, owner);
      if (err !== undefined) {
        out.push(
          dataProblem(
            entity.id,
            `The condition of effect ${show(effect.id)} of ${show(entity.id)} cannot be computed: ${show(err)}.`,
          ),
        );
      }
    }
  }
  for (const { featId, predicate, owner } of prerequisites) {
    const err = compareError(predicate, state, owner);
    if (err !== undefined) {
      out.push(
        dataProblem(
          featId,
          `The prerequisites of ${show(featId)} cannot be computed: ${show(err)}.`,
        ),
      );
    }
  }
  return out;
}
