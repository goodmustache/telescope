// The character's size and hands (BUILD-032).
import { isFieldSet } from "@bufbuild/protobuf";
import {
  type AncestryBody,
  AncestryBodySchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/bodies_pb.js";
import {
  type Bulk,
  Size,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type {
  GrantHands,
  SetSize,
  TemporaryLimit,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { State } from "./state.ts";

/** Hands from one source. */
export interface HandPart {
  /** How many hands it adds; negative when it takes hands away. */
  readonly value: number;
  /** The entity that gives them. */
  readonly source: string;
  /** The application-order index of the instance that gives them. */
  readonly order: number;
  /** The address of the owned item whose state decides whether it gives them. */
  readonly item?: string;
  /** Whether what gives them is unverified; unset until the gear is placed. */
  readonly unverified?: boolean;
  /** The most Bulk each of these hands takes; unset means no limit. */
  readonly maxBulk?: Bulk;
  /** These hands hold, draw and stow items but don't wield them. */
  readonly holdOnly: boolean;
  /** This part replaces every part before it in application order. */
  readonly set?: true;
  /** What gives them is temporary, with this limit (BUILD-058). */
  readonly temporary?: TemporaryLimit;
}

/** A size a `SetSize` effect gave: the size itself, with any `steps` already counted. */
export interface SizeChange {
  readonly size: Size;
  readonly source: string;
  readonly order: number;
  /** What changes it is temporary, with this limit (BUILD-058). */
  readonly temporary?: TemporaryLimit;
}

/**
 * The hands of a character whose ancestry names no number, or who has no ancestry yet.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Statistics › Hands
 * Modelling choice: the book gives no number, but treats more than two hands as the exception.
 */
const DEFAULT_HANDS = 2;

/**
 * The size before application-order index `before`, or the final one without it; `Size.UNSPECIFIED` when the
 * character has none. The ancestry's printed size is there for its own effects.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Ancestry Entries › Size
 * Modelling choice: each change replaces the size, so of several the last in application order counts (RULING-014).
 */
export function sizeAt(state: State, before = Number.POSITIVE_INFINITY): Size {
  const last = inOrder(state.sizes, before).at(-1);
  return last?.size ?? ancestryAt(state, before)?.body.size ?? Size.UNSPECIFIED;
}

/**
 * The hands before application-order index `before`, or the final ones without it: the total, never below 0, and the
 * parts that make it up in application order.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Barathu › Barathu Ancestry Feats › 1st Level › Grasping Tendrils
 * Rules: Starfinder Galaxy Guide › Ancestries › Astrazoan › Astrazoan Ancestry Feats › 5th Level › Ambidextrous Shifter
 * Modelling choice: `add` and `set` apply in application order, so a `set` replaces only what came before it
 * (RULING-014).
 * Modelling choice: effects that take away more hands than the character has leave none, since no one has fewer.
 */
export function handsAt(
  state: State,
  before = Number.POSITIVE_INFINITY,
): { total: number; parts: readonly HandPart[] } {
  const ancestry = ancestryAt(state, before);
  const changes = inOrder(state.hands, before);
  const from = changes.findLastIndex((p) => p.set);
  const parts =
    from === -1
      ? [
          ...(ancestry === undefined ? [] : [ancestryHands(ancestry)]),
          ...changes,
        ]
      : changes.slice(from);
  const base = from === -1 && ancestry === undefined ? DEFAULT_HANDS : 0;
  return {
    total: Math.max(
      0,
      state.fileHands ?? parts.reduce((sum, p) => sum + p.value, base),
    ),
    parts,
  };
}

/**
 * The size `change` gives on `state`, undefined when it changes nothing.
 *
 * Rules: Starfinder Galactic Ancestries › Versatile Heritages › Xenometric Android › Xenometric Android Feats › Lineages › Homebrewed Core
 * Modelling choice: a limit the ancestry's size is already past changes nothing (RULING-052). `steps` of 0 move in
 * neither direction, so no limit is past: they give the ancestry's size.
 */
export function changedSize(state: State, change: SetSize): Size | undefined {
  const { to, limit } = change;
  if (to.case === "size")
    return to.value === Size.UNSPECIFIED ? undefined : to.value;
  const from = ancestryAt(state)?.body.size ?? Size.UNSPECIFIED;
  if (to.case !== "steps" || from === Size.UNSPECIFIED) return undefined;
  if (to.value === 0) return from;
  if (to.value < 0) {
    const least = limit === Size.UNSPECIFIED ? Size.TINY : limit;
    return from < least ? undefined : Math.max(from + to.value, least);
  }
  const most = limit === Size.UNSPECIFIED ? Size.GARGANTUAN : limit;
  return from > most ? undefined : Math.min(from + to.value, most);
}

/** The part a `GrantHands` effect gives, undefined when it names no amount. */
export function handPart(
  grant: GrantHands,
  source: string,
  order: number,
): HandPart | undefined {
  const { amount, maxBulk, holdOnly } = grant;
  if (amount.case === undefined) return undefined;
  return {
    value: amount.value,
    source,
    order,
    ...(maxBulk === undefined ? {} : { maxBulk }),
    holdOnly,
    ...(amount.case === "set" ? { set: true } : {}),
  };
}

interface Ancestry {
  readonly id: string;
  readonly body: AncestryBody;
  readonly order: number;
}

/** The granted ancestry, once its instance is at or before `before`: what it prints isn't one of its effects. */
function ancestryAt(
  state: State,
  before = Number.POSITIVE_INFINITY,
): Ancestry | undefined {
  for (const { entity, order } of state.granted.values()) {
    if (entity.body.case === "ancestry" && order <= before)
      return { id: entity.id, body: entity.body.value, order };
  }
  return undefined;
}

const ancestryHands = ({ id, body, order }: Ancestry): HandPart => ({
  value: isFieldSet(body, AncestryBodySchema.field.hands)
    ? body.hands
    : DEFAULT_HANDS,
  source: id,
  order,
  holdOnly: false,
});

const inOrder = <T extends { readonly order: number }>(
  changes: readonly T[] | undefined,
  before: number,
): readonly T[] =>
  (changes ?? [])
    .filter((c) => c.order < before)
    .toSorted((a, b) => a.order - b.order);
