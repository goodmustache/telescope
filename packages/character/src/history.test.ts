import { describe, expect, it } from "vitest";
import { recordChanges, trimHistory } from "./history.ts";
import {
  type CharacterFile,
  CharacterFileError,
  type Choice,
  type HistoryRecord,
  type Problem,
} from "./types.ts";

const CORE = { sourceId: "core", releaseDate: "2025-07-30" };
const ERRATA = { sourceId: "core-errata", releaseDate: "2025-10-01" };
const AT = new Date("2026-12-11T18:04:05Z");
const STAMP = "2026-12-11T18:04:05Z";

function file(
  choices: readonly Choice[],
  history: readonly HistoryRecord[] = [],
): CharacterFile {
  return {
    id: "3f1c0a2e-5b6d-4c7e-8f90-a1b2c3d4e5f6",
    name: "Kira",
    level: 2,
    details: {},
    ruleset: {
      request: { sources: ["core"] },
      pins: [CORE],
      added: [],
      variants: [],
    },
    choices,
    inventory: [{ id: "lamp", item: "gear.lamp", state: "held" }],
    grantedGear: [{ of: "granted:gear.kit", state: "worn" }],
    credits: [{ amount: 5, note: "Found" }],
    hands: 4,
    history,
  };
}

function problemsOf(
  before: CharacterFile,
  after: CharacterFile,
  at: Date,
): readonly Problem[] {
  try {
    recordChanges(before, after, at);
  } catch (error) {
    expect(error).toBeInstanceOf(CharacterFileError);
    return (error as CharacterFileError).problems;
  }
  throw new Error("recordChanges returned");
}

const ANCESTRY: Choice = {
  slot: "character/ancestry",
  level: 1,
  picks: ["ancestry.android"],
};
const LORE: Choice = {
  slot: "background.x/lore",
  level: 1,
  picks: [{ lore: "Spacefaring" }],
};
const FEAT: Choice = {
  slot: "character/skill-feat",
  level: 2,
  picks: ["feat.x"],
};
const TERRAIN: Choice = {
  slot: "feat.x/terrain",
  level: 2,
  via: "character/skill-feat@2",
  picks: [{ option: "underground" }],
};

