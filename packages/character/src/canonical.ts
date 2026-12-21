import {
  type AddedRelease,
  type CharacterFile,
  type Choice,
  choiceKey,
  compareStrings,
  type CreditEntry,
  CURRENT_FORMAT,
  type CustomItem,
  type GrantedGearEntry,
  type HistoryRecord,
  type InventoryEntry,
  type JsonObject,
  type JsonValue,
  type Material,
  MULTI_LINE_DETAILS,
  type Pick,
  type ReleasePin,
  type RulesetRequest,
  type RulesetSnapshot,
  SINGLE_LINE_DETAILS,
} from "./types.ts";

/**
 * Canonical document forms. Every object is built from the in-memory type's own fields in a fixed key order, so the
 * writer's output never depends on how a file was built, and never shares an array or object with it.
 */

type ObjectPick = Exclude<Pick, string>;

function isKind<K extends string>(
  p: ObjectPick,
  kind: K,
): p is Extract<ObjectPick, Record<K, unknown>> {
  return Object.hasOwn(p, kind);
}

/** `sourceId@releaseDate`. */
export function pinText(pin: ReleasePin): string {
  return `${pin.sourceId}@${pin.releaseDate}`;
}

function pickDocument(p: Pick): JsonValue {
  if (typeof p === "string") return p;
  if (isKind(p, "lore")) return { lore: p.lore };
  if (isKind(p, "attribute")) return { attribute: p.attribute };
  if (isKind(p, "option")) return { option: p.option };
  if (isKind(p, "owned")) return { owned: p.owned };
  return { spell: p.spell, rank: p.rank };
}

export function picksDocument(picks: readonly Pick[]): JsonValue[] {
  return picks.map(pickDocument);
}

function requestDocument(request: RulesetRequest): JsonObject {
  if (Object.hasOwn(request, "pins")) {
    return {
      pins: (request as { readonly pins: readonly ReleasePin[] }).pins.map(
        pinText,
      ),
    };
  }
  const { sources, excludeSources, asOf } = request as {
    readonly sources: readonly string[];
    readonly excludeSources?: readonly string[];
    readonly asOf?: string;
  };
  return {
    sources: [...sources],
    ...(excludeSources === undefined
      ? {}
      : { excludeSources: [...excludeSources] }),
    ...(asOf === undefined ? {} : { asOf }),
  };
}

function addedDocument(a: AddedRelease): JsonObject {
  return { pin: pinText(a.pin), from: pinText(a.from), reason: a.reason };
}

/** A ruleset as a history record holds it: `request`, `pins`, `variants`. */
export function snapshotDocument(r: RulesetSnapshot): JsonObject {
  return {
    request: requestDocument(r.request),
    pins: r.pins.map(pinText),
    variants: [...r.variants],
  };
}

export function historyDocument(r: HistoryRecord): JsonObject {
  if (Object.hasOwn(r, "key")) {
    const k = r as Extract<HistoryRecord, { readonly key: string }>;
    return {
      at: k.at,
      key: k.key,
      before: k.before === null ? null : picksDocument(k.before),
      after: k.after === null ? null : picksDocument(k.after),
    };
  }
  const f = r as Exclude<HistoryRecord, { readonly key: string }>;
  if (f.field === "ruleset") {
    return {
      at: f.at,
      field: f.field,
      before: snapshotDocument(f.before),
      after: snapshotDocument(f.after),
    };
  }
  return { at: f.at, field: f.field, before: f.before, after: f.after };
}

/** Orders choices by level, then key, comparing by UTF-16 code unit (CHAR-010). */
export function compareChoices(a: Choice, b: Choice): number {
  return a.level - b.level || compareStrings(choiceKey(a), choiceKey(b));
}

function choiceDocument(c: Choice): JsonObject {
  return {
    slot: c.slot,
    level: c.level,
    ...(c.via === undefined ? {} : { via: c.via }),
    picks: picksDocument(c.picks),
  };
}

function choicesDocument(choices: readonly Choice[]): JsonObject[] {
  return choices.toSorted(compareChoices).map(choiceDocument);
}

/** An object of the entries whose value is defined, in order. */
function defined(
  entries: readonly (readonly [string, JsonValue | undefined])[],
): JsonObject {
  return Object.fromEntries(
    entries.filter((e): e is [string, JsonValue] => e[1] !== undefined),
  );
}

function materialDocument(m: Material): JsonObject {
  return { id: m.id, grade: m.grade };
}

function customDocument(c: CustomItem): JsonObject {
  return defined([
    ["name", c.name],
    ["bulk", c.bulk],
    ["price", c.price],
    ["installsInto", c.installsInto && [...c.installsInto]],
    ["note", c.note],
  ]);
}

/** An inventory entry with its keys in CHAR-013's order. */
function inventoryDocument(e: InventoryEntry): JsonObject {
  return defined([
    ["id", e.id],
    ["item", e.item],
    ["custom", e.custom && customDocument(e.custom)],
    ["quantity", e.quantity],
    ["state", e.state],
    ["invested", e.invested],
    ["in", e.in],
    ["slot", e.slot],
    ["grade", e.grade],
    ["size", e.size],
    ["material", e.material && materialDocument(e.material)],
    ["shoddy", e.shoddy],
    ["acquired", e.acquired],
    ["choices", e.choices && choicesDocument(e.choices)],
  ]);
}

/** A granted gear entry with its keys in CHAR-014's order. */
function grantedDocument(e: GrantedGearEntry): JsonObject {
  return defined([
    ["of", e.of],
    ["state", e.state],
    ["invested", e.invested],
    ["in", e.in],
    ["slot", e.slot],
    ["item", e.item],
    ["grade", e.grade],
    ["material", e.material && materialDocument(e.material)],
    ["acquired", e.acquired],
    ["choices", e.choices && choicesDocument(e.choices)],
  ]);
}

function creditDocument(c: CreditEntry): JsonObject {
  return { amount: c.amount, note: c.note };
}

/** The file as a canonical document (CHAR-010): fixed key order, pins as text, choices sorted, empty parts left out. */
export function toDocument(file: CharacterFile): JsonObject {
  const details: [string, string][] = [];
  for (const key of [...SINGLE_LINE_DETAILS, ...MULTI_LINE_DETAILS]) {
    const value = Object.hasOwn(file.details, key)
      ? file.details[key]
      : undefined;
    if (value !== undefined) details.push([key, value]);
  }
  return {
    telescope: "character",
    format: CURRENT_FORMAT,
    id: file.id,
    name: file.name,
    level: file.level,
    ...(details.length === 0 ? {} : { details: Object.fromEntries(details) }),
    ruleset: {
      request: requestDocument(file.ruleset.request),
      pins: file.ruleset.pins.map(pinText),
      added: file.ruleset.added.map(addedDocument),
      variants: [...file.ruleset.variants],
    },
    choices: choicesDocument(file.choices),
    ...(file.inventory.length === 0
      ? {}
      : { inventory: file.inventory.map(inventoryDocument) }),
    ...(file.grantedGear.length === 0
      ? {}
      : { grantedGear: file.grantedGear.map(grantedDocument) }),
    ...(file.credits.length === 0
      ? {}
      : { credits: file.credits.map(creditDocument) }),
    ...(file.hands === undefined ? {} : { hands: file.hands }),
    ...(file.history.length === 0
      ? {}
      : { history: file.history.map(historyDocument) }),
  };
}
