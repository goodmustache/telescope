import {
  type CharacterFile,
  CharacterFileError,
  type HistoryRecord,
  type Problem,
  readCharacter,
  toDocument,
  trimHistory,
} from "@telescope/character";
import { describe, expect, it } from "vitest";
import { CANONICAL, FORMAT_1, FULL, MINIMAL } from "./character-fixtures.ts";
import { createCharacterStore, SAVE_BUDGET_BYTES } from "./character-store.ts";
import { parseCharacterYaml, stringifyCharacterYaml, utf8Length } from "./character-yaml.ts";

/**
 * An in-memory `Storage`. Like the browser's, its items are not own properties, and `key(i)`
 * order is its own (here the reverse of insertion), so callers must not rely on either.
 */
class MemoryStorage {
  readonly items = new Map<string, string>();
  writes = 0;
  failSet: unknown = undefined;
  failGet: unknown = undefined;

  get length(): number {
    return this.items.size;
  }
  key(index: number): string | null {
    return [...this.items.keys()].reverse()[index] ?? null;
  }
  getItem(key: string): string | null {
    if (this.failGet !== undefined) throw this.failGet;
    return this.items.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    if (this.failSet !== undefined) throw this.failSet;
    this.writes++;
    this.items.set(key, String(value));
  }
  removeItem(key: string): void {
    this.items.delete(key);
  }
  clear(): void {
    this.items.clear();
  }
}

function setup(channel = "delta") {
  const memory = new MemoryStorage();
  const store = createCharacterStore({ channel, storage: () => memory });
  return { memory, store };
}

const key = (id: string, channel = "delta") => `telescope:${channel}:character:${id}`;

/** The problems `run` throws as a `CharacterFileError`. */
function problemsOf(run: () => unknown): readonly Problem[] {
  try {
    run();
  } catch (e) {
    if (e instanceof CharacterFileError) return e.problems;
    throw e;
  }
  throw new Error("expected a CharacterFileError");
}

describe("character store keys", () => {
  it("[STORE-003] stores a character under telescope:<channel>:character:<id> as its YAML", () => {
    const { memory, store } = setup();
    expect(store.save(FULL)).toEqual({ trimmed: 0 });
    expect([...memory.items]).toEqual([[key(FULL.id), CANONICAL]]);
  });

  it("[STORE-003] uses the build's channel by default", () => {
    const memory = new MemoryStorage();
    const store = createCharacterStore({ storage: () => memory });
    expect(store.save(MINIMAL)).toEqual({ trimmed: 0 });
    expect([...memory.items.keys()]).toEqual([key(MINIMAL.id, __TELESCOPE_CHANNEL__)]);
  });

  it("[STORE-003] lists its own channel's entries, sorted by id, and ignores every other key", () => {
    const { memory, store } = setup();
    memory.setItem(key(MINIMAL.id, "semver"), CANONICAL);
    memory.setItem(key(MINIMAL.id), stringifyCharacterYaml(MINIMAL));
    memory.setItem(`other:${key(FULL.id)}`, CANONICAL);
    memory.setItem(`telescope:delta:characters:${FULL.id}`, CANONICAL);
    memory.setItem("telescope:delta:character", CANONICAL);
    memory.setItem(key(FULL.id), CANONICAL);
    const before = [...memory.items];
    expect(store.list()).toEqual({
      entries: [
        { id: MINIMAL.id, file: MINIMAL },
        { id: FULL.id, file: FULL },
      ],
    });
    expect([...memory.items]).toEqual(before);
  });

  it("[STORE-003] loads one entry, or undefined when there is none", () => {
    const { memory, store } = setup();
    memory.setItem(key(FULL.id), CANONICAL);
    expect(store.load(FULL.id)).toEqual({ id: FULL.id, file: FULL });
    expect(store.load(MINIMAL.id)).toBeUndefined();
  });

  it("[STORE-003] reports a file whose id differs from its key as a failed entry", () => {
    const { memory, store } = setup();
    memory.setItem(key(MINIMAL.id), CANONICAL);
    const failed = {
      id: MINIMAL.id,
      problems: [
        {
          path: "id",
          message: `the file's id "${FULL.id}" differs from the id "${MINIMAL.id}" it is stored under`,
        },
      ],
    };
    expect(store.load(MINIMAL.id)).toEqual(failed);
    expect(store.list()).toEqual({ entries: [failed] });
  });

  it("[STORE-003] quotes a stored key's id in a mismatch message", () => {
    const { memory, store } = setup();
    memory.setItem(key('x\n\u2028"'), CANONICAL);
    expect(store.list()).toEqual({
      entries: [
        {
          id: 'x\n\u2028"',
          problems: [
            {
              path: "id",
              message: `the file's id "${FULL.id}" differs from the id "x\\n\u2028\\"" it is stored under`,
            },
          ],
        },
      ],
    });
  });

  it("[STORE-003] reports an unreadable entry with its problems and leaves it alone", () => {
    const { memory, store } = setup();
    memory.setItem(key(MINIMAL.id), "name: [\n");
    const failed = {
      id: MINIMAL.id,
      problems: problemsOf(() => parseCharacterYaml("name: [\n")),
    };
    expect(store.load(MINIMAL.id)).toEqual(failed);
    expect(store.list()).toEqual({ entries: [failed] });
    expect(memory.items.get(key(MINIMAL.id))).toBe("name: [\n");
  });

  it("[STORE-003] removes only that key", () => {
    const { memory, store } = setup();
    memory.setItem(key(FULL.id), CANONICAL);
    memory.setItem(key(FULL.id, "semver"), CANONICAL);
    memory.setItem(key(MINIMAL.id), stringifyCharacterYaml(MINIMAL));
    expect(store.remove(FULL.id)).toEqual({});
    expect([...memory.items.keys()].sort()).toEqual(
      [key(MINIMAL.id), key(FULL.id, "semver")].sort(),
    );
  });
});

