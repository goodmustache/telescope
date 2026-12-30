// The second walk of the grant graph, without what is unverified (BUILD-045).
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { type AccessGrant, holdsVerified, isUnverifiedPick } from "./access.ts";
import { GrantPath } from "./grant-path.ts";
import { pickPlacementOf, type PlacementInfo } from "./graph-placements.ts";
import {
  fixedKey,
  type GrantName,
  type GraphInput,
  type GraphRun,
  type IndexedPick,
  type Instance,
  isRepeatable,
  walkAgain,
  type WalkPlan,
} from "./graph.ts";
import {
  countsToward,
  isLineageFeat,
  pickLimit,
  timesLimit,
} from "./legality.ts";
import { type Placement, pickPlacement } from "./prerequisites.ts";
import type { SlotDef } from "./slots.ts";
import { instanceKey, limitedTo } from "./state.ts";
import type { Pick } from "./types.ts";
import { worship } from "./worship.ts";

/** What the prerequisite fixed point settled (BUILD-019). */
interface Settled {
  readonly dropped: ReadonlySet<Placement>;
  readonly unverified: ReadonlySet<Placement>;
}

/** The own names of the grants to leave out. */
function leftOut(
  first: GraphRun,
  { dropped, unverified }: Settled,
  holds: (check: PlacementInfo["check"]) => boolean,
): Set<GrantName> {
  const leave = new Set<GrantName>();
  for (const [placement, name] of first.placementNames)
    if (dropped.has(placement) || unverified.has(placement)) leave.add(name);
  // Two instances of one entity give their feats the same placements.
  for (const { name, placement } of first.instances)
    if (placement !== undefined && unverified.has(placement)) leave.add(name);
  for (const checks of [first.mergedChecks, first.refusedChecks])
    for (const [name, check] of checks) if (!holds(check)) leave.add(name);
  return leave;
}

/** A feat that stands by a pick or a fixed grant, so that it can clash with another. */
interface Claim {
  readonly path: GrantPath;
  readonly feat: Entity;
  readonly name: GrantName;
  readonly picked: boolean;
  readonly temporary: boolean;
  /** The first walk has it too. */
  readonly known: boolean;
}

/** Whether `a` stands where it clashes with `b`. */
function goesBefore(a: Claim, b: Claim): boolean {
  const rank = (c: Claim): number => (c.known ? 0 : c.picked ? 1 : 2);
  return rank(a) === rank(b) ? a.name < b.name : rank(a) < rank(b);
}

/** Claims in the order in which they go before each other, to find the first that another clashes with. */
class Claims {
  /** Those of each feat, and the first of each lineage feat. */
  private readonly feats = new Map<string, Claim[]>();
  private readonly lineage = new Map<string, Claim>();

  constructor(private readonly isLineage: (feat: Entity) => boolean) {}

  add(claim: Claim): void {
    const { feat } = claim;
    const same = this.feats.get(feat.id);
    if (same !== undefined) {
      same.push(claim);
      return;
    }
    this.feats.set(feat.id, [claim]);
    if (this.isLineage(feat)) this.lineage.set(feat.id, claim);
  }

  /** The first that goes before `claim` and can't stand beside it; what the first walk has gives way to nothing. */
  before(claim: Claim): Claim | undefined {
    const { feat } = claim;
    if (claim.known) return undefined;
    // The last of those that fill the feat's limit.
    const same = this.feats
      .get(feat.id)
      ?.filter((c) => countsToward(feat, c.temporary, claim.temporary))
      .at(timesLimit(feat) - 1);
    let other: Claim | undefined;
    if (this.isLineage(feat))
      for (const [id, c] of this.lineage)
        if (id !== feat.id) {
          other = c;
          break;
        }
    const first =
      same === undefined || (other !== undefined && goesBefore(other, same))
        ? other
        : same;
    return first !== undefined && goesBefore(first, claim) ? first : undefined;
  }
}

/** The feats that stand in `run`, by path, in the order in which they go before each other. */
function claimsOf(first: GraphRun, run: GraphRun): Map<GrantPath, Claim> {
  const before = new Set(first.instances.map((i) => i.placement));
  const names = new Set(first.instances.map((i) => i.name));
  const claims = run.instances.flatMap(
    ({ entity, name, path, placement, temporary }): Claim[] => {
      if (placement === undefined || path === undefined) return [];
      const picked = run.placements.get(placement)?.key !== undefined;
      return [
        {
          path,
          feat: entity,
          name,
          picked,
          temporary: temporary !== undefined,
          known: picked
            ? before.has(placement)
            : isRepeatable(entity)
              ? names.has(name)
              : first.fixedNames.has(
                  fixedKey(entity.id, temporary !== undefined),
                ),
        },
      ];
    },
  );
  claims.sort((a, b) => (goesBefore(a, b) ? -1 : 1));
  return new Map(claims.map((c) => [c.path, c]));
}

