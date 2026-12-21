import {
  type CharacterFile,
  CharacterFileError,
  type HistoryRecord,
  type Problem,
  readCharacter,
  toDocument,
  trimHistory,
} from "@telescope/character";
import { describe, expect, it, vi } from "vitest";
import {
  CANONICAL,
  FORMAT_1,
  FORMAT_2,
  FULL,
  MINIMAL,
} from "./character-fixtures.ts";
import {
  createCharacterStore,
  fitToBudget,
  SAVE_BUDGET_BYTES,
} from "./character-store.ts";
import {
  parseCharacterYaml,
  stringifyCharacterYaml,
  utf8Length,
} from "./character-yaml.ts";

vi.mock("./character-yaml.ts", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./character-yaml.ts")>();
  return {
    ...actual,
    stringifyCharacterYaml: vi.fn(actual.stringifyCharacterYaml),
  };
});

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

/** `FULL` without gear. */
const UNGEARED: CharacterFile = {
  ...FULL,
  inventory: [],
  grantedGear: [],
  credits: [],
  hands: undefined,
};

/** `count` carried custom items, each with a note of `noteBytes` characters. */
const items = (count: number, noteBytes: number) =>
  Array.from({ length: count }, (_, i) => ({
    id: `item-${i}`,
    custom: { name: `Item ${i}`, note: "n".repeat(noteBytes) },
    state: "carried" as const,
  }));

function setup(channel = "delta") {
  const memory = new MemoryStorage();
  const store = createCharacterStore({ channel, storage: () => memory });
  return { memory, store };
}

const key = (id: string, channel = "delta") =>
  `telescope:${channel}:character:${id}`;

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
    expect([...memory.items.keys()]).toEqual([
      key(MINIMAL.id, __TELESCOPE_CHANNEL__),
    ]);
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
    expect(
      store.save({ ...FULL, choices: [...FULL.choices].reverse() }),
    ).toEqual({ trimmed: 0 });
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
  ])(
    "[STORE-004] replaces an entry with %s only when told to",
    (_name, stored) => {
      const { memory, store } = setup();
      memory.setItem(key(MINIMAL.id), stored);
      memory.writes = 0;
      expect(store.save(MINIMAL)).toEqual({
        error: `the stored character "${MINIMAL.id}" cannot be read; it is kept unless replaceUnreadable is set`,
      });
      expect(memory.items.get(key(MINIMAL.id))).toBe(stored);
      expect(memory.writes).toBe(0);
      expect(store.save(MINIMAL, { replaceUnreadable: true })).toEqual({
        trimmed: 0,
      });
      expect(store.load(MINIMAL.id)).toEqual({ id: MINIMAL.id, file: MINIMAL });
    },
  );

  it("[STORE-004] drops the oldest whole saves until the text fits the budget", () => {
    expect(SAVE_BUDGET_BYTES).toBe(917_504);
    // Saves of two records each, sharing a time, with values of 400 UTF-8 bytes.
    const long = (n: number) =>
      `${"\u00e9".repeat(196)}${String(n).padStart(4, "0")}`;
    const history: HistoryRecord[] = [];
    for (let i = 0; history.length < 2_400; i++) {
      const at = `2026-01-01T${String(Math.floor(i / 3600)).padStart(2, "0")}:${String(Math.floor(i / 60) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z`;
      history.push(
        { at, field: "name", before: long(2 * i), after: long(2 * i + 1) },
        { at, field: "level", before: 1, after: 1 },
      );
    }
    const file: CharacterFile = { ...MINIMAL, history };
    expect(utf8Length(stringifyCharacterYaml(file))).toBeGreaterThan(
      SAVE_BUDGET_BYTES,
    );

    const { memory, store } = setup();
    const result = store.save(file);
    expect(result).toEqual({ trimmed: expect.any(Number) });
    const trimmed = (result as { trimmed: number }).trimmed;
    expect(trimmed % 2).toBe(0);
    expect(trimmed).toBeGreaterThan(0);

    const text = memory.items.get(key(MINIMAL.id))!;
    expect(utf8Length(text)).toBeLessThanOrEqual(SAVE_BUDGET_BYTES);
    expect(parseCharacterYaml(text)).toEqual({
      ...file,
      history: history.slice(trimmed),
    });
    // One save fewer dropped would not have fitted.
    const oneMore = { ...file, history: history.slice(trimmed - 2) };
    expect(trimHistory(oneMore)).toEqual({
      ...file,
      history: history.slice(trimmed),
    });
    expect(utf8Length(stringifyCharacterYaml(oneMore))).toBeGreaterThan(
      SAVE_BUDGET_BYTES,
    );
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
      error:
        "the character is larger than 896 KiB (917,504 bytes of UTF-8) even with no history",
    });
    expect(memory.writes).toBe(0);
  });

  it("[STORE-004] [CHAR-013] saves and loads an inventory of thousands of entries whole", () => {
    const file: CharacterFile = { ...MINIMAL, inventory: items(5_000, 20) };
    const { store } = setup();
    expect(store.save(file)).toEqual({ trimmed: 0 });
    expect(store.load(MINIMAL.id)).toEqual({ id: MINIMAL.id, file });
  });

  it("[STORE-004] [CHAR-013] trims history and keeps every inventory entry", () => {
    const history: HistoryRecord[] = Array.from({ length: 500 }, (_, i) => ({
      at: `2026-01-01T00:${String(Math.floor(i / 60)).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z`,
      field: "name",
      before: "a".repeat(200),
      after: "b".repeat(200),
    }));
    const file: CharacterFile = {
      ...MINIMAL,
      inventory: items(800, 1_000),
      history,
    };
    const { store } = setup();
    const result = store.save(file);
    expect(result).toEqual({ trimmed: expect.any(Number) });
    const trimmed = (result as { trimmed: number }).trimmed;
    expect(trimmed).toBeGreaterThan(0);
    expect(trimmed).toBeLessThan(history.length);
    expect(store.load(MINIMAL.id)).toEqual({
      id: MINIMAL.id,
      file: { ...file, history: history.slice(trimmed) },
    });
  });

  it("[STORE-004] [CHAR-013] refuses an inventory over the budget, and writes nothing", () => {
    const file: CharacterFile = { ...MINIMAL, inventory: items(200, 5_000) };
    const { memory, store } = setup();
    expect(store.save(file)).toEqual({
      error:
        "the character is larger than 896 KiB (917,504 bytes of UTF-8) even with no history",
    });
    expect(memory.writes).toBe(0);
  });
});

