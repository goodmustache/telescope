// The prerequisite and option-condition drop-out fixed point (BUILD-017, BUILD-019; RULING-007).
import type { Predicate } from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import { compareStrings } from "./keys.ts";
import { evaluate, isMonotone, type Truth } from "./predicate.ts";
import type { TemporaryLimit } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import { type Owner, type State, supporting } from "./state.ts";
import type { Pick } from "./types.ts";

/**
 * A placement the fixed point judges. `<choice key>#<pick index>` is a picked feat, or a pick of an option-list
 * choice whose option has a `when`; a pick that a preset fills has `=<the pick as JSON>` after it. A granted feat is `<grantor's placement, or the grantor's id when it is not a
 * feat>/<effect id>#<n>`, n its index in that effect's granted ids. One repeatable feat in two slots is judged per
 * placement.
 */
export type Placement = string;

/**
 * Why a placement dropped: `pool` when an ancestry-slot feat is outside the feat pool, `prerequisite` when a feat's
 * monotone prerequisite is false, `when` when an option pick's monotone `when` is false.
 */
export type DropReason = "pool" | "prerequisite" | "when";

/**
 * The placement of pick `index` of the choice keyed `choiceKey`. `preset` is the pick when a preset fills the choice:
 * grants with other presets can open a choice under the same key, so there the index alone names no one pick.
 */
export function pickPlacement(
  choiceKey: string,
  index: number,
  preset?: Pick,
): Placement {
  const placement = `${choiceKey}#${index}`;
  return preset === undefined
    ? placement
    : `${placement}=${JSON.stringify(preset)}`;
}

/**
 * The placement of the `n`th id that effect `effectId` grants; `grantor` is the grantor's placement, or its entity
 * id when it is not a feat. Two placements of one repeatable feat therefore give their grants distinct placements.
 */
export function grantedPlacement(
  grantor: Placement,
  effectId: string,
  n: number,
): Placement {
  return `${grantor}/${effectId}#${n}`;
}

/** What `keepPlacement` and `nonMonotonePlacement` judge for one placement. */
export interface PlacementCheck {
  /** The instance whose local choice ids the predicate reads: the feat itself, or the choice's grantor. */
  readonly owner: Owner;
  /** `prerequisite` for a feat, `when` for an option pick. */
  readonly reason: "prerequisite" | "when";
  /** The feat id, for a feat placement. */
  readonly featId?: string;
  /** The feat's prerequisite, or the picked option's `when`. */
  readonly predicate?: Predicate;
  /** The feat sits in an ancestry slot, so it must carry a feat-pool trait. */
  readonly ancestrySlot: boolean;
  /** The feat has `prerequisitesText` but no structured prerequisite. */
  readonly textOnly: boolean;
  /** An `ignorePrerequisites` grant placed the feat. */
  readonly ignorePrerequisites: boolean;
  /** The limit of the pick or grant, unset for a permanent one: what is judged reads only what can support it (BUILD-058). */
  readonly temporary?: TemporaryLimit;
}

/**
 * A `keep` for `fixedPoint`: the pool first (`inPool`, ancestry slots only), then a monotone prerequisite or `when`
 * read on the final state; a non-monotone one is left to `nonMonotonePlacement`. A situational check, or a
 * prerequisite given only as text, keeps the placement as `"situational"`.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Versatile Heritages › Playing a Versatile Heritage
 */
export function keepPlacement(
  check: PlacementCheck,
  state: State,
  inPool: (featId: string, state: State) => boolean,
): true | "situational" | DropReason {
  const read = supporting(state, check.temporary);
  if (
    check.ancestrySlot &&
    check.featId !== undefined &&
    !inPool(check.featId, read)
  ) {
    return "pool";
  }
  if (check.ignorePrerequisites) return true;
  if (check.predicate === undefined)
    return check.textOnly ? "situational" : true;
  if (!isMonotone(check.predicate)) return true;
  const truth = evaluate(check.predicate, read, Infinity, check.owner);
  return truth === false ? check.reason : truth === true ? true : "situational";
}

/** The verdict of `keepPlacement` when it reads nothing of the state; undefined when it does. */
export function verdictWithoutState(
  check: PlacementCheck,
): true | "situational" | undefined {
  if (check.ancestrySlot) return undefined;
  if (check.ignorePrerequisites) return true;
  if (check.predicate !== undefined) return undefined;
  return check.textOnly ? "situational" : true;
}

/** A `nonMonotone` for `fixedPoint`: a non-monotone prerequisite or `when` read on the final state, else true. */
export function nonMonotonePlacement(
  check: PlacementCheck,
  state: State,
): Truth {
  if (
    check.ignorePrerequisites ||
    check.predicate === undefined ||
    isMonotone(check.predicate)
  ) {
    return true;
  }
  const read = supporting(state, check.temporary);
  return evaluate(check.predicate, read, Infinity, check.owner);
}

