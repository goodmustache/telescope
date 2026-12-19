import {
  ATTRIBUTES,
  ENTITY_ID,
  GRADES,
  RELEASE_DATE,
  SIZES,
  SLUG,
} from "./schema.ts";
import { checkText, parsePin, quote } from "./text.ts";
import {
  ACQUIRED,
  type AddedRelease,
  type AddReason,
  type CharacterFile,
  type CharacterRuleset,
  type Choice,
  choiceKey,
  compareStrings,
  type CreditEntry,
  type CustomItem,
  type DetailKey,
  type GrantedGearEntry,
  type HistoryRecord,
  type InventoryEntry,
  ITEM_STATES,
  type Material,
  MATERIAL_GRADES,
  MULTI_LINE_DETAILS,
  type Pick,
  type Problem,
  type ReleasePin,
  type RulesetRequest,
  type RulesetSnapshot,
  SINGLE_LINE_DETAILS,
} from "./types.ts";

type Obj = { readonly [k: string]: unknown };

/**
 * The highest character level.
 *
 * Rules: Starfinder Player Core › Introduction › Playing the Game › Key Terms › Level
 */
const MAX_LEVEL = 20;

/**
 * The lowest character level. Level 0 is an optional variant; the standard game starts at 1.
 *
 * Rules: Starfinder GM Core › Building Games › Variant Rules › Level 0 Characters
 */
const MIN_LEVEL = 0;

/**
 * The highest spell rank.
 *
 * Rules: Starfinder Player Core › Spells › Spell Slots
 */
const MAX_SPELL_RANK = 10;

/**
 * The most purchase units of one inventory entry, and the most Bulk of a custom item (CHAR-013).
 *
 * Modelling choice: the rules give no maximum; the bounds only reject a mistyped number
 */
const MAX_QUANTITY = 10_000;
const MAX_BULK = 100;

/**
 * The most credits of a custom item's price or of one `credits` entry, either way (CHAR-013, CHAR-015).
 *
 * Modelling choice: the rules give no maximum; the bound only rejects a mistyped number
 */
const MAX_CREDITS = 10_000_000;

/**
 * The most hands a file can set (CHAR-015).
 *
 * Modelling choice: the rules give no maximum; the bound only rejects a mistyped number
 */
const MAX_HANDS = 20;

/** The words an `in` or an address uses, so no inventory id may be one (CHAR-013). */
const RESERVED_IDS = ["body", "none", "granted", "companion"];

const UUID_V4 =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const UTC_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})Z$/;
const KEY_LEVEL = /^(?:0|[1-9]\d?)$/;
const IDENTIFIER = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** The character file formats this build validates (CHAR-009). */
type Format = 1 | 2 | 3;

/** The reasons of formats 2 and 3. */
const CURRENT_REASONS = [
  "core",
  "requires",
  "amend-target",
  "errata",
  "earlier-release",
  "as-of",
];

/** The reasons each format accepts (CHAR-002, CHAR-009). */
const REASONS: Readonly<Record<Format, readonly string[]>> = {
  1: ["supersedes", "override-target", "reference", "earlier-release", "as-of"],
  2: CURRENT_REASONS,
  3: CURRENT_REASONS,
};

type PickKind = "lore" | "attribute" | "option" | "owned" | "spell";

/** The kinds of object pick before gear. */
const UNGEARED_KINDS: readonly PickKind[] = [
  "lore",
  "attribute",
  "option",
  "spell",
];
const UNGEARED_SHAPE =
  "must be an entity id, {lore}, {attribute}, {option} or {spell, rank}";

/** The kinds of object pick each format accepts (CHAR-004, CHAR-009), and the message for anything else. */
const PICKS: Readonly<
  Record<Format, { kinds: readonly PickKind[]; shape: string }>
> = {
  1: { kinds: UNGEARED_KINDS, shape: UNGEARED_SHAPE },
  2: { kinds: UNGEARED_KINDS, shape: UNGEARED_SHAPE },
  3: {
    kinds: ["lore", "attribute", "option", "owned", "spell"],
    shape:
      "must be an entity id, {lore}, {attribute}, {option}, {owned} or {spell, rank}",
  },
};

/** The keys that format 3 adds to a document (CHAR-009). */
const GEAR_KEYS = ["inventory", "grantedGear", "credits", "hands"];

const PLACE_FORM =
  'must be an inventory id, a granted or built-in address, "body", "none" or "companion:<id>"';
const SLOT_FORM =
  'must be "<grantor>/<choice id>" with "character" or an entity id and a slug';
const VIA_FORM =
  'must be one or more choice keys "<grantor>/<choice id>@<level>" joined by ">"';
const PIN_FORM = 'must be a pin "<source id>@<YYYY-MM-DD>"';

/** `path` followed by `key`: `.key` for an identifier, `["..."]` (JSON) otherwise (CHAR-008). */
function child(path: string, key: string): string {
  if (!IDENTIFIER.test(key)) return `${path}[${JSON.stringify(key)}]`;
  return path === "" ? key : `${path}.${key}`;
}

const item = (path: string, i: number): string => `${path}[${i}]`;

const isObject = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** An own property's value; never one inherited from a prototype. */
const own = (o: Obj, key: string): unknown =>
  Object.hasOwn(o, key) ? o[key] : undefined;

const isInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === "number" && Number.isInteger(v) && v >= min && v <= max;

/** -0 as 0, so that a level or rank of -0 reads as 0 (CHAR-001). */
const zero = (n: number): number => n + 0;

const isInventoryId = (text: string): boolean =>
  SLUG.test(text) && !RESERVED_IDS.includes(text);

