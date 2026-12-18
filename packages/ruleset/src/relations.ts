import type { ReleaseBundle } from "@goodmustache/sf2e-schema/ts/sf2e/v1/bundle_pb.js";
import { SourceKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/source_pb.js";
import { compareStrings } from "./strings.ts";
import {
  pinKey,
  type Relation,
  type RelationProblem,
  type ReleasePin,
  type SourceFacts,
} from "./types.ts";

/** The relation fields that name other sources. */
const LINKS = ["requires", "amends", "revises"] as const;

/** Whether sources of `kind` amend another source. */
export const isAmending = (kind: SourceKind): boolean =>
  kind === SourceKind.ERRATA || kind === SourceKind.FAQ;

/** The source that an errata or FAQ amends, when it names one in `sources` other than itself. */
export function amendTarget(
  sources: ReadonlyMap<string, SourceFacts>,
  sourceId: string,
): string | undefined {
  const facts = sources.get(sourceId);
  if (facts === undefined || !isAmending(facts.kind)) return undefined;
  const { amends } = facts;
  return amends !== undefined && amends !== sourceId && sources.has(amends)
    ? amends
    : undefined;
}

function factsOf(bundle: ReleaseBundle): SourceFacts {
  const {
    kind = SourceKind.UNSPECIFIED,
    core = false,
    requires = [],
    amends = "",
    revises = [],
  } = bundle.source ?? {};
  return {
    kind,
    core,
    requires: [...requires],
    ...(amends === "" ? {} : { amends }),
    revises: [...revises],
  };
}

/** The ids that `facts` names in `link`. */
const linked = (
  facts: SourceFacts,
  link: (typeof LINKS)[number],
): readonly string[] =>
  link === "amends"
    ? facts.amends === undefined
      ? []
      : [facts.amends]
    : facts[link];

/** The relation fields of `facts` in a form that ignores the order of the lists. */
const relationKey = (facts: SourceFacts): string =>
  JSON.stringify([
    facts.core,
    facts.requires.toSorted(compareStrings),
    facts.amends ?? "",
    facts.revises.toSorted(compareStrings),
  ]);

/**
 * Whether `release` may supersede `target`.
 *
 * Modelling choice: a later printing may name only its own source's releases,
 * or those of an errata or FAQ that amends its source, so that it applies after
 * the errata it incorporates (RULING-026).
 */
export function allowedSupersedes(
  release: ReleasePin,
  target: ReleasePin,
  sources: ReadonlyMap<string, SourceFacts>,
): boolean {
  if (release.sourceId === target.sourceId) return true;
  const facts = sources.get(target.sourceId);
  return (
    facts !== undefined &&
    isAmending(facts.kind) &&
    facts.amends === release.sourceId
  );
}

/** The strongly connected groups of more than one source, each sorted, in no set order. */
function cycles(edges: ReadonlyMap<string, readonly string[]>): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const found: string[][] = [];
  const visit = (id: string): void => {
    index.set(id, index.size);
    low.set(id, index.get(id)!);
    stack.push(id);
    onStack.add(id);
    for (const next of edges.get(id) ?? []) {
      if (!index.has(next)) {
        visit(next);
        low.set(id, Math.min(low.get(id)!, low.get(next)!));
      } else if (onStack.has(next)) {
        low.set(id, Math.min(low.get(id)!, index.get(next)!));
      }
    }
    if (low.get(id) !== index.get(id)) return;
    const group: string[] = [];
    for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
      onStack.delete(member);
      group.push(member);
      if (member === id) break;
    }
    if (group.length > 1) found.push(group.toSorted(compareStrings));
  };
  for (const id of edges.keys()) if (!index.has(id)) visit(id);
  return found;
}

/**
 * Each source's facts, from its latest release, the core source, and every
 * relation problem, sorted by source id, relation and message. The order of
 * `bundles` does not matter; each source's latest release is assumed unique.
 *
 * Modelling choice: relation fields describe a source, not a printing, so the
 * latest release speaks for it, and mistakes are problems rather than errors,
 * so that one data mistake never refuses a whole catalog (RULING-026).
 *
 * A `supersedes` that names a source outside `bundles` is skipped here:
 * `createCatalog` refuses it first. `amends` on a source that is not an errata
 * or FAQ is not a problem here: the schema's validation covers it.
 */
