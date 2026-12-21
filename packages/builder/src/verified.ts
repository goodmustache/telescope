// Marks what unverified changes of items change on the sheet (BUILD-036): the numbers that differ from those of a
// second sheet, worked out without such changes.
import { compareStrings } from "./keys.ts";
import { initiativeNote } from "./pipeline.ts";
import type {
  AreaAttack,
  BulkLine,
  BulkSheet,
  CheckedPart,
  DamagePart,
  Granted,
  HandsSheet,
  InitiativeLine,
  Limits,
  ModifierLine,
  Sheet,
  Stat,
  Strike,
  Wealth,
} from "./types.ts";

type Marked = { readonly unverified: boolean };

/** The line as unverified when there is no `sure` one, or that one is unverified itself, or `differs` from it. */
const mark = <T extends Marked>(
  line: T,
  sure: Marked | undefined,
  differs: boolean,
): T =>
  (differs || sure?.unverified !== false) && !line.unverified
    ? { ...line, unverified: true }
    : line;

/**
 * Each of `now` with the one of `sure` that has the same key, and those of `sure` that `now` lacks. Of several with one
 * key, the first goes with the first.
 */
function paired<T>(
  now: readonly T[],
  sure: readonly T[],
  keyOf: (line: T) => unknown,
): {
  readonly pairs: readonly (readonly [now: T, sure: T | undefined])[];
  readonly lost: readonly T[];
} {
  const left = new Map<string, T[]>();
  for (const line of sure) {
    const key = JSON.stringify(keyOf(line));
    const same = left.get(key);
    if (same === undefined) left.set(key, [line]);
    else same.push(line);
  }
  const pairs = now.map(
    (line) => [line, left.get(JSON.stringify(keyOf(line)))?.shift()] as const,
  );
  return { pairs, lost: [...left.values()].flat() };
}

const differ = <T>(
  a: T,
  b: T,
  ...numbers: readonly ((line: T) => unknown)[]
): boolean => numbers.some((of) => !same(of(a), of(b)));

const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

const applies = ({ status, value }: ModifierLine): boolean =>
  status === "applied" && value !== 0;

const lineKey = (l: ModifierLine): unknown => [
  l.source,
  l.effectId,
  l.bonusType,
];

/** Those of `sure` that count there and that `now` lacks, as lines of 0. */
const goneLines = <T extends ModifierLine>(
  now: readonly T[],
  sure: readonly T[],
): T[] =>
  paired(now, sure, lineKey)
    .lost.filter(applies)
    .map((line) => ({ ...line, value: 0 }));

/** A total that differs is unverified, and what it no longer counts is a line of 0. */
function stat<T extends Stat>(now: T, sure: T | undefined): T {
  if (now.total === sure?.total) return mark(now, sure, false);
  return {
    ...now,
    modifiers: [
      ...now.modifiers,
      ...goneLines(now.modifiers, sure?.modifiers ?? []),
    ],
    unverified: true,
  };
}

const stats = <T extends Stat>(
  now: ReadonlyMap<string, T>,
  sure: ReadonlyMap<string, T>,
): ReadonlyMap<string, T> =>
  new Map([...now].map(([id, s]) => [id, stat(s, sure.get(id))]));

const granted = (
  now: readonly Granted[],
  sure: readonly Granted[],
  keyOf: (g: Granted) => unknown = (g) => [g.id, g.source],
): Granted[] =>
  paired(now, sure, keyOf).pairs.map(([g, s]) =>
    mark(g, s, s?.value !== g.value),
  );

/** One resistance or weakness of each type counts, whatever gives it. */
const highest = (
  now: readonly Granted[],
  sure: readonly Granted[],
): Granted[] => granted(now, sure, (g) => g.id);

/** The note of a line of initiative, as the checks that roll it have it. */
const noteOf = (line: InitiativeLine): string =>
  initiativeNote({ ...line, situational: line.status === "situational" });

/**
 * The modifiers of initiative, which have no total on the sheet: those that count are compared by their sum. A check
 * that rolls it has them as notes, which `notes` changes as the lines are.
 */