describe("character store failures", () => {
  const SECURITY = new DOMException(
    "The operation is insecure.",
    "SecurityError",
  );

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
      error:
        'browser storage failed: "ReferenceError: localStorage is not defined"',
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
      error:
        "browser storage is full; export or remove characters to make room",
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
      {
        pin: FULL.ruleset.pins[1],
        from: FULL.ruleset.pins[0],
        reason: "earlier-release",
      },
    ];
    const expected = { ...UNGEARED, ruleset: { ...FULL.ruleset, added } };
    expect(store.load(FULL.id)).toEqual({ id: FULL.id, file: expected });
  });

  it("[CHAR-009] the store reads a format-2 file, and saves it as format 3 without gear keys", () => {
    const { memory, store } = setup();
    memory.setItem(key(FULL.id), FORMAT_2);
    expect(store.load(FULL.id)).toEqual({ id: FULL.id, file: UNGEARED });
    expect(store.save(UNGEARED)).toEqual({ trimmed: 0 });
    const saved = FORMAT_2.replace("format: 2", "format: 3");
    expect(memory.items.get(key(FULL.id))).toBe(saved);
    expect(store.save(UNGEARED)).toEqual({ trimmed: 0 });
    expect(memory.items.get(key(FULL.id))).toBe(saved);
  });

  it("[STORE-005] reports a newer format as a failed entry and never rewrites it", () => {
    const { memory, store } = setup();
    const newer = CANONICAL.replace("format: 3", "format: 4");
    memory.setItem(key(FULL.id), newer);
    memory.writes = 0;
    const failed = {
      id: FULL.id,
      problems: [
        {
          path: "format",
          message:
            "made by a newer Telescope (format 4); this build reads up to 3",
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
      history: [
        { at: "2026-01-01T00:00:00Z", field: "name", before: "Ro", after: "A" },
      ],
    };
    const b: CharacterFile = {
      ...MINIMAL,
      name: "B",
      history: [
        { at: "2026-01-02T00:00:00Z", field: "name", before: "Ro", after: "B" },
      ],
    };
    expect(first.save(a)).toEqual({ trimmed: 0 });
    expect(second.save(b)).toEqual({ trimmed: 0 });
    expect(first.load(MINIMAL.id)).toEqual({ id: MINIMAL.id, file: b });
  });
});

/** The text and the number of dropped records that `fitToBudget` gives, or `undefined`. */
type Fit = { text: string; trimmed: number } | undefined;

/**
 * The reference for `fitToBudget`'s output: `trimHistory` steps found by doubling and then halving,
 * with a full stringify at every probe, against `budget` bytes.
 */
