/** Which of the character's weapons and unarmed attacks can attack, and in which modes (BUILD-042). */

import { WeaponCategory } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  attackViewOf,
  type EffectCondition,
  type EffectiveItem,
  type EffectiveMode,
} from "./effective.ts";
import type { Gear } from "./gear.ts";
import { type EvalContext, withHands } from "./loadout.ts";
import type { AttackView } from "./match.ts";
import { ownerOf } from "./owned.ts";
import { evaluate, type Truth } from "./predicate.ts";
import { predicateError } from "./problems.ts";
import { dataProblem, show } from "./slots.ts";
import { instanceOrder } from "./state.ts";
import type { BuildProblem, PrintedAmmunition } from "./types.ts";

/** One attack the character can make now: a Strike, or an area attack when its mode has `area`. */
export interface ReadyAttack {
  readonly item: EffectiveItem;
  readonly mode: EffectiveMode;
  readonly view: AttackView;
  readonly kind: "melee" | "ranged" | "thrown";
  /** Those of the action that makes it, as in `EvalContext`. */
  readonly actionTraits: readonly string[];
}

/**
 * The traits of the action that makes an area attack, and of the one that makes a Strike, as far as terms read them.
 *
 * Rules: Starfinder Player Core › Playing the Game › Actions › Basic Actions › Specialty Basic Actions › Area Fire
 * Rules: Starfinder Player Core › Playing the Game › Actions › Basic Actions › Specialty Basic Actions › Auto-Fire
 * Modelling choice: an undermounted launcher's Launch counts as an area action (RULING-035).
 */
export const AREA_ACTION: readonly string[] = ["area"];
export const STRIKE_ACTION: readonly string[] = [];

/** What the predicates and values that this attack decides read. */
export const attackContext = (
  gear: Gear,
  { view, mode, actionTraits }: ReadyAttack,
): EvalContext => ({
  loadout: gear.loadout,
  attack: view,
  weaponDice: mode.damage?.dice ?? 0,
  actionTraits,
});

/**
 * Every mode of every item that can attack with an action of these traits, but those whose conditions are false, in the
 * order of the items.
 */
export function readyAttacks(
  gear: Gear,
  actionTraits: readonly string[],
): readonly ReadyAttack[] {
  const out: ReadyAttack[] = [];
  for (const item of gear.items.values()) {
    if (!canAttack(item, gear)) continue;
    for (const mode of item.modes) {
      const view = attackViewOf(item, mode);
      if (view === undefined) continue;
      const attack: ReadyAttack = {
        item,
        mode,
        kind: mode.kind,
        view,
        actionTraits,
      };
      if (attackCondition(gear, attack).truth !== false) out.push(attack);
    }
  }
  return out;
}

/**
 * What a ranged attack shows of its weapon's magazine and expend, as a field to spread: the mode's own, else the
 * weapon's. An unset number is 0. `uses` says what the attack expends.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Statistics › Magazine
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Statistics › Expend
 * Rules: Starfinder Player Core › Playing the Game › Actions › Basic Actions › Specialty Basic Actions › Auto-Fire
 * Modelling choice: these are the printed numbers, not what is loaded or what a better battery holds (RULING-100).
 */
export function printedAmmunition(
  { item, mode, kind }: ReadyAttack,
  uses: "expend" | "per-target" | "nothing",
): { readonly printedAmmunition?: PrintedAmmunition } {
  const { weapon } = item.body;
  if (kind !== "ranged" || weapon === undefined) return {};
  const own = weapon.modes.find((m) => m.id === mode.id);
  const magazine = own?.magazine || weapon.magazine;
  const expend = own?.expend || weapon.expend;
  const used = {
    expend: expend === 0 ? {} : { expend },
    "per-target": magazine === 0 && expend === 0 ? {} : { expendPerTarget: 2 },
    nothing: {},
  }[uses];
  const printed = { ...(magazine === 0 ? {} : { magazine }), ...used };
  return Object.keys(printed).length === 0
    ? {}
    : { printedAmmunition: printed };
}

export interface AttackCondition {
  readonly truth: Truth;
  /** One for each condition that can't be computed; none when another one is false. */
  readonly problems: readonly BuildProblem[];
}

/**
 * Whether the attack can be made: the `when` of its mode and every `strikeWhen`, read with the attack itself. What an
 * effect asks is read as the rest of that effect is.
 *
 * Modelling choice: whether an attack can be made is open while one of its conditions can't be computed.
 */
