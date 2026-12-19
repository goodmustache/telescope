import { toDocument } from "./canonical.ts";
import { readCharacter } from "./read.ts";
import {
  type AddedRelease,
  type CharacterFile,
  CharacterFileError,
  type ReleasePin,
  type RulesetRequest,
} from "./types.ts";

/**
 * A new character with the completed selection and no choices, gear or history (CHAR-011). The file goes through
 * `readCharacter`, so any invalid value fails as reading it would. An empty selection fails on its own: a character
 * needs data, and the caller tells the player.
 */
export function newCharacter(init: {
  id: string;
  name: string;
  level: number;
  request: RulesetRequest;
  selection: { pins: readonly ReleasePin[]; added: readonly AddedRelease[] };
  variants: readonly string[];
}): CharacterFile {
  if (init.selection.pins.length === 0) {
    throw new CharacterFileError([
      { path: "ruleset.pins", message: "the selection has no releases" },
    ]);
  }
  return readCharacter(
    toDocument({
      id: init.id,
      name: init.name,
      level: init.level,
      details: {},
      ruleset: {
        request: init.request,
        pins: init.selection.pins,
        added: init.selection.added,
        variants: init.variants,
      },
      choices: [],
      inventory: [],
      grantedGear: [],
      credits: [],
      hands: undefined,
      history: [],
    }),
  );
}