function initiative(
  now: readonly InitiativeLine[],
  sure: readonly InitiativeLine[],
): {
  readonly lines: readonly InitiativeLine[];
  readonly notes: (
    now: readonly string[],
    sure: readonly string[],
  ) => readonly string[];
} {
  const sum = (lines: readonly InitiativeLine[]): number =>
    lines.filter(applies).reduce((n, l) => n + l.value, 0);
  const isSame = sum(now) === sum(sure);
  const isSure = isSame && !sure.some((l) => applies(l) && l.unverified);
  const { pairs, lost } = paired(now, sure, lineKey);
  const kept = pairs.map(([line, s]) =>
    isSure && line.status === "applied"
      ? line
      : mark(line, s, line.value !== s?.value),
  );
  const gone = isSame ? [] : lost.filter(applies);
  const asGone = (l: InitiativeLine): InitiativeLine => ({
    ...l,
    value: 0,
    unverified: true,
  });
  return {
    lines: [...kept, ...gone.map(asGone)],
    notes: (notes, sureNotes) => {
      const changed = [...notes];
      now.forEach((line, i) => {
        const marked = kept[i];
        const at = changed.indexOf(noteOf(line));
        if (marked !== undefined && at !== -1) changed[at] = noteOf(marked);
      });
      return [
        ...changed,
        ...gone
          .filter((l) => sureNotes.includes(noteOf(l)))
          .map((l) => noteOf(asGone(l))),
      ];
    },
  };
}

const checked = <T extends CheckedPart>(
  now: readonly T[],
  sure: readonly T[],
  ...more: readonly ((part: T) => unknown)[]
): T[] =>
  paired(now, sure, (p) => p.source).pairs.map(([p, s]) =>
    mark(p, s, s === undefined || differ(p, s, (part) => part.value, ...more)),
  );

const wealth = (now: Wealth, sure: Wealth): Wealth =>
  mark(
    {
      ...now,
      upbUnverified: now.upbUnverified || now.upb !== sure.upb,
      budgetParts: checked(now.budgetParts, sure.budgetParts),
      lines: paired(now.lines, sure.lines, (l) => l.item).pairs.map(([l, s]) =>
        mark(l, s ?? l, l.credits !== (s?.credits ?? 0)),
      ),
    },
    sure,
    differ(
      now,
      sure,
      (w) => w.budget,
      (w) => w.spent,
      (w) => w.left,
    ),
  );

/** What the line's slots take off, with a 0 for what only an unverified change takes away. */
function bulkLine(now: BulkLine, sure: BulkLine | undefined): BulkLine {
  const { pairs, lost } = paired(
    now.ignored,
    sure?.ignored ?? [],
    (i) => i.source,
  );
  const ignored = [
    ...pairs.map(([i, s]) => mark(i, s ?? i, i.value !== (s?.value ?? 0))),
    ...lost
      .filter((i) => i.value !== 0)
      .map((i) => ({ ...i, value: 0, unverified: true })),
  ];
  return mark(
    { ...now, ignored },
    sure ?? now,
    now.bulk !== (sure?.bulk ?? 0) || ignored.some((i) => i.unverified),
  );
}

function bulk(now: BulkSheet, sure: BulkSheet): BulkSheet {
  const { pairs, lost } = paired(now.lines, sure.lines, (l) => l.item);
  const lines = [
    ...pairs.map(([l, s]) => bulkLine(l, s)),
    ...lost
      .map((l) => bulkLine({ ...l, bulk: 0, ignored: [] }, l))
      .filter((l) => l.unverified),
  ];
  return mark(
    {
      ...now,
      lines,
      encumbered: stat(now.encumbered, sure.encumbered),
      maximum: stat(now.maximum, sure.maximum),
    },
    sure,
    now.carried !== sure.carried || lines.some((l) => l.unverified),
  );
}

const hands = (now: HandsSheet, sure: HandsSheet): HandsSheet =>
  mark(
    {
      ...now,
      parts: checked(
        now.parts,
        sure.parts,
        (p) => p.maxBulk,
        (p) => p.holdOnly,
      ),
    },
    sure,
    differ(
      now,
      sure,
      (h) => h.total,
      (h) => h.used,
    ),
  );

const limits = (now: Limits, sure: Limits): Limits => ({
  implants: mark(
    { ...now.implants, max: stat(now.implants.max, sure.implants.max) },
    sure.implants,
    now.implants.used !== sure.implants.used,
  ),
  invested: mark(
    now.invested,
    sure.invested,
    differ(
      now.invested,
      sure.invested,
      (i) => i.used,
      (i) => i.max,
    ),
  ),
});