describe("character store save", () => {
  it("[STORE-004] validates and sorts before it writes", () => {
    const { memory, store } = setup();
    expect(store.save({ ...FULL, choices: [...FULL.choices].reverse() })).toEqual({ trimmed: 0 });
    expect(memory.items.get(key(FULL.id))).toBe(CANONICAL);
  });

  it("[STORE-004] returns an invalid file's problems and writes nothing", () => {
    const { memory, store } = setup();
    const invalid: CharacterFile = { ...MINIMAL, level: 21, name: "" };
    expect(store.save(invalid)).toEqual({
      problems: problemsOf(() => readCharacter(toDocument(invalid))),
    });
    expect(memory.writes).toBe(0);
  });

  it("[STORE-004] replaces a readable entry", () => {
    const { memory, store } = setup();
    store.save(MINIMAL);
    expect(store.save({ ...MINIMAL, name: "Ro Two" })).toEqual({ trimmed: 0 });
    expect(store.load(MINIMAL.id)).toEqual({
      id: MINIMAL.id,
      file: { ...MINIMAL, name: "Ro Two" },
    });
    expect(memory.writes).toBe(2);
  });

  it.each([
    ["a YAML error", "name: [\n"],
    ["another file's id", CANONICAL],
  ])("[STORE-004] replaces an entry with %s only when told to", (_name, stored) => {
    const { memory, store } = setup();
    memory.setItem(key(MINIMAL.id), stored);
    memory.writes = 0;
    expect(store.save(MINIMAL)).toEqual({
      error: `the stored character "${MINIMAL.id}" cannot be read; it is kept unless replaceUnreadable is set`,
    });
    expect(memory.items.get(key(MINIMAL.id))).toBe(stored);
    expect(memory.writes).toBe(0);
    expect(store.save(MINIMAL, { replaceUnreadable: true })).toEqual({ trimmed: 0 });
    expect(store.load(MINIMAL.id)).toEqual({ id: MINIMAL.id, file: MINIMAL });
  });

  it("[STORE-004] drops the oldest whole saves until the text fits the budget", () => {
    expect(SAVE_BUDGET_BYTES).toBe(917_504);
    // Saves of two records each, sharing a time, with values of 400 UTF-8 bytes.
    const long = (n: number) => `${"\u00e9".repeat(196)}${String(n).padStart(4, "0")}`;
    const history: HistoryRecord[] = [];
    for (let i = 0; history.length < 2_400; i++) {
      const at = `2026-01-01T${String(Math.floor(i / 3600)).padStart(2, "0")}:${String(Math.floor(i / 60) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z`;
      history.push(
        { at, field: "name", before: long(2 * i), after: long(2 * i + 1) },
        { at, field: "level", before: 1, after: 1 },
      );
    }
    const file: CharacterFile = { ...MINIMAL, history };
    expect(utf8Length(stringifyCharacterYaml(file))).toBeGreaterThan(SAVE_BUDGET_BYTES);

    const { memory, store } = setup();
    const result = store.save(file);
    expect(result).toEqual({ trimmed: expect.any(Number) });
    const trimmed = (result as { trimmed: number }).trimmed;
    expect(trimmed % 2).toBe(0);
    expect(trimmed).toBeGreaterThan(0);

    const text = memory.items.get(key(MINIMAL.id))!;
    expect(utf8Length(text)).toBeLessThanOrEqual(SAVE_BUDGET_BYTES);
    expect(parseCharacterYaml(text)).toEqual({ ...file, history: history.slice(trimmed) });
    // One save fewer dropped would not have fitted.
    const oneMore = { ...file, history: history.slice(trimmed - 2) };
    expect(trimHistory(oneMore)).toEqual({ ...file, history: history.slice(trimmed) });
    expect(utf8Length(stringifyCharacterYaml(oneMore))).toBeGreaterThan(SAVE_BUDGET_BYTES);
  });

  it("[STORE-004] refuses a file over the budget with no history, and writes nothing", () => {
    // One choice of 2,300 lore topics of 100 four-byte code points each: over 896 KiB.
    const picks = Array.from({ length: 2_300 }, (_, i) => ({
      lore: `${"\u{1F600}".repeat(96)}${String(i).padStart(4, "0")}`,
    }));
    const file: CharacterFile = {
      ...MINIMAL,
      choices: [{ slot: "background.x/lore", level: 1, picks }],
    };
    const { memory, store } = setup();
    expect(store.save(file)).toEqual({
      error: "the character is larger than 896 KiB (917,504 bytes of UTF-8) even with no history",
    });
    expect(memory.writes).toBe(0);
  });
});

