// Problems (BUILD-030): their order, and the data problems the build finds in expressions and the ruleset.
import type { Effect } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Expr } from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import type { Predicate } from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import type { Gap, Selection } from "@telescope/ruleset";
import { evalExpr } from "./expr.ts";
import { compareStrings } from "./keys.ts";
import type { EvalContext } from "./loadout.ts";
import { dataProblem, show } from "./slots.ts";
import { instanceOrder, type Owner, type State } from "./state.ts";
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

/** What a problem is and is about: everything but its severity, its message and its mark. */
const about = (p: BuildProblem): string =>
  JSON.stringify([
    p.kind,
    p.key,
    p.pick,
    p.entityId,
    p.item,
    p.effectId,
    p.part,
    p.mode,
  ]);

/** `now` with each problem that `sure` lacks flagged. Two that differ only in the message are the same (BUILD-049). */
export function markProblems(
  now: readonly BuildProblem[],
  sure: readonly BuildProblem[],
): BuildProblem[] {
  const known = new Set(sure.map(about));
  return now.map((p) => (known.has(about(p)) ? p : { ...p, unverified: true }));
}

/**
 * Problems without repeats, sorted by choice key (none first), then pick index (none first); ties keep their order.
 * A message longer than `MAX_MESSAGE` is cut.
 */
export function sortProblems(
  problems: readonly BuildProblem[],
): BuildProblem[] {
  const unique = new Map<string, BuildProblem>();
  for (const p of problems) {
    const message = capMessage(p.message);
    const id = JSON.stringify([about(p), p.severity, message]);
    // Of two repeats the verified one stays, at the place of the first.
    const known = unique.get(id);
    if (known !== undefined && (!known.unverified || p.unverified)) continue;
    unique.set(id, message === p.message ? p : { ...p, message });
  }
  return [...unique.values()]
    .map((p, i) => ({ p, i }))
    .toSorted(
      (a, b) =>
        compareStrings(a.p.key ?? "", b.p.key ?? "") ||
        (a.p.pick ?? -1) - (b.p.pick ?? -1) ||
        a.i - b.i,
    )
    .map(({ p }) => p);
}

/** The gap kinds that mean an entity is missing, so follow-on problems about it are left out (BUILD-030). */
const MISSING_KINDS: ReadonlySet<Gap["kind"]> = new Set([
  "override-target",
  "patch-base",
  "reference",
]);

/**
 * The ids of the entities the ruleset reports missing. Modelling choice: a collided entity is present (its owner's
 * definition) and a scope gap's target keeps its unchanged form, so problems about either stay reported (RULING-026)
 */
export function missingIds(gaps: readonly Gap[]): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const gap of gaps) {
    if (gap.kind !== "relation" && MISSING_KINDS.has(gap.kind))
      ids.add(gap.entityId);
  }
  return ids;
}

const rulesetProblem = (
  message: string,
  severity: "error" | "warning",
  entityId?: string,
): BuildProblem => ({
  kind: "ruleset",
  severity,
  ...(entityId === undefined ? {} : { entityId }),
  message,
});

/**
 * One problem per ruleset gap (BUILD-030): a `data` problem per missing entity, and a `ruleset` problem per collision,
 * scope gap, and relation per source.
 */
export function gapProblems(gaps: readonly Gap[]): BuildProblem[] {
  const seen = new Set<string>();
  const out: BuildProblem[] = [];
  const once = (id: string): boolean => {
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  };
  for (const gap of gaps) {
    switch (gap.kind) {
      case "override-target":
      case "patch-base":
      case "reference": {
        if (!once(JSON.stringify(["missing", gap.entityId]))) break;
        const by =
          gap.referrerId === undefined
            ? ""
            : `, which ${show(gap.referrerId)} refers to,`;
        out.push(
          dataProblem(
            gap.entityId,
            `${show(gap.entityId)}${by} is missing from the ruleset (${show(gap.kind)}).`,
          ),
        );
        break;
      }
      case "collision": {
        // Modelling choice: unrelated sources never replace each other, so the owner's definition stands and the
        // other is ignored until official errata or a ruling settles it (RULING-026)
        const owner = gap.otherPin?.sourceId ?? "";
        const other = gap.pin.sourceId;
        if (!once(JSON.stringify([gap.kind, gap.entityId, owner, other])))
          break;
        out.push(
          rulesetProblem(
            `${show(gap.entityId)} is defined by both ${show(owner)} and ${show(other)}; ${show(other)}'s definition is ignored.`,
            "error",
            gap.entityId,
          ),
        );
        break;
      }
      case "scope": {
        // Modelling choice: only an errata, FAQ or remaster changes another source's entities, so an override
        // outside those sources is not applied (RULING-026)
        const by = gap.pin.sourceId;
        if (!once(JSON.stringify([gap.kind, gap.entityId, by]))) break;
        out.push(
          rulesetProblem(
            `${show(by)}'s override of ${show(gap.entityId)} is outside its sources and was not applied.`,
            "error",
            gap.entityId,
          ),
        );
        break;
      }
      case "relation": {
        if (!once(JSON.stringify([gap.kind, gap.sourceId, gap.relation])))
          break;
        out.push(
          rulesetProblem(
            `Source ${show(gap.sourceId)} has a problem with its ${show(gap.relation)} relation: ${show(gap.message)}.`,
            "error",
          ),
        );
        break;
      }
    }
  }
  return out;
}

/**
 * A `ruleset` warning when completion added the core source (BUILD-030). Modelling choice: Player Core is always
 * selected, so resolution adds it to a file that lacked it, and the player is asked to save it in the selection
 * (RULING-026)
 */
