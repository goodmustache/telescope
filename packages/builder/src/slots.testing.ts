// Test support for the slot and legality tests: an engine state built from invented entities.
import { fromJson, type JsonObject } from "@bufbuild/protobuf";
import {
  type Entity,
  EntitySchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import type { State, Training } from "./state.ts";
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
  /** The feats that permanent fixed grants gave, once per grant (`State.fixedFeats`). */
  readonly fixedFeats?: readonly string[];
  /** The languages that fixed grants gave (`State.fixedLanguages`). */
  readonly fixedLanguages?: {
    readonly permanent?: readonly string[];
    readonly temporary?: readonly string[];
  };
}

export function testState(input: StateInput): State {
  const entities = new Map<string, Entity>(
    input.entities.map((json) => {
      const e = fromJson(EntitySchema, json);
      return [e.id, e];
    }),
  );
  const granted = new Map<
    string,
    { entity: Entity; grantor?: string; order: number }
  >();
  for (const [id, g] of Object.entries(input.granted ?? {})) {
    const entity = entities.get(id);
    if (entity === undefined)
      throw new Error(`testState: granted ${id} is not an entity`);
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
    ...(input.fixedFeats === undefined
      ? {}
      : {
          fixedFeats: new Map(
            input.fixedFeats.map((id, _, all) => [
              id,
              { permanent: all.filter((x) => x === id).length, temporary: 0 },
            ]),
          ),
        }),
    ...(input.fixedLanguages === undefined
      ? {}
      : {
          fixedLanguages: {
            permanent: new Set(input.fixedLanguages.permanent),
            temporary: new Set(input.fixedLanguages.temporary),
          },
        }),
  };
}
