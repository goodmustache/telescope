// The builder's public types (BUILD-001). Character and ruleset types are structural imports only (ARCH-001).
import type { Bulk } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { TextBlock } from "@goodmustache/sf2e-schema/ts/sf2e/v1/text_pb.js";
import type {
  Attribute,
  CharacterFile,
  ItemState,
  Pick,
} from "@telescope/character";
import type { Ruleset } from "@telescope/ruleset";

export type { Attribute, CharacterFile, ItemState, Pick, Ruleset };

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
  /** With `item`, the mode of the weapon whose condition it is (BUILD-042). */
  readonly mode?: string;
  /** With `entityId`, the effect whose value or condition it is (BUILD-042, BUILD-050). */
  readonly effectId?: string;
  /** What failed. With `effectId`, of the effect: its value, its `when`, its attack condition or the area it adds.
   * Without it, of the built-in parts of `entityId`: two have one id, or one isn't an item of the ruleset. */
  readonly part?:
    "value" | "when" | "strikeWhen" | "area" | "part-id" | "part-item";
  /** Set when a build without what is unverified lacks the problem (BUILD-049); never on a problem of the graph. */
  readonly unverified?: true;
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
  /** What gives it is unverified, or it differs without what is unverified (BUILD-049). */
  readonly unverified?: true;
}

export interface ModifierLine {
  readonly value: number;
  /** The `BonusType` name, lowercased without its prefix (`status`, `circumstance`, `item`, `untyped`). */
  readonly bonusType: string;
  /** The entity carrying the effect, or the item whose own statistics give the line. */
  readonly source: string;
  /** The effect's id, or `item:<statistic>` for a line of an item's own statistics (BUILD-038). */
  readonly effectId: string;
  readonly status: Status;
  /** What gives it is unverified, or it differs without what is unverified (BUILD-049). */
  readonly unverified?: true;
}

/**
 * A computed statistic (BUILD-021). Ids: `hp.max`, `perception`, `save.fortitude`, `save.reflex`, `save.will`,
 * a skill's entity id (`skill.<x>`), `lore.<topic>` (the topic as `loreTopicKey` gives it), `class-dc`, `ac`,
 * `attribute-check.<attribute>`, `spell-attack.<entry id>` and `spell-dc.<entry id>` of a spellcasting entry, and the
 * derived DCs `dc.perception`, `dc.save.<save>`, `dc.<skill entity id>` and `dc.lore.<topic>`. Speeds are keyed by
 * movement entity id.
 */
export interface Stat {
  readonly id: string;
  readonly total: number;
  readonly base: readonly Part[];
  readonly modifiers: readonly ModifierLine[];
  readonly notes: readonly string[];
  /** The second build, which leaves out what is unverified but keeps the verified picks, has another total (BUILD-049). */
  readonly unverified: boolean;
}

/** A modifier of initiative, whose status is among the other ones of initiative (BUILD-021). */
export interface InitiativeLine extends Omit<ModifierLine, "unverified"> {
  readonly unverified: boolean;
}