/** The traits of an attack, whose order says nothing. */
const traitsOf = (attack: { readonly traits: readonly string[] }): string[] =>
  attack.traits.toSorted(compareStrings);

type Damage = Strike["damage"] | NonNullable<AreaAttack["damage"]>;

/** The damage with what differs marked, and whether the attack itself differs: the rest says so on its own. */
function damage<T extends Damage>(
  now: T,
  sure: T | undefined,
): { readonly damage: T; readonly differs: boolean } {
  const { pairs, lost } = paired(now.extra, sure?.extra ?? [], (e) => [
    e.source,
    e.effectId,
  ]);
  const shown = (e: DamagePart): unknown => [
    e.dice,
    e.die,
    e.value,
    e.typeId,
    e.persistent,
  ];
  return {
    damage: {
      ...now,
      bonus: stat(now.bonus, sure?.bonus),
      extra: pairs.map(([e, s]) =>
        mark(e, s, s === undefined || !same(shown(e), shown(s))),
      ),
    },
    differs:
      sure === undefined ||
      lost.length > 0 ||
      differ<Damage>(
        now,
        sure,
        (d) => d.dice,
        (d) => d.die,
        (d) => d.typeId,
        (d) => ("twoHandDie" in d ? d.twoHandDie : undefined),
      ),
  };
}

const strikes = (
  now: readonly Strike[],
  sure: readonly Strike[],
): readonly Strike[] =>
  paired(now, sure, (s) => [s.item, s.itemId, s.modeId, s.kind]).pairs.map(
    ([n, s]) => {
      const dealt = damage(n.damage, s?.damage);
      return mark(
        { ...n, attack: stat(n.attack, s?.attack), damage: dealt.damage },
        s,
        dealt.differs ||
          differ(
            n,
            s ?? n,
            (a) => a.map,
            traitsOf,
            (a) => a.rangeIncrement,
          ),
      );
    },
  );

const areaAttacks = (
  now: readonly AreaAttack[],
  sure: readonly AreaAttack[],
): readonly AreaAttack[] =>
  paired(now, sure, (a) => [
    a.item,
    a.itemId,
    a.with,
    a.source,
    a.effectId,
    a.modeId,
    a.action,
  ]).pairs.map(([n, s]) => {
    const dealt =
      n.damage === undefined ? undefined : damage(n.damage, s?.damage);
    return mark(
      {
        ...n,
        ...(n.dc === undefined ? {} : { dc: stat(n.dc, s?.dc) }),
        ...(dealt === undefined ? {} : { damage: dealt.damage }),
      },
      s,
      dealt?.differs === true ||
        differ(
          n,
          s ?? n,
          (a) => a.damage === undefined,
          (a) => a.actions,
          (a) => a.save,
          (a) => a.shape,
          (a) => a.size,
          (a) => a.range,
          traitsOf,
        ),
    );
  });

/**
 * `now` with each number marked unverified that `sure`, the sheet without unverified changes of items, has another of
 * or lacks. What only `sure` has shows as a line of 0 beside the number it changed.
 */
export function markDifferences(now: Sheet, sure: Sheet): Sheet {
  const rolled = initiative(now.initiative, sure.initiative);
  return {
    ...now,
    stats: new Map(
      [...stats(now.stats, sure.stats)].map(([id, s]) => [
        id,
        { ...s, notes: rolled.notes(s.notes, sure.stats.get(id)?.notes ?? []) },
      ]),
    ),
    initiative: rolled.lines,
    speeds: stats(now.speeds, sure.speeds),
    senses: granted(now.senses, sure.senses),
    languages: granted(now.languages, sure.languages),
    resistances: highest(now.resistances, sure.resistances),
    weaknesses: highest(now.weaknesses, sure.weaknesses),
    immunities: granted(now.immunities, sure.immunities),
    resources: granted(now.resources, sure.resources),
    notes: granted(now.notes, sure.notes),
    spellcasting: granted(now.spellcasting, sure.spellcasting),
    wealth: wealth(now.wealth, sure.wealth),
    bulk: bulk(now.bulk, sure.bulk),
    hands: hands(now.hands, sure.hands),
    limits: limits(now.limits, sure.limits),
    strikes: strikes(now.strikes, sure.strikes),
    areaAttacks: areaAttacks(now.areaAttacks, sure.areaAttacks),
  };
}