describe("recordChanges: choices", () => {
  it("[CHAR-012] records nothing when nothing changed", () => {
    const before = file([LORE, ANCESTRY]);
    const after = file([LORE, { ...ANCESTRY, picks: [...ANCESTRY.picks] }]);
    expect(recordChanges(before, after, AT)).toEqual(after);
  });

  it("[CHAR-012] records an added, a changed and a removed key", () => {
    const before = file([LORE, ANCESTRY]);
    const after = file([{ ...LORE, picks: [{ lore: "Engineering" }] }, FEAT]);
    expect(recordChanges(before, after, AT).history).toEqual([
      {
        at: STAMP,
        key: "background.x/lore@1",
        before: [{ lore: "Spacefaring" }],
        after: [{ lore: "Engineering" }],
      },
      {
        at: STAMP,
        key: "character/skill-feat@2",
        before: null,
        after: ["feat.x"],
      },
      {
        at: STAMP,
        key: "character/ancestry@1",
        before: ["ancestry.android"],
        after: null,
      },
    ]);
  });

  it.each([
    ["order", [{ attribute: "strength" }, { attribute: "dexterity" }]],
    ["rank", [{ spell: "spell.x", rank: 2 }, { attribute: "dexterity" }]],
    ["kind", [{ option: "strength" }, { attribute: "dexterity" }]],
  ] as const)("[CHAR-012] records a change of pick %s", (_, picks) => {
    const boosts: Choice = {
      slot: "character/boosts",
      level: 1,
      picks: [{ attribute: "dexterity" }, { attribute: "strength" }],
    };
    const before = file([boosts]);
    const after = file([{ ...boosts, picks }]);
    expect(recordChanges(before, after, AT).history).toEqual([
      {
        at: STAMP,
        key: "character/boosts@1",
        before: boosts.picks,
        after: picks,
      },
    ]);
  });

  it("[CHAR-012] records changed and added keys in after's sorted order, then removed keys in before's sorted order", () => {
    const before = file([LORE, ANCESTRY, { ...FEAT, level: 1 }, FEAT]);
    const after = file([
      TERRAIN,
      { ...FEAT, picks: ["feat.y"] },
      { ...ANCESTRY, picks: ["ancestry.y"] },
    ]);
    expect(
      recordChanges(before, after, AT).history.map((r) =>
        "key" in r ? r.key : r.field,
      ),
    ).toEqual([
      "character/ancestry@1",
      "character/skill-feat@2",
      "character/skill-feat@2>feat.x/terrain@2",
      "background.x/lore@1",
      "character/skill-feat@1",
    ]);
  });

  it("[CHAR-012] records removed keys sorted, whatever before's order", () => {
    const before = file([ANCESTRY, LORE]);
    expect(
      recordChanges(before, file([]), AT).history.map((r) =>
        "key" in r ? r.key : r.field,
      ),
    ).toEqual(["background.x/lore@1", "character/ancestry@1"]);
  });

  it("[CHAR-012] tells apart two entries of one slot and level by via", () => {
    const other: Choice = {
      ...TERRAIN,
      via: "character/skill-feat@1",
      picks: [{ option: "forest" }],
    };
    const before = file([TERRAIN, other]);
    const after = file([TERRAIN, { ...other, picks: [{ option: "aquatic" }] }]);
    expect(recordChanges(before, after, AT).history).toEqual([
      {
        at: STAMP,
        key: "character/skill-feat@1>feat.x/terrain@2",
        before: [{ option: "forest" }],
        after: [{ option: "aquatic" }],
      },
    ]);
  });
});

describe("recordChanges: fields", () => {
  it("[CHAR-012] records level, name and ruleset in that order, after the choices", () => {
    const before = file([]);
    const after: CharacterFile = {
      ...file([ANCESTRY]),
      level: 3,
      name: "Kira Vey",
      ruleset: {
        request: { pins: [ERRATA] },
        pins: [ERRATA, CORE],
        added: [{ pin: CORE, from: ERRATA, reason: "errata" }],
        variants: ["variant.free-archetype"],
      },
    };
    expect(recordChanges(before, after, AT).history).toEqual([
      {
        at: STAMP,
        key: "character/ancestry@1",
        before: null,
        after: ["ancestry.android"],
      },
      { at: STAMP, field: "level", before: 2, after: 3 },
      { at: STAMP, field: "name", before: "Kira", after: "Kira Vey" },
      {
        at: STAMP,
        field: "ruleset",
        before: { request: { sources: ["core"] }, pins: [CORE], variants: [] },
        after: {
          request: { pins: [ERRATA] },
          pins: [ERRATA, CORE],
          variants: ["variant.free-archetype"],
        },
      },
    ]);
  });

  it("[CHAR-012] leaves added out of a ruleset record", () => {
    const record = recordChanges(
      file([]),
      {
        ...file([]),
        ruleset: {
          ...file([]).ruleset,
          request: { sources: ["core"], asOf: "2025-12-31" },
        },
      },
      AT,
    ).history[0];
    expect(Object.keys(record ?? {})).toEqual([
      "at",
      "field",
      "before",
      "after",
    ]);
    expect(record).toEqual({
      at: STAMP,
      field: "ruleset",
      before: { request: { sources: ["core"] }, pins: [CORE], variants: [] },
      after: {
        request: { sources: ["core"], asOf: "2025-12-31" },
        pins: [CORE],
        variants: [],
      },
    });
  });

  it("[CHAR-012] records no ruleset change when only added differs", () => {
    const before = file([]);
    const after: CharacterFile = {
      ...before,
      ruleset: {
        ...before.ruleset,
        added: [{ pin: CORE, from: CORE, reason: "as-of" }],
      },
    };
    expect(recordChanges(before, after, AT).history).toEqual([]);
  });

  it("[CHAR-012] records no change of details", () => {
    const before = file([]);
    const after: CharacterFile = {
      ...before,
      details: { notes: "A new note." },
    };
    expect(recordChanges(before, after, AT)).toEqual(after);
  });

  it("[CHAR-012] keeps the earlier history and returns after's other values", () => {
    const old: HistoryRecord = {
      at: "2026-01-01T00:00:00Z",
      field: "level",
      before: 1,
      after: 2,
    };
    const before = file([], [old]);
    const after: CharacterFile = {
      ...file([ANCESTRY], [old]),
      details: { player: "Sam" },
    };
    expect(recordChanges(before, after, AT)).toEqual({
      ...after,
      history: [
        old,
        {
          at: STAMP,
          key: "character/ancestry@1",
          before: null,
          after: ["ancestry.android"],
        },
      ],
    });
  });
});

