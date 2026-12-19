import { describe, expect, it } from "vitest";
import * as character from "./index.ts";

describe("@telescope/character", () => {
  it("[CHAR-008] [CHAR-009] [CHAR-010] [CHAR-011] [CHAR-012] exports the public API", () => {
    expect(Object.keys(character).toSorted()).toEqual([
      "CURRENT_FORMAT",
      "CharacterFileError",
      "choiceKey",
      "newCharacter",
      "readCharacter",
      "recordChanges",
      "toDocument",
      "trimHistory",
      "validateV1",
      "validateV2",
      "validateV3",
    ]);
  });
});