describe("character store failures", () => {
  const SECURITY = new DOMException("The operation is insecure.", "SecurityError");

  it("[STORE-005] reads storage only when a method first needs it", () => {
    let calls = 0;
    const memory = new MemoryStorage();
    const store = createCharacterStore({
      channel: "delta",
      storage: () => {
        calls++;
        return memory;
      },
    });
    expect(calls).toBe(0);
    store.list();
    store.load(MINIMAL.id);
    expect(calls).toBe(1);
  });

  it("[STORE-005] returns blocked storage as an error from every method", () => {
    const store = createCharacterStore({
      channel: "delta",
      storage: () => {
        throw SECURITY;
      },
    });
    const error = { error: "browser storage is blocked (SecurityError)" };
    expect(store.list()).toEqual(error);
    expect(store.load(MINIMAL.id)).toEqual(error);
    expect(store.save(MINIMAL)).toEqual(error);
    expect(store.remove(MINIMAL.id)).toEqual(error);
  });

  it("[STORE-005] returns no storage at all as an error", () => {
    const store = createCharacterStore({
      channel: "delta",
      storage: () => {
        throw new ReferenceError("localStorage is not defined");
      },
    });
    expect(store.list()).toEqual({
      error: 'browser storage failed: "ReferenceError: localStorage is not defined"',
    });
  });

  it.each([
    ["QuotaExceededError", new DOMException("full", "QuotaExceededError")],
    ["Firefox's quota error name", { name: "NS_ERROR_DOM_QUOTA_REACHED" }],
    ["Firefox's quota error code 1014", { name: "Error", code: 1014 }],
    ["a legacy code 22", { name: "Error", code: 22 }],
  ])("[STORE-005] returns %s on save as an error", (_name, thrown) => {
    const { memory, store } = setup();
    memory.failSet = thrown;
    expect(store.save(MINIMAL)).toEqual({
      error: "browser storage is full; export or remove characters to make room",
    });
  });

  it("[STORE-005] escapes another storage failure in its error", () => {
    const { memory, store } = setup();
    memory.failGet = new Error("bad\n\u2028");
    const error = { error: 'browser storage failed: "Error: bad\\n\u2028"' };
    expect(store.load(MINIMAL.id)).toEqual(error);
    expect(store.list()).toEqual({ entries: [] });
    memory.items.set(key(MINIMAL.id), "x");
    expect(store.list()).toEqual(error);
    expect(store.save(MINIMAL)).toEqual(error);
  });

  it("[CHAR-009] the store reads a format-1 file", () => {
    const { memory, store } = setup();
    memory.setItem(key(FULL.id), FORMAT_1);
    const added = [
      { pin: FULL.ruleset.pins[1], from: FULL.ruleset.pins[0], reason: "earlier-release" },
    ];
    const expected = { ...FULL, ruleset: { ...FULL.ruleset, added } };
    expect(store.load(FULL.id)).toEqual({ id: FULL.id, file: expected });
  });

  it("[STORE-005] reports a newer format as a failed entry and never rewrites it", () => {
    const { memory, store } = setup();
    const newer = CANONICAL.replace("format: 2", "format: 3");
    memory.setItem(key(FULL.id), newer);
    memory.writes = 0;
    const failed = {
      id: FULL.id,
      problems: [
        {
          path: "format",
          message: "made by a newer Telescope (format 3); this build reads up to 2",
        },
      ],
    };
    expect(store.load(FULL.id)).toEqual(failed);
    expect(store.list()).toEqual({ entries: [failed] });
    expect(store.save(FULL)).toEqual({
      error: `the stored character "${FULL.id}" cannot be read; it is kept unless replaceUnreadable is set`,
    });
    expect(memory.items.get(key(FULL.id))).toBe(newer);
    expect(memory.writes).toBe(0);
  });

  it("[STORE-005] lets the last of two tabs' saves win, history included", () => {
    const memory = new MemoryStorage();
    const storage = () => memory;
    const first = createCharacterStore({ channel: "delta", storage });
    const second = createCharacterStore({ channel: "delta", storage });
    const a: CharacterFile = {
      ...MINIMAL,
      name: "A",
      history: [{ at: "2026-01-01T00:00:00Z", field: "name", before: "Ro", after: "A" }],
    };
    const b: CharacterFile = {
      ...MINIMAL,
      name: "B",
      history: [{ at: "2026-01-02T00:00:00Z", field: "name", before: "Ro", after: "B" }],
    };
    expect(first.save(a)).toEqual({ trimmed: 0 });
    expect(second.save(b)).toEqual({ trimmed: 0 });
    expect(first.load(MINIMAL.id)).toEqual({ id: MINIMAL.id, file: b });
  });
});
