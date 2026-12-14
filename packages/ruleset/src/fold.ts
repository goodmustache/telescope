import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { type Override, OverrideOp } from "@goodmustache/sf2e-schema/ts/sf2e/v1/override_pb.js";
import { compareStrings } from "./strings.ts";
import { applyPatch, toJsonPath } from "./patch.ts";
import type {
  CatalogRelease,
  Contribution,
  ReleasePin,
  RemovedEntity,
  ResolvedEntity,
} from "./types.ts";

/** An applied PATCH. */
export interface PatchRecord {
  readonly release: CatalogRelease;
  readonly targetId: string;
  /** The patched paths, in lowerCamelCase. */
  readonly paths: readonly string[];
  /** The target's history before the patch. */
  readonly base: readonly Contribution[];
}

/** A REPLACE or PATCH that does not apply because its target is absent. */
export interface MissingTarget {
  readonly release: CatalogRelease;
  readonly targetId: string;
}

export interface FoldResult {
  readonly entities: Map<string, ResolvedEntity>;
  readonly removed: Map<string, RemovedEntity>;
  /** In the order the overrides apply, as are `patches`. */
  readonly missingTargets: MissingTarget[];
  readonly patches: PatchRecord[];
}

function contribution(
  pin: ReleasePin,
  op: Contribution["op"],
  entity: Entity | undefined,
  override?: Override,
  paths?: readonly string[],
): Contribution {
  const { reason = "", errataRef = "" } = override ?? {};
  const provenance = entity?.provenance;
  return {
    pin,
    op,
    ...(paths && { paths }),
    ...(reason !== "" && { reason }),
    ...(errataRef !== "" && { errataRef }),
    ...(provenance && { provenance }),
  };
}

/**
 * Applies `releases`, given in catalog order. Unpatched entities are the
 * catalog's own messages; patched ones are copies. Histories are never changed
 * once built, so records may share them.
 */
export function foldReleases(releases: readonly CatalogRelease[]): FoldResult {
  const entities = new Map<string, ResolvedEntity>();
  const removed = new Map<string, RemovedEntity>();
  const missingTargets: MissingTarget[] = [];
  const patches: PatchRecord[] = [];

  const define = (release: CatalogRelease, entity: Entity): void => {
    const { id } = entity;
    const earlier = (entities.get(id) ?? removed.get(id))?.history ?? [];
    removed.delete(id);
    const history = [...earlier, contribution(release.pin, "define", entity)];
    entities.set(id, { entity, history });
  };

  const apply = (release: CatalogRelease, override: Override): void => {
    const { targetId, op, entity, fieldMask } = override;
    const target = entities.get(targetId);
    if (target === undefined) {
      if (op !== OverrideOp.REMOVE) missingTargets.push({ release, targetId });
      return;
    }
    const base = target.history;
    if (op === OverrideOp.REMOVE) {
      const history = [...base, contribution(release.pin, "remove", undefined, override)];
      entities.delete(targetId);
      removed.set(targetId, { last: target.entity, history });
    } else if (entity === undefined) {
      throw new Error(`${release.key}: the override of \`${targetId}\` has no entity`);
    } else if (op === OverrideOp.REPLACE) {
      const history = [...base, contribution(release.pin, "replace", entity, override)];
      entities.set(targetId, { entity, history });
    } else {
      const mask = fieldMask?.paths ?? [];
      const paths = mask.map(toJsonPath);
      const history = [...base, contribution(release.pin, "patch", entity, override, paths)];
      entities.set(targetId, { entity: applyPatch(target.entity, entity, mask), history });
      patches.push({ release, targetId, paths, base });
    }
  };

  for (const release of releases) {
    const { bundle } = release;
    for (const entity of bundle.entities.toSorted((a, b) => compareStrings(a.id, b.id))) {
      define(release, entity);
    }
    const byTarget = (a: Override, b: Override) => compareStrings(a.targetId, b.targetId);
    for (const override of bundle.overrides.toSorted(byTarget)) apply(release, override);
  }
  return { entities, removed, missingTargets, patches };
}