/** A speed: a `Stat` keyed by movement id (BUILD-026). */
export interface SpeedStat extends Stat {
  /**
   * No always-on effect sets this speed: the base is 0 and the total is not a speed, only what always changes the
   * speeds that the situational lines give.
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

/**
 * One owned item as the sheet shows it (BUILD-038). An item the grant graph opens choices for has them in
 * `Build.choices`, not here.
 */
export interface ItemSummary {
  /**
   * The inventory entry's id, `granted:<item id>` (with `@<via>` when several are granted), or a host's address followed by `+<part id>`. */
  readonly address: string;
  readonly origin: "inventory" | "granted" | "built-in";
  /** Unset for a custom entry. */
  readonly entityId?: string;
  /** A custom entry's name. */
  readonly name?: string;
  /** The state the item ends up in. */
  readonly state: ItemState;
  readonly invested: boolean;
  /**
   * False when its placement is a problem: it counts as carried and adds nothing to the sheet. What the
   * graph took from a granted item, such as trainings, feat slots, size, hands and entities, stays (BUILD-029).
   */
  readonly placed: boolean;
  /** On a companion, which the builder doesn't compute. */
  readonly notComputed: boolean;
  /** The character without what is unverified lacks it, or has another item at its address (BUILD-033, BUILD-049). */
  readonly unverified: boolean;
  readonly quantity: number;
  /** The `ItemGrade` name, lowercased without its prefix (`tactical`). */
  readonly grade?: string;
  readonly slots: readonly ItemSlot[];
  /** Its open choices with their legal options. */
  readonly choices: readonly OpenChoice[];
  /** What could change the item in play. */
  readonly notes: readonly string[];
}

/** A slot of an owned item and the addresses of the items in it. */
export interface ItemSlot {
  /** Empty for the upgrade slots that the item's own statistics count. */
  readonly id: string;
  /** The `SlotKind` name, lowercased without its prefix (`upgrade`). */
  readonly kind: string;
  readonly occupants: readonly string[];
}

/** A part that says whether what gives it is unverified (BUILD-049). */
export interface CheckedPart extends Omit<Part, "unverified"> {
  readonly unverified: boolean;
}

/** Credits: `left` is `budget` less `spent`. */
export interface Wealth {
  readonly budget: number;
  readonly spent: number;
  readonly left: number;
  /** UPBs owned, which the budget doesn't count. */
  readonly upb: number;
  /** `upb` differs without what is unverified (BUILD-049). */
  readonly upbUnverified: boolean;
  /** `budget`, `spent` or `left` differs without what is unverified (BUILD-049). */
  readonly unverified: boolean;
  readonly budgetParts: readonly CheckedPart[];
  readonly lines: readonly {
    readonly item: string;
    readonly credits: number;
    readonly unverified: boolean;
  }[];
}

export interface HandsSheet {
  readonly total: number;
  readonly used: number;
  /** `total` or `used` differs without what is unverified (BUILD-049). */
  readonly unverified: boolean;
  readonly parts: readonly (CheckedPart & {
    /** The most Bulk each of these hands takes; unset means no limit. */
    readonly maxBulk?: Bulk;
    /** These hands hold, draw and stow items but don't wield them. */
    readonly holdOnly?: boolean;
  })[];
}

export interface Limits {
  /** `unverified` is about `used`; `max` says it itself. */
  readonly implants: {
    readonly used: number;
    readonly max: Stat;
    readonly unverified: boolean;
  };
  readonly invested: {
    readonly used: number;
    readonly max: number;
    readonly unverified: boolean;
  };
}

/** The Bulk carried, in whole Bulk; a line keeps its tenths. */
export interface BulkSheet {
  readonly carried: number;
  /** `carried` differs without what is unverified; the limits say it themselves (BUILD-049). */
  readonly unverified: boolean;
  readonly encumbered: Stat;
  readonly maximum: Stat;
  readonly lines: readonly BulkLine[];
}

/** What an item adds to the Bulk carried: `bulk` less every `ignored` value. */
export interface BulkLine {
  readonly item: string;
  /** The item's own Bulk, 0 for the body. */
  readonly bulk: number;
  /** What its slots take off the Bulk of their contents: what they print, then the modifiers of it. */
  readonly ignored: readonly {
    /** Below 0 for a modifier that lowers what the slots ignore. */
    readonly value: number;
    /** The entity carrying the modifier; unset for what the slots print. */
    readonly source?: string;
    readonly unverified: boolean;
  }[];
  readonly unverified: boolean;
}

/** Damage beside an attack's own, of its own type. */
export interface DamagePart {
  /** 0 with `value` set: flat damage. */
  readonly dice: number;
  readonly die: number;
  readonly value?: number;
  readonly typeId: string;
  readonly persistent: boolean;
  /** The entity carrying the effect. */
  readonly source: string;
  readonly effectId: string;
  readonly situational: boolean;
  /** What gives it is unverified, or it differs without what is unverified (BUILD-049). */
  readonly unverified: boolean;
}

/** The ammunition printed for a weapon, which says nothing of what is loaded or left. An app names it "printed". */
export interface PrintedAmmunition {
  /** How much the weapon holds. */
  readonly magazine?: number;
  /** What one attack uses. */
  readonly expend?: number;
  /** What Auto-Fire uses for each target, in place of `expend`. */
  readonly expendPerTarget?: number;
}

/** One Strike the character can make. */
export interface Strike {
  /** The item's address. */
  readonly item: string;
  readonly itemId: string;
  /** Unset for the weapon's base statistics. */
  readonly modeId?: string;
  readonly name: string;
  readonly kind: "melee" | "ranged" | "thrown";
  readonly attack: Stat;
  readonly damage: {
    readonly dice: number;
    readonly die: number;
    /** The die when both hands wield it. */
    readonly twoHandDie?: number;
    readonly typeId: string;
    readonly bonus: Stat;
    readonly extra: readonly DamagePart[];
  };
  /** The multiple attack penalties of the second and of each later attack. */
  readonly map: readonly [number, number];
  readonly traits: readonly string[];
  /** In feet. */
  readonly rangeIncrement?: number;
  /** Without `expend` for the Strike of an area weapon, which uses no more. */
  readonly printedAmmunition?: PrintedAmmunition;
  /** Only something in play decides whether it can be made. */
  readonly situational: boolean;
  /** Without what is unverified it is missing, or its own numbers or traits differ; its stats and extra damage say it themselves. */
  readonly unverified: boolean;
  readonly notes: readonly string[];
}

/** One area attack, which targets make a save against. */
export interface AreaAttack {
  /** The item's address. */
  readonly item: string;
  readonly itemId: string;
  /** The address of the grenade that a launcher fires. */
  readonly with?: string;
  /** For an area that an effect adds: the name of what adds it, the entity carrying the effect, and the effect's id. */
  readonly from?: string;
  readonly source?: string;
  readonly effectId?: string;
  /** Unset for the weapon's base statistics. */
  readonly modeId?: string;
  readonly name: string;
  /** Area Fire or Auto-Fire. */
  readonly action: "area" | "auto";
  readonly actions: number;
  /** Unset when targets make no save, and then there is no `dc`. */
  readonly save?: "fortitude" | "reflex" | "will";
  readonly dc?: Stat;
  readonly shape: "burst" | "cone" | "line";
  /** In feet, like `range`. */
  readonly size: number;
  readonly range?: number;
  /** The launcher's for a grenade that one fires. */
  readonly printedAmmunition?: PrintedAmmunition;
  readonly damage?: {
    readonly dice: number;
    readonly die: number;
    readonly typeId: string;
    readonly bonus: Stat;
    readonly extra: readonly DamagePart[];
  };
  readonly traits: readonly string[];
  /** As on a `Strike`, and also for the grenade it fires. */
  readonly unverified: boolean;
  readonly notes: readonly string[];
}

export type SpellcastingKind = "prepared" | "spontaneous" | "innate" | "focus";

/** When spent slots return. */
export type Recharge =
  "daily" | "ten-minutes" | "never" | "hour" | "minute" | "round" | "session";

/** What gives a spell or an entry. */
export interface SpellSource {
  /** The entity it comes from. */
  readonly source: string;
  /** The key of the choice whose pick granted that entity, as on an `OpenChoice`. */
  readonly via?: string;
  /** The player picked the spell in a choice of `source`; a spell that a preset fills the choice with isn't picked. */
  readonly picked: boolean;
}

/** One spell an entry has at one rank (BUILD-053). */
export interface EntrySpell {
  /** Unset for a spell no source has an entry for; `notes` name it (RULING-072). */
  readonly spell?: string;
  readonly rank: number;
  readonly cantrip: boolean;
  /** The character can cast it at this rank. On a spontaneous entry the castable spells are the repertoire (RULING-067). */
  readonly castable: boolean;
  readonly signature: boolean;
  /** It is on the character's spell list, whatever its traditions. */
  readonly onSpellList: boolean;
  readonly cached: boolean;
  /** Names of traits the spell loses. */
  readonly removedTraits: readonly string[];
  readonly notes: readonly TextBlock[];
  readonly sources: readonly SpellSource[];
  readonly unverified: boolean;
}

/** One way the character casts spells (BUILD-052). */
export interface SpellcastingEntry {
  readonly id: string;
  readonly kind: SpellcastingKind;
  /** Unset while nothing has decided it. */
  readonly tradition?: string;
  readonly attribute?: Attribute;
  /** The ids of its spell attack and spell DC in `Sheet.stats` (BUILD-055). */
  readonly attack: string;
  readonly dc: string;
  /** By rank. Rank 0 is the cantrips a prepared caster prepares. */
  readonly slots: readonly {
    readonly rank: number;
    readonly count: number;
    readonly unverified: boolean;
  }[];
  readonly recharge: Recharge;
  readonly spells: readonly EntrySpell[];
  readonly sources: readonly SpellSource[];
  readonly unverified: boolean;
}

/** The focus pool, worked out from the focus spells (BUILD-054). */
export interface FocusPool {
  readonly max: number;
  /** The ids of the focus spells that cost a Focus Point. */
  readonly spells: readonly string[];
  readonly unverified: boolean;
}

/** The computed character, from legal picks only (BUILD-021 to BUILD-055). */
export interface Sheet {
  /** False when an active variant is not fully automated: show the numbers as unreliable. */
  readonly reliable: boolean;
  readonly attributes: Readonly<Record<Attribute, AttributeValue>>;
  readonly stats: ReadonlyMap<string, Stat>;
  /** What a check for initiative gets beside its own modifiers; every Perception and skill check notes it. */
  readonly initiative: readonly InitiativeLine[];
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
  readonly spellcasting: readonly SpellcastingEntry[];
  /** Unset without a focus spell that costs a point. */
  readonly focusPool?: FocusPool;
  /** In worship order. */
  readonly worship: readonly Worshipped[];
  readonly wealth: Wealth;
  readonly bulk: BulkSheet;
  readonly hands: HandsSheet;
  readonly limits: Limits;
  readonly strikes: readonly Strike[];
  readonly areaAttacks: readonly AreaAttack[];
}

export interface Build {
  readonly choices: readonly OpenChoice[];
  readonly problems: readonly BuildProblem[];
  /** What the character owns: granted items, then the inventory, with built-in parts after their host (BUILD-033). */
  readonly items: readonly ItemSummary[];
  readonly sheet: Sheet;
}
