// Ancestry feat pools (BUILD-017).
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import type { State } from "./state.ts";

/** A trait as a bare name: `trait.<name>` and `<name>` name the same trait. */
export function traitName(trait: string): string {
  return trait.startsWith("trait.") ? trait.slice("trait.".length) : trait;
}

/** The bare names of an entity's traits. */
export function traitNames(entity: Entity): Set<string> {
  return new Set(entity.traits.map((t) => traitName(t.name)));
}

/**
 * Whether feat `featId` carries a trait of `state.featPoolTraits`.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Ancestry Entries › Ancestry Feats
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Versatile Heritages › Playing a Versatile Heritage
 * Rules: Starfinder Player Core › Feats › Adopted Ancestry
 */
export const inFeatPool = (featId: string, state: State): boolean => {
  const feat = state.entities.get(featId);
  if (feat?.body.case !== "feat") return false;
  const pool = new Set([...state.featPoolTraits].map(traitName));
  return [...traitNames(feat)].some((t) => pool.has(t));
};
