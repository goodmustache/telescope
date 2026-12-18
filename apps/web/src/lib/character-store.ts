// Character files in the browser's localStorage, one key per character and channel (STORE-003..005).
// The delta and semver sites share an origin with the other goodmustache Pages sites, so every key
// carries the `telescope:` prefix and the channel. Nothing that fails to read is deleted or rewritten
// unless the caller asks.
import {
  type CharacterFile,
  CharacterFileError,
  type Problem,
  readCharacter,
  toDocument,
} from "@telescope/character";
import {
  HISTORY_HEADER_BYTES,
  historyRecordBytes,
  parseCharacterYaml,
  stringifyCharacterYaml,
  utf8Length,
} from "./character-yaml.ts";

/** The largest text `save` writes, in UTF-8 bytes (896 KiB): below the reader's 1 MiB, and room for several characters in a 5 MiB quota. */
export const SAVE_BUDGET_BYTES = 917_504;

/** A stored character: its file, or the problems that stopped it reading. */
export type Entry =
  | { id: string; file: CharacterFile }
  | { id: string; problems: readonly Problem[] };

export interface CharacterStore {
  /** Every entry of the store's channel, sorted by id. */
  list(): { entries: Entry[] } | { error: string };
  /** One entry, or `undefined` when there is none. */
  load(id: string): Entry | { error: string } | undefined;
  /** Validates, sorts and writes `file`, dropping its oldest saves from history if it is too large. */
  save(
    file: CharacterFile,
    opts?: { replaceUnreadable?: boolean },
  ): { trimmed: number } | { error: string } | { problems: readonly Problem[] };
  remove(id: string): { error?: string };
}

/** A storage failure as the error a method returns; the browser's own text is quoted. */
function storageError(e: unknown): string {
  const { name, code } = (typeof e === "object" && e !== null ? e : {}) as {
    name?: unknown;
    code?: unknown;
  };
  if (name === "SecurityError")
    return "browser storage is blocked (SecurityError)";
  // Browsers name the quota error differently: the standard name, Firefox's, and the legacy codes.
  if (
    name === "QuotaExceededError" ||
    name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    code === 22 ||
    code === 1014
  ) {
    return "browser storage is full; export or remove characters to make room";
  }
  let text: string;
  try {
    text = String(e);
  } catch {
    text = "an unknown error";
  }
  return `browser storage failed: ${JSON.stringify(text)}`;
}

