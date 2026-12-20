/** Which of the character's weapons and unarmed attacks can attack, and in which modes (BUILD-042). */

import { WeaponCategory } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { EffectiveItem, EffectiveMode } from "./effective.ts";
import type { Gear } from "./gear.ts";
import { type EvalContext, withHands } from "./loadout.ts";
import type { AttackView } from "./match.ts";
import { ownerOf } from "./owned.ts";
import { evaluate, type Truth } from "./predicate.ts";
import { instanceOrder } from "./state.ts";

/** One attack the character can make now: a Strike, or an area attack when its mode has `area`. */
export interface ReadyAttack {
  readonly item: EffectiveItem;
  readonly mode: EffectiveMode;
  readonly view: AttackView;
  readonly kind: "melee" | "ranged" | "thrown";
}

/** What the predicates and values that this attack decides read. */
export const attackContext = (
  gear: Gear,
  { view, mode }: ReadyAttack,
): EvalContext => ({
  loadout: gear.loadout,
  attack: view,
  weaponDice: mode.damage?.dice ?? 0,
});

/** Every mode of every item that can attack, but those whose conditions are false, in the order of the items. */
export function readyAttacks(gear: Gear): readonly ReadyAttack[] {
  const out: ReadyAttack[] = [];
  for (const item of gear.items.values()) {
    const { weapon, hands } = item.body;
    if (weapon === undefined || !canAttack(item, gear)) continue;
    for (const mode of item.modes) {
      const attack: ReadyAttack = {
        item,
        mode,
        kind: mode.kind,
        view: {
          item: item.view,
          category: weapon.category,
          groupId: mode.groupId,
          damageTypeId: mode.damage?.damageTypeId ?? "",
          traits: mode.traits,
          // Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
          range: mode.kind === "melee" ? "melee" : "ranged",
          hands,
        },
      };
      if (attackTruth(gear, attack) !== false) out.push(attack);
    }
  }
  return out;
}

/**
 * Whether the attack can be made: the `when` of its mode and every `strikeWhen`, read with the attack itself. What an
 * effect asks is read as the rest of that effect is.
 */
export function attackTruth(gear: Gear, attack: ReadyAttack): Truth {
  const { item, mode } = attack;
  const { state } = gear;
  const owner = ownerOf(item.placed, state);
  const order = instanceOrder(state, owner);
  const ctx = attackContext(gear, attack);
  const { when } = item.body.weapon?.modes.find((m) => m.id === mode.id) ?? {};
  const own = [...(when === undefined ? [] : [when]), ...item.strikeWhen];
  const truths = [
    ...own.map((p) => evaluate(p, state, order, owner, ctx)),
    ...mode.strikeWhen.map((c) =>
      evaluate(c.when, state, c.order, c.owner, {
        ...ctx,
        loadout: withHands(gear.loadout, c.hands),
      }),
    ),
  ];
  if (truths.includes(false)) return false;
  return truths.includes("situational") ? "situational" : true;
}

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