/** Whether `text` is `granted:<entity id>`, alone or with `@` and a choice key or an entity id (CHAR-014). */
function isGranted(text: string): boolean {
  const prefix = "granted:";
  if (!text.startsWith(prefix)) return false;
  const rest = text.slice(prefix.length);
  const at = rest.indexOf("@");
  if (at === -1) return ENTITY_ID.test(rest);
  const via = rest.slice(at + 1);
  return (
    ENTITY_ID.test(rest.slice(0, at)) && (ENTITY_ID.test(via) || isKey(via))
  );
}

/** Whether `text` is a granted address, or a built-in one: a host followed by `+<slug>` per part (CHAR-014). */
function isAddress(text: string): boolean {
  const [host = "", ...parts] = text.split("+");
  return (
    (isGranted(host) || (parts.length > 0 && isInventoryId(host))) &&
    parts.every((part) => SLUG.test(part))
  );
}

/** Whether `text` says where an item can be (CHAR-013). */
function isPlace(text: string): boolean {
  const companion = "companion:";
  return (
    text === "body" ||
    text === "none" ||
    isInventoryId(text) ||
    isAddress(text) ||
    (text.startsWith(companion) && SLUG.test(text.slice(companion.length)))
  );
}

/** Collects problems while one document is checked. */
class Checker {
  readonly problems: Problem[] = [];
  readonly format: Format;

  constructor(format: Format) {
    this.format = format;
  }

  add(path: string, message: string): void {
    this.problems.push({ path, message });
  }

  /** The number of problems so far, to tell whether a part added any. */
  get count(): number {
    return this.problems.length;
  }

  /**
   * Checks that `value` is an object with only `allowed` own keys and every `required` one. Returns it, or undefined
   * when it is not an object.
   */
  object(
    value: unknown,
    path: string,
    allowed: readonly string[],
    required: readonly string[],
  ): Obj | undefined {
    if (!isObject(value)) {
      this.add(path, `must be an object (got ${quote(value)})`);
      return undefined;
    }
    for (const key of Object.keys(value)) {
      if (!allowed.includes(key)) this.add(child(path, key), "is not allowed");
    }
    for (const key of required) {
      if (!Object.hasOwn(value, key)) this.add(child(path, key), "is required");
    }
    return value;
  }

  /** Checks that `value` is a list, and non-empty when `nonEmpty`. */
  list(
    value: unknown,
    path: string,
    nonEmpty: boolean,
  ): readonly unknown[] | undefined {
    if (!Array.isArray(value)) {
      this.add(path, `must be a list (got ${quote(value)})`);
      return undefined;
    }
    if (nonEmpty && value.length === 0) {
      this.add(path, "must not be empty");
      return undefined;
    }
    return value;
  }

  int(
    value: unknown,
    path: string,
    min: number,
    max: number,
  ): number | undefined {
    if (isInt(value, min, max)) return zero(value);
    this.add(
      path,
      `must be an integer from ${min} to ${max} (got ${quote(value)})`,
    );
    return undefined;
  }

  text(
    value: unknown,
    path: string,
    max: number,
    multiline = false,
  ): string | undefined {
    const message = checkText(value, { max, multiline });
    if (message === undefined) return value as string;
    this.add(path, message);
    return undefined;
  }

  entityId(value: unknown, path: string): string | undefined {
    if (typeof value === "string" && ENTITY_ID.test(value)) return value;
    this.add(path, `must be an entity id (got ${quote(value)})`);
    return undefined;
  }

  /** A string that `test` accepts; `form` says what it must be. */
  matching(
    value: unknown,
    path: string,
    test: (text: string) => boolean,
    form: string,
  ): string | undefined {
    if (typeof value === "string" && test(value)) return value;
    this.add(path, `${form} (got ${quote(value)})`);
    return undefined;
  }

  slug(value: unknown, path: string): string | undefined {
    return this.matching(value, path, (t) => SLUG.test(t), "must be a slug");
  }

  oneOf<T extends string>(
    value: unknown,
    path: string,
    names: readonly T[],
  ): T | undefined {
    const name = names.find((n) => n === value);
    if (name === undefined)
      this.add(
        path,
        `must be one of ${names.join(", ")} (got ${quote(value)})`,
      );
    return name;
  }

  bool(value: unknown, path: string): boolean | undefined {
    if (typeof value === "boolean") return value;
    this.add(path, `must be true or false (got ${quote(value)})`);
    return undefined;
  }

  inventoryId(value: unknown, path: string): string | undefined {
    const id = this.slug(value, path);
    if (id === undefined || isInventoryId(id)) return id;
    this.add(
      path,
      `must not be body, none, granted or companion (got ${quote(id)})`,
    );
    return undefined;
  }

  pin(value: unknown, path: string): ReleasePin | undefined {
    const pin = parsePin(value);
    if (pin === undefined) this.add(path, `${PIN_FORM} (got ${quote(value)})`);
    return pin;
  }

  /**
   * Checks a non-empty list of unique pins. `pins` is the valid pins in order; `whole` is false when an entry is
   * malformed, so checks against the list would mislead.
   */
  pinList(
    value: unknown,
    path: string,
  ): { pins: ReleasePin[]; texts: Set<string>; whole: boolean } | undefined {
    const list = this.list(value, path, true);
    if (list === undefined) return undefined;
    const pins: ReleasePin[] = [];
    const texts = new Set<string>();
    let whole = true;
    list.forEach((entry, i) => {
      const pin = this.pin(entry, item(path, i));
      if (pin === undefined) {
        whole = false;
      } else if (texts.has(entry as string)) {
        this.add(item(path, i), `repeats ${quote(entry)}`);
      } else {
        texts.add(entry as string);
        pins.push(pin);
      }
    });
    return { pins, texts, whole };
  }

