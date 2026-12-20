/** The Strikes of the weapons and unarmed attacks that can attack, each with its breakdown (BUILD-042). */

import { Activation } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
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
  attackContext,
  attackTruth,
  type ReadyAttack,
  readyAttacks,
} from "./attacks.ts";
import { sizeAt } from "./body.ts";
import type { EffectDamage } from "./effective.ts";
import { evalExpr } from "./expr.ts";
import type { Gear } from "./gear.ts";
import type { EvalContext } from "./loadout.ts";
import {
  type AttackView,
  attackViews,
  type MatchContext,
  weaponMatches,
} from "./match.ts";
import { type Address, ownerOf } from "./owned.ts";
import { computeStat, type ModifierSource, type OwnLine } from "./pipeline.ts";
import { traitName } from "./pools.ts";
import { evaluate, itemOf, picksAt, type Truth } from "./predicate.ts";
import { expressionProblems } from "./problems.ts";
import { dataProblem, show } from "./slots.ts";
import type { Owner, State } from "./state.ts";
import { attributePart, rankPart } from "./stats.ts";
import { weaponRank } from "./training.ts";
import type { BuildProblem, DamagePart, Part, Strike } from "./types.ts";

/** Every Strike the character can make, and one problem for each effect that only an attack makes fail. */
export function strikes(gear: Gear): {
  value: readonly Strike[];
  problems: readonly BuildProblem[];
} {
  const run: Run = {
    ...damageRun(gear),
    sources: strikeSources(gear),
    doubted: new Set([
      ...gear.sources
        .filter((s) => s.unverified && s.truth !== false)
        .map((s) => s.source),
      ...gear.unverified,
    ]),
  };
  return {
    value: strikingAttacks(gear).map((attack) => strikeOf(run, attack)),
    problems: [...run.problems.values()],
  };
}

interface Run extends DamageRun {
  readonly sources: readonly StrikeSource[];
  /** The entities whose base parts are unverified. */
  readonly doubted: ReadonlySet<string>;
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
  const ready = readyAttacks(gear).filter(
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
          attackTruth(gear, other) === true,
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

function strikeOf(run: Run, attack: ReadyAttack): Strike {
  const { gear } = run;
  const { item, mode, kind } = attack;
  const { placed } = item;
  const { damage } = mode;
  const itemId = placed.entity?.id ?? "";
  const name = placed.entity?.name || itemId;
  const reaching = sourcesOf(run, attack);
  const twoHandDie = twoHandDieOf(attack);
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
      run.doubted,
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
        damage === undefined ? [] : damageLines(attack),
        run.doubted,
      ),
      extra: mode.extraDamage.flatMap((d) => extraPart(run, attack, d)),
    },
    map: mapOf(attack),
    traits: mode.traits.map((t) =>
      t.value === "" ? traitName(t.name) : `${traitName(t.name)} ${t.value}`,
    ),
    ...(mode.range === undefined ? {} : { rangeIncrement: mode.range }),
    situational: attackTruth(gear, attack) === "situational",
    unverified: mode.unverified,
    notes: [...item.notes, ...sizeNotes(gear, attack)],
  };
}

const has = ({ mode }: ReadyAttack, trait: string): boolean =>
  mode.traits.some((t) => traitName(t.name) === trait);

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
 * Rules: Starfinder Player Core › Equipment › Shoddy Items
 */
export const shoddyLines = (
  gear: Gear,
  { item: { placed } }: ReadyAttack,
): readonly OwnLine[] =>
  placed.shoddy
    ? [
        {
          value: -2,
          bonusType: "item",
          source: placed.entity?.id ?? "",
          effectId: "item:shoddy",
          status: "applied",
          unverified: gear.unverifiedItems.has(placed.address),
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
    unverified: mode.unverified,
  });
  return [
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
export const damageLines = (attack: ReadyAttack): readonly OwnLine[] =>
  has(attack, "kickback")
    ? [
        {
          value: 1,
          bonusType: UNTYPED,
          source: attack.item.placed.entity?.id ?? "",
          effectId: "item:kickback",
          status: "applied",
          unverified: attack.mode.unverified,
        },
      ]
    : [];

/**
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 */
function twoHandDieOf({ mode }: ReadyAttack): number | undefined {
  const value = mode.traits.find(
    (t) => traitName(t.name) === "two-hand",
  )?.value;
  const die = /^d([1-9]\d*)$/.exec(value ?? "")?.[1];
  return die === undefined ? undefined : Number(die);
}

/**
 * Rules: Starfinder Player Core › Equipment › Items and Sizes
 */
function sizeNotes({ state }: Gear, { item, view }: ReadyAttack): string[] {
  const { placed } = item;
  const size = sizeAt(state);
  return placed.size === Size.LARGE &&
    placed.effectiveState === "wielded" &&
    view.category !== WeaponCategory.UNARMED &&
    (size === Size.SMALL || size === Size.MEDIUM)
    ? ["Wielding this Large weapon makes you clumsy 1."]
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
  const reachOfHost = hostReach(gear);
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
        reaches: reachOf(gear, selector, owner, reachOfHost),
      },
    ];
  });
}

