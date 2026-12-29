// Worship, the patron deity and the divine skill (BUILD-005 to BUILD-007; RULING-023, RULING-024): the reads every
// deity-dependent slot and sheet value goes through.
import type { GrantEntity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { CHARACTER, effectApplies } from "./slots.ts";
import type { State } from "./state.ts";

/**
 * The worshipped deities and philosophies in worship order, and the patron deity: the one deity, or the
 * `character/patron-deity` pick when there are several. The second walk has the patron of the first or none
 * (BUILD-045).
 *
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 10: Finishing Details › Deity
 * Modelling choice: several deities need one patron for every "your deity" read (RULING-024).
 */
export function worship(state: State): { entities: Entity[]; patron?: Entity } {
  const seen = new Set<string>();
  const entities: Entity[] = [];
  for (const pick of state.choicePicks.get(`${CHARACTER}/deity@1`) ?? []) {
    if (typeof pick !== "string" || seen.has(pick)) continue;
    const e = state.entities.get(pick);
    if (e?.body.case !== "deity" && e?.body.case !== "philosophy") continue;
    seen.add(pick);
    entities.push(e);
  }
  if (state.noPatron === true) return { entities };
  const deities = entities.filter((e) => e.body.case === "deity");
  const [only] = deities;
  if (deities.length === 1 && only !== undefined)
    return { entities, patron: only };
  const chosen = state.choicePicks.get(`${CHARACTER}/patron-deity@1`)?.[0];
  const patron = deities.find((d) => d.id === chosen);
  return patron === undefined ? { entities } : { entities, patron };
}

/** The patron deity's divine skill: its only one, or the `character/divine-skill` pick (RULING-023). */
export function divineSkill(state: State): string | undefined {
  const patron = worship(state).patron;
  if (patron?.body.case !== "deity") return undefined;
  const skills = patron.body.value.divineSkillIds;
  if (skills.length === 1) return skills[0];
  const pick = state.choicePicks.get(`${CHARACTER}/divine-skill@1`)?.[0];
  return typeof pick === "string" && skills.includes(pick) ? pick : undefined;
}

const presetReadsDeity = (g: GrantEntity | undefined): boolean =>
  g?.presets.some((p) => p.value.case === "deityDivineSkill") ?? false;

/**
 * Which applying effects of the granted instances read the deity (BUILD-005): any read, and a read of the divine
 * skill. Each instance's effects apply on its own state. A `fromDeity` boost counts, although phase A opens its slot.
 */
export function deityReads(state: State): {
  deity: boolean;
  divineSkill: boolean;
} {
  let deity = false;
  let skill = false;
  const owners =
    state.instances === undefined
      ? [...state.granted.values()].map(({ entity, via }) =>
          via === undefined
            ? { entityId: entity.id }
            : { entityId: entity.id, via },
        )
      : [...state.instances.values()].map((i) => i.owner);
  for (const owner of owners) {
    const entity = state.entities.get(owner.entityId);
    for (const effect of entity?.effects ?? []) {
      if (!effectApplies(effect, state, owner)) continue;
      const k = effect.kind;
      if (k.case === "grantSanctification") deity = true;
      // Rules: Starfinder Player Core › Classes › Mystic › Mystic Feats › 1st Level › Divine Bond
      if (k.case === "grantSpells" && k.value.deitySpells) deity = true;
      if (
        k.case === "attributeBoosts" &&
        k.value.chooseOneOf.some((c) => c.fromDeity)
      )
        deity = true;
      if (
        (k.case === "grantProficiency" &&
          (k.value.skillSource.case === "deityDivineSkill" ||
            presetReadsDeity(k.value.redundantGrant))) ||
        (k.case === "grantEntity" && presetReadsDeity(k.value))
      ) {
        deity = true;
        skill = true;
      }
    }
  }
  return { deity, divineSkill: skill };
}
