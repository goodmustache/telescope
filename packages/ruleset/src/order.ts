import type { ReleaseBundle } from "@goodmustache/sf2e-schema/ts/sf2e/v1/bundle_pb.js";
import { SourceKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/source_pb.js";
import { pinKey, type ReleasePin } from "./types.ts";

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
  const { sourceId = "", releaseDate: date = "", supersedes = [] } = bundle.release ?? {};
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

/** Compares by code unit. */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The order of two releases when neither supersedes the other. */
function compareNodes(a: Node, b: Node): number {
  return (
    compareStrings(a.date, b.date) || a.rank - b.rank || compareStrings(a.sourceId, b.sourceId)
  );
}

/** The keys in `nodes` that `from` supersedes, directly or transitively. */
function supersededBy(from: Node, nodes: ReadonlyMap<string, Node>): Set<string> {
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

/** One problem for each cycle among `nodes`, which may also hold releases outside any cycle. */
function cycleProblems(nodes: ReadonlyMap<string, Node>): string[] {
  const reach = new Map([...nodes].map(([key, node]) => [key, supersededBy(node, nodes)]));
  const reported = new Set<string>();
  const problems: string[] = [];
  for (const [key, reached] of reach) {
    if (reported.has(key) || !reached.has(key)) continue;
    const members = [...reach.keys()].filter((k) => reached.has(k) && reach.get(k)?.has(key));
    for (const member of members) reported.add(member);
    const labels = members.map((member) => nodes.get(member)!.label);
    problems.push(`${labels[0]}: supersedes cycle: ${labels.join(", ")}`);
  }
  return problems;
}

/**
 * Orders releases: each after every release it supersedes, then by date, source
 * kind and source id. Assumes unique `sourceId@releaseDate` keys, and ignores
 * superseded releases that are not in `bundles`. The problems are the cycles;
 * the order leaves out the releases in or after one.
 */
export function orderReleases(bundles: readonly ReleaseBundle[]): {
  order: ReleaseBundle[];
  problems: string[];
} {
  const sorted = bundles.map(nodeOf).toSorted(compareNodes);
  const order: ReleaseBundle[] = [];
  const remaining = new Map(sorted.map((n) => [n.key, n]));
  const isReady = (node: Node): boolean => [...node.supersedes].every((key) => !remaining.has(key));
  for (;;) {
    // `remaining` keeps the sorted order, so the first ready release is the smallest.
    const next = [...remaining.values()].find(isReady);
    if (next === undefined) break;
    remaining.delete(next.key);
    order.push(next.bundle);
  }
  return { order, problems: cycleProblems(remaining) };
}
