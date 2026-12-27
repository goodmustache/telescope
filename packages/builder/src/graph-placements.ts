// The placements of phase B that the prerequisite fixed point judges, and their checks (BUILD-017, BUILD-019).
import { FeatCategory } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { Effect } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import {
  type Placement,
  type PlacementCheck,
  pickPlacement,
} from "./prerequisites.ts";
import { CHARACTER, type SlotDef } from "./slots.ts";
import type { Owner } from "./state.ts";
import type { Pick } from "./types.ts";

/** A placement the run reached: its check, and where a problem about it points. */
export interface PlacementInfo {
  readonly check: PlacementCheck;
  readonly key?: string;
  readonly pick?: number;
  readonly featId?: string;
}

const CHARACTER_FEAT_SLOT = /^character\/([a-z_]+)-feat-\d+$/;

/** The feat category of a progression feat slot, `character/<category>-feat-<n>`; undefined for any other slot. */
export function characterFeatCategory(slot: string): string | undefined {
  return CHARACTER_FEAT_SLOT.exec(slot)?.[1];
}

/** The fixed point's check of a feat placement (BUILD-019). */
export function featCheck(
  feat: Entity,
  owner: Owner,
  ancestrySlot: boolean,
  ignorePrerequisites: boolean,
): PlacementCheck {
  const body = feat.body.case === "feat" ? feat.body.value : undefined;
  const predicate = body?.prerequisites;
  return {
    owner,
    reason: "prerequisite",
    featId: feat.id,
    ...(predicate === undefined ? {} : { predicate }),
    ancestrySlot,
    textOnly:
      predicate === undefined &&
      (body?.prerequisitesText?.markdown ?? "") !== "",
    ignorePrerequisites,
  };
}

/** The effect behind an entity slot, by the slot's local id. */
function effectOf(
  entities: ReadonlyMap<string, Entity>,
  def: SlotDef,
): Effect | undefined {
  if (def.grantor === CHARACTER) return undefined;
  const local = def.slot.slice(def.grantor.length + 1);
  return entities
    .get(def.grantor)
    ?.effects.find(
      (e) =>
        e.id === local ||
        (e.kind.case === "choiceSet" && e.kind.value.id === local),
    );
}

/** Whether `def` is an ancestry feat slot, whose feat must be in the feat pool (BUILD-017). */
function isAncestrySlot(
  entities: ReadonlyMap<string, Entity>,
  def: SlotDef,
): boolean {
  if (def.grantor === CHARACTER)
    return characterFeatCategory(def.slot) === "ancestry";
  const e = effectOf(entities, def);
  return (
    e?.kind.case === "grantFeatSlot" &&
    e.kind.value.category === FeatCategory.ANCESTRY
  );
}

/** Whether the grantor's `GrantEntity` that grants the picks of `def` ignores prerequisites. */
function ignoresPrerequisites(
  entities: ReadonlyMap<string, Entity>,
  def: SlotDef,
): boolean {
  if (def.grantor === CHARACTER) return false;
  const local = def.slot.slice(def.grantor.length + 1);
  return (
    entities
      .get(def.grantor)
      ?.effects.some(
        (e) =>
          e.kind.case === "grantEntity" &&
          e.kind.value.source.case === "choiceId" &&
          e.kind.value.source.value === local &&
          e.kind.value.ignorePrerequisites,
      ) ?? false
  );
}

/**
 * The placement of pick `index` of `def`, with its check, when the fixed point judges it (BUILD-019): a picked feat,
 * or a pick of an option-list choice any of whose options has a `when` (every pick of such a choice, so the state
 * without the choice leaves them all out).
 */
export function pickPlacementOf(
  entities: ReadonlyMap<string, Entity>,
  def: SlotDef,
  pick: Pick,
  index: number,
): { placement: Placement; info: PlacementInfo } | undefined {
  const placement = pickPlacement(
    def.key,
    index,
    def.preset === undefined ? undefined : pick,
  );
  if (typeof pick === "string") {
    const feat = entities.get(pick);
    if (feat?.body.case !== "feat") return undefined;
    const check = featCheck(
      feat,
      { entityId: feat.id, via: def.key },
      isAncestrySlot(entities, def),
      ignoresPrerequisites(entities, def),
    );
    return {
      placement,
      info: { check, key: def.key, pick: index, featId: feat.id },
    };
  }
  if (!("option" in pick)) return undefined;
  const effect = effectOf(entities, def);
  const set = effect?.kind.case === "choiceSet" ? effect.kind.value : undefined;
  if (set?.options.case !== "optionList") return undefined;
  const options = set.options.value.options;
  if (!options.some((o) => o.when !== undefined)) return undefined;
  const when = options.find((o) => o.id === pick.option)?.when;
  const check: PlacementCheck = {
    owner:
      def.via === undefined
        ? { entityId: def.grantor }
        : { entityId: def.grantor, via: def.via },
    reason: "when",
    ...(when === undefined ? {} : { predicate: when }),
    ancestrySlot: false,
    textOnly: false,
    ignorePrerequisites: false,
  };
  return { placement, info: { check, key: def.key, pick: index } };
}