  /** A list of unique non-empty strings, in order (CHAR-002). */
  sourceList(
    value: unknown,
    path: string,
    nonEmpty: boolean,
  ): string[] | undefined {
    const list = this.list(value, path, nonEmpty);
    if (list === undefined) return undefined;
    const sources: string[] = [];
    const seen = new Set<string>();
    list.forEach((entry, i) => {
      if (typeof entry !== "string" || entry === "") {
        this.add(
          item(path, i),
          `must be a non-empty string (got ${quote(entry)})`,
        );
      } else if (seen.has(entry)) {
        this.add(item(path, i), `repeats ${quote(entry)}`);
      } else {
        seen.add(entry);
        sources.push(entry);
      }
    });
    return sources;
  }

  /**
   * The request (CHAR-002). `pins` holds the ruleset's pin texts and their source ids, when they can be checked
   * against.
   */
  request(
    value: unknown,
    path: string,
    pins:
      | {
          readonly texts: ReadonlySet<string>;
          readonly sources: ReadonlySet<string>;
        }
      | undefined,
    pinsPath: string,
  ) {
    const start = this.count;
    const sourceKeys =
      this.format === 1 ? ["asOf"] : ["excludeSources", "asOf"];
    const o = this.object(value, path, ["pins", "sources", ...sourceKeys], []);
    if (o === undefined) return undefined;
    const hasPins = Object.hasOwn(o, "pins");
    const hasSources = Object.hasOwn(o, "sources");
    if (hasPins && hasSources) {
      this.add(path, "must have either pins or sources, not both");
      return undefined;
    }
    const misplaced = hasPins
      ? sourceKeys.filter((key) => Object.hasOwn(o, key))
      : [];
    for (const key of misplaced)
      this.add(child(path, key), "is allowed only with sources");
    if (misplaced.length > 0) return undefined;
    if (!hasPins && !hasSources) {
      this.add(path, "must have pins or sources");
      return undefined;
    }
    let request: RulesetRequest | undefined;
    if (hasPins) {
      const listed = this.pinList(own(o, "pins"), child(path, "pins"));
      if (listed !== undefined && pins !== undefined) {
        const list = own(o, "pins") as readonly unknown[];
        list.forEach((entry, i) => {
          if (
            parsePin(entry) !== undefined &&
            !pins.texts.has(entry as string)
          ) {
            this.add(
              item(child(path, "pins"), i),
              `is not in ${pinsPath} (got ${quote(entry)})`,
            );
          }
        });
      }
      if (listed !== undefined) request = { pins: listed.pins };
    } else {
      const sourcesPath = child(path, "sources");
      const sources =
        this.sourceList(own(o, "sources"), sourcesPath, true) ?? [];
      let excludeSources: string[] | undefined;
      if (Object.hasOwn(o, "excludeSources")) {
        const excludePath = child(path, "excludeSources");
        const list = own(o, "excludeSources");
        excludeSources = this.sourceList(list, excludePath, false);
        (Array.isArray(list) ? list : []).forEach((entry, i) => {
          if (typeof entry !== "string" || entry === "") return;
          if (sources.includes(entry)) {
            this.add(
              item(excludePath, i),
              `is also in ${sourcesPath} (got ${quote(entry)})`,
            );
          } else if (pins?.sources.has(entry) === true) {
            this.add(
              item(excludePath, i),
              `is the source of a pin in ${pinsPath} (got ${quote(entry)})`,
            );
          }
        });
      }
      let asOf: string | undefined;
      if (Object.hasOwn(o, "asOf")) {
        const v = own(o, "asOf");
        if (typeof v === "string" && RELEASE_DATE.test(v)) asOf = v;
        else
          this.add(
            child(path, "asOf"),
            `must be a date "YYYY-MM-DD" (got ${quote(v)})`,
          );
      }
      request = {
        sources,
        ...(excludeSources === undefined ? {} : { excludeSources }),
        ...(asOf === undefined ? {} : { asOf }),
      };
    }
    return this.count === start ? request : undefined;
  }

  variants(value: unknown, path: string): string[] | undefined {
    const list = this.list(value, path, false);
    if (list === undefined) return undefined;
    const variants: string[] = [];
    const seen = new Set<string>();
    list.forEach((entry, i) => {
      if (
        typeof entry !== "string" ||
        !ENTITY_ID.test(entry) ||
        !entry.startsWith("variant.")
      ) {
        this.add(
          item(path, i),
          `must be an entity id starting "variant." (got ${quote(entry)})`,
        );
      } else if (seen.has(entry)) {
        this.add(item(path, i), `repeats ${quote(entry)}`);
      } else {
        seen.add(entry);
        variants.push(entry);
      }
    });
    return variants;
  }