/** Compares by UTF-16 code unit, never by locale. */
function compareStrings(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** The entry for the text stored under `id`. */
function readEntry(id: string, text: string): Entry {
  let file: CharacterFile;
  try {
    file = parseCharacterYaml(text);
  } catch (e) {
    if (e instanceof CharacterFileError) return { id, problems: e.problems };
    throw e;
  }
  if (file.id !== id) {
    return {
      id,
      problems: [
        {
          path: "id",
          message: `the file's id ${JSON.stringify(file.id)} differs from the id ${JSON.stringify(id)} it is stored under`,
        },
      ],
    };
  }
  return { id, file };
}

/** What a test may replace in `fitToBudget`. */
export interface FitOptions {
  budget?: number;
  recordBytes?: (text: string, records: number) => number[] | undefined;
}

/**
 * `file` as text within the budget, with the fewest `trimHistory` steps, and the number of records
 * they dropped; `undefined` when it does not fit even with no history. A step drops the oldest save,
 * which is a prefix of the history because its times never decrease (CHAR-007).
 *
 * The record sizes, read from the whole text (`recordBytes`, an estimate that is never trusted),
 * give the fewest saves whose text should fit; two more full stringifies confirm it. When they disagree, the steps are found by doubling and
 * then halving from that pick, which gives the same answer. Exported so a test can replace
 * `recordBytes` and shrink `budget`; nothing else passes either.
 */
export function fitToBudget(
  file: CharacterFile,
  {
    budget = SAVE_BUDGET_BYTES,
    recordBytes = historyRecordBytes,
  }: FitOptions = {},
): { text: string; trimmed: number } | undefined {
  const fits = (text: string) => utf8Length(text) <= budget;
  const whole = stringifyCharacterYaml(file);
  if (fits(whole)) return { text: whole, trimmed: 0 };
  // dropped[k] is the number of records k steps of trimHistory drop.
  const { history } = file;
  const dropped = [0];
  for (let i = 1; i < history.length; i++) {
    if (history[i]!.at !== history[i - 1]!.at) dropped.push(i);
  }
  if (history.length > 0) dropped.push(history.length);
  const saves = dropped.length - 1;
  const droppedBy = (steps: number): number => dropped[Math.min(steps, saves)]!;
  const textAfter = (steps: number) =>
    stringifyCharacterYaml({
      ...file,
      history: history.slice(droppedBy(steps)),
    });
  if (saves === 0) return undefined;

  // The estimated size after k steps is the whole text less the bytes of the records they drop, and
  // less the `history:` line when none are left.
  let pick = saves;
  const bytes = recordBytes(whole, history.length);
  if (bytes?.length === history.length) {
    const total = utf8Length(whole);
    let removed = 0;
    let at = 0;
    for (let k = 1; k <= saves; k++) {
      for (; at < droppedBy(k); at++) removed += bytes[at]!;
      const size = total - removed - (k === saves ? HISTORY_HEADER_BYTES : 0);
      if (size <= budget) {
        pick = k;
        break;
      }
    }
  }
  const picked = textAfter(pick);
  if (fits(picked)) {
    if (pick === 1 || !fits(textAfter(pick - 1)))
      return { text: picked, trimmed: droppedBy(pick) };
  } else if (pick === saves) return undefined;

  // `tooBig` steps are known not to fit; double until `enough` steps fit. Past the last save,
  // `droppedBy` stays at the whole history.
  let tooBig = 0;
  let enough = pick;
  let text = picked;
  while (!fits(text)) {
    if (droppedBy(enough) === history.length) return undefined;
    tooBig = enough;
    enough *= 2;
    text = textAfter(enough);
  }
  while (enough - tooBig > 1) {
    const middle = Math.floor((tooBig + enough) / 2);
    const candidate = textAfter(middle);
    if (fits(candidate)) {
      enough = middle;
      text = candidate;
    } else tooBig = middle;
  }
  return { text, trimmed: droppedBy(enough) };
}

/**
 * A store of the characters of one channel (`__TELESCOPE_CHANNEL__` by default) in `localStorage`
 * or the given storage. Storage is looked up when a method first needs it, inside its error
 * handling, because reading `localStorage` itself can throw a `SecurityError`.
 */
export function createCharacterStore(
  opts: { channel?: string; storage?: () => Storage } = {},
): CharacterStore {
  const prefix = `telescope:${opts.channel ?? __TELESCOPE_CHANNEL__}:character:`;
  const factory = opts.storage ?? (() => localStorage);
  let resolved: Storage | undefined;
  const storage = () => (resolved ??= factory());

  return {
    list() {
      try {
        const s = storage();
        const ids: string[] = [];
        for (let i = 0; i < s.length; i++) {
          const k = s.key(i);
          if (k !== null && k.startsWith(prefix))
            ids.push(k.slice(prefix.length));
        }
        const entries: Entry[] = [];
        for (const id of ids.sort(compareStrings)) {
          const text = s.getItem(prefix + id);
          if (text !== null) entries.push(readEntry(id, text));
        }
        return { entries };
      } catch (e) {
        return { error: storageError(e) };
      }
    },

    load(id) {
      try {
        const text = storage().getItem(prefix + id);
        return text === null ? undefined : readEntry(id, text);
      } catch (e) {
        return { error: storageError(e) };
      }
    },

    save(file, { replaceUnreadable = false } = {}) {
      let fitted: { text: string; trimmed: number } | undefined;
      try {
        fitted = fitToBudget(readCharacter(toDocument(file)));
      } catch (e) {
        if (e instanceof CharacterFileError) return { problems: e.problems };
        throw e;
      }
      if (fitted === undefined) {
        return {
          error:
            "the character is larger than 896 KiB (917,504 bytes of UTF-8) even with no history",
        };
      }
      try {
        const s = storage();
        const key = prefix + file.id;
        const stored = s.getItem(key);
        if (
          !replaceUnreadable &&
          stored !== null &&
          "problems" in readEntry(file.id, stored)
        ) {
          return {
            error: `the stored character ${JSON.stringify(file.id)} cannot be read; it is kept unless replaceUnreadable is set`,
          };
        }
        s.setItem(key, fitted.text);
        return { trimmed: fitted.trimmed };
      } catch (e) {
        return { error: storageError(e) };
      }
    },

    remove(id) {
      try {
        storage().removeItem(prefix + id);
        return {};
      } catch (e) {
        return { error: storageError(e) };
      }
    },
  };
}
