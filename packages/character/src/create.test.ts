import { describe, expect, it } from "vitest";
import { toDocument } from "./canonical.ts";
import { newCharacter } from "./create.ts";
import { CharacterFileError, type Problem } from "./types.ts";

const CORE = { sourceId: "core", releaseDate: "2025-07-30" };
const ERRATA = { sourceId: "core-errata", releaseDate: "2025-10-01" };

const INIT: Parameters<typeof newCharacter>[0] = {
  id: "3f1c0a2e-5b6d-4c7e-8f90-a1b2c3d4e5f6",
  name: "Kira",
  level: 1,
  request: { sources: ["core-errata"], asOf: "2025-12-31" },
  selection: {
    pins: [ERRATA, CORE],
    added: [{ pin: CORE, from: ERRATA, reason: "errata" }],
  },
  variants: ["variant.free-archetype"],
};

function problemsOf(
  init: Parameters<typeof newCharacter>[0],
): readonly Problem[] {
  try {
    newCharacter(init);
  } catch (error) {
    expect(error).toBeInstanceOf(CharacterFileError);
    return (error as CharacterFileError).problems;
  }
  throw new Error("newCharacter returned");
}

describe("newCharacter", () => {
  it("[CHAR-011] returns a file with the selection and no choices or history", () => {
    expect(newCharacter(INIT)).toEqual({
      id: INIT.id,
      name: "Kira",
      level: 1,
      details: {},
      ruleset: {
        request: { sources: ["core-errata"], asOf: "2025-12-31" },
        pins: [ERRATA, CORE],
        added: [{ pin: CORE, from: ERRATA, reason: "errata" }],
        variants: ["variant.free-archetype"],
      },
      choices: [],
      inventory: [],
      grantedGear: [],
      credits: [],
      hands: undefined,
      history: [],
    });
  });

  it("[CHAR-011] fails an empty selection", () => {
    expect(problemsOf({ ...INIT, selection: { pins: [], added: [] } })).toEqual(
      [{ path: "ruleset.pins", message: "the selection has no releases" }],
    );
  });

  it("[CHAR-011] fails an invalid name as readCharacter would", () => {
    const problems = problemsOf({ ...INIT, name: " Kira" });
    expect(problems).toEqual([
      { path: "name", message: "must not start or end with whitespace" },
    ]);
  });
});

describe("newCharacter format", () => {
  it("[CHAR-001] new files are format 3", () => {
    expect(toDocument(newCharacter(INIT))["format"]).toBe(3);
  });

  it("[CHAR-011] keeps a request's excludeSources", () => {
    const request = { sources: ["core"], excludeSources: ["core-errata-2"] };
    expect(newCharacter({ ...INIT, request }).ruleset.request).toEqual(request);
  });
});