export function selectionProblems(selection: Selection): BuildProblem[] {
  const core = selection.added.find((a) => a.reason === "core");
  if (core === undefined) return [];
  return [
    rulesetProblem(
      `The selection lacked the core source ${show(core.pin.sourceId)}, which was added to it; update the selection to include it.`,
      "warning",
    ),
  ];
}

/** The value expression of an effect that the sheet evaluates. */
function valueExpr(effect: Effect): Expr | undefined {
  const k = effect.kind;
  switch (k.case) {
    case "modifier":
    case "setSpeed":
    case "resistance":
    case "weakness":
      return k.value.value;
    case "resource":
      return k.value.max;
    case undefined:
    case "armorFamiliarity":
    case "armorStrength":
    case "attributeBoosts":
    case "choiceSet":
    case "grantAccess":
    case "grantEntity":
    case "grantFeatPool":
    case "grantFeatSlot":
    case "grantHands":
    case "grantLanguage":
    case "grantProficiency":
    case "grantSanctification":
    case "grantSense":
    case "grantSlot":
    case "grantSpellcasting":
    case "grantSpells":
    case "immunity":
    case "mirrorProficiency":
    case "modifyItem":
    case "modifySpellcasting":
    case "note":
    case "setSize":
    case "weaponFamiliarity":
    default:
      return undefined;
  }
}

/**
 * The first error of a `Compare` inside `p`, evaluated as `evaluate` reads it with the same arguments; undefined when
 * `p` can be computed.
 */
export function predicateError(
  p: Predicate | undefined,
  state: State,
  owner: Owner,
  before: number,
  ctx: EvalContext = {},
): string | undefined {
  if (p === undefined) return undefined;
  const t = p.test;
  switch (t.case) {
    case "all":
    case "any":
      for (const q of t.value.items) {
        const e = predicateError(q, state, owner, before, ctx);
        if (e !== undefined) return e;
      }
      return undefined;
    case "not":
      return predicateError(t.value, state, owner, before, ctx);
    case "compare":
      for (const side of [t.value.lhs, t.value.rhs]) {
        if (side === undefined) continue;
        const r = evalExpr(side, state, owner, undefined, before, ctx);
        if ("error" in r) return r.error;
      }
      return undefined;
    case undefined:
    case "term":
    default:
      return undefined;
  }
}

/** `asChanged` when it fails only with changes that the attack doesn't get in the end. */
const notComputed = (asChanged: boolean): string =>
  `cannot be computed${asChanged ? " for an attack that effects have changed" : ""}`;

/** The problem of an effect whose value can't be computed. */
export const valueProblem = (
  entityId: string,
  effectId: string,
  error: string,
  asChanged = false,
): BuildProblem => ({
  ...dataProblem(
    entityId,
    `Effect ${show(effectId)} of ${show(entityId)} ${notComputed(asChanged)}: ${show(error)}.`,
  ),
  effectId,
  part: "value",
});

/** The problem of an effect whose `when` can't be computed. */
export const conditionProblem = (
  entityId: string,
  effectId: string,
  error: string,
  asChanged = false,
): BuildProblem => ({
  ...dataProblem(
    entityId,
    `The condition of effect ${show(effectId)} of ${show(entityId)} ${notComputed(asChanged)}: ${show(error)}.`,
  ),
  effectId,
  part: "when",
});

/** What can't be computed of an effect that `owner` has: its value, and its `when`. */
export function effectProblems(
  state: State,
  owner: Owner,
  effect: Effect,
  before: number,
  ctx: EvalContext,
): { readonly value?: BuildProblem; readonly when?: BuildProblem } {
  const { entityId } = owner;
  const expr = valueExpr(effect);
  const value = expr && evalExpr(expr, state, owner, undefined, before, ctx);
  const when = predicateError(effect.when, state, owner, before, ctx);
  return {
    ...(value !== undefined &&
      "error" in value && {
        value: valueProblem(entityId, effect.id, value.error),
      }),
    ...(when !== undefined && {
      when: conditionProblem(entityId, effect.id, when),
    }),
  };
}

/**
 * One `data` problem per effect expression, effect condition or prerequisite whose expression is an error
 * (BUILD-027). Such an effect adds nothing to the sheet, and such a `Compare` reads as situational (BUILD-020).
 * `ctx` is what the effects are computed with; a prerequisite reads nothing beyond the build (RULING-060).
 */
export function expressionProblems(
  state: State,
  instances: readonly {
    readonly entity: {
      readonly id: string;
      readonly effects: readonly Effect[];
    };
    readonly owner: Owner;
  }[],
  prerequisites: readonly {
    readonly featId: string;
    /** `when`: the condition of an option pick, whose owner is `featId`. */
    readonly reason: "prerequisite" | "when";
    readonly predicate?: Predicate;
    readonly owner: Owner;
  }[],
  ctx: EvalContext = {},
): BuildProblem[] {
  const out: BuildProblem[] = [];
  for (const { entity, owner } of instances) {
    const before = instanceOrder(state, owner);
    for (const effect of entity.effects) {
      const { value, when } = effectProblems(state, owner, effect, before, ctx);
      if (value !== undefined) out.push(value);
      if (when !== undefined) out.push(when);
    }
  }
  for (const { featId, reason, predicate, owner } of prerequisites) {
    const err = predicateError(
      predicate,
      state,
      owner,
      Number.POSITIVE_INFINITY,
    );
    if (err !== undefined) {
      out.push(
        dataProblem(
          featId,
          `${reason === "when" ? "The condition of an option" : "The prerequisites"} of ${show(featId)} cannot be computed: ${show(err)}.`,
        ),
      );
    }
  }
  return out;
}
