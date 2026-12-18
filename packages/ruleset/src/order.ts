import type { ReleaseBundle } from "@goodmustache/sf2e-schema/ts/sf2e/v1/bundle_pb.js";
import { SourceKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/source_pb.js";
import { allowedSupersedes } from "./relations.ts";
import { compareStrings } from "./strings.ts";
import {
  pinKey,
  type RelationProblem,
  type ReleasePin,
  type SourceFacts,
} from "./types.ts";

/** Source kinds in the order their releases of one date apply. */
const KIND_ORDER: readonly SourceKind[] = [
  SourceKind.RULEBOOK,
  SourceKind.ADVENTURE,
  SourceKind.SCENARIO,
  SourceKind.GUIDE,
  SourceKind.ERRATA,
  SourceKind.FAQ,
];

/**
 * Identifies a pin even when its parts are unchecked: unlike `pinKey`, different
 * pins never share a key.
 */
export function uncheckedPinKey({ sourceId, releaseDate }: ReleasePin): string {
  return JSON.stringify([sourceId, releaseDate]);
}

interface Node {
  readonly bundle: ReleaseBundle;
  /** The `uncheckedPinKey` of the release. */
  readonly key: string;
  /** The `pinKey` of the release, for messages. */
  readonly label: string;
  readonly sourceId: string;
  readonly date: string;
  readonly rank: number;
  /** The keys of the releases this one directly supersedes. */
  readonly supersedes: ReadonlySet<string>;
}

function nodeOf(bundle: ReleaseBundle): Node {
  const {
    sourceId = "",
    releaseDate: date = "",
    supersedes = [],
  } = bundle.release ?? {};
  return {
    bundle,
    key: uncheckedPinKey({ sourceId, releaseDate: date }),
    label: pinKey({ sourceId, releaseDate: date }),
    sourceId,
    date,
    rank: KIND_ORDER.indexOf(bundle.source?.kind ?? SourceKind.UNSPECIFIED),
    supersedes: new Set(supersedes.map(uncheckedPinKey)),
  };
}

/** The order of two releases when neither supersedes the other. */
function compareNodes(a: Node, b: Node): number {
  return (
    compareStrings(a.date, b.date) ||
    a.rank - b.rank ||
    compareStrings(a.sourceId, b.sourceId)
  );
}

/** The keys in `nodes` that `from` supersedes, directly or transitively. */
function supersededBy(
  from: Node,
  nodes: ReadonlyMap<string, Node>,
): Set<string> {
  const reached = new Set<string>();
  const stack = [from];
  for (let node = stack.pop(); node !== undefined; node = stack.pop()) {
    for (const key of node.supersedes) {
      const next = nodes.get(key);
      if (next === undefined || reached.has(key)) continue;
      reached.add(key);
      stack.push(next);
    }
  }
  return reached;
}

/**
 * One problem for each cycle among the `supersedes` references of `bundles`,
 * which may also hold releases outside any cycle. Assumes unique
 * `sourceId@releaseDate` keys, and ignores superseded releases that are not in
 * `bundles`.
 */
export function supersedesCycles(bundles: readonly ReleaseBundle[]): string[] {
  return cycleProblems(new Map(bundles.map(nodeOf).map((n) => [n.key, n])));
}

function cycleProblems(nodes: ReadonlyMap<string, Node>): string[] {
  const reach = new Map(
    [...nodes].map(([key, node]) => [key, supersededBy(node, nodes)]),
  );
  const reported = new Set<string>();
  const problems: string[] = [];
  for (const [key, reached] of reach) {
    if (reported.has(key) || !reached.has(key)) continue;
    const members = [...reach.keys()].filter(
      (k) => reached.has(k) && reach.get(k)?.has(key),
    );
    for (const member of members) reported.add(member);
    const labels = members.map((member) => nodes.get(member)!.label);
    problems.push(`${labels[0]}: supersedes cycle: ${labels.join(", ")}`);
  }
  return problems;
}

/** The relation fields that order releases. */
type Facts = {
  sources: ReadonlyMap<string, SourceFacts>;
  coreSourceId?: string;
};

/**
 * The sources whose releases `sourceId`'s releases follow: those it requires,
 * amends or revises, directly or transitively, and the core source for any
 * other source. Skips its own and unknown ids.
 */
function relatedSources(
  sourceId: string,
  { sources, coreSourceId }: Facts,
): Set<string> {
  const reached = new Set<string>();
  const stack = [sourceId];
  for (let id = stack.pop(); id !== undefined; id = stack.pop()) {
    const facts = sources.get(id);
    if (facts === undefined) continue;
    const links = [
      ...facts.requires,
      ...(facts.amends === undefined ? [] : [facts.amends]),
    ];
    if (coreSourceId !== undefined && !facts.core) links.push(coreSourceId);
    for (const next of [...links, ...facts.revises]) {
      if (next === sourceId || reached.has(next) || !sources.has(next))
        continue;
      reached.add(next);
      stack.push(next);
    }
  }
  return reached;
}

/**
 * The relation edges: for each key, the keys of the releases dated on or
 * before it of its related sources, without those that supersede it.
 *
 * Modelling choice: a release follows what its source builds on as of its
 * date, so an errata follows the printing it amends and a later printing that
 * incorporates the errata follows the errata, and where the two disagree on
 * one date the explicit `supersedes` wins (RULING-026).
 */
function relationEdges(
  nodes: ReadonlyMap<string, Node>,
  facts: Facts,
): Map<string, Set<string>> {
  const bySource = Map.groupBy(nodes.values(), (n) => n.sourceId);
  const superseded = new Map<string, Set<string>>();
  const supersedes = (node: Node, key: string): boolean => {
    let reached = superseded.get(node.key);
    if (reached === undefined) {
      reached = supersededBy(node, nodes);
      superseded.set(node.key, reached);
    }
    return reached.has(key);
  };
  const related = new Map<string, Set<string>>();
  const edges = new Map<string, Set<string>>();
  for (const node of nodes.values()) {
    let sourceIds = related.get(node.sourceId);
    if (sourceIds === undefined) {
      sourceIds = relatedSources(node.sourceId, facts);
      related.set(node.sourceId, sourceIds);
    }
    const before = new Set<string>();
    for (const sourceId of sourceIds) {
      for (const other of bySource.get(sourceId) ?? []) {
        if (other.date > node.date || supersedes(other, node.key)) continue;
        before.add(other.key);
      }
    }
    edges.set(node.key, before);
  }
  return edges;
}

/** The strongly connected groups of more than one key, in no set order. */
function components(
  edges: ReadonlyMap<string, ReadonlySet<string>>,
): string[][] {
  const index = new Map<string, number>();
  const low = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const found: string[][] = [];
  const visit = (key: string): void => {
    index.set(key, index.size);
    low.set(key, index.get(key)!);
    stack.push(key);
    onStack.add(key);
    for (const next of edges.get(key) ?? []) {
      if (!index.has(next)) {
        visit(next);
        low.set(key, Math.min(low.get(key)!, low.get(next)!));
      } else if (onStack.has(next)) {
        low.set(key, Math.min(low.get(key)!, index.get(next)!));
      }
    }
    if (low.get(key) !== index.get(key)) return;
    const group: string[] = [];
    for (let member = stack.pop(); member !== undefined; member = stack.pop()) {
      onStack.delete(member);
      group.push(member);
      if (member === key) break;
    }
    if (group.length > 1) found.push(group);
  };
  for (const key of edges.keys()) if (!index.has(key)) visit(key);
  return found;
}

/**
 * Orders releases: each after every release it supersedes, and after the
 * releases dated on or before it of each source it requires, amends or
 * revises, directly or transitively, with the core source required by every
 * other source; otherwise by date, source kind and source id. Assumes unique
 * `sourceId@releaseDate` keys and no `supersedes` cycle (see
 * `supersedesCycles`), and ignores superseded releases that are not in
 * `bundles`. The problems are the cycles that relation edges take part in,
 * one for each source in one, sorted by source id and message; their relation
 * edges are dropped.
 */
export function orderReleases(
  bundles: readonly ReleaseBundle[],
  facts: Facts,
): { order: ReleaseBundle[]; problems: RelationProblem[] } {
  // Modelling choice: a `supersedes` reference outside the allowed set is a
  // relation problem, so it orders nothing (RULING-026).
  const allowed = (node: Node): Node => {
    const pin = { sourceId: node.sourceId, releaseDate: node.date };
    const targets = (node.bundle.release?.supersedes ?? []).filter((target) =>
      allowedSupersedes(pin, target, facts.sources),
    );
    return { ...node, supersedes: new Set(targets.map(uncheckedPinKey)) };
  };
  const sorted = bundles.map((b) => allowed(nodeOf(b))).toSorted(compareNodes);
  const nodes = new Map(sorted.map((n) => [n.key, n]));
  const relations = relationEdges(nodes, facts);
  const all = new Map(
    [...nodes].map(([key, n]) => [
      key,
      new Set([...n.supersedes, ...relations.get(key)!]),
    ]),
  );
  const problems: RelationProblem[] = [];
  // Supersedes edges form no cycle, so every cycle left has a relation edge.
  for (const group of components(all)) {
    const members = new Set(group);
    for (const key of group) {
      const before = relations.get(key)!;
      for (const other of before) if (members.has(other)) before.delete(other);
    }
    const labels = group.map((key) => nodes.get(key)!).toSorted(compareNodes);
    const message = `release order cycle: ${labels.map((n) => n.label).join(", ")}`;
    for (const sourceId of new Set(labels.map((n) => n.sourceId))) {
      problems.push({ sourceId, relation: "cycle", message });
    }
  }

  const order: ReleaseBundle[] = [];
  const isReady = (node: Node): boolean =>
    [...node.supersedes, ...relations.get(node.key)!].every(
      (key) => !nodes.has(key),
    );
  for (;;) {
    // `nodes` keeps the sorted order, so the first ready release is the smallest.
    const next = [...nodes.values()].find(isReady);
    if (next === undefined) break;
    nodes.delete(next.key);
    order.push(next.bundle);
  }
  return {
    order,
    problems: problems.toSorted(
      (a, b) =>
        compareStrings(a.sourceId, b.sourceId) ||
        compareStrings(a.message, b.message),
    ),
  };
}
