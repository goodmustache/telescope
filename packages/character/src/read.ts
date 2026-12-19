import { quote } from "./text.ts";
import {
  type CharacterFile,
  CharacterFileError,
  type JsonObject,
  type JsonValue,
  type Problem,
} from "./types.ts";
import { validateV1, validateV2, validateV3 } from "./validate.ts";

/** One superseded format: its own validator, and the step that takes a valid document of it to the next format. */
export interface FormatStep {
  readonly validate: (doc: unknown) => { problems: Problem[] };
  /** Pure: returns a new document and never changes its input. Rewrites `history` records as well as `choices`. */
  readonly migrate: (doc: JsonObject) => JsonObject;
}

/** Every format a build reads: `steps[f - 1]` is format `f`, and `current` validates format `steps.length + 1`. */
export interface FormatChain {
  readonly steps: readonly FormatStep[];
  readonly current: (doc: unknown) => {
    file?: CharacterFile;
    problems: Problem[];
  };
}

/** The reasons format 1 has and format 2 doesn't. */
const RETIRED_REASONS: readonly JsonValue[] = [
  "supersedes",
  "override-target",
  "reference",
];

/**
 * Format 1 to 2 (CHAR-009): keeps `request` and `pins`, drops the `added` entries whose reason is retired, and drops
 * the entity ids of the rest. History records hold no `added`, so they stay as they are.
 *
 * Modelling choice: format 2 explains an added release only by a source relation, and these reasons name none, so
 * their pins stay pinned but unexplained; resolution reports any collision they cause (RULING-026)
 */
function migrateV1(doc: JsonObject): JsonObject {
  const ruleset = doc["ruleset"] as JsonObject;
  const added = (ruleset["added"] as readonly JsonObject[])
    .filter((a) => !RETIRED_REASONS.includes(a["reason"] ?? null))
    .map((a) => ({
      pin: a["pin"] ?? null,
      from: a["from"] ?? null,
      reason: a["reason"] ?? null,
    }));
  return { ...doc, format: 2, ruleset: { ...ruleset, added } };
}

/** Format 2 to 3 (CHAR-009): format 3 only adds keys and a pick kind, so every other key stays as it is. */
function migrateV2(doc: JsonObject): JsonObject {
  return { ...doc, format: 3 };
}

/** The steps from each superseded format; `CURRENT_FORMAT` is `MIGRATIONS.length + 1`. */
export const MIGRATIONS: readonly FormatStep[] = [
  { validate: validateV1, migrate: migrateV1 },
  { validate: validateV2, migrate: migrateV2 },
];

const CHAIN: FormatChain = { steps: MIGRATIONS, current: validateV3 };

function fail(path: string, message: string): never {
  throw new CharacterFileError([{ path, message }]);
}

/**
 * Reads a character document of any format the chain knows (CHAR-009): checks the marker and the format, validates
 * and migrates the document one format at a time, and validates the result. Throws `CharacterFileError` with every
 * problem the failing validator found.
 */
export function readCharacter(
  doc: unknown,
  chain: FormatChain = CHAIN,
): CharacterFile {
  if (typeof doc !== "object" || doc === null || Array.isArray(doc)) {
    fail("", `must be an object (got ${quote(doc)})`);
  }
  if (!Object.hasOwn(doc, "telescope")) fail("telescope", "is required");
  const telescope = (doc as JsonObject)["telescope"];
  if (telescope !== "character")
    fail("telescope", `must be "character" (got ${quote(telescope)})`);
  if (!Object.hasOwn(doc, "format")) fail("format", "is required");
  const format = (doc as JsonObject)["format"];
  const newest = chain.steps.length + 1;
  if (typeof format !== "number" || !Number.isInteger(format) || format < 1) {
    fail(
      "format",
      `must be an integer from 1 to ${newest} (got ${quote(format)})`,
    );
  }
  if (format > newest) {
    fail(
      "format",
      `made by a newer Telescope (format ${format}); this build reads up to ${newest}`,
    );
  }
  let current = doc as JsonObject;
  for (const step of chain.steps.slice(format - 1)) {
    const { problems } = step.validate(current);
    if (problems.length > 0) throw new CharacterFileError(problems);
    current = step.migrate(current);
  }
  const { file, problems } = chain.current(current);
  if (file === undefined || problems.length > 0)
    throw new CharacterFileError(problems);
  return file;
}