/**
 * The second walk, in which a feat stands at most as often as it can be taken, and one lineage feat, unless the first
 * walk has more. What the first walk has stands before what only the second makes, and of that a pick before a fixed grant.
 *
 * Which of two stands is known only once both are reached, and what gives way takes its own grants with it. So the walk
 * runs again without what gave way. If then neither the other nor a like one stands, the other needed what gave way, and
 * gives nothing instead. One that is gone only because its own grantor gave way isn't judged until that grantor is.
 * What gave way is known by its path, as another grant can take over its name, owner and placement.
 *
 * Modelling choice: the pick that applies stays, as `checkPicks` can't refuse it here.
 */
function withoutClashes(
  first: GraphRun,
  input: GraphInput,
  plan: Omit<WalkPlan, "gaveWay" | "root">,
): GraphRun {
  const lineage = new Map<Entity, boolean>();
  const isLineage = (feat: Entity): boolean => {
    const is = lineage.get(feat) ?? isLineageFeat(feat, first.state);
    lineage.set(feat, is);
    return is;
  };
  const root = new GrantPath();
  const out = new Set<GrantPath>();
  const lost = new Map<GrantPath, { claim: Claim; to: GrantPath }>();
  // Each round adds a path to `out`, which loses none, or else one to `lost`, or is the last. There are finitely many
  // paths, as nothing is granted again through its own grants, so the rounds end.
  for (;;) {
    const run = walkAgain(input, {
      ...plan,
      root,
      gaveWay: new Set([...out, ...lost.keys()]),
    });
    const claims = claimsOf(first, run);
    const standing = new Claims(isLineage);
    for (const claim of claims.values()) standing.add(claim);
    const before = lost.size;
    const gone = new Map<GrantPath, GrantPath>();
    for (const [from, { claim, to }] of lost) {
      if (claims.has(to)) continue;
      const other = standing.before(claim);
      if (other !== undefined) lost.set(from, { claim, to: other.path });
      else gone.set(from, to);
    }
    if (gone.size > 0) {
      // When each waits for another, all are taken: one has to be.
      const sure = [...gone].filter(
        ([from, to]) =>
          !to.back().some((path) => path !== from && gone.has(path)),
      );
      for (const [, to] of sure.length > 0 ? sure : gone) out.add(to);
      for (const [from, to] of gone) if (out.has(to)) lost.delete(from);
      continue;
    }
    const stands = new Claims(isLineage);
    for (const claim of claims.values()) {
      const other = stands.before(claim);
      if (other === undefined) stands.add(claim);
      else lost.set(claim.path, { claim, to: other.path });
    }
    if (lost.size === before) return run;
  }
}

/** The run without unverified grants, and without uncommon picks that `access` doesn't cover; undefined when there are none. */
export function verifiedRun(
  input: GraphInput,
  first: GraphRun,
  settled: Settled,
  access: readonly AccessGrant[] = [],
): GraphRun | undefined {
  const { dropped, unverified } = settled;
  const defs = new Map(first.defs.map((def) => [def.key, def]));
  const uncommon = (pick: Pick, def?: SlotDef): boolean =>
    isUnverifiedPick(first.state, access, pick, def);
  if (
    ![...first.placements.keys()].some((p) => unverified.has(p)) &&
    ![...first.applying].some(([key, picks]) =>
      picks.some((pick) => uncommon(pick, defs.get(key))),
    )
  )
    return undefined;

  const holds = (check: PlacementInfo["check"]): boolean =>
    holdsVerified(check, first.state);

  const presets = new Map<string, readonly Pick[]>();
  for (const { key, preset } of first.defs)
    if (preset !== undefined) presets.set(key, preset.picks);

  const applying = new Map<string, readonly IndexedPick[]>();
  for (const [key, picks] of first.applying) {
    const indexes = first.applyingIndexes.get(key) ?? [];
    applying.set(
      key,
      picks
        .map((pick, i) => ({ pick, index: indexes[i] ?? i }))
        .filter(
          ({ pick, index }) =>
            !uncommon(pick, defs.get(key)) &&
            !unverified.has(
              pickPlacement(key, index, presets.has(key) ? pick : undefined),
            ),
        ),
    );
  }

  const refusesPreset = (def: SlotDef, pick: Pick): boolean => {
    if (uncommon(pick, def)) return true;
    const placed = pickPlacementOf(input.entities, def, pick, 0);
    return (
      placed !== undefined &&
      !holds({
        ...placed.info.check,
        ...limitedTo(pickLimit(def, first.state)),
      })
    );
  };

  const plan = {
    leave: leftOut(first, settled, holds),
    dropped,
    merged: first.merged,
    owners: new Map(first.instances.map((i) => [i.name, i.owner])),
    addresses: new Map(
      [...(first.state.copies?.values() ?? [])].map((c) => [
        instanceKey(c.owner),
        c.address,
      ]),
    ),
    applying,
    presets,
    named: first.named,
    fixedNames: first.fixedNames,
    copyNames: first.copyNames,
    holds,
    refusesPreset,
  };
  const rootPicks = new Map(
    [...input.rootPicks].map(([key, picks]) => [
      key,
      picks.filter((pick) => !uncommon(pick)),
    ]),
  );
  // Modelling choice: the patron is what the character's file settled, so no other deity takes its place.
  const { patron } = worship(first.state);
  const noPatron = patron === undefined || uncommon(patron.id);
  return withoutClashes(first, { ...input, rootPicks, noPatron }, plan);
}