function referenceFit(file: CharacterFile, budget: number): Fit {
  const fits = (text: string) => utf8Length(text) <= budget;
  const whole = stringifyCharacterYaml(file);
  if (fits(whole)) return { text: whole, trimmed: 0 };
  const dropped = [0];
  let last = file;
  const droppedBy = (steps: number): number => {
    while (dropped.length <= steps && last.history.length > 0) {
      last = trimHistory(last);
      dropped.push(file.history.length - last.history.length);
    }
    return dropped[Math.min(steps, dropped.length - 1)]!;
  };
  const textAfter = (steps: number) =>
    stringifyCharacterYaml({
      ...file,
      history: file.history.slice(droppedBy(steps)),
    });
  let tooBig = 0;
  let enough = 1;
  let text = textAfter(enough);
  while (!fits(text)) {
    if (droppedBy(enough) === file.history.length) return undefined;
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

/** A history of `saves` saves of `perSave` records each, sharing one time, with values of `width(save)` copies of `char`. */
function historyOf(
  saves: number,
  perSave: number,
  width: (save: number) => number,
  char = "x",
): HistoryRecord[] {
  const history: HistoryRecord[] = [];
  for (let i = 0; i < saves; i++) {
    const at = `2026-01-01T${String(Math.floor(i / 3600)).padStart(2, "0")}:${String(Math.floor(i / 60) % 60).padStart(2, "0")}:${String(i % 60).padStart(2, "0")}Z`;
    for (let j = 0; j < perSave; j++) {
      const value = `${char.repeat(width(i))}${i}.${j}`;
      history.push({ at, field: "name", before: value, after: `${value}!` });
    }
  }
  return history;
}

describe("character store save trim", () => {
  // A small budget keeps every history, and so every full stringify, small.
  const BUDGET = 16_384;
  const withHistory = (history: HistoryRecord[]): CharacterFile => ({
    ...MINIMAL,
    history,
  });
  const cases: [string, CharacterFile][] = [
    ["one save of many records", withHistory(historyOf(1, 90, () => 100))],
    ["many saves of one record", withHistory(historyOf(70, 1, () => 150))],
    ["saves of several records", withHistory(historyOf(12, 7, () => 100))],
    ["multi-byte text", withHistory(historyOf(14, 3, () => 80, "\u{1F600}"))],
    [
      "saves of growing size",
      withHistory(historyOf(80, 2, (i) => 20 + (i % 60))),
    ],
    [
      "newer saves much larger",
      withHistory(historyOf(60, 1, (i) => (i < 55 ? 10 : 1_500))),
    ],
    [
      "line breaks and quotes",
      withHistory(historyOf(30, 2, () => 14, 'a: "b"\n\u2028')),
    ],
  ];
  const multiSave = cases.filter(
    ([, file]) => new Set(file.history.map((r) => r.at)).size > 1,
  );
  const stringifies = vi.mocked(stringifyCharacterYaml);

  it.each(cases)(
    "[STORE-004] gives the reference's text and cut for %s",
    (_name, file) => {
      expect(utf8Length(stringifyCharacterYaml(file))).toBeGreaterThan(BUDGET);
      expect(fitToBudget(file, { budget: BUDGET })).toEqual(
        referenceFit(file, BUDGET),
      );
    },
  );

  it.each([
    ["a history that fits", withHistory(historyOf(5, 2, () => 20))],
    ["no history", MINIMAL],
  ])("[STORE-004] keeps %s whole", (_name, file) => {
    expect(fitToBudget(file, { budget: BUDGET })).toEqual({
      text: stringifyCharacterYaml(file),
      trimmed: 0,
    });
  });

  it("[STORE-004] refuses a file that is over the budget with no history, as the reference does", () => {
    const file: CharacterFile = {
      ...MINIMAL,
      choices: [
        {
          slot: "background.x/lore",
          level: 1,
          picks: [{ lore: "\u{1F600}".repeat(5_000) }],
        },
      ],
      history: historyOf(5, 2, () => 20),
    };
    expect(referenceFit(file, BUDGET)).toBeUndefined();
    expect(fitToBudget(file, { budget: BUDGET })).toBeUndefined();
  });

  it("[STORE-004] stringifies the whole file at most three times when the estimate is right", () => {
    for (const [, file] of multiSave) {
      stringifies.mockClear();
      const fit = fitToBudget(file, { budget: BUDGET });
      expect(fit!.trimmed).toBeGreaterThan(0);
      expect(stringifies.mock.calls.length).toBeLessThanOrEqual(3);
    }
  });

  const wrong: [
    string,
    (text: string, records: number) => number[] | undefined,
  ][] = [
    ["no estimate", () => undefined],
    ["sizes that fit nothing", (_t, n) => Array<number>(n).fill(0)],
    ["sizes that fit everything", (_t, n) => Array<number>(n).fill(100_000)],
    ["one record too few", (_t, n) => Array<number>(n - 1).fill(1_000)],
  ];

  it.each(wrong)(
    "[STORE-004] falls back to the search, with the same result, on %s",
    (_n, sizes) => {
      for (const [, file] of multiSave) {
        stringifies.mockClear();
        const fit = fitToBudget(file, { budget: BUDGET, recordBytes: sizes });
        // The estimate is not confirmed, so the search probes more than the three of the common path.
        expect(stringifies.mock.calls.length).toBeGreaterThan(3);
        expect(fit).toEqual(referenceFit(file, BUDGET));
      }
    },
  );
});
