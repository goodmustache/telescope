import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import {
  type Override,
  OverrideOp,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/override_pb.js";
import { compareStrings } from "./strings.ts";
import { applyPatch, toJsonPath } from "./patch.ts";
import type {
  CatalogRelease,
  Contribution,
  ReleasePin,
  RemovedEntity,
  ResolvedEntity,
  SourceFacts,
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

/** A define that does not apply because another source owns the entity. */
export interface Collision {
  readonly release: CatalogRelease;
  readonly entityId: string;
  /** The owner's latest release that defined the entity. */
  readonly other: CatalogRelease;
}

/** A REPLACE, PATCH or REMOVE that does not apply because its target's owner is out of scope. */
export interface OutOfScope {
  readonly release: CatalogRelease;
  readonly targetId: string;
}

export interface FoldResult {
  readonly entities: Map<string, ResolvedEntity>;
  readonly removed: Map<string, RemovedEntity>;
  /** In the order the overrides apply, as are `patches` and `outOfScope`. */
  readonly missingTargets: MissingTarget[];
  readonly patches: PatchRecord[];
  /** In the order the defines apply. */
  readonly collisions: Collision[];
  readonly outOfScope: OutOfScope[];
}

/**
 * Whether `sourceId` revises `ownerId`, directly or transitively. Ids that name
 * the source itself or no known source are skipped.
 */
function revises(
  sources: ReadonlyMap<string, SourceFacts>,
  sourceId: string,
  ownerId: string,
): boolean {
  const seen = new Set([sourceId]);
  const pending = [sourceId];
  for (let id = pending.pop(); id !== undefined; id = pending.pop()) {
    for (const next of sources.get(id)?.revises ?? []) {
      if (next === ownerId) return true;
      if (seen.has(next) || !sources.has(next)) continue;
      seen.add(next);
      pending.push(next);
    }
  }
  return false;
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
 * Applies `releases`, given in catalog order, with each source's relations
 * from `sources`. Unpatched entities are the catalog's own messages; patched
 * ones are copies. Histories are never changed once built, so records may
 * share them.
 *
 * Modelling choice: sources are additive, so a define replaces an entity only
 * for its owner's source or a source that revises it, and an override reaches
 * only entities of its own source, the source it amends or a source it
 * revises; a later printing can't undo a remaster, and an errata of the
 * original can't rewrite the remaster's entity (RULING-026).
 */
export function foldReleases(
  releases: readonly CatalogRelease[],
  sources: ReadonlyMap<string, SourceFacts>,
): FoldResult {
  const entities = new Map<string, ResolvedEntity>();
  const removed = new Map<string, RemovedEntity>();
  const missingTargets: MissingTarget[] = [];
  const patches: PatchRecord[] = [];
  const collisions: Collision[] = [];
  const outOfScope: OutOfScope[] = [];
  /** Each entity's latest applied define, removed entities included. */
  const owners = new Map<string, CatalogRelease>();

  const define = (release: CatalogRelease, entity: Entity): void => {
    const { id } = entity;
    const owner = owners.get(id);
    const { sourceId } = release.pin;
    if (
      owner !== undefined &&
      owner.pin.sourceId !== sourceId &&
      !revises(sources, sourceId, owner.pin.sourceId)
    ) {
      collisions.push({ release, entityId: id, other: owner });
      return;
    }
    owners.set(id, release);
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
    const { sourceId } = release.pin;
    const ownerId = owners.get(targetId)?.pin.sourceId ?? "";
    const inScope =
      ownerId === sourceId ||
      ownerId === sources.get(sourceId)?.amends ||
      revises(sources, sourceId, ownerId);
    if (!inScope) {
      outOfScope.push({ release, targetId });
      return;
    }
    const base = target.history;
    if (op === OverrideOp.REMOVE) {
      const history = [
        ...base,
        contribution(release.pin, "remove", undefined, override),
      ];
      entities.delete(targetId);
      removed.set(targetId, { last: target.entity, history });
    } else if (entity === undefined) {
      throw new Error(
        `${release.key}: the override of \`${targetId}\` has no entity`,
      );
    } else if (op === OverrideOp.REPLACE) {
      const history = [
        ...base,
        contribution(release.pin, "replace", entity, override),
      ];
      entities.set(targetId, { entity, history });
    } else {
      const mask = fieldMask?.paths ?? [];
      const paths = mask.map(toJsonPath);
      const history = [
        ...base,
        contribution(release.pin, "patch", entity, override, paths),
      ];
      entities.set(targetId, {
        entity: applyPatch(target.entity, entity, mask),
        history,
      });
      patches.push({ release, targetId, paths, base });
    }
  };

  for (const release of releases) {
    const { bundle } = release;
    for (const entity of bundle.entities.toSorted((a, b) =>
      compareStrings(a.id, b.id),
    )) {
      define(release, entity);
    }
    const byTarget = (a: Override, b: Override) =>
      compareStrings(a.targetId, b.targetId);
    for (const override of bundle.overrides.toSorted(byTarget))
      apply(release, override);
  }
  return { entities, removed, missingTargets, patches, collisions, outOfScope };
}