/**
 * The grants of the first walk that stand in the second under another name, by their names in the first, with that name:
 * a fixed feat grant that a pick took in, or a permanent copy of a feat whose temporary one is what stands without
 * anything unverified, and their own grants, those that another grant took in too (BUILD-045).
 */
function renamed(
  first: GraphRun,
  second: GraphRun,
  unverified: Settled["unverified"],
): ReadonlyMap<GrantName, GrantName> {
  const picked = (run: GraphRun, placement: Placement): boolean =>
    run.placements.get(placement)?.key !== undefined;
  const names = new Set(first.instances.map(({ name }) => name));
  const verified = new Set(second.instances.map(({ name }) => name));
  // The picks that only the second walk has. One can stand above a fixed grant of its feat that the first walk has,
  // which is then a grant cycle, and vouches for one such grant.
  const vouching = new Set(
    second.instances.flatMap(({ name, placement }) =>
      placement !== undefined && picked(second, placement) && !names.has(name)
        ? [name]
        : [],
    ),
  );
  // The temporary copies that a permanent one replaces in the first walk (BUILD-058).
  const lent = new Map<string, GrantName>();
  for (const { name, entity, owner } of first.instances)
    if (
      !isRepeatable(entity) &&
      verified.has(name) &&
      first.state.instances?.get(instanceKey(owner))?.unapplied === true
    )
      lent.set(entity.id, name);
  const standsAs = new Map<GrantName, GrantName>();
  const follow = ({ name, entity, parent, placement }: Instance): void => {
    if (verified.has(name) || standsAs.has(name)) return;
    const copy = lent.get(entity.id);
    if (copy !== undefined) {
      standsAs.set(name, copy);
      return;
    }
    const grantor = parent && standsAs.get(parent.name);
    const doubted = placement !== undefined && unverified.has(placement);
    const given =
      parent === undefined || grantor === undefined || doubted
        ? name
        : grantor + name.slice(parent.name.length);
    if (verified.has(given)) {
      standsAs.set(name, given);
      return;
    }
    const above = second.merged.get(given);
    if (
      above !== undefined &&
      placement !== undefined &&
      !picked(first, placement) &&
      vouching.delete(above)
    )
      standsAs.set(name, above);
  };
  // What is found of a grant that merged into an instance can be what the grants of that instance stand by.
  for (let found = -1; found < standsAs.size;) {
    for (const instance of first.instances) follow(instance);
    found = standsAs.size;
    if (found === 0) break;
    for (const [own, grantor] of first.mergedUnder) {
      const into = first.merged.get(own);
      const under = grantor === undefined ? undefined : standsAs.get(grantor);
      if (
        into === undefined ||
        grantor === undefined ||
        under === undefined ||
        verified.has(into) ||
        standsAs.has(into)
      )
        continue;
      const given = under + own.slice(grantor.length);
      if (verified.has(given)) standsAs.set(into, given);
    }
  }
  return standsAs;
}

/** By index in `first.instances`: whether the instance stands unverified. */
export function unverifiedAfter(
  first: GraphRun,
  second: GraphRun | undefined,
  unverified: Settled["unverified"],
): readonly boolean[] {
  if (second === undefined) return first.instances.map(() => false);
  const verified = new Set(second.instances.map(({ name }) => name));
  const standsAs = renamed(first, second, unverified);
  return first.instances.map(
    ({ name }) => !verified.has(name) && !standsAs.has(name),
  );
}

/**
 * The addresses in the first walk of the granted items that the second has at another address, with that address.
 *
 * Known limit: only the item itself is compared under its new address. Its Strikes, area attacks, Bulk line and
 * problems are compared by address alone, so they are marked unverified even when nothing in them differs, and an item
 * with Bulk gets a second, unverified line of 0. It takes a feat that grants an item as a separate copy and is held both
 * permanently, unverified, and temporarily, or feats that grant each other in a circle and lead to an item, and a pick
 * of one of them that applies only without what is unverified.
 */
export function movedCopies(
  first: GraphRun,
  second: GraphRun | undefined,
  unverified: Settled["unverified"],
): ReadonlyMap<string, string> {
  const moved = new Map<string, string>();
  if (second === undefined) return moved;
  const addresses = (run: GraphRun): ReadonlyMap<GrantName, string> => {
    const byOwner = new Map(
      [...(run.state.copies?.values() ?? [])].map((c) => [
        instanceKey(c.owner),
        c.address,
      ]),
    );
    return new Map(
      run.instances.flatMap(({ name, owner }) => {
        const address = byOwner.get(instanceKey(owner));
        return address === undefined ? [] : [[name, address] as const];
      }),
    );
  };
  const before = addresses(first);
  const after = addresses(second);
  for (const [name, under] of renamed(first, second, unverified)) {
    const from = before.get(name);
    const to = after.get(under);
    if (from !== undefined && to !== undefined) moved.set(from, to);
  }
  return moved;
}
