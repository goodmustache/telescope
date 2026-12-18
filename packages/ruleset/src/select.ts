import { isReleaseDate } from "./catalog.ts";
import { type FoldResult, foldReleases } from "./fold.ts";
import { entityRefs } from "./refs.ts";
import { amendTarget, isAmending } from "./relations.ts";
import { compareStrings } from "./strings.ts";
import {
  type AddedRelease,
  type AddReason,
  type Catalog,
  type CatalogRelease,
  pinKey,
  type ReleasePin,
  type Selection,
  SelectionError,
  type SourceFacts,
} from "./types.ts";

/** Why a release is needed, and by which one. */
interface Cause {
  readonly reason: AddReason;
  readonly from: CatalogRelease;
}

/** A release that qualifies for addition. */
interface Candidate {
  readonly release: CatalogRelease;
  readonly cause: Cause;
}

/** An absent entity that a selected override or reference needs. */
export interface Unmet {
  readonly reason: "override-target" | "reference";
  readonly from: CatalogRelease;
  readonly entityId: string;
  readonly referrerId?: string;
}

/** A selection being completed. */
interface Draft {
  readonly catalog: Catalog;
  readonly selected: Set<CatalogRelease>;
  /** The selected releases that the caller did not pin. */
  readonly added: Map<CatalogRelease, Cause>;
}

export interface Completed {
  readonly selection: Selection;
  readonly fold: FoldResult;
  /** What the selection lacks; completion adds no release for it. */
  readonly unmet: readonly Unmet[];
}

/** Reasons from first to last, when a release qualifies several ways. */
const REASON_ORDER: readonly AddReason[] = [
  "core",
  "requires",
  "amend-target",
  "errata",
  "earlier-release",
  "as-of",
];

function compareCauses(a: Cause, b: Cause): number {
  return (
    REASON_ORDER.indexOf(a.reason) - REASON_ORDER.indexOf(b.reason) ||
    a.from.index - b.from.index
  );
}

function selectedReleases({ catalog, selected }: Draft): CatalogRelease[] {
  return catalog.releases.filter((r) => selected.has(r));
}

function selectionOf(draft: Draft): Selection {
  const releases = selectedReleases(draft);
  const added = releases.flatMap((release): AddedRelease[] => {
    const cause = draft.added.get(release);
    return cause === undefined
      ? []
      : [{ pin: release.pin, from: cause.from.pin, reason: cause.reason }];
  });
  return { pins: releases.map((r) => r.pin), added };
}

/** Adds the candidates that are not selected, each with its first cause. Whether it added any. */
function add(draft: Draft, candidates: readonly Candidate[]): boolean {
  const causes = new Map<CatalogRelease, Cause>();
  for (const { release, cause } of candidates) {
    if (draft.selected.has(release)) continue;
    const other = causes.get(release);
    if (other === undefined || compareCauses(cause, other) < 0)
      causes.set(release, cause);
  }
  for (const [release, cause] of causes) {
    draft.selected.add(release);
    draft.added.set(release, cause);
  }
  return causes.size > 0;
}

/** The releases of a source, in catalog order. */
function releasesOf(catalog: Catalog, sourceId: string): CatalogRelease[] {
  return catalog.releases.filter((r) => r.pin.sourceId === sourceId);
}

/**
 * The sources that `sourceId` requires, directly or transitively, without
 * itself or ids that are not in the catalog.
 */
function requiredBy(
  sources: ReadonlyMap<string, SourceFacts>,
  sourceId: string,
): Set<string> {
  const found = new Set<string>();
  const stack = [sourceId];
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    for (const next of sources.get(id)?.requires ?? []) {
      if (next === sourceId || found.has(next) || !sources.has(next)) continue;
      found.add(next);
      stack.push(next);
    }
  }
  return found;
}

/**
 * Rules 1 to 3: the core source, required sources and amend targets that the
 * selected releases need and that have no selected release. A source gets its
 * releases dated on or before the latest needing release, or its earliest
 * release when none is; each is needed by the releases dated on or after it.
 *
 * Modelling choice: Player Core is always selected, a book brings what it
 * declares it requires, and an errata the source it amends; a selected source
 * keeps exactly its releases, so an explicit pin is never widened (RULING-026).
 */
