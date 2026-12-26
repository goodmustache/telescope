// Stacking of bonuses and penalties on one stat (BUILD-023).
import { compareStrings } from "./keys.ts";
import type { ModifierLine } from "./types.ts";

/** One modifier reaching a stat, before stacking. */
export interface Candidate {
  readonly value: number;
  /** `status`, `circumstance`, `item`, `potency` or `untyped`. */
  readonly bonusType: string;
  readonly source: string;
  readonly effectId: string;
  /** Situational or toggled: listed, never applied. */
  readonly situational: boolean;
  /** What gives it is unverified (BUILD-049). */
  readonly unverified?: boolean;
}

/**
 * Gives every candidate its status, in input order.
 *
 * Rules: Starfinder Player Core › Introduction › Playing the Game › Key Terms › Bonuses and Penalties
 * Rules: Starfinder Player Core › Playing the Game › Checks › Step 1: Roll d20 › Bonuses
 * Rules: Starfinder Player Core › Playing the Game › Checks › Step 1: Roll d20 › Penalties
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 9: Calculate Modifiers
 * Modelling choice: untyped bonuses add like untyped penalties (RULING-004).
 * Modelling choice: among equal values of one type a verified one applies before an unverified one, then the first by
 * (source id, effect id), so the breakdown is deterministic; the total is the same whichever applies.
 */
export function stack(candidates: readonly Candidate[]): ModifierLine[] {
  // The applied candidate per typed bonus type and sign.
  const best = new Map<string, Candidate>();
  for (const cand of candidates) {
    if (cand.situational || cand.bonusType === "untyped") continue;
    const slot = `${cand.bonusType}:${cand.value < 0 ? "penalty" : "bonus"}`;
    const current = best.get(slot);
    if (current === undefined || beats(cand, current)) best.set(slot, cand);
  }
  return candidates.map((cand) => ({
    value: cand.value,
    bonusType: cand.bonusType,
    source: cand.source,
    effectId: cand.effectId,
    status: cand.situational
      ? "situational"
      : cand.bonusType === "untyped" ||
          best.get(
            `${cand.bonusType}:${cand.value < 0 ? "penalty" : "bonus"}`,
          ) === cand
        ? "applied"
        : "suppressed",
    ...(cand.unverified === true ? { unverified: true } : {}),
  }));
}

/** Whether `a` should apply instead of `b`, two candidates of one type and sign. */
function beats(a: Candidate, b: Candidate): boolean {
  if (a.value !== b.value) return Math.abs(a.value) > Math.abs(b.value);
  const isDoubted = a.unverified === true;
  if (isDoubted !== (b.unverified === true)) return !isDoubted;
  const bySource = compareStrings(a.source, b.source);
  return bySource !== 0
    ? bySource < 0
    : compareStrings(a.effectId, b.effectId) < 0;
}
