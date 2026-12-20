// Shared string helpers: code-unit order, Lore topic keys, choice keys and training keys.
import {
  type Selector,
  SelectorTarget,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import type { Owner } from "./state.ts";

/** Compares by UTF-16 code unit, never by locale (BUILD-001). */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** A Lore topic as stat ids and comparisons use it: NFC, then lowercase, as CHAR-004 compares topics. */
export function loreTopicKey(topic: string): string {
  return topic.normalize("NFC").toLowerCase();
}

/** The key of a stored choice (CHAR-003). */
export const choiceKey = (c: {
  slot: string;
  level: number;
  via?: string;
}): string => `${c.via === undefined ? "" : `${c.via}>`}${c.slot}@${c.level}`;

/**
 * The level-1 choice key (CHAR-003) of the choice `choiceId` local to `owner`: `<via>>` when the owner has a `via`,
 * then `<entity id>/<choiceId>@1` (BUILD-003).
 */
export function ownerChoiceKey(owner: Owner, choiceId: string): string {
  return `${owner.via === undefined ? "" : `${owner.via}>`}${owner.entityId}/${choiceId}@1`;
}

/**
 * The order of choices (BUILD-017), which decides who keeps a pick that only one choice may have: the graph's by key,
 * then those of owned items by the item's address, then by key. Two addresses, one of which begins with the other,
 * can sort the other way round inside a key, so the key alone does not give the order.
 */
export const compareChoices = (
  a: { address?: string | undefined; key?: string },
  b: { address?: string | undefined; key?: string },
): number =>
  compareStrings(a.address ?? "", b.address ?? "") ||
  compareStrings(a.key ?? "", b.key ?? "");

/**
 * The training key of a proficiency `selector` (BUILD-024): a skill's entity id (`skill.<x>`); `lore.<topic>` for a
 * Lore, given its topic; otherwise the target's name lowercased with `-` for `_` (`perception`, `class-dc`), followed
 * by `.<key>` when the selector has a key (`save.fortitude`). A skill selector without a key or topic names no single
 * skill (the skill comes from a choice or the deity), so it has none; neither does weapon or armor proficiency, which a
 * match selects (BUILD-031).
 */
export function trainingKey(
  selector: Selector,
  lore?: string,
): string | undefined {
  if (selector.target === SelectorTarget.SKILL) {
    if (lore !== undefined) return `lore.${loreTopicKey(lore)}`;
    return selector.key === "" ? undefined : selector.key;
  }
  const name = SelectorTarget[selector.target];
  if (
    name === undefined ||
    selector.target === SelectorTarget.UNSPECIFIED ||
    selector.target === SelectorTarget.WEAPON_PROFICIENCY ||
    selector.target === SelectorTarget.ARMOR_PROFICIENCY
  )
    return undefined;
  const target = name.toLowerCase().replaceAll("_", "-");
  return selector.key === "" ? target : `${target}.${selector.key}`;
}
