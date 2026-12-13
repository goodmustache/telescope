// The prerequisite and option-condition drop-out fixed point (BUILD-017, BUILD-019; RULING-007). Contract stub: the
// signature is fixed, the body not implemented.
import type { Truth } from "./predicate.ts";
import type { State } from "./state.ts";

/**
 * A placement the fixed point judges. `<choice key>#<pick index>` is a picked feat, or a pick of an option-list
 * choice whose option has a `when`. A granted feat is `<grantor's placement, or the grantor's id when it is not a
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
 * Runs phase B (`run`) with every placement kept, drops at once every placement whose `keep` gives a `DropReason`,
 * and repeats until a pass drops nothing; a dropped placement never returns. At most (placements + 1) passes.
 *
 * Each placement is judged on its own "without itself" state: `run(kept minus without(p))`, phase B rerun without
 * those placements and what they grant. For a feat, `without(p)` is every placement of the same feat id (BUILD-019);
 * for an option pick, every pick of the same choice (BUILD-017). A pass therefore costs at most one phase-B run per
 * kept placement plus one, so the whole loop is at most (placements + 1)² runs. That is quadratic, which is acceptable
 * at level-1 sizes. Runs with the same kept set may be memoised.
 *
 * `keep` checks the pool first (`inFeatPool`, ancestry slots only), then a feat's monotone prerequisites or an option
 * pick's monotone `when`. `nonMonotone` is evaluated once per kept placement, on its "without itself" state of the
 * final kept set, for a non-monotone prerequisite or `when`.
 *
 * The build reports the drops: `pool` and `when` as one `illegal-pick` each on its choice key and pick,
 * `prerequisite` as one `prerequisite-not-met`. `unverified` holds the placements whose check was situational.
 * `failedOnce` holds those whose non-monotone check is false: they are kept and reported as `prerequisite-not-met`
 * for a feat or `illegal-pick` for an option pick.
 */
export const fixedPoint: (
  placements: readonly Placement[],
  run: (kept: ReadonlySet<Placement>) => State,
  without: (p: Placement) => readonly Placement[],
  keep: (p: Placement, state: State) => true | "situational" | DropReason,
  nonMonotone: (p: Placement, state: State) => Truth,
) => {
  kept: Set<Placement>;
  dropped: Map<Placement, DropReason>;
  unverified: Set<Placement>;
  failedOnce: Set<Placement>;
  passes: number;
} = () => {
  throw new Error("not implemented");
};