export function attackCondition(
  gear: Gear,
  attack: ReadyAttack,
): AttackCondition {
  const { item, mode } = attack;
  const { state } = gear;
  const { address, entity } = item.placed;
  const itemId = entity?.id ?? "";
  const owner = ownerOf(item.placed, state);
  const order = instanceOrder(state, owner);
  const ctx = attackContext(gear, attack);
  const { when } = item.body.weapon?.modes.find((m) => m.id === mode.id) ?? {};
  const ofMode = mode.id === undefined ? {} : { mode: mode.id };
  const conditions = [
    ...(when === undefined
      ? []
      : [
          {
            ...{ when, owner, order, ctx },
            what: `The condition of mode ${show(mode.id)} of ${show(itemId)}`,
            about: { item: address, ...ofMode },
          },
        ]),
    ...item.strikeWhen.map((p) => ({
      ...{ when: p, owner, order, ctx },
      what: `The attack condition of ${show(itemId)}`,
      about: { item: address },
    })),
    ...mode.strikeWhen.map((c) => ({
      ...c,
      ctx: conditionContext(gear, attack, c),
      what: `The attack condition of effect ${show(c.effectId)} of ${show(c.owner.entityId)}`,
      about: { effectId: c.effectId, part: "strikeWhen" as const },
    })),
  ];
  const truths = conditions.map((c) =>
    evaluate(c.when, state, c.order, c.owner, c.ctx),
  );
  if (truths.includes(false)) return { truth: false, problems: [] };
  const problems = conditions.flatMap((c) => {
    const error = predicateError(c.when, state, c.owner, c.order, c.ctx);
    if (error === undefined) return [];
    const message = `${c.what} cannot be computed: ${show(error)}.`;
    return [{ ...dataProblem(c.owner.entityId, message), ...c.about }];
  });
  return {
    truth:
      problems.length > 0 || truths.includes("situational")
        ? "situational"
        : true,
    problems,
  };
}

/** What a condition of an effect reads: the attack, with the hands that the effect reads anywhere else. */
export const conditionContext = (
  gear: Gear,
  attack: ReadyAttack,
  { hands }: EffectCondition,
): EvalContext => ({
  ...attackContext(gear, attack),
  loadout: withHands(gear.loadout, hands),
});

/**
 * Whether the item is where it can attack from.
 *
 * Rules: Starfinder Player Core › Equipment › Weapons › Unarmed Attacks
 * Rules: Starfinder Player Core › Equipment › Shields › Attacking with a Shield
 * Rules: Starfinder Tech Core › Tech Gear › Weapon Upgrades › Installed Weapons
 * Rules: Starfinder Tech Core › Tech Ancestries › SRO › SRO Ancestry Feats › 1st Level › Weapon Mount
 * Modelling choice: a shield attacks only while it is wielded, so one in a mount or implanted gives no Strike.
 */
function canAttack(item: EffectiveItem, gear: Gear): boolean {
  const { placed, body } = item;
  if (placed.notComputed) return false;
  if (body.shield !== undefined && placed.effectiveState !== "wielded")
    return false;
  switch (placed.effectiveState) {
    case "wielded":
      return true;
    case "implanted":
      return (
        placed.hostSlot !== undefined ||
        placed.host === undefined ||
        hostLends(placed.host, gear)
      );
    case "worn":
      return (
        body.weapon?.category === WeaponCategory.UNARMED ||
        placed.hostSlot !== undefined ||
        (placed.host !== undefined && hostLends(placed.host, gear))
      );
    case "carried":
    case "elsewhere":
    case "held":
    default:
      return false;
  }
}

/**
 * Whether the item at the address lets a part built into it attack.
 *
 * Rules: Starfinder Tech Core › Tech Gear › Weapon Upgrades › Installed Weapons
 * Modelling choice: a weapon built into another item attacks from where that item could, and one built into worn armor
 * as one installed in it does. A host without weapon statistics lends it a Strike only when it is worn armor or itself
 * wielded, so one built into a badge in a body slot gives none.
 */
function hostLends(address: string, gear: Gear): boolean {
  const host = gear.items.get(address);
  if (host === undefined) return false;
  if (host.body.armor !== undefined) return true;
  if (
    host.body.weapon === undefined &&
    host.placed.effectiveState !== "wielded"
  )
    return false;
  return canAttack(host, gear);
}