function dependencyCandidates(draft: Draft): Candidate[] {
  const { catalog } = draft;
  const pinned = new Set([...draft.selected].map((r) => r.pin.sourceId));
  const needs = new Map<string, Cause[]>();
  const need = (
    sourceId: string,
    reason: AddReason,
    from: CatalogRelease,
  ): void => {
    if (pinned.has(sourceId)) return;
    const causes = needs.get(sourceId);
    if (causes === undefined) needs.set(sourceId, [{ reason, from }]);
    else causes.push({ reason, from });
  };
  for (const from of draft.selected) {
    const { sourceId } = from.pin;
    if (catalog.coreSourceId !== undefined)
      need(catalog.coreSourceId, "core", from);
    for (const required of requiredBy(catalog.sources, sourceId))
      need(required, "requires", from);
    const target = amendTarget(catalog.sources, sourceId);
    if (target !== undefined) need(target, "amend-target", from);
  }
  const candidates: Candidate[] = [];
  for (const [sourceId, causes] of needs) {
    const releases = releasesOf(catalog, sourceId);
    const bound = causes
      .map((c) => c.from.pin.releaseDate)
      .reduce((a, b) => (b > a ? b : a));
    const inBound = releases.filter((r) => r.pin.releaseDate <= bound);
    const earliest = releases.reduce((a, b) =>
      b.pin.releaseDate < a.pin.releaseDate ? b : a,
    );
    for (const release of inBound.length > 0 ? inBound : [earliest]) {
      for (const cause of causes) {
        if (
          inBound.length === 0 ||
          release.pin.releaseDate <= cause.from.pin.releaseDate
        ) {
          candidates.push({ release, cause });
        }
      }
    }
  }
  return candidates;
}

/** Rule 5: the releases that come before an added release of the same source. */
function earlierCandidates(draft: Draft): Candidate[] {
  const candidates: Candidate[] = [];
  for (const from of draft.added.keys()) {
    for (const release of releasesOf(draft.catalog, from.pin.sourceId)) {
      if (release.index >= from.index) break;
      candidates.push({ release, cause: { reason: "earlier-release", from } });
    }
  }
  return candidates;
}

/** The targets that REPLACE and PATCH overrides do not find. */
function unmetTargets(fold: FoldResult): Unmet[] {
  return fold.missingTargets.map(({ release, targetId }) => ({
    reason: "override-target",
    from: release,
    entityId: targetId,
  }));
}

/** The references of the final state to entities it does not have. */
function unmetReferences(
  { catalog }: Draft,
  { entities }: FoldResult,
): Unmet[] {
  const unmet: Unmet[] = [];
  for (const [referrerId, { entity, history }] of entities) {
    const missing = [...entityRefs(entity)].filter((id) => !entities.has(id));
    const last = history.at(-1);
    const from = last && catalog.byKey.get(pinKey(last.pin));
    if (from === undefined) continue;
    for (const entityId of missing)
      unmet.push({ reason: "reference", from, entityId, referrerId });
  }
  return unmet;
}

/** Completes a draft by rules 1 to 3 and 5, a pass at a time. */
function completeDraft(draft: Draft): Completed {
  while (
    add(draft, [...dependencyCandidates(draft), ...earlierCandidates(draft)])
  );
  const fold = foldReleases(selectedReleases(draft), draft.catalog.sources);
  return {
    selection: selectionOf(draft),
    fold,
    unmet: [...unmetTargets(fold), ...unmetReferences(draft, fold)],
  };
}

/** Throws `problems`, if there are any, sorted so that the input's order does not matter. */
function throwIfAny(problems: readonly string[]): void {
  if (problems.length > 0)
    throw new SelectionError([...new Set(problems)].sort(compareStrings));
}

/** The problems of source ids that are not in the catalog. */
function unknownSources(
  catalog: Catalog,
  sourceIds: readonly string[],
): string[] {
  return sourceIds
    .filter((id) => !catalog.sources.has(id))
    .map((id) => `source \`${id}\` is not in the catalog`);
}

/** `completeSelection`, with the fold of the completed selection. */
export function completePins(
  catalog: Catalog,
  pins: readonly ReleasePin[],
): Completed {
  const selected = new Set<CatalogRelease>();
  const problems: string[] = [];
  for (const pin of pins) {
    // Only a pin with a release date has an unambiguous key.
    const release = isReleaseDate(pin.releaseDate)
      ? catalog.byKey.get(pinKey(pin))
      : undefined;
    if (release === undefined)
      problems.push(`release \`${pinKey(pin)}\` is not in the catalog`);
    else selected.add(release);
  }
  throwIfAny(problems);
  return completeDraft({ catalog, selected, added: new Map() });
}

/**
 * Adds the core source, required sources and amend targets that `pins` need,
 * and the releases before an added one.
 *
 * @throws {SelectionError} for a pin that is not in the catalog.
 */
export function completeSelection(
  catalog: Catalog,
  pins: readonly ReleasePin[],
): Selection {
  return completePins(catalog, pins).selection;
}

