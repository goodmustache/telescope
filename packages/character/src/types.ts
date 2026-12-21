import type { Attribute as SchemaAttribute } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";

/** The character file format this build writes, and the newest it reads (CHAR-009). */
export const CURRENT_FORMAT = 3;

/**
 * An attribute, as the `Attribute` enum names it, lowercased and without its prefix.
 *
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 2: Start Building Attribute Modifiers › The Six Attribute Modifiers
 */
export type Attribute = Lowercase<
  Exclude<keyof typeof SchemaAttribute, "UNSPECIFIED">
>;

/** One pick of a choice (CHAR-004). A string pick is an entity id; `owned` is an inventory id. */
export type Pick =
  | string
  | { readonly lore: string }
  | { readonly attribute: Attribute }
  | { readonly option: string }
  | { readonly owned: string }
  | { readonly spell: string; readonly rank: number };

/** One decision the player made, holding its current picks (CHAR-003). */
export interface Choice {
  /** `<grantor>/<choiceId>`. */
  readonly slot: string;
  /** The character level the choice was made at; 0 for an item's own choice. */
  readonly level: number;
  /** The key of the choice whose pick granted this slot's grantor. */
  readonly via?: string;
  /** In the order chosen. */
  readonly picks: readonly Pick[];
}

/** The states an item can be in (CHAR-013). */
export const ITEM_STATES = [
  "worn",
  "held",
  "wielded",
  "carried",
  "implanted",
  "elsewhere",
] as const;

export type ItemState = (typeof ITEM_STATES)[number];

/** How an item was acquired: `found` costs nothing (CHAR-013). */
export const ACQUIRED = ["bought", "found"] as const;

export type Acquired = (typeof ACQUIRED)[number];

/**
 * The grades of a precious material.
 *
 * Rules: Starfinder Player Core › Equipment › Precious Ammunition & Weapons
 */
export const MATERIAL_GRADES = ["low", "standard", "high"] as const;

/** A precious material an item is made of, and its grade (CHAR-013). */
export interface Material {
  readonly id: string;
  readonly grade: (typeof MATERIAL_GRADES)[number];
}

/** An item that has no entity (CHAR-013). An absent `bulk` or `price` is 0. */
export interface CustomItem {
  readonly name: string;
  /** `L` is light Bulk. */
  readonly bulk?: number | "L";
  /** In credits. */
  readonly price?: number;
  /** Slot kinds. */
  readonly installsInto?: readonly string[];
  readonly note?: string;
}

/** One piece of gear the player added (CHAR-013). It has exactly one of `item` and `custom`. */
export interface InventoryEntry {
  readonly id: string;
  readonly item?: string;
  readonly custom?: CustomItem;
  /** In purchase units; 1 when absent. */
  readonly quantity?: number;
  /** Required without `in` and with `in: none`; otherwise absent means the state the place gives. */
  readonly state?: ItemState;
  readonly invested?: boolean;
  /** An inventory id, a granted or built-in address, `body`, `none` or `companion:<id>`. */
  readonly in?: string;
  /** The host's slot it fills. */
  readonly slot?: string;
  readonly grade?: string;
  /**
   * The character's size when absent.
   *
   * Rules: Starfinder Player Core › Equipment › Items and Sizes
   */
  readonly size?: string;
  readonly material?: Material;
  /** Rules: Starfinder Player Core › Equipment › Shoddy Items */
  readonly shoddy?: boolean;
  /** `bought` when absent. */
  readonly acquired?: Acquired;
  /** The item's own choices and those that what it grants opens, sorted as the file's. */
  readonly choices?: readonly Choice[];
}

/** Changes to one granted or built-in item (CHAR-014). An absent key keeps what the grant gives. */
export interface GrantedGearEntry {
  /** A granted or built-in address. */
  readonly of: string;
  readonly state?: ItemState;
  readonly invested?: boolean;
  readonly in?: string;
  readonly slot?: string;
  /** The item it was upgraded to. */
  readonly item?: string;
  /** The grade it was upgraded to. */
  readonly grade?: string;
  readonly material?: Material;
  /** How the upgrade was acquired. */
  readonly acquired?: Acquired;
  readonly choices?: readonly Choice[];
}

/** Credits gained, or spent when negative, other than by buying gear (CHAR-015). */
export interface CreditEntry {
  readonly amount: number;
  readonly note: string;
}

/** An exact release of a source; structurally `@telescope/ruleset`'s `ReleasePin`. */
export interface ReleasePin {
  readonly sourceId: string;
  /** `YYYY-MM-DD`. */
  readonly releaseDate: string;
}

/** Why completion added a release; `@telescope/ruleset`'s `AddReason`. */
export type AddReason =
  "core" | "requires" | "amend-target" | "errata" | "earlier-release" | "as-of";

/** A release that completion added; structurally `@telescope/ruleset`'s `AddedRelease`. */
export interface AddedRelease {
  readonly pin: ReleasePin;
  /** The release that needed it. */
  readonly from: ReleasePin;
  readonly reason: AddReason;
}

/**
 * What the player asked for (CHAR-002): sources up to a date, less the errata and FAQ sources they opted out of, or
 * explicit pins.
 */
export type RulesetRequest =
  | {
      readonly sources: readonly string[];
      readonly excludeSources?: readonly string[];
      readonly asOf?: string;
    }
  | { readonly pins: readonly ReleasePin[] };

export interface CharacterRuleset {
  readonly request: RulesetRequest;
  /** The completed selection. */
  readonly pins: readonly ReleasePin[];
  readonly added: readonly AddedRelease[];
  /** Variant rule entity ids. */
  readonly variants: readonly string[];
}

