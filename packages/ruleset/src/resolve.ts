import { foldReleases, type PatchRecord } from "./fold.ts";
import { compareStrings } from "./strings.ts";
import { pathsOverlap } from "./patch.ts";
import { completePins } from "./select.ts";
import {
  type Catalog,
  type Contribution,
  type EntityGap,
  type Gap,
  pinKey,
  type ReleasePin,
  type Ruleset,
} from "./types.ts";

/** The history each PATCH applies to when every release is selected. */
const wholeBases = new WeakMap<
  Catalog,
  ReadonlyMap<string, readonly Contribution[]>
>();

/** Identifies a PATCH: a release overrides a target at most once. */
const patchKey = ({ release, targetId }: PatchRecord): string =>
  JSON.stringify([release.key, targetId]);

function basesOf(
  catalog: Catalog,
): ReadonlyMap<string, readonly Contribution[]> {
  let bases = wholeBases.get(catalog);
  if (bases === undefined) {
    const { patches } = foldReleases(catalog.releases, catalog.sources);
    bases = new Map(patches.map((p) => [patchKey(p), p.base]));
    wholeBases.set(catalog, bases);
  }
  return bases;
}

const isWhole = ({ op }: Contribution): boolean =>
  op === "define" || op === "replace";

/** Whether a PATCH applied to the same base as in the whole catalog, as far as its mask goes. */
function hasWholeBase(
  patch: PatchRecord,
  catalog: Catalog,
  selected: ReadonlySet<string>,
) {
  const whole = basesOf(catalog).get(patchKey(patch));
  // The whole catalog removes the target first, so the patch has no base there.
  if (whole === undefined) return false;
  const last = patch.base.findLast(isWhole);
  const start = whole.findLastIndex(isWhole);
  const wholeLast = whole[start];
  if (last === undefined || wholeLast === undefined) return false;
  // A release's define and replace of one id apply together, so equal pins are enough.
  if (pinKey(last.pin) !== pinKey(wholeLast.pin)) return false;
  return !whole
    .slice(start + 1)
    .some(
      ({ pin, paths = [] }) =>
        !selected.has(pinKey(pin)) &&
        paths.some((a) => patch.paths.some((b) => pathsOverlap(a, b))),
    );
}

/**
 * Completes `pins` and resolves every entity from the releases they select.
 *
 * @throws {SelectionError} for a pin that is not in the catalog.
 */
export function resolveRuleset(
  catalog: Catalog,
  pins: readonly ReleasePin[],
): Ruleset {
  const { selection, fold, unmet } = completePins(catalog, pins);
  const releases = selection.pins.flatMap(
    (pin) => catalog.byKey.get(pinKey(pin)) ?? [],
  );
  const selected = new Set(releases.map((r) => r.key));
  const entityGaps = [
    ...unmet.map(({ reason, from, ...ids }) => {
      const gap: EntityGap = { kind: reason, pin: from.pin, ...ids };
      return { index: from.index, gap };
    }),
    ...fold.patches
      .filter((patch) => !hasWholeBase(patch, catalog, selected))
      .map(({ release, targetId }) => {
        const gap: EntityGap = {
          kind: "patch-base",
          pin: release.pin,
          entityId: targetId,
        };
        return { index: release.index, gap };
      }),
    ...fold.collisions.map(({ release, entityId, other }) => {
      const gap: EntityGap = {
        kind: "collision",
        pin: release.pin,
        entityId,
        otherPin: other.pin,
      };
      return { index: release.index, gap };
    }),
    ...fold.outOfScope.map(({ release, targetId }) => {
      const gap: EntityGap = {
        kind: "scope",
        pin: release.pin,
        entityId: targetId,
      };
      return { index: release.index, gap };
    }),
  ].sort(
    (a, b) =>
      a.index - b.index ||
      compareStrings(a.gap.kind, b.gap.kind) ||
      compareStrings(a.gap.entityId, b.gap.entityId) ||
      compareStrings(a.gap.referrerId ?? "", b.gap.referrerId ?? ""),
  );
  // `relationProblems` is sorted by source id. Modelling choice: a relation
  // mistake concerns only the selections that include its source, and is a gap
  // rather than an error so that one data mistake never refuses a selection
  // (RULING-026).
  const selectedSources = new Set(releases.map((r) => r.pin.sourceId));
  const relationGaps = catalog.relationProblems
    .filter(({ sourceId }) => selectedSources.has(sourceId))
    .map((problem): Gap => ({ kind: "relation", ...problem }));
  return {
    selection,
    releases: releases.map((r) => r.bundle),
    entities: fold.entities,
    removed: fold.removed,
    gaps: [...entityGaps.map(({ gap }) => gap), ...relationGaps],
  };
}
