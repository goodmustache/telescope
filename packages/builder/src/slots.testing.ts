// Test support for the slot and legality tests: an engine state built from invented entities, and stand-ins for the
// expression and predicate evaluators that cover only what these tests use (constants, attribute refs, sums and
// maxima; `HAS_ENTITY` and `PROFICIENCY_AT_LEAST`), so the slot tests judge only slot code.
import { fromJson, type JsonObject } from "@bufbuild/protobuf";
import { Attribute as SchemaAttribute } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import { type Entity, EntitySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { type Expr, Operator, RefKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import { type Predicate, TermKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import { trainingKey } from "./keys.ts";
import type { Truth } from "./predicate.ts";
import type { Owner, State, Training } from "./state.ts";
import type { Attribute, Pick } from "./types.ts";

export interface StateInput {
  readonly entities: readonly JsonObject[];
  /** Legal picks by choice key. */
  readonly picks?: Readonly<Record<string, readonly Pick[]>>;
  /** Granted entity ids, each with its grantor and order; the entity must be in `entities`. */
  readonly granted?: Readonly<
    Record<string, { readonly grantor?: string; readonly order: number }>
  >;
  readonly trainings?: readonly Training[];
  readonly attributes?: Partial<Record<Attribute, number>>;
  readonly featPoolTraits?: readonly string[];
}

export function testState(input: StateInput): State {
  const entities = new Map<string, Entity>(
    input.entities.map((json) => {
      const e = fromJson(EntitySchema, json);
      return [e.id, e];
    }),
  );
  const granted = new Map<string, { entity: Entity; grantor?: string; order: number }>();
  for (const [id, g] of Object.entries(input.granted ?? {})) {
    const entity = entities.get(id);
    if (entity === undefined) throw new Error(`testState: granted ${id} is not an entity`);
    granted.set(id, { entity, ...g });
  }
  return {
    level: 1,
    entities,
    attributes: {
      strength: 0,
      dexterity: 0,
      constitution: 0,
      intelligence: 0,
      wisdom: 0,
      charisma: 0,
      ...input.attributes,
    },
    granted,
    trainings: input.trainings ?? [],
    choicePicks: new Map(Object.entries(input.picks ?? {})),
    grantedIds: new Map(),
    selfTraits: new Set(),
    featPoolTraits: new Set(input.featPoolTraits ?? []),
  };
}

/**
 * Constants, attribute refs, `ADD` and `MAX`. `DIV_FLOOR` fails with a long, multi-line error, so tests can check that
 * messages escape and cut an evaluator's error.
 */
export function fakeEvalExpr(
  e: Expr,
  state: State,
  owner: Owner,
): { value: number } | { situational: true } | { error: string } {
  const v = e.value;
  if (v.case === "constant") return { value: v.value };
  if (v.case === "ref" && v.value.kind === RefKind.ATTRIBUTE_MODIFIER) {
    const name = SchemaAttribute[v.value.attribute]?.toLowerCase() as Attribute;
    return { value: state.attributes[name] };
  }
  if (v.case === "op" && (v.value.operator === Operator.ADD || v.value.operator === Operator.MAX)) {
    const args = v.value.args.map((a) => fakeEvalExpr(a, state, owner));
    const values: number[] = [];
    for (const a of args) {
      if (!("value" in a)) return a;
      values.push(a.value);
    }
    return {
      value:
        v.value.operator === Operator.ADD ? values.reduce((s, x) => s + x, 0) : Math.max(...values),
    };
  }
  if (v.case === "op" && v.value.operator === Operator.DIV_FLOOR)
    return { error: `division by zero\n${"0".repeat(2000)}` };
  return { error: "is not supported by the test evaluator" };
}

/** `HAS_ENTITY` and `PROFICIENCY_AT_LEAST` with the before-state rule, under `all`; anything else situational. */
export function fakeEvaluate(p: Predicate, state: State, before: number, owner: Owner): Truth {
  const t = p.test;
  if (t.case === "all") {
    const parts = t.value.items.map((x) => fakeEvaluate(x, state, before, owner));
    return parts.includes(false) ? false : parts.includes("situational") ? "situational" : true;
  }
  if (t.case !== "term") return "situational";
  const term = t.value;
  if (term.kind === TermKind.HAS_ENTITY) {
    const order = state.granted.get(term.value)?.order;
    return order !== undefined && order < before;
  }
  if (term.kind === TermKind.PROFICIENCY_AT_LEAST && term.selector !== undefined) {
    const key = trainingKey(term.selector);
    // ProficiencyRank counts untrained as 1; a Training counts it as 0.
    return state.trainings.some(
      (x) => x.selector === key && x.rank >= term.rank - 1 && x.order < before,
    );
  }
  return "situational";
}