/** The single-line `details` keys, at most 200 code points each (CHAR-006). */
export const SINGLE_LINE_DETAILS = [
  "player",
  "pronouns",
  "gender",
  "age",
  "height",
  "weight",
  "homeWorld",
  "portOfCall",
  "deity",
  "faction",
] as const;

/** The multi-line `details` keys, at most 5,000 code points each (CHAR-006). */
export const MULTI_LINE_DETAILS = [
  "appearance",
  "personality",
  "attitude",
  "likes",
  "dislikes",
  "catchphrases",
  "edicts",
  "anathema",
  "allies",
  "enemies",
  "backgroundNotes",
  "classNotes",
  "campaignNotes",
  "notes",
] as const;

export type DetailKey =
  (typeof SINGLE_LINE_DETAILS)[number] | (typeof MULTI_LINE_DETAILS)[number];

export type Details = Readonly<Partial<Record<DetailKey, string>>>;

/** A ruleset as a history record holds it: `added` is derived, so it is left out. */
export type RulesetSnapshot = Omit<CharacterRuleset, "added">;

/** One recorded change (CHAR-007). */
export type HistoryRecord =
  | {
      readonly at: string;
      readonly key: string;
      readonly before: readonly Pick[] | null;
      readonly after: readonly Pick[] | null;
    }
  | {
      readonly at: string;
      readonly field: "level";
      readonly before: number;
      readonly after: number;
    }
  | {
      readonly at: string;
      readonly field: "name";
      readonly before: string;
      readonly after: string;
    }
  | {
      readonly at: string;
      readonly field: "ruleset";
      readonly before: RulesetSnapshot;
      readonly after: RulesetSnapshot;
    };

/** A character file in memory. `details`, the gear lists and `history` are empty when the document has none. */
export interface CharacterFile {
  readonly id: string;
  readonly name: string;
  readonly level: number;
  readonly details: Details;
  readonly ruleset: CharacterRuleset;
  /** Sorted by (level, key). */
  readonly choices: readonly Choice[];
  readonly inventory: readonly InventoryEntry[];
  readonly grantedGear: readonly GrantedGearEntry[];
  readonly credits: readonly CreditEntry[];
  /** Replaces the number of hands the builder counts; undefined when the document has none. */
  readonly hands: number | undefined;
  /** Oldest first. */
  readonly history: readonly HistoryRecord[];
}

/** One problem with a document: where it is, and what is wrong. */
export interface Problem {
  /** `a.b[2].c`; empty for the document itself. */
  readonly path: string;
  readonly message: string;
}

export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [k: string]: JsonValue };

export type JsonObject = { readonly [k: string]: JsonValue };

/** The most problems that an error message lists. */
const MAX_LISTED = 1000;
/** The most characters of a problem that an error message shows. */
const MAX_SHOWN = 1000;

/** Whether the UTF-16 code unit at `i` of `text` is a control character (C0, DEL or C1), U+2028, U+2029 or a lone surrogate. */
function unsafeAt(text: string, i: number): boolean {
  const c = text.charCodeAt(i);
  if (c < 0x20 || (c >= 0x7f && c <= 0x9f) || c === 0x2028 || c === 0x2029)
    return true;
  if (c >= 0xd800 && c <= 0xdbff) {
    const next = text.charCodeAt(i + 1);
    return !(next >= 0xdc00 && next <= 0xdfff);
  }
  if (c >= 0xdc00 && c <= 0xdfff) {
    const previous = i > 0 ? text.charCodeAt(i - 1) : 0;
    return !(previous >= 0xd800 && previous <= 0xdbff);
  }
  return false;
}

/** `text` with each unsafe code unit written as `\uXXXX`, so a message line stays one printable line. */
function escapeLine(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    out += unsafeAt(text, i)
      ? `\\u${text.charCodeAt(i).toString(16).padStart(4, "0")}`
      : text.charAt(i);
  }
  return out;
}

/** One message line per problem, bounded so that building it never throws a RangeError. */
function messageOf(problems: readonly Problem[]): string {
  const listed = problems.slice(0, MAX_LISTED).map((p) => {
    const line = escapeLine(
      p.path === "" ? p.message : `${p.path}: ${p.message}`,
    );
    if (line.length <= MAX_SHOWN) return line;
    const high = line.charCodeAt(MAX_SHOWN - 1);
    const cut = high >= 0xd800 && high <= 0xdbff ? MAX_SHOWN - 1 : MAX_SHOWN;
    return `${line.slice(0, cut)}…`;
  });
  const leftOut = problems.length - listed.length;
  return [
    "invalid character file:",
    ...listed,
    ...(leftOut > 0 ? [`and ${leftOut} more`] : []),
  ].join("\n");
}

/** A document is not a valid character file (CHAR-008). */
export class CharacterFileError extends Error {
  override readonly name = "CharacterFileError";
  /** Every problem found. */
  readonly problems: readonly Problem[];

  constructor(problems: readonly Problem[]) {
    super(messageOf(problems));
    this.problems = problems.map((p) => ({ path: p.path, message: p.message }));
  }
}

/** A choice's key: `<via>>` when it has `via`, then `<slot>@<level>` (CHAR-003). */
export function choiceKey(c: Choice): string {
  return `${c.via === undefined ? "" : `${c.via}>`}${c.slot}@${c.level}`;
}

/** Compares by UTF-16 code unit, never by locale. */
export function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