  /** An added release, checked on its own (CHAR-002). */
  addedRelease(value: unknown, path: string): AddedRelease | undefined {
    const start = this.count;
    const entityKeys = this.format === 1 ? ["entityId", "referrerId"] : [];
    const o = this.object(
      value,
      path,
      ["pin", "from", "reason", ...entityKeys],
      ["pin", "from", "reason"],
    );
    if (o === undefined) return undefined;
    const pin = Object.hasOwn(o, "pin")
      ? this.pin(own(o, "pin"), child(path, "pin"))
      : undefined;
    const from = Object.hasOwn(o, "from")
      ? this.pin(own(o, "from"), child(path, "from"))
      : undefined;
    const reasons = REASONS[this.format];
    let reason: AddReason | undefined;
    if (Object.hasOwn(o, "reason")) {
      const v = own(o, "reason");
      // A format-1 reason is not an `AddReason`, but `validateV1` keeps no file, only problems.
      if (typeof v === "string" && reasons.includes(v)) reason = v as AddReason;
      else
        this.add(
          child(path, "reason"),
          `must be one of ${reasons.join(", ")} (got ${quote(v)})`,
        );
    }
    for (const key of entityKeys) {
      if (Object.hasOwn(o, key)) this.entityId(own(o, key), child(path, key));
    }
    if (
      this.count !== start ||
      pin === undefined ||
      from === undefined ||
      reason === undefined
    ) {
      return undefined;
    }
    return { pin, from, reason };
  }

  /** The ruleset (CHAR-002), or a history snapshot of it, which has no `added` (CHAR-007). */
  ruleset(
    value: unknown,
    path: string,
    withAdded: true,
  ): CharacterRuleset | undefined;
  ruleset(
    value: unknown,
    path: string,
    withAdded: false,
  ): RulesetSnapshot | undefined;
  ruleset(
    value: unknown,
    path: string,
    withAdded: boolean,
  ): CharacterRuleset | RulesetSnapshot | undefined {
    const start = this.count;
    const keys = withAdded
      ? ["request", "pins", "added", "variants"]
      : ["request", "pins", "variants"];
    const o = this.object(value, path, keys, keys);
    if (o === undefined) return undefined;
    const pinsPath = child(path, "pins");
    const listed = Object.hasOwn(o, "pins")
      ? this.pinList(own(o, "pins"), pinsPath)
      : undefined;
    const known = listed?.whole === true ? listed.texts : undefined;
    const pinSet =
      listed?.whole === true
        ? {
            texts: listed.texts,
            sources: new Set(listed.pins.map((p) => p.sourceId)),
          }
        : undefined;
    const request = Object.hasOwn(o, "request")
      ? this.request(
          own(o, "request"),
          child(path, "request"),
          pinSet,
          pinsPath,
        )
      : undefined;
    const added: AddedRelease[] = [];
    if (withAdded && Object.hasOwn(o, "added")) {
      const addedPath = child(path, "added");
      const list = this.list(own(o, "added"), addedPath, false);
      const seen = new Set<string>();
      list?.forEach((entry, i) => {
        const release = this.addedRelease(entry, item(addedPath, i));
        if (release === undefined) return;
        const e = entry as Obj;
        const pinText = own(e, "pin") as string;
        const fromText = own(e, "from") as string;
        for (const [key, text] of [
          ["pin", pinText],
          ["from", fromText],
        ] as const) {
          if (known !== undefined && !known.has(text)) {
            this.add(
              child(item(addedPath, i), key),
              `is not in ${pinsPath} (got ${quote(text)})`,
            );
          }
        }
        if (seen.has(pinText)) {
          this.add(
            child(item(addedPath, i), "pin"),
            `repeats ${quote(pinText)}`,
          );
        }
        seen.add(pinText);
        added.push(release);
      });
    }
    const variants = Object.hasOwn(o, "variants")
      ? this.variants(own(o, "variants"), child(path, "variants"))
      : undefined;
    if (this.count !== start || request === undefined || listed === undefined)
      return undefined;
    if (variants === undefined) return undefined;
    return withAdded
      ? { request, pins: listed.pins, added, variants }
      : { request, pins: listed.pins, variants };
  }

  /** One pick, checked on its own, and its identity for finding repeats (CHAR-004). */
  pick(
    value: unknown,
    path: string,
  ): { pick: Pick; identity: string } | undefined {
    const { kinds, shape } = PICKS[this.format];
    if (typeof value === "string") {
      if (ENTITY_ID.test(value))
        return { pick: value, identity: `id ${value}` };
      this.add(path, `${shape} (got ${quote(value)})`);
      return undefined;
    }
    const used = isObject(value)
      ? kinds.filter((k) => Object.hasOwn(value, k))
      : [];
    const kind = used.length === 1 ? used[0] : undefined;
    if (!isObject(value) || kind === undefined) {
      this.add(path, `${shape} (got ${quote(value)})`);
      return undefined;
    }
    const start = this.count;
    const keys = kind === "spell" ? ["spell", "rank"] : [kind];
    this.object(value, path, keys, keys);
    const v = own(value, kind);
    const at = child(path, kind);
    let result: { pick: Pick; identity: string } | undefined;
    if (kind === "lore") {
      const lore = this.text(v, at, 100);
      if (lore !== undefined) {
        result = {
          pick: { lore },
          identity: `lore ${lore.normalize("NFC").toLowerCase()}`,
        };
      }
    } else if (kind === "attribute") {
      const attribute = this.oneOf(v, at, ATTRIBUTES);
      if (attribute !== undefined)
        result = { pick: { attribute }, identity: `attribute ${attribute}` };
    } else if (kind === "option") {
      const option = this.slug(v, at);
      if (option !== undefined)
        result = { pick: { option }, identity: `option ${option}` };
    } else if (kind === "owned") {
      const owned = this.inventoryId(v, at);
      if (owned !== undefined)
        result = { pick: { owned }, identity: `owned ${owned}` };
    } else {
      const spell = this.entityId(v, at);
      const rank = Object.hasOwn(value, "rank")
        ? this.int(own(value, "rank"), child(path, "rank"), 1, MAX_SPELL_RANK)
        : undefined;
      if (spell !== undefined && rank !== undefined) {
        result = { pick: { spell, rank }, identity: `spell ${spell} ${rank}` };
      }
    }
    return this.count === start ? result : undefined;
  }