export function sourceFacts(bundles: readonly ReleaseBundle[]): {
  sources: Map<string, SourceFacts>;
  coreSourceId?: string;
  problems: RelationProblem[];
} {
  const bySource = new Map<string, ReleaseBundle[]>();
  for (const bundle of bundles) {
    const sourceId = bundle.release?.sourceId ?? "";
    const releases = bySource.get(sourceId);
    if (releases === undefined) bySource.set(sourceId, [bundle]);
    else releases.push(bundle);
  }
  const dateOf = (b: ReleaseBundle): string => b.release?.releaseDate ?? "";
  const sources = new Map<string, SourceFacts>();
  const problems: RelationProblem[] = [];
  const report = (
    sourceId: string,
    relation: Relation,
    message: string,
  ): void => {
    problems.push({ sourceId, relation, message });
  };

  for (const [sourceId, releases] of bySource) {
    const sorted = releases.toSorted((a, b) =>
      compareStrings(dateOf(a), dateOf(b)),
    );
    const latest = sorted.at(-1)!;
    const facts = factsOf(latest);
    sources.set(sourceId, facts);
    const differing = sorted.filter(
      (b) => relationKey(factsOf(b)) !== relationKey(facts),
    );
    if (differing.length > 0) {
      const labels = differing.map(
        (b) => `\`${pinKey({ sourceId, releaseDate: dateOf(b) })}\``,
      );
      const latestLabel = pinKey({ sourceId, releaseDate: dateOf(latest) });
      report(
        sourceId,
        "mismatch",
        `${labels.join(", ")} carry relation fields other than the latest release \`${latestLabel}\`'s`,
      );
    }
  }

  const cores = [...sources].filter(([, f]) => f.core).map(([id]) => id);
  if (cores.length > 1) {
    const list = cores.toSorted(compareStrings).join(", ");
    for (const id of cores)
      report(id, "core", `is one of several core sources: ${list}`);
  }

  const edges = new Map<string, string[]>();
  for (const [sourceId, facts] of sources) {
    const targets: string[] = [];
    for (const link of LINKS) {
      for (const target of linked(facts, link)) {
        if (target === sourceId) report(sourceId, link, `${link} itself`);
        else if (!sources.has(target)) {
          report(
            sourceId,
            link,
            `${link} \`${target}\`, which is not in the catalog`,
          );
        } else targets.push(target);
      }
    }
    edges.set(sourceId, targets);
    if (facts.core && LINKS.some((link) => linked(facts, link).length > 0)) {
      report(
        sourceId,
        "core",
        "is the core source but declares requires, amends or revises",
      );
    }
    if (isAmending(facts.kind) && facts.amends === undefined) {
      report(
        sourceId,
        "amends",
        "is an errata or FAQ that names no source it amends",
      );
    }
  }
  for (const group of cycles(edges)) {
    for (const id of group)
      report(id, "cycle", `relation cycle: ${group.join(", ")}`);
  }

  for (const bundle of bundles) {
    const {
      sourceId = "",
      releaseDate = "",
      supersedes = [],
    } = bundle.release ?? {};
    const release = { sourceId, releaseDate };
    for (const {
      sourceId: targetSource,
      releaseDate: targetDate,
    } of supersedes) {
      const target = { sourceId: targetSource, releaseDate: targetDate };
      if (
        !sources.has(targetSource) ||
        allowedSupersedes(release, target, sources)
      )
        continue;
      report(
        sourceId,
        "supersedes",
        `\`${pinKey(release)}\` supersedes \`${pinKey(target)}\`, which is neither of the same source nor of an errata or FAQ that amends it`,
      );
    }
  }

  const unique = new Map(
    problems.map((p) => [
      JSON.stringify([p.sourceId, p.relation, p.message]),
      p,
    ]),
  );
  const sortedProblems = [...unique.values()].toSorted(
    (a, b) =>
      compareStrings(a.sourceId, b.sourceId) ||
      compareStrings(a.relation, b.relation) ||
      compareStrings(a.message, b.message),
  );
  return {
    sources,
    ...(cores.length === 1 ? { coreSourceId: cores[0]! } : {}),
    problems: sortedProblems,
  };
}
