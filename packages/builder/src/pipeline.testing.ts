// Test helpers for the expression and pipeline tests: invented entities and effects, and a level-1 state.
import { fromJson, type JsonObject } from "@bufbuild/protobuf";
import {
  type Effect,
  EffectSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import {
  type Entity,
  EntitySchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import {
  type Expr,
  ExprSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import { entity } from "../test/fixtures/index.ts";
import type { ModifierSource } from "./pipeline.ts";
import type { State, Training } from "./state.ts";
import type { GearTraining } from "./training.ts";
import type { Attribute, AttributeValue, Pick } from "./types.ts";

export const ent = (id: string, extra: JsonObject = {}): Entity =>
  fromJson(EntitySchema, entity(id, extra));

export const eff = (json: JsonObject): Effect =>
  fromJson(EffectSchema, { activation: "ACTIVATION_PASSIVE", ...json });

export const expr = (json: JsonObject): Expr => fromJson(ExprSchema, json);

/** A passive modifier effect: `target` and `bonusType` without their enum prefixes. */
export function modifier(
  id: string,
  target: string,
  value: number,
  bonusType = "STATUS",
  key = "",
): Effect {
  return eff({
    id,
    modifier: {
      selector: {
        target: `SELECTOR_TARGET_${target}`,
        ...(key === "" ? {} : { key }),
      },
      bonusType: `BONUS_TYPE_${bonusType}`,
      value: { constant: value },
    },
  });
}

export const src = (
  source: string,
  effect: Effect,
  more: Partial<Omit<ModifierSource, "effect" | "source">> = {},
): ModifierSource => ({
  effect,
  source,
  truth: true,
  unverified: false,
  order: 0,
  ...more,
});

export const zeroAttributes = (): Record<Attribute, number> => ({
  strength: 0,
  dexterity: 0,
  constitution: 0,
  intelligence: 0,
  wisdom: 0,
  charisma: 0,
});

/** Phase A values with no parts: the given modifiers, +0 elsewhere. */
export function attributeValues(
  values: Partial<Record<Attribute, number>> = {},
): Record<Attribute, AttributeValue> {
  const all = { ...zeroAttributes(), ...values };
  const value = (modifier: number): AttributeValue => ({
    modifier,
    partial: false,
    parts: [],
  });
  return {
    strength: value(all.strength),
    dexterity: value(all.dexterity),
    constitution: value(all.constitution),
    intelligence: value(all.intelligence),
    wisdom: value(all.wisdom),
    charisma: value(all.charisma),
  };
}

export function makeState(
  over: {
    entities?: readonly Entity[];
    attributes?: Partial<Record<Attribute, number>>;
    keyAttribute?: Attribute;
    trainings?: readonly Training[];
    gearTrainings?: readonly GearTraining[];
    choicePicks?: ReadonlyMap<string, readonly Pick[]>;
    selfTraits?: readonly string[];
  } = {},
): State {
  const entities = new Map(
    (over.entities ?? []).map((e) => [e.id, e] as const),
  );
  return {
    level: 1,
    entities,
    attributes: { ...zeroAttributes(), ...over.attributes },
    ...(over.keyAttribute === undefined
      ? {}
      : { keyAttribute: over.keyAttribute }),
    granted: new Map(
      [...entities.values()].map(
        (entity, order) => [entity.id, { entity, order }] as const,
      ),
    ),
    trainings: over.trainings ?? [],
    ...(over.gearTrainings === undefined
      ? {}
      : { gearTrainings: over.gearTrainings }),
    choicePicks: over.choicePicks ?? new Map(),
    grantedIds: new Map(),
    selfTraits: new Set(over.selfTraits ?? []),
    featPoolTraits: new Set(),
  };
}