  /** A non-empty picks list with no repeat (CHAR-004). */
  picks(value: unknown, path: string): Pick[] | undefined {
    const start = this.count;
    const list = this.list(value, path, true);
    if (list === undefined) return undefined;
    const picks: Pick[] = [];
    const seen = new Set<string>();
    list.forEach((entry, i) => {
      const result = this.pick(entry, item(path, i));
      if (result === undefined) return;
      if (seen.has(result.identity)) {
        this.add(item(path, i), "repeats an earlier pick");
        return;
      }
      seen.add(result.identity);
      picks.push(result.pick);
    });
    return this.count === start ? picks : undefined;
  }

  slot(value: unknown, path: string): string | undefined {
    if (typeof value === "string" && isSlot(value)) return value;
    this.add(path, `${SLOT_FORM} (got ${quote(value)})`);
    return undefined;
  }

  /** One choice, checked on its own (CHAR-003). */
  choice(value: unknown, path: string): Choice | undefined {
    const start = this.count;
    const o = this.object(
      value,
      path,
      ["slot", "level", "via", "picks"],
      ["slot", "level", "picks"],
    );
    if (o === undefined) return undefined;
    const slot = Object.hasOwn(o, "slot")
      ? this.slot(own(o, "slot"), child(path, "slot"))
      : undefined;
    const level = Object.hasOwn(o, "level")
      ? this.int(own(o, "level"), child(path, "level"), MIN_LEVEL, MAX_LEVEL)
      : undefined;
    let via: string | undefined;
    if (Object.hasOwn(o, "via")) {
      const v = own(o, "via");
      if (typeof v !== "string")
        this.add(child(path, "via"), `must be a string (got ${quote(v)})`);
      else if (!isKey(v))
        this.add(child(path, "via"), `${VIA_FORM} (got ${quote(v)})`);
      else via = v;
    }
    const picks = Object.hasOwn(o, "picks")
      ? this.picks(own(o, "picks"), child(path, "picks"))
      : undefined;
    if (
      this.count !== start ||
      slot === undefined ||
      level === undefined ||
      picks === undefined
    ) {
      return undefined;
    }
    return via === undefined
      ? { slot, level, picks }
      : { slot, level, via, picks };
  }

  /**
   * The choices (CHAR-003). The checks of keys and levels run over the entries that pass their own checks. A `via` may
   * end in a grant, which no entry has as its key, so whether it names an open choice is left to the builder. A key
   * starts with its own `via`, so it is the longer one and following `via` can never return to an entry.
   */
  choices(
    value: unknown,
    path: string,
    level: number | undefined,
  ): Choice[] | undefined {
    const start = this.count;
    const list = this.list(value, path, false);
    if (list === undefined) return undefined;
    const checked = list.map((entry, i) => this.choice(entry, item(path, i)));
    const seen = new Set<string>();
    const choices: Choice[] = [];
    checked.forEach((c, i) => {
      if (c === undefined) return;
      const at = item(path, i);
      const key = choiceKey(c);
      if (seen.has(key)) {
        this.add(at, `repeats the key ${quote(key)}`);
        return;
      }
      seen.add(key);
      if (level !== undefined && c.level > level) {
        this.add(
          child(at, "level"),
          `must be at most the character's level, ${level} (got ${c.level})`,
        );
      }
      choices.push(c);
    });
    if (this.count !== start) return undefined;
    return choices.sort(
      (a, b) => a.level - b.level || compareStrings(choiceKey(a), choiceKey(b)),
    );
  }

  /** `{ [key]: value }` as `check` reads it, or an empty object when `key` is absent or its value is wrong. */
  optional<K extends string, T>(
    o: Obj,
    path: string,
    key: K,
    check: (value: unknown, path: string) => T | undefined,
  ): { [P in K]?: T } {
    if (!Object.hasOwn(o, key)) return {};
    const value = check(own(o, key), child(path, key));
    return (value === undefined ? {} : { [key]: value }) as { [P in K]?: T };
  }

  material(value: unknown, path: string): Material | undefined {
    const o = this.object(value, path, ["id", "grade"], ["id", "grade"]);
    if (o === undefined) return undefined;
    const { id } = this.optional(o, path, "id", (v, p) => this.entityId(v, p));
    const { grade } = this.optional(o, path, "grade", (v, p) =>
      this.oneOf(v, p, MATERIAL_GRADES),
    );
    return id === undefined || grade === undefined ? undefined : { id, grade };
  }

  bulk(value: unknown, path: string): number | "L" | undefined {
    if (value === "L") return value;
    if (isInt(value, 0, MAX_BULK)) return zero(value);
    this.add(
      path,
      `must be an integer from 0 to ${MAX_BULK} or "L" (got ${quote(value)})`,
    );
    return undefined;
  }

  slugs(value: unknown, path: string): string[] | undefined {
    const start = this.count;
    const slugs: string[] = [];
    this.list(value, path, false)?.forEach((entry, i) => {
      const slug = this.slug(entry, item(path, i));
      if (slug !== undefined) slugs.push(slug);
    });
    return this.count === start ? slugs : undefined;
  }