/**
 * Pins every release of the named sources up to `asOf` (`YYYY-MM-DD`), or every
 * release without it, and completes them. The errata and FAQ of selected
 * sources are added up to `asOf` unless `excludeSources` names them, and an
 * added source's other releases up to `asOf` are added with it.
 *
 * @throws {SelectionError} for an unknown source id, a malformed `asOf`, or an
 * excluded source that is not an errata or FAQ, is named, or is required.
 */
export function chooseReleases(
  catalog: Catalog,
  options: {
    readonly sourceIds: readonly string[];
    readonly asOf?: string;
    readonly excludeSources?: readonly string[];
  },
): Selection {
  const { sourceIds, asOf, excludeSources = [] } = options;
  const named = new Set(sourceIds);
  const excluded = new Set(excludeSources);
  const invalid = [
    ...(asOf === undefined || isReleaseDate(asOf)
      ? []
      : [`asOf \`${asOf}\` is not YYYY-MM-DD`]),
    ...unknownSources(catalog, [...sourceIds, ...excludeSources]),
  ];
  const conflicts = excludeSources.flatMap((id) => {
    const kind = catalog.sources.get(id)?.kind;
    return [
      ...(kind === undefined || isAmending(kind)
        ? []
        : [`excluded source \`${id}\` is not an errata or FAQ`]),
      ...(named.has(id) ? [`excluded source \`${id}\` is also named`] : []),
    ];
  });
  if (invalid.length > 0) throwIfAny([...invalid, ...conflicts]);

  // Modelling choice: an errata or FAQ comes with the source it amends unless
  // the player opts out of it (RULING-026).
  const amenders = new Map<string, string[]>();
  for (const sourceId of catalog.sources.keys()) {
    const target = amendTarget(catalog.sources, sourceId);
    if (target === undefined || excluded.has(sourceId)) continue;
    amenders.set(target, [...(amenders.get(target) ?? []), sourceId]);
  }

  const inTime = ({ pin }: CatalogRelease) =>
    asOf === undefined || pin.releaseDate <= asOf;
  const selected = catalog.releases.filter(
    (r) => named.has(r.pin.sourceId) && inTime(r),
  );
  const draft: Draft = {
    catalog,
    selected: new Set(selected),
    added: new Map(),
  };
  for (;;) {
    const { selection } = completeDraft(draft);
    const errata = [...draft.selected].flatMap((from) =>
      (amenders.get(from.pin.sourceId) ?? []).flatMap((sourceId) =>
        releasesOf(catalog, sourceId)
          .filter(inTime)
          .map((release): Candidate => ({
            release,
            cause: { reason: "errata", from },
          })),
      ),
    );
    const others = [...draft.added.keys()].flatMap((from) =>
      releasesOf(catalog, from.pin.sourceId)
        .filter(inTime)
        .map((release): Candidate => ({
          release,
          cause: { reason: "as-of", from },
        })),
    );
    if (add(draft, [...errata, ...others])) continue;

    const needs = dependents(catalog, [
      ...new Set(selection.pins.map((p) => p.sourceId)),
    ]);
    throwIfAny([
      ...conflicts,
      ...[...excluded].flatMap((id) => {
        const needers = needs.get(id);
        return needers === undefined || needers.length === 0
          ? []
          : [
              `excluded source \`${id}\` is needed by ${needers.map((n) => `\`${n}\``).join(", ")}`,
            ];
      }),
    ]);
    return selection;
  }
}

/**
 * For each of `sourceIds`, the others among them that need it: they require it,
 * directly or transitively, they are an errata or FAQ that amends it, or it is
 * the core source. Keys and values are sorted.
 *
 * Modelling choice: a source can't be deselected while a selected source needs
 * it, because completion would add it back; an errata stays deselectable
 * unless something requires it (RULING-026).
 *
 * @throws {SelectionError} for a source id that is not in the catalog.
 */
export function dependents(
  catalog: Catalog,
  sourceIds: readonly string[],
): ReadonlyMap<string, readonly string[]> {
  throwIfAny(unknownSources(catalog, sourceIds));
  const selected = [...new Set(sourceIds)].sort(compareStrings);
  const needs = new Map(selected.map((id): [string, string[]] => [id, []]));
  for (const id of selected) {
    const needed = new Set(requiredBy(catalog.sources, id));
    const target = amendTarget(catalog.sources, id);
    if (target !== undefined) needed.add(target);
    if (catalog.coreSourceId !== undefined && catalog.coreSourceId !== id) {
      needed.add(catalog.coreSourceId);
    }
    for (const other of needed) needs.get(other)?.push(id);
  }
  return needs;
}