const ownerAt = (entityId: string, via: string | undefined): Owner => ({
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
    default:
      return () => true;
  }
}

/** Whether the match takes an attack; `host` is what the effect's own item is installed in, or what that affects. */
function matching(
  { state, loadout }: Gear,
  match: WeaponMatch,
  owner: Owner,
  reachOfHost: (host: Address) => ReadonlySet<Address>,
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

/** By the address of a host, the items that the upgrades in it affect besides it. */
function hostReach({
  state,
  loadout: { entries },
}: Gear): (host: Address) => ReadonlySet<Address> {
  const cache = new Map<Address, ReadonlySet<Address>>();
  return (host) => {
    const known = cache.get(host);
    if (known !== undefined) return known;
    const entry = entries.get(host);
    const matches = entry?.view.body.upgradesApplyTo ?? [];
    const found = new Set<Address>();
    if (entry !== undefined && matches.length > 0) {
      const owner = ownerOf(entry.item, state);
      const context: MatchContext = {
        characterLevel: state.level,
        picks: (id) => picksAt(state, owner, id),
      };
      for (const [address, { view }] of entries)
        if (
          attackViews(view).some((a) =>
            (a.category === WeaponCategory.UNARMED ? asMelee(a) : [a]).some(
              (seen) => matches.some((m) => weaponMatches(m, seen, context)),
            ),
          )
        )
          found.add(address);
    }
    cache.set(host, found);
    return found;
  };
}

/**
 * An unarmed attack as a match of an upgrade that affects it sees it: without a category, or as an unarmed one.
 *
 * Rules: Starfinder Player Core › Equipment › Magic Items › Specific Magic Items › Hardlight Handwraps
 */
const asMelee = (attack: AttackView): readonly AttackView[] =>
  [WeaponCategory.UNSPECIFIED, WeaponCategory.UNARMED].map((category) => ({
    ...attack,
    category,
    groupId: "weapon-group.brawling",
    range: "melee",
  }));

// ---- What an effect reads for an attack --------------------------------------------------------------------------

/** When an effect applies, and the context it has anywhere else. */
type Condition = Pick<ModifierSource, "when" | "order" | "truth" | "ctx">;

/** The attack, with the hands that the effect reads anywhere else: those from before its own instance. */
const contextOf = (
  gear: Gear,
  attack: ReadyAttack,
  condition?: Condition,
): EvalContext => ({ ...attackContext(gear, attack), ...condition?.ctx });

/** Whether the effect applies to the attack that `ctx` has, which may decide what stays open without one. */
const judge = (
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
    const [problem] = expressionProblems(
      state,
      [{ entity: { id: source.source, effects: [effect] }, owner }],
      [],
      ctx,
    );
    if (problem !== undefined) {
      report(problems, owner, effect.id, problem);
      continue;
    }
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

/** One problem for each effect, however many attacks it fails with. */
function report(
  problems: Map<string, BuildProblem>,
  owner: Owner,
  effectId: string,
  problem: BuildProblem,
): void {
  problems.set(JSON.stringify([owner.entityId, effectId]), problem);
}

// ---- Damage that effects add -------------------------------------------------------------------------------------

/** What `extraPart` needs, once for all attacks. */
export interface DamageRun {
  readonly gear: Gear;
  /** The effect that added some damage. */
  readonly sourceOf: (damage: EffectDamage) => ModifierSource | undefined;
  /** By the effect's carrier and id. */
  readonly problems: Map<string, BuildProblem>;
}

export const damageRun = (gear: Gear): DamageRun => ({
  gear,
  sourceOf: changesOf(gear),
  problems: new Map(),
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
  const r =
    expr === undefined
      ? undefined
      : evalExpr(expr, state, owner, undefined, undefined, ctx);
  if (r !== undefined && "error" in r) {
    report(
      problems,
      owner,
      effectId,
      dataProblem(
        source,
        `Effect ${show(effectId)} of ${show(source)} cannot be computed: ${show(r.error)}.`,
      ),
    );
    return [];
  }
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