  /** An item that has no entity (CHAR-013). Whether a slot kind exists is for the builder to judge. */
  custom(value: unknown, path: string): CustomItem | undefined {
    const o = this.object(
      value,
      path,
      ["name", "bulk", "price", "installsInto", "note"],
      ["name"],
    );
    if (o === undefined) return undefined;
    const { name } = this.optional(o, path, "name", (v, p) =>
      this.text(v, p, 200),
    );
    const rest = {
      ...this.optional(o, path, "bulk", (v, p) => this.bulk(v, p)),
      ...this.optional(o, path, "price", (v, p) =>
        this.int(v, p, 0, MAX_CREDITS),
      ),
      ...this.optional(o, path, "installsInto", (v, p) => this.slugs(v, p)),
      ...this.optional(o, path, "note", (v, p) => this.text(v, p, 5000, true)),
    };
    return name === undefined ? undefined : { name, ...rest };
  }

  /** Where an item is and how it is carried: the keys CHAR-013 and CHAR-014 share. */
  placement(
    o: Obj,
    path: string,
  ): globalThis.Pick<GrantedGearEntry, "state" | "invested" | "in" | "slot"> {
    return {
      ...this.optional(o, path, "state", (v, p) =>
        this.oneOf(v, p, ITEM_STATES),
      ),
      ...this.optional(o, path, "invested", (v, p) => this.bool(v, p)),
      ...this.optional(o, path, "in", (v, p) =>
        this.matching(v, p, isPlace, PLACE_FORM),
      ),
      ...this.optional(o, path, "slot", (v, p) => this.slug(v, p)),
    };
  }

  /** One inventory entry, checked on its own (CHAR-013). */
  inventoryEntry(
    value: unknown,
    path: string,
    level: number | undefined,
  ): InventoryEntry | undefined {
    const start = this.count;
    const o = this.object(
      value,
      path,
      [
        "id",
        "item",
        "custom",
        "quantity",
        "state",
        "invested",
        "in",
        "slot",
        "grade",
        "size",
        "material",
        "shoddy",
        "acquired",
        "choices",
      ],
      ["id"],
    );
    if (o === undefined) return undefined;
    const has = (key: string): boolean => Object.hasOwn(o, key);
    if (has("item") && has("custom"))
      this.add(path, "must have either item or custom, not both");
    else if (!has("item") && !has("custom"))
      this.add(path, "must have item or custom");
    if (!has("state")) {
      if (!has("in")) this.add(child(path, "state"), "is required without in");
      else if (own(o, "in") === "none")
        this.add(child(path, "state"), "is required with in: none");
    }
    const { id } = this.optional(o, path, "id", (v, p) =>
      this.inventoryId(v, p),
    );
    const rest = {
      ...this.optional(o, path, "item", (v, p) => this.entityId(v, p)),
      ...this.optional(o, path, "custom", (v, p) => this.custom(v, p)),
      ...this.optional(o, path, "quantity", (v, p) =>
        this.int(v, p, 1, MAX_QUANTITY),
      ),
      ...this.placement(o, path),
      ...this.optional(o, path, "grade", (v, p) => this.oneOf(v, p, GRADES)),
      ...this.optional(o, path, "size", (v, p) => this.oneOf(v, p, SIZES)),
      ...this.optional(o, path, "material", (v, p) => this.material(v, p)),
      ...this.optional(o, path, "shoddy", (v, p) => this.bool(v, p)),
      ...this.optional(o, path, "acquired", (v, p) =>
        this.oneOf(v, p, ACQUIRED),
      ),
      ...this.optional(o, path, "choices", (v, p) => this.choices(v, p, level)),
    };
    return this.count !== start || id === undefined
      ? undefined
      : { id, ...rest };
  }

  /** One granted gear entry, checked on its own (CHAR-014). */
  grantedEntry(
    value: unknown,
    path: string,
    level: number | undefined,
  ): GrantedGearEntry | undefined {
    const start = this.count;
    const o = this.object(
      value,
      path,
      [
        "of",
        "state",
        "invested",
        "in",
        "slot",
        "item",
        "grade",
        "material",
        "acquired",
        "choices",
      ],
      ["of"],
    );
    if (o === undefined) return undefined;
    const { of } = this.optional(o, path, "of", (v, p) =>
      this.matching(v, p, isAddress, "must be a granted or built-in address"),
    );
    const rest = {
      ...this.placement(o, path),
      ...this.optional(o, path, "item", (v, p) => this.entityId(v, p)),
      ...this.optional(o, path, "grade", (v, p) => this.oneOf(v, p, GRADES)),
      ...this.optional(o, path, "material", (v, p) => this.material(v, p)),
      ...this.optional(o, path, "acquired", (v, p) =>
        this.oneOf(v, p, ACQUIRED),
      ),
      ...this.optional(o, path, "choices", (v, p) => this.choices(v, p, level)),
    };
    return this.count !== start || of === undefined
      ? undefined
      : { of, ...rest };
  }

  /** A list whose valid entries differ in `key`; `check` reads one entry. */
  uniqueBy<K extends string, T extends { readonly [P in K]: string }>(
    value: unknown,
    path: string,
    key: K,
    check: (entry: unknown, path: string) => T | undefined,
  ): T[] | undefined {
    const start = this.count;
    const entries: T[] = [];
    const seen = new Set<string>();
    this.list(value, path, false)?.forEach((raw, i) => {
      const at = item(path, i);
      const entry = check(raw, at);
      if (entry === undefined) return;
      if (seen.has(entry[key]))
        this.add(child(at, key), `repeats ${quote(entry[key])}`);
      seen.add(entry[key]);
      entries.push(entry);
    });
    return this.count === start ? entries : undefined;
  }

