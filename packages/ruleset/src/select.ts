import { isReleaseDate } from "./catalog.ts";
import { type FoldResult, foldReleases } from "./fold.ts";
import { compareStrings } from "./strings.ts";
import { entityRefs } from "./refs.ts";
import {
  type AddedRelease,
  type AddReason,
  type Catalog,
  type CatalogRelease,
  pinKey,
  type ReleasePin,
  type Selection,
  SelectionError,
} from "./types.ts";

/** Why a release is needed, and by which one. */
interface Cause {
  readonly reason: AddReason;
  readonly from: CatalogRelease;
  readonly entityId?: string;
  readonly referrerId?: string;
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
  /** What stays unmet because no release qualifies for addition. */
  readonly unmet: readonly Unmet[];
}

/** Reasons from first to last, when a release qualifies several ways. */
const REASON_ORDER: readonly AddReason[] = [
  "supersedes",
  "earlier-release",
  "override-target",
  "reference",
  "as-of",
];

function compareCauses(a: Cause, b: Cause): number {
  return (
    REASON_ORDER.indexOf(a.reason) - REASON_ORDER.indexOf(b.reason) ||
    a.from.index - b.from.index ||
    compareStrings(a.entityId ?? "", b.entityId ?? "") ||
    compareStrings(a.referrerId ?? "", b.referrerId ?? "")
  );
}

function selectedReleases({ catalog, selected }: Draft): CatalogRelease[] {
  return catalog.releases.filter((r) => selected.has(r));
}

function selectionOf(draft: Draft): Selection {
  const releases = selectedReleases(draft);
  const added = releases.flatMap((release): AddedRelease[] => {
    const cause = draft.added.get(release);
    return cause === undefined ? [] : [{ ...cause, pin: release.pin, from: cause.from.pin }];
  });
  return { pins: releases.map((r) => r.pin), added };
}

/** Adds the candidates that are not selected, each with its first cause. Whether it added any. */
function add(draft: Draft, candidates: readonly Candidate[]): boolean {
  const causes = new Map<CatalogRelease, Cause>();
  for (const { release, cause } of candidates) {
    if (draft.selected.has(release)) continue;
    const other = causes.get(release);
    if (other === undefined || compareCauses(cause, other) < 0) causes.set(release, cause);
  }
  for (const [release, cause] of causes) {
    draft.selected.add(release);
    draft.added.set(release, cause);
  }
  return causes.size > 0;
}

/** The releases of the same source as `release`. */
function siblings({ catalog }: Draft, release: CatalogRelease): CatalogRelease[] {
  return catalog.releases.filter((r) => r.pin.sourceId === release.pin.sourceId);
}

/** Stage 1: what selected releases supersede, and what comes before added ones. */
function releaseCandidates(draft: Draft): Candidate[] {
  const candidates: Candidate[] = [];
  for (const from of draft.selected) {
    for (const ref of from.bundle.release?.supersedes ?? []) {
      const release = draft.catalog.byKey.get(pinKey(ref));
      if (release) candidates.push({ release, cause: { reason: "supersedes", from } });
    }
  }
  for (const from of draft.added.keys()) {
    for (const release of siblings(draft, from)) {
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
function unmetReferences({ catalog }: Draft, { entities }: FoldResult): Unmet[] {
  const unmet: Unmet[] = [];
  for (const [referrerId, { entity, history }] of entities) {
    const missing = [...entityRefs(entity)].filter((id) => !entities.has(id));
    const last = history.at(-1);
    const from = last && catalog.byKey.get(pinKey(last.pin));
    if (from === undefined) continue;
    for (const entityId of missing) unmet.push({ reason: "reference", from, entityId, referrerId });
  }
  return unmet;
}

/** The latest definer that each unmet need allows, selected or not. */
function definers({ catalog }: Draft, unmet: readonly Unmet[]): Candidate[] {
  return unmet.flatMap((cause) => {
    // A reference may be defined in the release that needs it. An override's
    // target must be defined before it.
    const bound = cause.reason === "reference" ? cause.from.index : cause.from.index - 1;
    const release = catalog.definers.get(cause.entityId)?.findLast((d) => d.index <= bound);
    return release === undefined ? [] : [{ release, cause }];
  });
}

/** Completes a draft. A stage runs only when the stages before it add nothing. */
function completeDraft(draft: Draft): Completed {
  for (;;) {
    if (add(draft, releaseCandidates(draft))) continue;
    const fold = foldReleases(selectedReleases(draft), draft.catalog.sources);
    const targets = unmetTargets(fold);
    if (add(draft, definers(draft, targets))) continue;
    const references = unmetReferences(draft, fold);
    if (add(draft, definers(draft, references))) continue;
    return { selection: selectionOf(draft), fold, unmet: [...targets, ...references] };
  }
}

/** Throws `problems`, if there are any, sorted so that the input's order does not matter. */
function throwIfAny(problems: readonly string[]): void {
  if (problems.length > 0) throw new SelectionError([...new Set(problems)].sort(compareStrings));
}

/** `completeSelection`, with the fold of the completed selection. */
export function completePins(catalog: Catalog, pins: readonly ReleasePin[]): Completed {
  const selected = new Set<CatalogRelease>();
  const problems: string[] = [];
  for (const pin of pins) {
    // Only a pin with a release date has an unambiguous key.
    const release = isReleaseDate(pin.releaseDate) ? catalog.byKey.get(pinKey(pin)) : undefined;
    if (release === undefined) problems.push(`release \`${pinKey(pin)}\` is not in the catalog`);
    else selected.add(release);
  }
  throwIfAny(problems);
  return completeDraft({ catalog, selected, added: new Map() });
}

/**
 * Adds the releases that `pins` depend on.
 *
 * @throws {SelectionError} for a pin that is not in the catalog.
 */
export function completeSelection(catalog: Catalog, pins: readonly ReleasePin[]): Selection {
  return completePins(catalog, pins).selection;
}

/**
 * Pins every release of the named sources up to `asOf` (`YYYY-MM-DD`), or every
 * release without it, and adds what they depend on. An added source's other
 * releases up to `asOf` are added with it.
 *
 * @throws {SelectionError} for an unknown source id or a malformed `asOf`.
 */
export function chooseReleases(
  catalog: Catalog,
  options: { readonly sourceIds: readonly string[]; readonly asOf?: string },
): Selection {
  const { sourceIds, asOf } = options;
  const known = new Set(catalog.releases.map((r) => r.pin.sourceId));
  throwIfAny([
    ...(asOf === undefined || isReleaseDate(asOf) ? [] : [`asOf \`${asOf}\` is not YYYY-MM-DD`]),
    ...sourceIds
      .filter((id) => !known.has(id))
      .map((id) => `source \`${id}\` is not in the catalog`),
  ]);

  const named = new Set(sourceIds);
  const inTime = ({ pin }: CatalogRelease) => asOf === undefined || pin.releaseDate <= asOf;
  const selected = catalog.releases.filter((r) => named.has(r.pin.sourceId) && inTime(r));
  const draft: Draft = { catalog, selected: new Set(selected), added: new Map() };
  for (;;) {
    const { selection } = completeDraft(draft);
    const candidates = [...draft.added.keys()].flatMap((from) =>
      siblings(draft, from)
        .filter(inTime)
        .map((release): Candidate => ({ release, cause: { reason: "as-of", from } })),
    );
    if (!add(draft, candidates)) return selection;
  }
}
