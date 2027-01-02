// The modifier pipeline (BUILD-021 to BUILD-026): every stat with its breakdown, and the other effects.
import {
  BonusType,
  Rarity,
  Size,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  Activation,
  type Effect,
  type Modifier,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import type { Expr } from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import type { Predicate } from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import {
  type Selector,
  SelectorTarget,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import { sizeAt } from "./body.ts";
import { evalExpr } from "./expr.ts";
import { compareStrings, loreTopicKey, ownerChoiceKey } from "./keys.ts";
import type { EvalContext } from "./loadout.ts";
import type { Truth } from "./predicate.ts";
import { type Candidate, stack } from "./stacking.ts";
import { instanceOrder, type Owner, type State } from "./state.ts";
import type { Spellcasting } from "./spellcasting.ts";
import { baseStats, derivedDcBase, reach } from "./stats.ts";
import type {
  Attribute,
  AttributeValue,
  Granted,
  InitiativeLine,
  ModifierLine,
  Part,
  Sheet,
  SpeedStat,
  Stat,
  Worshipped,
} from "./types.ts";

/** An applied effect and the entity carrying it, with its activation's truth on the build. */
export interface ModifierSource {
  readonly effect: Effect;
  readonly source: string;
  readonly truth: Truth;
  /** The carrying entity stands unverified (an uncommon pick, a situational or text-only prerequisite): every
   * stat line and grant from this source is marked unverified. */
  readonly unverified: boolean;
  /** The carrying instance's `via` (`Owner.via`): its choice refs and slot picks are keyed with it. */
  readonly via?: string;
  /** The effect's `when` and its carrier's place in application order, for a reader that evaluates the effect again
   * with an attack (BUILD-050). */
  readonly when?: Predicate;
  readonly order: number;
  /** The address of the owned item that carries it. */
  readonly item?: string;
  /** What the effect's `when` and value read of the loadout (BUILD-037); unset while there is none. */
  readonly ctx?: EvalContext;
  /** Every effect of the carrier at its grade, when that isn't its entity's own list. */
  readonly siblings?: readonly Effect[];
}

/** What the sheet needs beyond the state and the effects (BUILD-025, BUILD-026). */
export interface SheetExtras {
  /** Phase A's values, with each boost and flaw as a part. */
  readonly attributes: Readonly<Record<Attribute, AttributeValue>>;
  /** False when an active variant is not fully automated (BUILD-028). */
  readonly reliable: boolean;
  /** The picked ancestry, for its `hp`. */
  readonly ancestry?: Entity;
  /** The picked class, for its `hpPerLevel`. */
  readonly class?: Entity;
  /** Every skill entity of the ruleset that is not a Lore template, in id order: one stat each. */
  readonly skills: readonly Entity[];
  /** Every worshipped deity and philosophy in worship order, and the patron deity's id (RULING-024). */
  readonly worship: readonly Entity[];
  readonly patronDeity?: string;
  /** The entities that stand unverified, whether or not they carry effects: their Hit Points are unverified parts. */
  readonly unverifiedEntities?: ReadonlySet<string>;
  /** The state with the trainings of owned items, for the ranks the sheet shows (BUILD-037); the state when unset. */
  readonly ranks?: State;
  /** AC and what the armor's and shields' own statistics do to the other stats (BUILD-038). */
  readonly armor: ArmorSheet;
  /** The resolved spellcasting entries (BUILD-052). */
  readonly spellcasting: Spellcasting;
}

/** What the armor and shields give the sheet. */
export interface ArmorSheet {
  /** AC, whose id is `ac`. */
  readonly value: Stat;
  /**
   * Modifiers of the other stats, with no effect behind them: the `id` of each one's effect is `item:<statistic>`.
   * Penalties to `SPEED` stop at a Speed of 5 feet, so each of these is listed with what it takes off.
   */
  readonly sources: readonly ModifierSource[];
}

/** The name of the lines and notes that a shield gives for greater cover (BUILD-061), and their effect id. */
export const GREATER_COVER_STATISTIC = "greater-cover";
const GREATER_COVER_EFFECT = `item:${GREATER_COVER_STATISTIC}`;

/** The sheet without what it says of the owned items. */
export type CharacterSheet = Omit<
  Sheet,
  "wealth" | "bulk" | "hands" | "limits" | "strikes" | "areaAttacks"
>;

/**
 * A line of an item's own statistics; `unverified` when what granted the item is, `fromItem` when another copy of the
 * item is the same thing to the stacking rules.
 */
export interface OwnLine extends Omit<ModifierLine, "unverified"> {
  readonly unverified?: boolean;
  readonly fromItem?: boolean;
}

/** A modifier line before stacking, remembering whether its source is unverified. */
interface Line extends Candidate {
  readonly unverified: boolean;
}

/** An effect's value; `unverified` when its source is. */
type Value =
  | { value: number; unverified: boolean }
  | { situational: true; unverified: boolean }
  | undefined;

const valueOf = (
  e: Expr | undefined,
  s: ModifierSource,
  state: State,
): Value => {
  if (e === undefined) return undefined;
  const owner = ownerOf(s);
  const before = instanceOrder(state, owner);
  const r = evalExpr(e, state, owner, undefined, before, s.ctx);
  return "error" in r ? undefined : { ...r, unverified: s.unverified };
};

const isSituational = (s: ModifierSource): boolean =>
  s.truth === "situational" || s.effect.activation === Activation.TOGGLED;

/** Whether a source always applies, so that what it grants is on the sheet (BUILD-026). */
export const isAlwaysOn = (s: ModifierSource): boolean =>
  s.truth === true && !isSituational(s);

const NONE: ReadonlySet<string> = new Set();

/**
 * One statistic: its base parts, the modifiers of `sources` whose selector `reaches` it, and the lines of an item's
 * own statistics, all stacked together. A note that reaches it is a note of the stat, the same text from one source
 * once, and so is an initiative modifier.
 * A source whose truth is false adds nothing; neither does one whose value is an error, which the build reports.
 * Its lines say which of their sources are unverified; only a comparison says it of the total (BUILD-049).
 *
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 9: Calculate Modifiers
 */
export function computeStat(
  id: string,
  base: readonly Part[],
  sources: readonly ModifierSource[],
  state: State,
  reaches: (selector: Selector) => boolean,
  own: readonly OwnLine[] = [],
): Stat {
  const lines: Line[] = [];
  const notes: string[] = [];
  const noted = new Set<string>();
  for (const s of sources) {
    const { kind } = s.effect;
    if (s.truth === false) continue;
    if (kind.case !== "note" && kind.case !== "modifier") continue;
    const { selector } = kind.value;
    if (selector === undefined || !reaches(selector)) continue;
    if (kind.case === "note") {
      const text = kind.value.text?.markdown ?? "";
      const key = JSON.stringify([s.source, text]);
      if (!noted.has(key)) notes.push(text);
      noted.add(key);
      continue;
    }
    const line = lineOf(s, kind.value, state);
    if (line === undefined) continue;
    // Modelling choice: initiative is a Perception or skill check, so its modifiers are notes there (RULING-017).
    // Rules: Starfinder Player Core › Playing the Game › Encounter Mode › Step 1: Roll Initiative
    if (selector.target === SelectorTarget.INITIATIVE)
      notes.push(initiativeNote(line));
    else lines.push(line);
  }
  for (const { status, ...line } of own)
    lines.push({
      ...line,
      situational: status === "situational",
      unverified: line.unverified ?? false,
    });
  const modifiers = stack(lines);
  const applied = lines.filter((_, i) => modifiers[i]?.status === "applied");
  return {
    id,
    total: sum(base) + applied.reduce((a, l) => a + l.value, 0),
    base,
    modifiers,
    notes,
    unverified: false,
  };
}

/** The line of the modifier `modifier` of `s`, undefined when its value is an error. */
function lineOf(
  s: ModifierSource,
  modifier: Modifier,
  state: State,
): Line | undefined {
  const v = valueOf(modifier.value, s, state);
  return v === undefined
    ? undefined
    : {
        value: "value" in v ? v.value : 0,
        bonusType: bonusTypeName(modifier.bonusType),
        source: s.source,
        effectId: s.effect.id,
        fromItem: state.entities.get(s.source)?.body.case === "item",
        situational: isSituational(s) || !("value" in v),
        unverified: v.unverified,
      };
}

/**
 * The modifiers of initiative, stacked with one another.
 *
 * Modelling choice: they have no total, since the check that rolls initiative has modifiers they stack with
 * (RULING-017).
 */
function initiativeLines(
  sources: readonly ModifierSource[],
  state: State,
): InitiativeLine[] {
  const lines = sources.flatMap((s) => {
    const { kind } = s.effect;
    const line =
      kind.case === "modifier" &&
      kind.value.selector?.target === SelectorTarget.INITIATIVE
        ? lineOf(s, kind.value, state)
        : undefined;
    return line === undefined ? [] : [line];
  });
  return stack(lines).map((line) => ({
    ...line,
    unverified: line.unverified === true,
  }));
}

/**
 * Computes every stat with its breakdown, and collects the other effects, from the applied sources.
 *
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 9: Calculate Modifiers
 */
export const computeSheet: (
  state: State,
  sources: readonly ModifierSource[],
  extras: SheetExtras,
) => CharacterSheet = (state, sources, extras) => {
  const live = sources.filter((s) => s.truth !== false);
  const unverifiedEntities = extras.unverifiedEntities ?? NONE;
  const value = (e: Expr | undefined, s: ModifierSource): Value =>
    valueOf(e, s, state);
  // Modelling choice: a sheet lists what always applies, so the other effects come only from always-on sources.
  const alwaysOn = live.filter(isAlwaysOn);

  const speedBases = collectSpeeds(alwaysOn, value);
  // A toggled or situational `setSpeed` is listed as situational on its speed, never summed (BUILD-020).
  const otherSpeeds = new Map<string, ModifierLine[]>();
  /** The highest known value of those lines. */
  const highestOther = new Map<string, number>();
  for (const s of live) {
    if (s.effect.kind.case !== "setSpeed" || !isSituational(s)) continue;
    const v = value(s.effect.kind.value.value, s);
    if (v === undefined) continue;
    const id = s.effect.kind.value.movementId;
    if ("value" in v)
      highestOther.set(id, Math.max(highestOther.get(id) ?? v.value, v.value));
    add(otherSpeeds, id, {
      value: "value" in v ? v.value : 0,
      bonusType: "untyped",
      source: s.source,
      effectId: s.effect.id,
      status: "situational",
      ...(s.unverified ? { unverified: true } : {}),
    });
  }
  const speedIds = [
    ...new Set([...speedBases.keys(), ...otherSpeeds.keys()]),
  ].toSorted(compareStrings);
  const { stats: bases, index } = baseStats(
    extras.ranks ?? state,
    extras.ancestry,
    extras.class,
    extras.skills,
    extras.spellcasting.entries,
  );

  const initiative = ["perception", ...index.skills, ...index.lores];
  /** The sources that reach each stat. */
  const reaching = new Map<string, ModifierSource[]>();
  const speedPenalties = new Map<string, ModifierSource[]>();
  const sheetNotes: Granted[] = [];
  const isArmor = new Set(extras.armor.sources);
  const everything = [
    ...live,
    ...extras.armor.sources.filter((s) => s.truth !== false),
  ];
  for (const s of everything) {
    const { kind } = s.effect;
    if (kind.case === "note")
      sheetNotes.push(granted(kind.value.text?.markdown ?? "", s, undefined));
    else if (kind.case !== "modifier") continue;
    const { selector } = kind.value;
    const ids =
      selector?.target === SelectorTarget.INITIATIVE
        ? initiative
        : reach(selector, index, speedIds, ownLores(state, s));
    const isPenalty =
      isArmor.has(s) &&
      kind.case === "modifier" &&
      selector?.target === SelectorTarget.SPEED;
    const map = isPenalty ? speedPenalties : reaching;
    for (const id of ids) add(map, id, s);
  }

  const finish = (
    id: string,
    base: readonly Part[],
    own: readonly OwnLine[] = [],
  ): Stat =>
    computeStat(id, base, reaching.get(id) ?? [], state, () => true, own);

  const stats = new Map<string, Stat>();
  const checks: Stat[] = [];
  for (const b of bases) {
    const s = finish(
      b.id,
      b.id === "hp.max"
        ? b.base.map((p) =>
            p.source !== undefined && unverifiedEntities.has(p.source)
              ? { ...p, unverified: true }
              : p,
          )
        : b.base,
    );
    stats.set(b.id, s);
    if (b.id === "class-dc") stats.set("ac", extras.armor.value);
    if (b.check && !b.id.startsWith("attribute-check.")) checks.push(s);
  }
  // Modelling choice: a DC derived from a check carries the check's always-on modifiers (RULING-003).
  // Rules: Starfinder Player Core › Playing the Game › Checks › Step 3: Compare to DC › Getting a DC from a Modifier
  // Greater cover leaves the Reflex DC, which no area effect is rolled against (BUILD-061).
  // Modelling choice: it stays on the Stealth DC, which Seek is rolled against, with its note (RULING-090).
  // Rules: Starfinder Player Core › Playing the Game › Movement › Cover
  // Rules: Starfinder Player Core › Playing the Game › Actions › Basic Actions › Basic Actions › Seek
  for (const check of checks) {
    const id = `dc.${check.id}`;
    const noCover = check.id === "save.reflex";
    const cover = noCover
      ? []
      : (reaching.get(check.id) ?? []).flatMap(({ effect: { id, kind } }) =>
          id === GREATER_COVER_EFFECT && kind.case === "note"
            ? [kind.value.text?.markdown ?? ""]
            : [],
        );
    stats.set(id, {
      id,
      total: 10 + check.total,
      base: derivedDcBase(check.base),
      modifiers: noCover
        ? check.modifiers.filter((m) => m.effectId !== GREATER_COVER_EFFECT)
        : check.modifiers,
      notes: cover,
      unverified: false,
    });
  }

  const speeds = new Map<string, SpeedStat>();
  // Modelling choice: a speed that only a situational or toggled effect sets has base 0 and lists that effect as a
  // situational line, so a reader sees the speed it would have instead of a missing entry; `situationalOnly` marks
  // that the total is not a speed (BUILD-026). What always applies changes the speeds of those lines too, so such a
  // speed takes it, and a Speed penalty leaves 5 feet of the highest of them, without a limit when none is known.
  for (const id of speedIds) {
    const b = speedBases.get(id);
    const beside = b === undefined ? (highestOther.get(id) ?? Infinity) : 0;
    const base: Part[] = [
      b === undefined
        ? { label: "speed", value: 0 }
        : {
            label: "speed",
            value: b.value,
            source: b.source.source,
            ...(b.unverified ? { unverified: true } : {}),
          },
    ];
    let own: readonly OwnLine[] = otherSpeeds.get(id) ?? [];
    let speed = finish(id, base, own);
    for (const s of speedPenalties.get(id) ?? []) {
      const penalty = ownLine(s, value);
      if (penalty === undefined) continue;
      const before = own;
      const full = finish(id, base, [...before, penalty]);
      // Rules: Starfinder Player Core › Equipment › Armor › Armor Statistics › Speed Penalty
      const tooSlow = Math.max(
        0,
        Math.min(5, beside + speed.total) - (beside + full.total),
      );
      own = [...before, { ...penalty, value: penalty.value + tooSlow }];
      speed = finish(id, base, own);
    }
    speeds.set(id, {
      ...speed,
      situationalOnly: b === undefined,
    });
  }

  return {
    reliable: extras.reliable,
    attributes: extras.attributes,
    stats,
    initiative: initiativeLines(everything, state),
    speeds,
    senses: collect(alwaysOn, (s) =>
      s.effect.kind.case === "grantSense"
        ? [
            granted(
              s.effect.kind.value.senseId,
              s,
              s.effect.kind.value.range || undefined,
            ),
          ]
        : [],
    ),
    languages: collect(alwaysOn, (s) => languages(state, s)),
    resistances: highestPerType(alwaysOn, "resistance", value),
    weaknesses: highestPerType(alwaysOn, "weakness", value),
    immunities: collect(alwaysOn, (s) =>
      s.effect.kind.case === "immunity" &&
      s.effect.kind.value.target.value !== undefined
        ? [granted(s.effect.kind.value.target.value, s, undefined)]
        : [],
    ),
    resources: collect(alwaysOn, (s) => {
      if (s.effect.kind.case !== "resource") return [];
      const max = value(s.effect.kind.value.max, s);
      return [
        granted(
          s.effect.kind.value.id,
          s,
          max !== undefined && "value" in max ? max.value : undefined,
        ),
      ];
    }),
    traits: [...state.selfTraits].toSorted(compareStrings),
    ...sizeName(sizeAt(state)),
    notes: sheetNotes,
    spellcasting: extras.spellcasting.entries,
    ...(extras.spellcasting.focusPool === undefined
      ? {}
      : { focusPool: extras.spellcasting.focusPool }),
    worship: extras.worship.flatMap((e) => worshipped(e, extras.patronDeity)),
  };
};

function add<T>(map: Map<string, T[]>, id: string, item: T): void {
  const list = map.get(id);
  if (list === undefined) map.set(id, [item]);
  else list.push(item);
}

/** The line of a modifier that comes from an item's own statistics. */
function ownLine(
  s: ModifierSource,
  value: (e: Expr | undefined, s: ModifierSource) => Value,
): OwnLine | undefined {
  if (s.effect.kind.case !== "modifier") return undefined;
  const v = value(s.effect.kind.value.value, s);
  if (v === undefined || !("value" in v)) return undefined;
  return {
    value: v.value,
    bonusType: bonusTypeName(s.effect.kind.value.bonusType),
    source: s.source,
    effectId: s.effect.id,
    fromItem: true,
    status: isSituational(s) ? "situational" : "applied",
    unverified: v.unverified,
  };
}

const ownerOf = (s: ModifierSource): Owner =>
  s.via === undefined
    ? { entityId: s.source }
    : { entityId: s.source, via: s.via };

/**
 * The Lore stat ids a source's own `allowLoreTopic` choices picked: what a `SKILL` modifier keyed to the Lore
 * template reaches (sf2e-schema model.md "Selector.key").
 */
function ownLores(state: State, s: ModifierSource): string[] {
  const effects =
    s.siblings ??
    (state.entities.get(s.source) ?? state.granted.get(s.source)?.entity)
      ?.effects ??
    [];
  const lores: string[] = [];
  for (const effect of effects) {
    if (effect.kind.case !== "choiceSet" || !effect.kind.value.allowLoreTopic)
      continue;
    for (const pick of state.choicePicks.get(
      ownerChoiceKey(ownerOf(s), effect.kind.value.id),
    ) ?? [])
      if (typeof pick === "object" && "lore" in pick)
        lores.push(`lore.${loreTopicKey(pick.lore)}`);
  }
  return lores;
}

const sum = (parts: readonly Part[]): number =>
  parts.reduce((a, p) => a + p.value, 0);

function granted(
  id: string,
  s: ModifierSource,
  value: number | undefined,
  unverified = s.unverified,
): Granted {
  return value === undefined
    ? { id, source: s.source, unverified }
    : { id, value, source: s.source, unverified };
}

function collect(
  sources: readonly ModifierSource[],
  f: (s: ModifierSource) => Granted[],
): Granted[] {
  return sources.flatMap(f);
}

/**
 * Modelling choice: a modifier with no bonus type counts as untyped.
 */
function bonusTypeName(t: BonusType): string {
  const name = t === BonusType.UNSPECIFIED ? undefined : BonusType[t];
  return name === undefined ? "untyped" : name.toLowerCase();
}

/** What the note of a check says of a modifier of the initiative it rolls. */
export function initiativeNote(line: Line): string {
  const sign = line.value < 0 ? "" : "+";
  const tail = `${line.situational ? ", situational" : ""}${line.unverified ? ", unverified" : ""}`;
  return `Initiative: ${sign}${line.value} ${line.bonusType} from ${line.source} (${line.effectId})${tail}`;
}

interface SpeedBase {
  readonly value: number;
  readonly unverified: boolean;
  readonly source: ModifierSource;
}

/** Whether `a`, which comes later, counts instead of `b`: a verified one wins a tie (BUILD-049). */
const goesFirst = (
  a: { readonly value: number; readonly unverified: boolean },
  b: { readonly value: number; readonly unverified: boolean },
): boolean =>
  a.value > b.value || (a.value === b.value && b.unverified && !a.unverified);

/**
 * The highest `setSpeed` per movement id; a verified one wins a tie, then the first in application order.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Ancestry Entries › Speed
 * Modelling choice: when several effects set one speed, the highest applies.
 */
function collectSpeeds(
  sources: readonly ModifierSource[],
  value: (e: Expr | undefined, s: ModifierSource) => Value,
): Map<string, SpeedBase> {
  const speeds = new Map<string, SpeedBase>();
  for (const s of sources) {
    if (s.effect.kind.case !== "setSpeed") continue;
    const v = value(s.effect.kind.value.value, s);
    if (v === undefined || !("value" in v)) continue;
    const id = s.effect.kind.value.movementId;
    const current = speeds.get(id);
    if (current === undefined || goesFirst(v, current))
      speeds.set(id, { ...v, source: s });
  }
  return speeds;
}

/**
 * The highest resistance or weakness per damage type, in damage-type id order; a verified one wins a tie,
 * then the first in application order.
 *
 * Rules: Starfinder Player Core › Playing the Game › Immunity, Weakness, and Resistance
 */
function highestPerType(
  sources: readonly ModifierSource[],
  kind: "resistance" | "weakness",
  value: (e: Expr | undefined, s: ModifierSource) => Value,
): Granted[] {
  const best = new Map<string, Granted & { value: number }>();
  for (const s of sources) {
    if (s.effect.kind.case !== kind) continue;
    const v = value(s.effect.kind.value.value, s);
    if (v === undefined || !("value" in v)) continue;
    const id = s.effect.kind.value.damageTypeId;
    const current = best.get(id);
    if (current === undefined || goesFirst(v, current))
      best.set(id, {
        id,
        value: v.value,
        source: s.source,
        unverified: v.unverified,
      });
  }
  return [...best.values()].toSorted((a, b) => compareStrings(a.id, b.id));
}

/**
 * The fixed languages of a `grantLanguage` effect, then the picks of its slot; a picked language that is not common
 * is unverified, since access is not checked, unless the effect allows uncommon ones.
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Ancestry Entries › Languages
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Languages
 * Rules: Starfinder Player Core › Feats › Multilingual
 * Modelling choice: uncommon access is not checked, so such picks stand, flagged unverified (RULING-012).
 */
function languages(state: State, s: ModifierSource): Granted[] {
  if (s.effect.kind.case !== "grantLanguage") return [];
  const { allowsUncommon, fixed: given } = s.effect.kind.value;
  const fixed = given.map((id) => granted(id, s, undefined));
  const picks =
    state.choicePicks.get(ownerChoiceKey(ownerOf(s), s.effect.id)) ?? [];
  const picked = picks
    .filter((p): p is string => typeof p === "string")
    .map((id) => {
      const rarity = state.entities.get(id)?.rarity ?? Rarity.UNSPECIFIED;
      const doubted = !allowsUncommon && rarity > Rarity.COMMON;
      return granted(id, s, undefined, s.unverified || doubted);
    });
  return [...fixed, ...picked];
}

/**
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Ancestry Entries › Size
 */
function sizeName(size: Size): { size?: string } {
  const name = size === Size.UNSPECIFIED ? undefined : Size[size];
  return name === undefined ? {} : { size: name.toLowerCase() };
}

/**
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 10: Finishing Details › Edicts and Anathema
 * Modelling choice: the patron deity serves every "your deity" read (RULING-024).
 */
function worshipped(e: Entity, patron: string | undefined): Worshipped[] {
  if (e.body.case === "deity")
    return [
      {
        id: e.id,
        kind: "deity",
        patron: e.id === patron,
        edicts: e.body.value.edicts,
        anathema: e.body.value.anathema,
      },
    ];
  if (e.body.case === "philosophy")
    return [
      {
        id: e.id,
        kind: "philosophy",
        patron: false,
        edicts: e.body.value.edicts,
        anathema: e.body.value.anathema,
      },
    ];
  return [];
}