  credits(value: unknown, path: string): CreditEntry[] | undefined {
    const start = this.count;
    const credits: CreditEntry[] = [];
    this.list(value, path, false)?.forEach((raw, i) => {
      const at = item(path, i);
      const o = this.object(raw, at, ["amount", "note"], ["amount", "note"]);
      if (o === undefined) return;
      const { amount } = this.optional(o, at, "amount", (v, p) =>
        this.int(v, p, -MAX_CREDITS, MAX_CREDITS),
      );
      const { note } = this.optional(o, at, "note", (v, p) =>
        this.text(v, p, 200),
      );
      if (amount !== undefined && note !== undefined)
        credits.push({ amount, note });
    });
    return this.count === start ? credits : undefined;
  }

  details(
    value: unknown,
    path: string,
  ): Partial<Record<DetailKey, string>> | undefined {
    const start = this.count;
    const keys: readonly DetailKey[] = [
      ...SINGLE_LINE_DETAILS,
      ...MULTI_LINE_DETAILS,
    ];
    const o = this.object(value, path, keys, []);
    if (o === undefined) return undefined;
    const details: Partial<Record<DetailKey, string>> = {};
    for (const key of keys) {
      if (!Object.hasOwn(o, key)) continue;
      const v = own(o, key);
      const at = child(path, key);
      if (typeof v !== "string") {
        this.add(at, `must be a string; quote it (got ${quote(v)})`);
        continue;
      }
      const multiline = (MULTI_LINE_DETAILS as readonly string[]).includes(key);
      const text = this.text(v, at, multiline ? 5000 : 200, multiline);
      if (text !== undefined) details[key] = text;
    }
    return this.count === start ? details : undefined;
  }

  /** A key record's `before` or `after`: null or picks. */
  recordPicks(value: unknown, path: string): Pick[] | null | undefined {
    if (value === null) return null;
    if (!Array.isArray(value)) {
      this.add(path, `must be null or a list (got ${quote(value)})`);
      return undefined;
    }
    return this.picks(value, path);
  }

  /** One history record, checked on its own (CHAR-007). */
  record(value: unknown, path: string): HistoryRecord | undefined {
    const start = this.count;
    const o = this.object(
      value,
      path,
      ["at", "key", "field", "before", "after"],
      ["at", "before", "after"],
    );
    if (o === undefined) return undefined;
    const hasKey = Object.hasOwn(o, "key");
    const hasField = Object.hasOwn(o, "field");
    if (hasKey === hasField) {
      this.add(
        path,
        hasKey
          ? "must have either key or field, not both"
          : "must have key or field",
      );
      return undefined;
    }
    let at: string | undefined;
    if (Object.hasOwn(o, "at")) {
      const v = own(o, "at");
      if (typeof v === "string" && isUtcTime(v)) at = v;
      else
        this.add(
          child(path, "at"),
          `must be a UTC time "YYYY-MM-DDTHH:MM:SSZ" (got ${quote(v)})`,
        );
    }
    const hasBefore = Object.hasOwn(o, "before");
    const hasAfter = Object.hasOwn(o, "after");
    const before = own(o, "before");
    const after = own(o, "after");
    const beforePath = child(path, "before");
    const afterPath = child(path, "after");
    if (hasKey) {
      const key = own(o, "key");
      if (typeof key !== "string" || !isKey(key)) {
        this.add(
          child(path, "key"),
          `must be a choice key (got ${quote(key)})`,
        );
      }
      const b = hasBefore ? this.recordPicks(before, beforePath) : undefined;
      const a = hasAfter ? this.recordPicks(after, afterPath) : undefined;
      if (b === null && a === null)
        this.add(path, "must not have both before and after null");
      if (
        this.count !== start ||
        at === undefined ||
        b === undefined ||
        a === undefined
      ) {
        return undefined;
      }
      return { at, key: key as string, before: b, after: a };
    }
    const field = own(o, "field");
    if (field === "level") {
      const b = hasBefore
        ? this.int(before, beforePath, MIN_LEVEL, MAX_LEVEL)
        : undefined;
      const a = hasAfter
        ? this.int(after, afterPath, MIN_LEVEL, MAX_LEVEL)
        : undefined;
      if (
        this.count !== start ||
        at === undefined ||
        b === undefined ||
        a === undefined
      ) {
        return undefined;
      }
      return { at, field, before: b, after: a };
    }
    if (field === "name") {
      const b = hasBefore ? this.text(before, beforePath, 200) : undefined;
      const a = hasAfter ? this.text(after, afterPath, 200) : undefined;
      if (
        this.count !== start ||
        at === undefined ||
        b === undefined ||
        a === undefined
      ) {
        return undefined;
      }
      return { at, field, before: b, after: a };
    }
    if (field === "ruleset") {
      const b = hasBefore ? this.ruleset(before, beforePath, false) : undefined;
      const a = hasAfter ? this.ruleset(after, afterPath, false) : undefined;
      if (
        this.count !== start ||
        at === undefined ||
        b === undefined ||
        a === undefined
      ) {
        return undefined;
      }
      return { at, field, before: b, after: a };
    }
    this.add(
      child(path, "field"),
      `must be level, name or ruleset (got ${quote(field)})`,
    );
    return undefined;
  }

  /** The history, oldest first; times never decrease among the records that pass their own checks (CHAR-007). */
  history(value: unknown, path: string): HistoryRecord[] | undefined {
    const start = this.count;
    const list = this.list(value, path, false);
    if (list === undefined) return undefined;
    const records: HistoryRecord[] = [];
    list.forEach((entry, i) => {
      const record = this.record(entry, item(path, i));
      if (record === undefined) return;
      const last = records.at(-1);
      if (last !== undefined && compareStrings(record.at, last.at) < 0) {
        this.add(
          child(item(path, i), "at"),
          `must not be earlier than the record before it (got ${quote(record.at)})`,
        );
        return;
      }
      records.push(record);
    });
    return this.count === start ? records : undefined;
  }
}

