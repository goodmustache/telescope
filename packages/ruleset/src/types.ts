import type { ReleaseBundle } from "@goodmustache/sf2e-schema/ts/sf2e/v1/bundle_pb.js";
import type { Provenance } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import type { SourceKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/source_pb.js";

/** An exact release of a source. */
export interface ReleasePin {
  readonly sourceId: string;
  /** `YYYY-MM-DD`. */
  readonly releaseDate: string;
}

/** The text form of a pin, `sourceId@releaseDate`. */
export function pinKey(pin: ReleasePin): string {
  return `${pin.sourceId}@${pin.releaseDate}`;
}

export interface CatalogRelease {
  readonly pin: ReleasePin;
  /** `pinKey(pin)`. */
  readonly key: string;
  /** Position in catalog order. */
  readonly index: number;
  readonly bundle: ReleaseBundle;
}

/** A source's kind and relation fields, as its latest release in the catalog gives them. */
export interface SourceFacts {
  readonly kind: SourceKind;
  /** Whether every selection includes this source. */
  readonly core: boolean;
  /** The sources this one depends on, beyond the core source, as declared. */
  readonly requires: readonly string[];
  /** The source this errata or FAQ corrects, as declared; absent when empty. */
  readonly amends?: string;
  /** The sources this one replaces entity by entity, as declared. */
  readonly revises: readonly string[];
}

/** The relation that a `RelationProblem` concerns. */
export type Relation =
  "core" | "requires" | "amends" | "revises" | "supersedes" | "cycle" | "mismatch";

/** A mistake in the sources' relations, which resolution reports instead of throwing. */
export interface RelationProblem {
  readonly sourceId: string;
  readonly relation: Relation;
  readonly message: string;
}

/** Every published release, parsed, checked and ordered. */
export interface Catalog {
  /** In catalog order. */
  readonly releases: readonly CatalogRelease[];
  readonly byKey: ReadonlyMap<string, CatalogRelease>;
  /** The releases that define each entity id, in catalog order. */
  readonly definers: ReadonlyMap<string, readonly CatalogRelease[]>;
  /** Each source's facts, from its latest release. */
  readonly sources: ReadonlyMap<string, SourceFacts>;
  /** The core source; absent when there is none, or more than one. */
  readonly coreSourceId?: string;
  /** Sorted by source id, then relation. */
  readonly relationProblems: readonly RelationProblem[];
}

/** Why completion added a release. */
export type AddReason =
  "supersedes" | "override-target" | "reference" | "earlier-release" | "as-of";

export interface AddedRelease {
  readonly pin: ReleasePin;
  /** The release that needed it. */
  readonly from: ReleasePin;
  readonly reason: AddReason;
  /** The required entity. */
  readonly entityId?: string;
  /** The entity that refers to `entityId`. */
  readonly referrerId?: string;
}

export interface Selection {
  /** In catalog order, without repeats. */
  readonly pins: readonly ReleasePin[];
  /** The pins that completion added, in catalog order. */
  readonly added: readonly AddedRelease[];
}

/** One release's change to an entity. */
export interface Contribution {
  readonly pin: ReleasePin;
  readonly op: "define" | "replace" | "patch" | "remove";
  /** The patched paths, in lowerCamelCase. */
  readonly paths?: readonly string[];
  readonly reason?: string;
  readonly errataRef?: string;
  /** The provenance of the contributed entity. */
  readonly provenance?: Provenance;
}

export interface ResolvedEntity {
  readonly entity: Entity;
  /** Oldest first. */
  readonly history: readonly Contribution[];
}

export interface RemovedEntity {
  /** The entity's form when it was removed. */
  readonly last: Entity;
  /** Oldest first, ending with the `remove`. */
  readonly history: readonly Contribution[];
}

/** A release's problem with an entity. */
export interface EntityGap {
  readonly kind: "override-target" | "patch-base" | "reference" | "collision" | "scope";
  readonly pin: ReleasePin;
  /** The missing, patched, colliding or out-of-scope entity. */
  readonly entityId: string;
  /** The entity that refers to `entityId`. */
  readonly referrerId?: string;
  /** For a collision, the owner's latest release that defined `entityId`. */
  readonly otherPin?: ReleasePin;
}

/** A selected source's `RelationProblem`. */
export interface RelationGap {
  readonly kind: "relation";
  readonly sourceId: string;
  readonly relation: Relation;
  readonly message: string;
}

export type Gap = EntityGap | RelationGap;

export interface Ruleset {
  readonly selection: Selection;
  /** The selected releases, in catalog order. */
  readonly releases: readonly ReleaseBundle[];
  readonly entities: ReadonlyMap<string, ResolvedEntity>;
  readonly removed: ReadonlyMap<string, RemovedEntity>;
  readonly gaps: readonly Gap[];
}

/** The most problems that an error message lists. */
const MAX_LISTED = 1000;
/** The most characters of a problem that an error message shows. */
const MAX_SHOWN = 1000;

/**
 * An error message of `title` and one line per problem. Its length is bounded,
 * because building a string longer than the engine allows throws a RangeError.
 */
function messageOf(title: string, problems: readonly string[]): string {
  const listed = problems
    .slice(0, MAX_LISTED)
    .map((p) => (p.length > MAX_SHOWN ? `${p.slice(0, MAX_SHOWN)}…` : p));
  const leftOut = problems.length - listed.length;
  return [`${title}:`, ...listed, ...(leftOut > 0 ? [`and ${leftOut} more`] : [])].join("\n");
}

/** The published bundles do not form a valid catalog. */
export class CatalogError extends Error {
  override readonly name = "CatalogError";
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(messageOf("invalid catalog", problems));
    this.problems = [...problems];
  }
}

/** A selection names something the catalog does not have, or is malformed. */
export class SelectionError extends Error {
  override readonly name = "SelectionError";
  readonly problems: readonly string[];

  constructor(problems: readonly string[]) {
    super(messageOf("invalid selection", problems));
    this.problems = [...problems];
  }
}
