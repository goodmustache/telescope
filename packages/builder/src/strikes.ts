/** The Strikes of the weapons and unarmed attacks that can attack, each with its breakdown (BUILD-042). */

import {
  Activation,
  type Effect,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import {
  Size,
  WeaponCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { WeaponMatch } from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import {
  type Selector,
  SelectorTarget,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import {
  attackCondition,
  attackContext,
  conditionContext,
  type AttackCondition,
  printedAmmunition,
  type ReadyAttack,
  readyAttacks,
  STRIKE_ACTION,
} from "./attacks.ts";
import { sizeAt } from "./body.ts";
import {
  asMelee,
  type EffectDamage,
  type EffectiveMode,
  hostReach,
  type HostReach,
  valueError,
} from "./effective.ts";
import { evalExpr } from "./expr.ts";
import type { Gear } from "./gear.ts";
import { compareStrings } from "./keys.ts";
import type { EvalContext } from "./loadout.ts";
import { isOneOf, type MatchContext, weaponMatches } from "./match.ts";
import type { Address } from "./owned.ts";
import { computeStat, type ModifierSource, type OwnLine } from "./pipeline.ts";
import { traitName } from "./pools.ts";
import { evaluate, itemOf, picksAt, type Truth } from "./predicate.ts";
import {
  conditionProblem,
  effectProblems,
  predicateError,
  valueProblem,
} from "./problems.ts";
import { instanceOrder, type Owner, type State } from "./state.ts";
import { attributePart, rankPart } from "./stats.ts";
import { weaponRank } from "./training.ts";
import type { BuildProblem, DamagePart, Part, Strike } from "./types.ts";

/** Every Strike the character can make. `problems` takes what only an attack makes fail. */
export function strikes(gear: Gear, problems: Reports): readonly Strike[] {
  const run: Run = {
    ...damageRun(gear, problems),
    sources: strikeSources(gear),
  };
  return strikingAttacks(gear).map((attack) => strikeOf(run, attack));
}

interface Run extends DamageRun {
  readonly sources: readonly StrikeSource[];
}

// ---- Which attacks are Strikes -----------------------------------------------------------------------------------

/**
 * The ready attacks that are Strikes. A mode with an area attack is one only by an effect, and then not when another
 * mode gives a Strike with the same damage already.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 * Modelling choice: a mode that may not be usable gives no Strike for certain, so it hides none.
 */
function strikingAttacks(gear: Gear): readonly ReadyAttack[] {
  const ready = readyAttacks(gear, STRIKE_ACTION).filter(
    ({ item }) => item.body.weapon?.launches === undefined,
  );
  const byItem = Map.groupBy(ready, ({ item }) => item);
  const out: ReadyAttack[] = [];
  for (const attacks of byItem.values()) {
    const areas = new Set(
      attacks.filter((a) => a.mode.area !== undefined).map((a) => a.mode.id),
    );
    const given = attacks.filter(({ mode }) => !areas.has(mode.id));
    const allowed = attacks.filter(
      ({ mode }) => areas.has(mode.id) && mode.allowsAreaStrike,
    );
    for (const attack of allowed) {
      const known = given.some(
        (other) =>
          other.mode.id !== attack.mode.id &&
          sameDamage(other, attack) &&
          attackCondition(gear, other).truth === true,
      );
      if (!known) given.push(attack);
    }
    const kept = new Set(given);
    out.push(...attacks.filter((a) => kept.has(a)));
  }
  return out;
}

const sameDamage = (
  { mode: { damage: a } }: ReadyAttack,
  { mode: { damage: b } }: ReadyAttack,
): boolean =>
  a?.dice === b?.dice &&
  a?.die === b?.die &&
  a?.damageTypeId === b?.damageTypeId;

// ---- One Strike --------------------------------------------------------------------------------------------------

const UNTYPED = "untyped";

/**
 * Rules: Starfinder Player Core › Classes › Soldier › Class Features › Primary Target
 * Rules: Starfinder 2nd Edition Player Core FAQ › Does Primary Fire Use Additional Ammunition? How Does Boost Interact With Primary Fire and Auto-Fire?
 * Modelling choice: a mode with an area has a Strike only through Primary Target, so that Strike expends nothing.
 */
function strikeOf(run: Run, attack: ReadyAttack): Strike {
  const { gear } = run;
  const { item, mode, kind } = attack;
  const { placed } = item;
  const { damage } = mode;
  const itemId = placed.entity?.id ?? "";
  const name = placed.entity?.name || itemId;
  const reaching = sourcesOf(run, attack);
  const { twoHandDie } = mode;
  return {
    item: placed.address,
    itemId,
    ...(mode.id === undefined ? {} : { modeId: mode.id }),
    name: mode.label === "" ? name : `${name} (${mode.label})`,
    kind,
    attack: computeStat(
      "strike-attack",
      attackBase(gear, attack),
      reaching.attack,
      gear.state,
      () => true,
      attackLines(gear, attack),
    ),
    damage: {
      dice: damage?.dice ?? 0,
      die: damage?.die ?? 0,
      ...(twoHandDie === undefined ? {} : { twoHandDie }),
      typeId: damage?.damageTypeId ?? "",
      bonus: computeStat(
        "strike-damage",
        damage === undefined ? [] : damageBase(gear, attack),
        damage === undefined ? [] : reaching.damage,
        gear.state,
        () => true,
        damage === undefined ? [] : damageLines(gear, attack),
      ),
      extra: mode.extraDamage.flatMap((d) => extraPart(run, attack, d)),
    },
    map: mapOf(attack),
    traits: mode.traits.map((t) =>
      t.value === "" ? traitName(t.name) : `${traitName(t.name)} ${t.value}`,
    ),
    ...(mode.range === undefined ? {} : { rangeIncrement: mode.range }),
    ...printedAmmunition(
      attack,
      mode.area === undefined ? "expend" : "nothing",
    ),
    situational: conditionOf(run, attack).truth === "situational",
    unverified: false,
    notes: [
      ...playNotes(run, attack),
      ...sizeNotes(gear, attack),
      ...freeHandNotes(attack),
    ],
  };
}

const has = ({ mode }: ReadyAttack, trait: string): boolean =>
  mode.traits.some((t) => traitName(t.name) === trait);

/** The value of a trait of the mode, empty when it has none, and unset without the trait. */
export const valueOf = (
  { traits }: Pick<EffectiveMode, "traits">,
  trait: string,
): string | undefined => traits.find((t) => traitName(t.name) === trait)?.value;

/** The number that a trait's value starts with. */
export function numberIn(value: string): number | undefined {
  const digits = /^\+?(\d+)/.exec(value)?.[1];
  return digits === undefined ? undefined : Number(digits);
}

/** Whether the item is itself unverified, and so each line of its own statistics. */
const isDoubted = (gear: Gear, { item }: ReadyAttack): boolean =>
  gear.unverifiedItems.has(item.placed.address);

/**
 * The attribute and the proficiency.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 * Rules: Starfinder Alien Core › Appendix › Creature Traits › Weapon Traits
 * Modelling choice: finesse uses the better of Strength and Dexterity (RULING-028).
 */
function attackBase(gear: Gear, attack: ReadyAttack): readonly Part[] {
  const { state, ranks } = gear;
  const strength = attributePart(state, "strength");
  const dexterity = attributePart(state, "dexterity");
  const attribute =
    attack.kind === "melee"
      ? has(attack, "finesse") && dexterity.value > strength.value
        ? dexterity
        : strength
      : has(attack, "brutal")
        ? strength
        : dexterity;
  return [attribute, rankPart(state, weaponRank(ranks, attack.view))];
}

/**
 * Rules: Starfinder Player Core › Equipment › Weapons › Damage Rolls
 * Rules: Starfinder Player Core › Playing the Game › Damage Rolls › Step 1: Roll Damage Dice
 * Modelling choice: a ranged unarmed attack adds no Strength unless it is thrown (RULING-031).
 * Modelling choice: propulsive halves a negative Strength modifier too, rounding down (RULING-063).
 */
function damageBase({ state }: Gear, attack: ReadyAttack): readonly Part[] {
  const strength = attributePart(state, "strength");
  if (attack.kind !== "ranged") return [strength];
  return has(attack, "propulsive")
    ? [{ label: "half strength", value: Math.floor(strength.value / 2) }]
    : [];
}

// ---- The lines of the weapon's own statistics --------------------------------------------------------------------

/**
 * Rules: Starfinder Player Core › Equipment › Weapons › Attack Rolls › Multiple Attack Penalty
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 */
const mapOf = (attack: ReadyAttack): readonly [number, number] =>
  has(attack, "agile") ? [-4, -8] : [-5, -10];

/**
 * The item bonus of the weapon's tracking, to a Strike's attack and to the DC of an area attack.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Attack Rolls
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 */
export function trackingLines(
  gear: Gear,
  attack: ReadyAttack,
): readonly OwnLine[] {
  const { item, mode } = attack;
  const value = numberIn(valueOf(mode, "tracking") ?? "") ?? 0;
  return value === 0
    ? []
    : [
        {
          value,
          bonusType: "item",
          source: item.placed.entity?.id ?? "",
          effectId: "item:tracking",
          status: "applied",
          unverified: isDoubted(gear, attack),
        },
      ];
}

/**
 * Rules: Starfinder Player Core › Equipment › Shoddy Items
 */
export const shoddyLines = (
  gear: Gear,
  attack: ReadyAttack,
): readonly OwnLine[] =>
  attack.item.placed.shoddy
    ? [
        {
          value: -2,
          bonusType: "item",
          source: attack.item.placed.entity?.id ?? "",
          effectId: "item:shoddy",
          status: "applied",
          unverified: isDoubted(gear, attack),
        },
      ]
    : [];

/** The Strength modifier from which kickback gives no penalty. */
const STEADY = 2;

/**
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 * Modelling choice: volley prints no type for its penalty, so it is untyped, and whether the target is near is
 * decided in play.
 */
function attackLines(gear: Gear, attack: ReadyAttack): readonly OwnLine[] {
  const { item, mode, kind } = attack;
  const source = item.placed.entity?.id ?? "";
  const line = (
    statistic: string,
    value: number,
    bonusType: OwnLine["bonusType"],
    status: OwnLine["status"],
  ): OwnLine => ({
    value,
    bonusType,
    source,
    effectId: `item:${statistic}`,
    status,
    unverified: isDoubted(gear, attack),
  });
  return [
    ...trackingLines(gear, attack),
    ...shoddyLines(gear, attack),
    ...(has(attack, "kickback") &&
    !mode.ignoresKickback &&
    gear.state.attributes.strength < STEADY
      ? [line("kickback", -2, "circumstance", "applied")]
      : []),
    ...(has(attack, "volley") && kind !== "melee"
      ? [line("volley", -2, UNTYPED, "situational")]
      : []),
  ];
}

/**
 * The lines of the weapon's own traits for its damage, without an attribute.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 */
export const damageLines = (
  gear: Gear,
  attack: ReadyAttack,
): readonly OwnLine[] =>
  has(attack, "kickback")
    ? [
        {
          value: 1,
          bonusType: UNTYPED,
          source: attack.item.placed.entity?.id ?? "",
          effectId: "item:kickback",
          status: "applied",
          unverified: isDoubted(gear, attack),
        },
      ]
    : [];

/**
 * Rules: Starfinder Player Core › Equipment › Items and Sizes
 */
export function sizeNotes(
  { state }: Gear,
  { item, view }: ReadyAttack,
): string[] {
  const { placed } = item;
  const size = sizeAt(state);
  return placed.size === Size.LARGE &&
    placed.effectiveState === "wielded" &&
    view.category !== WeaponCategory.UNARMED &&
    (size === Size.SMALL || size === Size.MEDIUM)
    ? ["Wielding this Large weapon makes you clumsy 1."]
    : [];
}

/**
 * The free-hand note, and for an unarmed attack that needs one hand, a fist or other grasping appendage, that it
 * generally works like a free-hand weapon. An attack that uses no hand has neither.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 */
export function freeHandNotes(attack: ReadyAttack): string[] {
  const { hands } = attack.item.body;
  if (has(attack, "free-hand") && hands > 0)
    return [
      "This free-hand weapon can attack only while its hand wields and uses nothing else, and each hand has at most one free-hand weapon.",
    ];
  return attack.view.category === WeaponCategory.UNARMED && hands === 1
    ? [
        "This attack generally works like a free-hand weapon, so its hand must hold nothing else.",
      ]
    : [];
}

// ---- The effects that reach a Strike -----------------------------------------------------------------------------

type Reach = (attack: ReadyAttack) => boolean;

interface StrikeSource {
  readonly source: ModifierSource;
  readonly owner: Owner;
  readonly target: SelectorTarget;
  readonly reaches: Reach;
}

const ATTACK_TARGETS: ReadonlySet<SelectorTarget> = new Set([
  SelectorTarget.STRIKE_ATTACK,
  SelectorTarget.UNARMED,
  SelectorTarget.ALL_CHECKS,
  SelectorTarget.ALL_CHECKS_AND_DCS,
]);

const DAMAGE_TARGETS: ReadonlySet<SelectorTarget> = new Set([
  SelectorTarget.STRIKE_DAMAGE,
  SelectorTarget.UNARMED,
]);

/** The modifiers and notes for Strikes, each with what it reaches. */
function strikeSources(gear: Gear): readonly StrikeSource[] {
  const reachOfHost = hostReach(gear.loadout.entries, gear.state);
  return gear.sources.flatMap((source) => {
    const { kind } = source.effect;
    if (kind.case !== "modifier" && kind.case !== "note") return [];
    const { selector } = kind.value;
    if (
      selector === undefined ||
      !(
        ATTACK_TARGETS.has(selector.target) ||
        DAMAGE_TARGETS.has(selector.target)
      )
    )
      return [];
    const owner = ownerAt(source.source, source.via);
    return [
      {
        source,
        owner,
        target: selector.target,
        reaches: onlyCarrier(
          gear,
          selector,
          owner,
          reachOf(gear, selector, owner, reachOfHost),
        ),
      },
    ];
  });
}

/**
 * `reaches` for a selector, which by the id of the owned item that carries the effect takes only that copy.
 *
 * Modelling choice: each grade of an item carries its own effects, and a match for weapons has no grade to tell them
 * apart.
 */
export function onlyCarrier(
  { state, loadout }: Gear,
  { key, weapon }: Selector,
  owner: Owner,
  reaches: Reach,
): Reach {
  const ids = weapon === undefined ? [key] : weapon.itemIds;
  if (!ids.includes(owner.entityId)) return reaches;
  const carrier = itemOf(owner, state, loadout.entries)?.item.address;
  if (carrier === undefined) return reaches;
  const others = ids.filter((id) => id !== owner.entityId);
  return (attack) =>
    (attack.item.placed.address === carrier ||
      isOneOf(others, attack.view.item)) &&
    reaches(attack);
}

export const ownerAt = (entityId: string, via: string | undefined): Owner => ({
  entityId,
  ...(via === undefined ? {} : { via }),
});

/**
 * Modelling choice: an unarmed attack is one by its category, and what is for weapons reaches it only when it names
 * unarmed attacks (RULING-029).
 */
function reachOf(
  gear: Gear,
  { target, key, weapon }: Selector,
  owner: Owner,
  reachOfHost: (host: Address) => ReadonlySet<Address>,
): Reach {
  switch (target) {
    case SelectorTarget.UNARMED:
      return ({ view }) => view.category === WeaponCategory.UNARMED;
    case SelectorTarget.STRIKE_ATTACK:
    case SelectorTarget.STRIKE_DAMAGE:
      if (weapon !== undefined)
        return matching(gear, weapon, owner, reachOfHost);
      return key === ""
        ? () => true
        : ({ view: { item } }) =>
            item.itemId === key || item.baseItemId === key;
    case SelectorTarget.UNSPECIFIED:
    case SelectorTarget.SAVE:
    case SelectorTarget.SKILL:
    case SelectorTarget.PERCEPTION:
    case SelectorTarget.AC:
    case SelectorTarget.CLASS_DC:
    case SelectorTarget.SPELL_ATTACK:
    case SelectorTarget.SPELL_DC:
    case SelectorTarget.SPEED:
    case SelectorTarget.HP_MAX:
    case SelectorTarget.ALL_SAVES:
    case SelectorTarget.ALL_SKILLS:
    case SelectorTarget.ALL_CHECKS:
    case SelectorTarget.ATTRIBUTE_CHECK:
    case SelectorTarget.INITIATIVE:
    case SelectorTarget.WEAPON_PROFICIENCY:
    case SelectorTarget.ARMOR_PROFICIENCY:
    case SelectorTarget.UNARMORED:
    case SelectorTarget.ALL_CHECKS_AND_DCS:
    case SelectorTarget.STARTING_WEALTH:
    case SelectorTarget.BULK_LIMIT:
    case SelectorTarget.CONTAINER_IGNORED_BULK:
    case SelectorTarget.AUGMENTATION_LIMIT:
    case SelectorTarget.AREA_DC:
    default:
      return () => true;
  }
}

/** Whether the match takes an attack; `host` is what the effect's own item is installed in, or what that affects. */
export function matching(
  { state, loadout }: Gear,
  match: WeaponMatch,
  owner: Owner,
  reachOfHost: HostReach,
): Reach {
  const host = itemOf(owner, state, loadout.entries)?.item.host;
  const picks: MatchContext["picks"] = (id) => picksAt(state, owner, id);
  return ({ item: { placed }, view }) => {
    const other =
      match.host &&
      host !== undefined &&
      host !== placed.address &&
      reachOfHost(host).has(placed.address);
    const context: MatchContext = {
      characterLevel: state.level,
      picks,
      self: other || host === placed.address,
    };
    const seen =
      other && view.category === WeaponCategory.UNARMED
        ? asMelee(view)
        : [view];
    return seen.some((a) => weaponMatches(match, a, context));
  };
}

// ---- What an effect reads for an attack --------------------------------------------------------------------------

/** When an effect applies, and the context it has anywhere else. */
type Condition = Pick<ModifierSource, "when" | "order" | "truth" | "ctx">;

/** The attack, with the hands that the effect reads anywhere else: those from before its own instance. */
export const contextOf = (
  gear: Gear,
  attack: ReadyAttack,
  condition?: Condition,
): EvalContext => ({ ...attackContext(gear, attack), ...condition?.ctx });

/** Whether the effect applies to the attack that `ctx` has, which may decide what stays open without one. */
export const judge = (
  { when, order, truth }: Condition,
  state: State,
  owner: Owner,
  ctx: EvalContext,
): Truth =>
  when === undefined ? truth : evaluate(when, state, order, owner, ctx);

/** The sources that reach the attack, judged again with it. One that only the attack makes fail is a problem. */
function sourcesOf(
  { gear, sources, problems }: Run,
  attack: ReadyAttack,
): { attack: ModifierSource[]; damage: ModifierSource[] } {
  const { state } = gear;
  const out = {
    attack: [] as ModifierSource[],
    damage: [] as ModifierSource[],
  };
  for (const { source, owner, target, reaches } of sources) {
    if (!reaches(attack)) continue;
    const { effect } = source;
    const ctx = contextOf(gear, attack, source);
    if (reportEffect(problems, effect, owner, state, ctx)) continue;
    const judged: ModifierSource = {
      ...source,
      ctx,
      truth: judge(source, state, owner, ctx),
    };
    if (ATTACK_TARGETS.has(target)) out.attack.push(judged);
    // A note for both is listed once, on the attack.
    if (
      DAMAGE_TARGETS.has(target) &&
      !(effect.kind.case === "note" && ATTACK_TARGETS.has(target))
    )
      out.damage.push(judged);
  }
  return out;
}

/** What fails, by its key in `report`. */
export type Reports = Map<string, Report>;

interface Report {
  readonly problem: BuildProblem;
  /** As in `Fault`. */
  readonly asChanged: boolean;
}

/**
 * One problem for each thing that fails, which `key` names, however many attacks it fails with. Of several messages
 * the one that sorts first stays, so the order of the attacks doesn't matter. One `asChanged` gives way to any other,
 * since that one fails for an attack as it is in the end.
 */
export function report(
  reports: Reports,
  key: readonly (string | undefined)[],
  problem: BuildProblem,
  asChanged = false,
): void {
  const id = JSON.stringify(key);
  const known = reports.get(id);
  if (
    known === undefined ||
    (known.asChanged === asChanged
      ? compareStrings(problem.message, known.problem.message) < 0
      : known.asChanged)
  )
    reports.set(id, { problem, asChanged });
}

/** Reports what can't be computed of the effect with `ctx`, and says whether there is something. */
export function reportEffect(
  problems: Reports,
  effect: Effect,
  owner: Owner,
  state: State,
  ctx: EvalContext,
): boolean {
  const before = instanceOrder(state, owner);
  const { value, when } = effectProblems(state, owner, effect, before, ctx);
  if (value !== undefined)
    report(problems, ["value", owner.entityId, effect.id], value);
  if (when !== undefined)
    report(problems, ["when", owner.entityId, effect.id], when);
  return value !== undefined || when !== undefined;
}

/** Whether the attack can be made, with one problem for each condition, however many attacks it fails for. */
export function conditionOf(
  { gear, problems }: DamageRun,
  attack: ReadyAttack,
): AttackCondition {
  const condition = attackCondition(gear, attack);
  for (const problem of condition.problems) {
    const { entityId, effectId, item, mode } = problem;
    report(
      problems,
      effectId === undefined
        ? ["item", item, mode]
        : ["strikeWhen", entityId, effectId],
      problem,
    );
  }
  return condition;
}

/** What could change the attack in play, without the effects whose condition is false or can't be computed for it. */
export function playNotes(
  { gear, problems }: DamageRun,
  attack: ReadyAttack,
): string[] {
  const { state } = gear;
  const notes = new Set<string>();
  for (const { part, effectId, problem, asChanged } of attack.mode.faults)
    report(problems, [part, problem.entityId, effectId], problem, asChanged);
  for (const { text, condition } of attack.mode.notes) {
    if (condition !== undefined) {
      const { effectId, when, owner, order } = condition;
      const ctx = conditionContext(gear, attack, condition);
      if (evaluate(when, state, order, owner, ctx) === false) continue;
      const error = predicateError(when, state, owner, order, ctx);
      if (error !== undefined) {
        const problem = conditionProblem(owner.entityId, effectId, error);
        report(problems, ["when", owner.entityId, effectId], problem);
        continue;
      }
    }
    if (text !== undefined) notes.add(text);
  }
  return [...notes];
}

// ---- Damage that effects add -------------------------------------------------------------------------------------

/** What `extraPart` needs, once for all attacks. */
export interface DamageRun {
  readonly gear: Gear;
  /** The effect that added some damage. */
  readonly sourceOf: (damage: EffectDamage) => ModifierSource | undefined;
  /** By what fails, for Strikes and area attacks alike. */
  readonly problems: Reports;
}

export const damageRun = (gear: Gear, problems: Reports): DamageRun => ({
  gear,
  sourceOf: changesOf(gear),
  problems,
});

function changesOf({ sources }: Gear): DamageRun["sourceOf"] {
  let index: Map<string, ModifierSource> | undefined;
  const keyOf = ({ entityId, via }: Owner, id: string): string =>
    JSON.stringify([entityId, via ?? "", id]);
  const read = () =>
    new Map(
      sources.map((s) => [keyOf(ownerAt(s.source, s.via), s.effect.id), s]),
    );
  return ({ source, via, effectId }) => {
    index ??= read();
    return index.get(keyOf(ownerAt(source, via), effectId));
  };
}

/**
 * The damage that an effect adds to an attack, none when it doesn't apply to it.
 *
 * Modelling choice: damage without a type of its own has the type of the attack it is added to.
 */
export function extraPart(
  { gear, sourceOf, problems }: DamageRun,
  attack: ReadyAttack,
  damage: EffectDamage,
): readonly DamagePart[] {
  const { state } = gear;
  const { source, via, effectId, value: expr } = damage;
  const owner = ownerAt(source, via);
  const from = sourceOf(damage);
  const ctx = contextOf(gear, attack, from);
  const judged =
    from === undefined ? damage.truth : judge(from, state, owner, ctx);
  if (judged === false) return [];
  const truth =
    from?.effect.activation === Activation.TOGGLED ? "situational" : judged;
  const order = from?.order ?? instanceOrder(state, owner);
  const kind = from?.effect.kind;
  // Of one effect, nothing is added when a part of it can't be computed.
  const error = (
    kind?.case === "modifyItem" ? kind.value.extraDamage : [damage]
  )
    .map(({ value }) => valueError(value, state, owner, order, ctx))
    .find((e) => e !== undefined);
  if (error !== undefined)
    report(
      problems,
      ["value", source, effectId],
      valueProblem(source, effectId, error),
    );
  const failed =
    from !== undefined &&
    reportEffect(problems, from.effect, owner, state, ctx);
  if (failed || error !== undefined) return [];
  const r =
    expr === undefined
      ? undefined
      : evalExpr(expr, state, owner, undefined, order, ctx);
  return [
    {
      dice: damage.dice,
      die: damage.die,
      ...(r === undefined ? {} : { value: "value" in r ? r.value : 0 }),
      typeId: damage.damageTypeId || (attack.mode.damage?.damageTypeId ?? ""),
      persistent: damage.persistent,
      source,
      effectId,
      situational:
        truth === "situational" || (r !== undefined && "situational" in r),
      unverified: damage.unverified,
    },
  ];
}
