import {
  compareChoices,
  historyDocument,
  picksDocument,
  snapshotDocument,
} from "./canonical.ts";
import {
  type CharacterFile,
  CharacterFileError,
  type CharacterRuleset,
  type Choice,
  choiceKey,
  type HistoryRecord,
  type Problem,
  type RulesetSnapshot,
} from "./types.ts";

/** Picks, snapshots and records compare by their canonical document text. */
function same<T>(a: T, b: T, write: (value: T) => unknown): boolean {
  return JSON.stringify(write(a)) === JSON.stringify(write(b));
}

function snapshot(r: CharacterRuleset): RulesetSnapshot {
  return { request: r.request, pins: r.pins, variants: r.variants };
}

/** `at` as `YYYY-MM-DDTHH:MM:SSZ`, or a problem when it has no such form. */
function stamp(at: Date): string | Problem {
  if (Number.isNaN(at.getTime()))
    return { path: "", message: "the time of the change is not a valid date" };
  const year = at.getUTCFullYear();
  if (year < 0 || year > 9999) {
    return {
      path: "",
      message: "the time of the change is outside the years 0000 to 9999",
    };
  }
  return `${at.toISOString().slice(0, 19)}Z`;
}

/**
 * `after` with one history record appended per changed choice key and changed field, all at one time (CHAR-012):
 * changed or added keys in `after`'s sorted order, then removed keys in `before`'s sorted order, then `level`, `name` and
 * `ruleset`. The time is `at` truncated to whole seconds, or the last record's time when `at` sorts before it, so
 * history never goes backwards and a clock that is behind never blocks a save. `after.history` must equal
 * `before.history`, so a stale copy never drops records.
 */
export function recordChanges(
  before: CharacterFile,
  after: CharacterFile,
  at: Date,
): CharacterFile {
  const problems: Problem[] = [];
  if (before.id !== after.id) {
    problems.push({
      path: "id",
      message: "differs from the id of the file before the change",
    });
  }
  if (!same(before.history, after.history, (h) => h.map(historyDocument))) {
    problems.push({
      path: "history",
      message: "differs from the history of the file before the change",
    });
  }
  const time = stamp(at);
  if (typeof time !== "string") problems.push(time);
  if (problems.length > 0 || typeof time !== "string")
    throw new CharacterFileError(problems);

  const last = before.history.at(-1)?.at;
  const when = last !== undefined && time < last ? last : time;
  const records: HistoryRecord[] = [];
  const old = new Map<string, Choice>(
    before.choices.map((c) => [choiceKey(c), c]),
  );
  const kept = new Set<string>();
  for (const c of after.choices.toSorted(compareChoices)) {
    const key = choiceKey(c);
    kept.add(key);
    const previous = old.get(key);
    if (previous === undefined)
      records.push({ at: when, key, before: null, after: c.picks });
    else if (!same(previous.picks, c.picks, picksDocument)) {
      records.push({ at: when, key, before: previous.picks, after: c.picks });
    }
  }
  for (const c of before.choices.toSorted(compareChoices)) {
    const key = choiceKey(c);
    if (!kept.has(key))
      records.push({ at: when, key, before: c.picks, after: null });
  }
  if (before.level !== after.level) {
    records.push({
      at: when,
      field: "level",
      before: before.level,
      after: after.level,
    });
  }
  if (before.name !== after.name) {
    records.push({
      at: when,
      field: "name",
      before: before.name,
      after: after.name,
    });
  }
  const from = snapshot(before.ruleset);
  const to = snapshot(after.ruleset);
  if (!same(from, to, snapshotDocument))
    records.push({ at: when, field: "ruleset", before: from, after: to });
  return { ...fields(after), history: [...before.history, ...records] };
}

/** The file's own fields, without anything else an object of its type might carry. */
function fields(file: CharacterFile): CharacterFile {
  return {
    id: file.id,
    name: file.name,
    level: file.level,
    details: file.details,
    ruleset: file.ruleset,
    choices: file.choices,
    inventory: file.inventory,
    grantedGear: file.grantedGear,
    credits: file.credits,
    hands: file.hands,
    history: file.history,
  };
}

/**
 * `file` without its oldest save: every record that shares the oldest record's time, so a change is never half
 * shown (CHAR-012). A file with no history is returned as is.
 */
export function trimHistory(file: CharacterFile): CharacterFile {
  const oldest = file.history[0]?.at;
  if (oldest === undefined) return file;
  return {
    ...fields(file),
    history: file.history.filter((r) => r.at !== oldest),
  };
}