/**
 * Runs phase B (`run`) with every placement kept, drops at once every placement whose `keep` gives a `DropReason`,
 * and repeats until a pass drops nothing; a dropped placement never returns. At most (placements + 1) passes.
 *
 * Each placement is judged on its own "without itself" state: `run(kept minus without(p), p, judged)`, phase B rerun
 * without those placements and what they grant. For a feat, `without(p)` is every placement of the same feat id
 * (BUILD-019); for an option pick, every pick of the same choice (BUILD-017). `judged` is what is kept in the pass
 * that judges: a placement of the feat of `p` that it doesn't name, `run` leaves out by itself. A pass therefore costs
 * at most one phase-B run per kept placement plus one, so the whole loop is at most (placements + 1)² runs. That is
 * quadratic, which is acceptable at level-1 sizes. Runs with the same kept set may be memoised. Each pass has a `judged`
 * set of its own, which never changes.
 *
 * `known` gives the verdict of a placement that no state can change, which needs no run and no `nonMonotone`.
 *
 * `keep` checks the pool first (`inFeatPool`, ancestry slots only), then a feat's monotone prerequisites or an option
 * pick's monotone `when`. `nonMonotone` is evaluated once per kept placement, on its "without itself" state of the
 * final kept set, for a non-monotone prerequisite or `when`.
 *
 * The build reports the drops: `pool` and `when` as one `illegal-pick` each on its choice key and pick,
 * `prerequisite` as one `prerequisite-not-met`. `unverified` holds the placements whose check was situational.
 * `failedOnce` holds those whose non-monotone check is false: they are kept and reported as `prerequisite-not-met`
 * for a feat or `illegal-pick` for an option pick.
 *
 * Placements are judged in code-unit order, so every result, the order of `dropped` included, is the same whatever
 * the order of `placements`.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Human › Human Ancestry Feats › 1st Level › General Training
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Human › Human Ancestry Feats › 1st Level › Natural Ambition
 * Modelling choice: monotone checks only lose truth as placements drop, so dropping every failure at once and never
 * re-admitting reaches the greatest fixed point whatever the order; a non-monotone check is read once at the end so
 * nothing oscillates (RULING-007).
 * Modelling choice: a feat is judged without every placement of its feat id, not only without the one being judged.
 */
export const fixedPoint = (
  placements: readonly Placement[],
  run: (
    kept: ReadonlySet<Placement>,
    p: Placement,
    judged: ReadonlySet<Placement>,
  ) => State,
  without: (p: Placement) => readonly Placement[],
  keep: (
    p: Placement,
    state: State,
    judged: ReadonlySet<Placement>,
  ) => true | "situational" | DropReason,
  nonMonotone: (
    p: Placement,
    state: State,
    judged: ReadonlySet<Placement>,
  ) => Truth,
  known: (
    p: Placement,
    judged: ReadonlySet<Placement>,
  ) => true | "situational" | undefined = () => undefined,
): {
  kept: Set<Placement>;
  dropped: Map<Placement, DropReason>;
  unverified: Set<Placement>;
  failedOnce: Set<Placement>;
  passes: number;
} => {
  let kept = new Set([...new Set(placements)].toSorted(compareStrings));
  const dropped = new Map<Placement, DropReason>();
  let passes = 0;
  let judged: Map<
    Placement,
    { state?: State; verdict: true | "situational" | DropReason }
  >;
  for (;;) {
    passes += 1;
    judged = new Map();
    const drops: [Placement, DropReason][] = [];
    for (const p of kept) {
      const settled = known(p, kept);
      if (settled !== undefined) {
        judged.set(p, { verdict: settled });
        continue;
      }
      const excluded = new Set(without(p)).add(p);
      const state = run(
        new Set([...kept].filter((q) => !excluded.has(q))),
        p,
        kept,
      );
      const verdict = keep(p, state, kept);
      judged.set(p, { state, verdict });
      if (verdict !== true && verdict !== "situational")
        drops.push([p, verdict]);
    }
    if (drops.length === 0) break;
    for (const [p, reason] of drops) dropped.set(p, reason);
    kept = new Set([...kept].filter((p) => !dropped.has(p)));
  }
  const unverified = new Set<Placement>();
  const failedOnce = new Set<Placement>();
  for (const [p, { state, verdict }] of judged) {
    const late = state === undefined || nonMonotone(p, state, kept);
    if (late === false) failedOnce.add(p);
    else if (verdict === "situational" || late === "situational")
      unverified.add(p);
  }
  return { kept, dropped, unverified, failedOnce, passes };
};