/** Whether `slot` is `<grantor>/<choiceId>` (CHAR-003). */
function isSlot(slot: string): boolean {
  const slash = slot.indexOf("/");
  if (slash < 0) return false;
  const grantor = slot.slice(0, slash);
  return (
    (grantor === "character" || ENTITY_ID.test(grantor)) &&
    SLUG.test(slot.slice(slash + 1))
  );
}

/** Whether `key` has a choice key's form: `<slot>@<level>` segments joined by `>`. */
function isKey(key: string): boolean {
  return key.split(">").every((segment) => {
    const at = segment.lastIndexOf("@");
    if (at < 0) return false;
    const level = segment.slice(at + 1);
    return (
      isSlot(segment.slice(0, at)) &&
      KEY_LEVEL.test(level) &&
      Number(level) <= MAX_LEVEL
    );
  });
}

const DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** Whether `text` is `YYYY-MM-DDTHH:MM:SSZ` naming a real time, seconds 00 to 59. */
function isUtcTime(text: string): boolean {
  const m = UTC_TIME.exec(text);
  if (m === null) return false;
  const [year, month, day, hour, minute, second] = m.slice(1).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const days = month === 2 && leap ? 29 : (DAYS[month - 1] ?? 0);
  return day >= 1 && day <= days && hour <= 23 && minute <= 59 && second <= 59;
}

/**
 * Validates a document of `format` (CHAR-001 to CHAR-007, CHAR-009, CHAR-013 to CHAR-015). `problems` is empty exactly when `file` is set;
 * the file's choices are sorted by (level, key) (CHAR-010). Reads only own keys, never throws on JSON-shaped input,
 * never changes its input, and builds the file from allowlisted keys only.
 */
function validate(
  doc: unknown,
  format: Format,
): { file?: CharacterFile; problems: Problem[] } {
  const c = new Checker(format);
  const o = c.object(
    doc,
    "",
    [
      "telescope",
      "format",
      "id",
      "name",
      "level",
      "details",
      "ruleset",
      "choices",
      ...(format === 3 ? GEAR_KEYS : []),
      "history",
    ],
    ["telescope", "format", "id", "name", "level", "ruleset", "choices"],
  );
  if (o === undefined) return { problems: c.problems };
  const has = (key: string): boolean => Object.hasOwn(o, key);
  const hasGear = (key: string): boolean => format === 3 && has(key);
  if (has("telescope") && own(o, "telescope") !== "character") {
    c.add(
      "telescope",
      `must be "character" (got ${quote(own(o, "telescope"))})`,
    );
  }
  if (has("format") && own(o, "format") !== format) {
    c.add("format", `must be ${format} (got ${quote(own(o, "format"))})`);
  }
  let id: string | undefined;
  if (has("id")) {
    const v = own(o, "id");
    if (typeof v === "string" && UUID_V4.test(v)) id = v;
    else c.add("id", `must be a lowercase UUID v4 (got ${quote(v)})`);
  }
  const name = has("name") ? c.text(own(o, "name"), "name", 200) : undefined;
  const level = has("level")
    ? c.int(own(o, "level"), "level", MIN_LEVEL, MAX_LEVEL)
    : undefined;
  const details = has("details") ? c.details(own(o, "details"), "details") : {};
  const ruleset = has("ruleset")
    ? c.ruleset(own(o, "ruleset"), "ruleset", true)
    : undefined;
  const choices = has("choices")
    ? c.choices(own(o, "choices"), "choices", level)
    : undefined;
  const inventory = hasGear("inventory")
    ? c.uniqueBy(own(o, "inventory"), "inventory", "id", (v, p) =>
        c.inventoryEntry(v, p, level),
      )
    : [];
  const grantedGear = hasGear("grantedGear")
    ? c.uniqueBy(own(o, "grantedGear"), "grantedGear", "of", (v, p) =>
        c.grantedEntry(v, p, level),
      )
    : [];
  const credits = hasGear("credits")
    ? c.credits(own(o, "credits"), "credits")
    : [];
  const hands = hasGear("hands")
    ? c.int(own(o, "hands"), "hands", 0, MAX_HANDS)
    : undefined;
  const history = has("history") ? c.history(own(o, "history"), "history") : [];
  if (
    c.count > 0 ||
    id === undefined ||
    name === undefined ||
    level === undefined ||
    details === undefined ||
    ruleset === undefined ||
    choices === undefined ||
    inventory === undefined ||
    grantedGear === undefined ||
    credits === undefined ||
    history === undefined
  ) {
    return { problems: c.problems };
  }
  return {
    file: {
      id,
      name,
      level,
      details,
      ruleset,
      choices,
      inventory,
      grantedGear,
      credits,
      hands,
      history,
    },
    problems: [],
  };
}

/** Validates a format-1 document (CHAR-009): its problems only, since `readCharacter` migrates it before reading it. */
export function validateV1(doc: unknown): { problems: Problem[] } {
  return { problems: validate(doc, 1).problems };
}

/** Validates a format-2 document (CHAR-009): its problems only, as `validateV1`. */
export function validateV2(doc: unknown): { problems: Problem[] } {
  return { problems: validate(doc, 2).problems };
}

/** Validates a format-3 document, the current format (CHAR-001 to CHAR-007, CHAR-013 to CHAR-015). */
export function validateV3(doc: unknown): {
  file?: CharacterFile;
  problems: Problem[];
} {
  return validate(doc, 3);
}
