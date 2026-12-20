// The builder's public types (BUILD-001). Character and ruleset types are structural imports only (ARCH-001).
import type { TextBlock } from "@goodmustache/sf2e-schema/ts/sf2e/v1/text_pb.js";
import type { Attribute, CharacterFile, Pick } from "@telescope/character";
import type { Ruleset } from "@telescope/ruleset";

export type { Attribute, CharacterFile, Pick, Ruleset };

/** How an item is equipped, for the equipment hook (BUILD-029). */
export type EquipState = "worn" | "held" | "carried" | "invested" | "wielded";

export interface BuildOptions {
  readonly equipment?: readonly {
    readonly entityId: string;
    readonly state: EquipState;
  }[];
}

export type ProblemKind =
  | "illegal-pick"
  | "too-many-picks"
  | "orphaned-pick"
  | "bad-via"
  | "prerequisite-not-met"
  | "attribute-over-cap"
  | "lineage-limit"
  | "duplicate-feat"
  | "unsupported-level"
  | "variant-not-automated"
  | "data"
  | "ruleset"
  | "over-budget"
  | "not-for-sale"
  | "bad-placement"
  | "bad-state"
  | "too-many-hands"
  | "too-many-implants"
  | "too-many-invested"
  | "two-armors"
  | "not-computed"
  | "item-bonus-removed"
  | "encumbered"
  | "over-maximum"
  | "custom-item";

/** One problem with the build (BUILD-030). Problems sort by choice key, then pick index. */
export interface BuildProblem {
  readonly kind: ProblemKind;
  readonly severity: "error" | "warning";
  /** The choice key the problem is about. */
  readonly key?: string;
  /** The index of the pick in the stored choice. */
  readonly pick?: number;
  readonly entityId?: string;
  /** The address of the owned item the problem is about (BUILD-033). */
  readonly item?: string;
  /** At most 1,000 characters; every interpolated value is escaped. */
  readonly message: string;
}

export type ChoiceKind = "entity" | "attribute" | "skill" | "option" | "lore";

/** A slot the grant graph opens, with its legal options and the picks that apply (BUILD-003). */
export interface OpenChoice {
  /** The choice key: `<via>>` when `via` is set, then `<slot>@<level>` (CHAR-003). */
  readonly key: string;
  /** `<grantor id>/<id>`, or `character/<name>` for a slot the engine opens. */
  readonly slot: string;
  readonly level: 1;
  /** The key of the choice whose pick granted the slot's grantor; unset for root and subclass slots. */
  readonly via?: string;
  /** The entity that opens the slot, or `character` for an engine slot. */
  readonly grantor: string;
  readonly kind: ChoiceKind;
  /** How many picks; unset for a budget choice. */
  readonly count?: number;
  /** The most the picks' option costs may add up to; unset for a count choice. */
  readonly budget?: number;
  /** Whether the choice is complete without reaching its count or budget. */
  readonly optional: boolean;
  /** The legal options, in a stable order. */
  readonly options: readonly Pick[];
  /** Whether any Lore topic may be picked as `{ lore }`. */
  readonly freeLore: boolean;
  /** The Lore topics a `{ lore }` pick must be one of; empty when free or not a Lore choice. */
  readonly loreTopics: readonly string[];
  /** The legal picks that apply, in stored order up to the count or budget. */
  readonly picks: readonly Pick[];
  readonly complete: boolean;
}

/** Whether a modifier counts towards its stat's total (BUILD-023). */
export type Status = "applied" | "suppressed" | "situational";

/** A base part of a stat: an attribute, a proficiency, a fixed 10. */
export interface Part {
  readonly label: string;
  readonly value: number;
  /** The entity the part comes from. */
  readonly source?: string;
}

export interface ModifierLine {
  readonly value: number;
  /** The `BonusType` name, lowercased without its prefix (`status`, `circumstance`, `item`, `untyped`). */
  readonly bonusType: string;
  /** The entity carrying the effect. */
  readonly source: string;
  readonly effectId: string;
  readonly status: Status;
}

/**
 * A computed statistic (BUILD-021). Ids: `hp.max`, `perception`, `save.fortitude`, `save.reflex`, `save.will`,
 * a skill's entity id (`skill.<x>`), `lore.<topic>` (the topic as `loreTopicKey` gives it), `class-dc`, `ac`,
 * `attribute-check.<attribute>`, and the derived DCs `dc.perception`, `dc.save.<save>`, `dc.<skill entity id>`
 * and `dc.lore.<topic>`. Speeds are keyed by movement entity id.
 */
export interface Stat {
  readonly id: string;
  readonly total: number;
  readonly base: readonly Part[];
  readonly modifiers: readonly ModifierLine[];
  readonly notes: readonly string[];
  /** A prerequisite or input could not be checked, so the total may be wrong. */
  readonly unverified: boolean;
}

/** A speed: a `Stat` keyed by movement id (BUILD-026). */
export interface SpeedStat extends Stat {
  /**
   * No always-on effect sets this speed: the base is 0 and the total is not a speed. The situational lines say what the
   * speed would be.
   */
  readonly situationalOnly: boolean;
}

/** An attribute modifier after phase A (BUILD-018). */
export interface AttributeValue {
  readonly modifier: number;
  /** A boost at +4 or higher set the partial-boost bit. */
  readonly partial: boolean;
  /** Each boost and flaw, with its source. */
  readonly parts: readonly Part[];
}

/** Something an effect grants that is not a stat: a sense, a language, a resistance, a note. */
export interface Granted {
  readonly id: string;
  readonly value?: number;
  /** The entity the grant comes from. */
  readonly source: string;
  readonly unverified: boolean;
}

/** A worshipped deity or philosophy, with its edicts and anathema (BUILD-026; RULING-024). */
export interface Worshipped {
  readonly id: string;
  readonly kind: "deity" | "philosophy";
  /** The deity every "your deity" read uses. */
  readonly patron: boolean;
  readonly edicts: readonly TextBlock[];
  readonly anathema: readonly TextBlock[];
}

/** The computed character, from legal picks only (BUILD-021 to BUILD-029). */
export interface Sheet {
  /** False when an active variant is not fully automated: show the numbers as unreliable. */
  readonly reliable: boolean;
  readonly attributes: Readonly<Record<Attribute, AttributeValue>>;
  readonly stats: ReadonlyMap<string, Stat>;
  readonly speeds: ReadonlyMap<string, SpeedStat>;
  readonly senses: readonly Granted[];
  readonly languages: readonly Granted[];
  readonly resistances: readonly Granted[];
  readonly weaknesses: readonly Granted[];
  readonly immunities: readonly Granted[];
  readonly resources: readonly Granted[];
  readonly traits: readonly string[];
  /** The character's `Size` name (BUILD-032), lowercased without its prefix (`medium`). */
  readonly size?: string;
  readonly notes: readonly Granted[];
  readonly spellcasting: readonly Granted[];
  /** In worship order. */
  readonly worship: readonly Worshipped[];
}

export interface Build {
  readonly choices: readonly OpenChoice[];
  readonly problems: readonly BuildProblem[];
  readonly sheet: Sheet;
}