describe("recordChanges: time", () => {
  const change = (history: readonly HistoryRecord[] = []) =>
    [file([], history), file([ANCESTRY], history)] as const;

  it.each([
    ["2026-12-11T18:04:05.999Z", "2026-12-11T18:04:05Z"],
    ["2026-12-11T18:04:05.000Z", "2026-12-11T18:04:05Z"],
    ["0000-01-01T00:00:00Z", "0000-01-01T00:00:00Z"],
    ["9999-12-31T23:59:59.999Z", "9999-12-31T23:59:59Z"],
  ])("[CHAR-012] stamps %s as %s", (time, stamp) => {
    const [before, after] = change();
    expect(recordChanges(before, after, new Date(time)).history[0]?.at).toBe(
      stamp,
    );
  });

  it.each([
    ["equal to", "2026-12-11T18:04:05Z", STAMP],
    ["one second before", "2026-12-11T18:04:06Z", "2026-12-11T18:04:06Z"],
    ["a year before", "2027-12-11T18:04:05Z", "2027-12-11T18:04:05Z"],
  ])(
    "[CHAR-012] uses the last record's time when the clock is %s it",
    (_, last, stamp) => {
      const old: HistoryRecord = {
        at: last,
        field: "level",
        before: 1,
        after: 2,
      };
      const [before, after] = change([old]);
      expect(recordChanges(before, after, AT).history.map((r) => r.at)).toEqual(
        [last, stamp],
      );
    },
  );

  it.each([
    [
      "an invalid date",
      new Date(Number.NaN),
      "the time of the change is not a valid date",
    ],
    [
      "year 10000",
      new Date("+010000-01-01T00:00:00Z"),
      "the time of the change is outside the years 0000 to 9999",
    ],
    [
      "year -1",
      new Date("-000001-12-31T23:59:59Z"),
      "the time of the change is outside the years 0000 to 9999",
    ],
  ])("[CHAR-012] fails %s", (_, at, message) => {
    const [before, after] = change();
    expect(problemsOf(before, after, at)).toEqual([{ path: "", message }]);
  });

  it("[CHAR-012] fails an invalid date even when nothing changed", () => {
    const before = file([]);
    expect(problemsOf(before, before, new Date(Number.NaN))).toEqual([
      { path: "", message: "the time of the change is not a valid date" },
    ]);
  });
});

describe("recordChanges: rejected inputs", () => {
  it("[CHAR-012] fails files with different ids", () => {
    const before = file([]);
    const after = { ...before, id: "0f1c0a2e-5b6d-4c7e-8f90-a1b2c3d4e5f6" };
    expect(problemsOf(before, after, AT)).toEqual([
      {
        path: "id",
        message: "differs from the id of the file before the change",
      },
    ]);
  });

  it.each([
    ["dropped", [] as HistoryRecord[]],
    [
      "added",
      [
        { at: "2026-01-01T00:00:00Z", field: "level", before: 1, after: 2 },
        { at: "2026-01-02T00:00:00Z", field: "level", before: 2, after: 3 },
      ] as HistoryRecord[],
    ],
    [
      "changed",
      [
        { at: "2026-01-01T00:00:00Z", field: "level", before: 1, after: 3 },
      ] as HistoryRecord[],
    ],
  ])(
    "[CHAR-012] fails an after whose history has a record %s",
    (_, history) => {
      const old: HistoryRecord = {
        at: "2026-01-01T00:00:00Z",
        field: "level",
        before: 1,
        after: 2,
      };
      expect(problemsOf(file([], [old]), file([], history), AT)).toEqual([
        {
          path: "history",
          message: "differs from the history of the file before the change",
        },
      ]);
    },
  );

  it("[CHAR-012] accepts an equal copy of the history", () => {
    const old = (): HistoryRecord => ({
      at: "2026-01-01T00:00:00Z",
      key: "character/a@1",
      before: [{ spell: "spell.x", rank: 1 }],
      after: null,
    });
    expect(
      recordChanges(file([], [old()]), file([], [old()]), AT).history,
    ).toEqual([old()]);
  });

  it("[CHAR-012] lists every problem", () => {
    const old: HistoryRecord = {
      at: "2026-01-01T00:00:00Z",
      field: "level",
      before: 1,
      after: 2,
    };
    const after = { ...file([]), id: "0f1c0a2e-5b6d-4c7e-8f90-a1b2c3d4e5f6" };
    expect(problemsOf(file([], [old]), after, new Date(Number.NaN))).toEqual([
      {
        path: "id",
        message: "differs from the id of the file before the change",
      },
      {
        path: "history",
        message: "differs from the history of the file before the change",
      },
      { path: "", message: "the time of the change is not a valid date" },
    ]);
  });
});

describe("gear and history", () => {
  const GEAR = {
    inventory: [{ id: "box", custom: { name: "Box" }, in: "body" }],
    grantedGear: [],
    credits: [{ amount: -5, note: "Toll" }],
    hands: undefined,
  } as const;

  it("[CHAR-012] recordChanges records no gear change and keeps the new gear", () => {
    const before = file([ANCESTRY]);
    const after: CharacterFile = { ...before, ...GEAR };
    expect(recordChanges(before, after, AT)).toEqual(after);
    const renamed = recordChanges(before, { ...after, name: "Kir" }, AT);
    expect(renamed).toMatchObject(GEAR);
    expect(renamed.history).toEqual([
      { at: STAMP, field: "name", before: "Kira", after: "Kir" },
    ]);
  });

  it("[CHAR-012] trimHistory keeps all the gear", () => {
    const trimmed = trimHistory({
      ...file([ANCESTRY], [{ at: STAMP, field: "level", before: 1, after: 2 }]),
      ...GEAR,
    });
    expect(trimmed.history).toEqual([]);
    expect(trimmed).toMatchObject(GEAR);
  });
});

describe("trimHistory", () => {
  const record = (at: string, after: number): HistoryRecord => ({
    at,
    field: "level",
    before: 0,
    after,
  });

  it("[CHAR-012] removes every record of the oldest save and nothing else", () => {
    const history = [
      record("2026-01-01T00:00:00Z", 1),
      record("2026-01-01T00:00:00Z", 2),
      record("2026-01-01T00:00:01Z", 3),
      record("2026-01-02T00:00:00Z", 4),
    ];
    const before = file([ANCESTRY], history);
    expect(trimHistory(before)).toEqual({
      ...before,
      history: history.slice(2),
    });
    expect(before.history).toHaveLength(4);
  });

  it("[CHAR-012] removes the only save", () => {
    const before = file([], [record("2026-01-01T00:00:00Z", 1)]);
    expect(trimHistory(before)).toEqual({ ...before, history: [] });
  });

  it("[CHAR-012] returns a file with no history unchanged", () => {
    const before = file([ANCESTRY]);
    expect(trimHistory(before)).toBe(before);
  });
});
