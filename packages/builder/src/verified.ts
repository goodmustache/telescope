// Marks what depends on something unverified (BUILD-049): the numbers that differ from those of a second sheet, which is
// worked out without what is unverified.
import { isSituational } from "./area.ts";
import { compareStrings } from "./keys.ts";
import { initiativeNote } from "./pipeline.ts";
import type {
  AreaAttack,
  BulkLine,
  BulkSheet,
  DamagePart,
  EntrySpell,
  FocusPool,
  Granted,
  HandsSheet,
  InitiativeLine,
  Limits,
  ModifierLine,
  Part,
  Sheet,
  SpellcastingEntry,
  Stat,
  Strike,
  Wealth,
} from "./types.ts";

type Flagged = { readonly unverified?: boolean };

/** What the sheet states as one whole is unverified exactly when it differs, whatever mark it came with. */
const judged = <T extends { readonly unverified: boolean }>(
  entry: T,
  differs: boolean,
): T =>
  entry.unverified === differs ? entry : { ...entry, unverified: differs };

/** A line of a breakdown keeps the mark of its source, and is unverified too when it differs. */
const line = <T extends Flagged>(l: T, differs: boolean): T =>
  differs && l.unverified !== true ? { ...l, unverified: true } : l;

/** Everything a line says, apart from its mark. */
const exact = (value: unknown): string =>
  JSON.stringify(value, (key, v: unknown) =>
    key === "unverified" ? undefined : v,
  );

/**
 * Each of `now` with one of `sure`, and those of `sure` that `now` lacks. An equal line goes first, then one with an
 * equal key, the closest of `keys` first. Of several alike, the verified ones go first.
 */
function paired<T extends Flagged>(
  now: readonly T[],
  sure: readonly T[],
  ...keys: readonly ((line: T) => unknown)[]
): {
  readonly pairs: readonly (readonly [now: T, sure: T | undefined])[];
  readonly lost: readonly T[];
} {
  const found = new Map<T, T>();
  const left = new Set(sure);
  let open = [
    ...now.filter((l) => l.unverified !== true),
    ...now.filter((l) => l.unverified === true),
  ];
  for (const keyOf of [(l: T): unknown => l, ...keys]) {
    if (left.size === 0) break;
    const byKey = new Map<string, T[]>();
    for (const l of left) {
      const key = exact(keyOf(l));
      const alike = byKey.get(key);
      if (alike === undefined) byKey.set(key, [l]);
      else alike.push(l);
    }
    open = open.filter((l) => {
      const match = byKey.get(exact(keyOf(l)))?.shift();
      if (match === undefined) return true;
      found.set(l, match);
      left.delete(match);
      return false;
    });
  }
  return { pairs: now.map((l) => [l, found.get(l)] as const), lost: [...left] };
}

const differ = <T>(
  a: T,
  b: T,
  ...numbers: readonly ((line: T) => unknown)[]
): boolean => numbers.some((of) => !same(of(a), of(b)));

const same = (a: unknown, b: unknown): boolean =>
  a === b || JSON.stringify(a) === JSON.stringify(b);

const applies = ({
  status,
  value,
}: Pick<ModifierLine, "status" | "value">): boolean =>
  status === "applied" && value !== 0;

/** Whether the line has a value and only something in play decides if it counts. */
const maybe = ({ status, value }: Pick<ModifierLine, "status" | "value">) =>
  status === "situational" && value !== 0;

type AnyPart = Flagged & {
  readonly value: number;
  readonly label?: string;
  readonly source?: string;
};

/** What gives a part, or its label when no entity does. */
const giver = (part: AnyPart): unknown => part.source ?? part.label;

/** The parts of `now` marked by what `sure` has of them, and an unverified part of 0 for each that counts only there. */
function parts<T extends AnyPart>(
  now: readonly T[],
  sure: readonly T[],
  ...more: readonly ((part: T) => unknown)[]
): readonly T[] {
  const { pairs, lost } = paired<T>(now, sure, giver);
  return [
    ...pairs.map(([p, s]) =>
      line(p, s === undefined || differ(p, s, (part) => part.value, ...more)),
    ),
    ...lost
      .filter((p) => p.value !== 0)
      .map((p) => ({ ...p, value: 0, unverified: true as const })),
  ];
}

type AnyLine = Omit<ModifierLine, "unverified"> & Flagged;

/** Each of `now` marked by what `sure` has of it, and those of `sure` that count there and that `now` lacks. */
function modifiers<T extends AnyLine>(
  now: readonly T[],
  sure: readonly T[],
): { readonly kept: readonly T[]; readonly gone: readonly T[] } {
  const { pairs, lost } = paired<T>(
    now,
    sure,
    (l) => [l.source, l.effectId, l.bonusType, l.value],
    (l) => [l.source, l.effectId, l.bonusType],
  );
  return {
    kept: pairs.map(([l, s]) =>
      line(
        l,
        s === undefined ||
          l.value !== s.value ||
          maybe(l) !== maybe(s) ||
          (applies(l) && s.status !== "applied"),
      ),
    ),
    gone: lost.filter(applies),
  };
}

/** A total that `differs` is unverified; what counts only in `sure` is an unverified line of 0. */
function stat<T extends Stat>(
  now: T,
  sure: T | undefined,
  differs = now.total !== sure?.total,
): T {
  const { kept, gone } = modifiers(now.modifiers, sure?.modifiers ?? []);
  return {
    ...now,
    base: parts<Part>(now.base, sure?.base ?? []),
    modifiers: [
      ...kept,
      ...gone.map((l) => ({ ...l, value: 0, unverified: true as const })),
    ],
    unverified: sure === undefined || differs,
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
    judged(g, s === undefined || s.value !== g.value),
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
 * The modifiers of initiative, which have no total on the sheet. A check that rolls it has them as notes, which
 * `notes` changes as the lines are.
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
  const { kept, gone } = modifiers(now, sure);
  const asGone = (l: InitiativeLine): InitiativeLine => ({
    ...l,
    value: 0,
    unverified: true,
  });
  return {
    lines: [...kept, ...gone.map(asGone)],
    notes: (notes, sureNotes) => {
      const changed = [...notes];
      now.forEach((l, i) => {
        const marked = kept[i];
        const at = changed.indexOf(noteOf(l));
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

function wealth(now: Wealth, sure: Wealth): Wealth {
  const { pairs, lost } = paired(now.lines, sure.lines, (l) => l.item);
  return judged(
    {
      ...now,
      upbUnverified: now.upb !== sure.upb,
      budgetParts: parts(now.budgetParts, sure.budgetParts),
      lines: [
        ...pairs.map(([l, s]) => line(l, l.credits !== (s?.credits ?? 0))),
        ...lost.map((l) => ({ ...l, credits: 0, unverified: true })),
      ],
    },
    differ(
      now,
      sure,
      (w) => w.budget,
      (w) => w.spent,
      (w) => w.left,
    ),
  );
}

/** What the line's slots take off, with a 0 for what counts only in `sure`. */
function bulkLine(now: BulkLine, sure: BulkLine | undefined): BulkLine {
  const { pairs, lost } = paired(
    now.ignored,
    sure?.ignored ?? [],
    (i) => i.source,
  );
  const off = (l: BulkLine | undefined): number =>
    (l?.ignored ?? []).reduce((sum, i) => sum + i.value, 0);
  return line(
    {
      ...now,
      ignored: [
        ...pairs.map(([i, s]) => line(i, i.value !== (s?.value ?? 0))),
        ...lost
          .filter((i) => i.value !== 0)
          .map((i) => ({ ...i, value: 0, unverified: true })),
      ],
    },
    now.bulk !== (sure?.bulk ?? 0) || off(now) !== off(sure),
  );
}

function bulk(now: BulkSheet, sure: BulkSheet): BulkSheet {
  const { pairs, lost } = paired(now.lines, sure.lines, (l) => l.item);
  return judged(
    {
      ...now,
      lines: [
        ...pairs.map(([l, s]) => bulkLine(l, s)),
        ...lost
          .map((l) =>
            bulkLine({ ...l, bulk: 0, ignored: [], unverified: false }, l),
          )
          .filter((l) => l.unverified),
      ],
      encumbered: stat(now.encumbered, sure.encumbered),
      maximum: stat(now.maximum, sure.maximum),
    },
    now.carried !== sure.carried,
  );
}

const hands = (now: HandsSheet, sure: HandsSheet): HandsSheet =>
  judged(
    {
      ...now,
      parts: parts(
        now.parts,
        sure.parts,
        (p) => p.maxBulk,
        (p) => p.holdOnly,
      ),
    },
    differ(
      now,
      sure,
      (h) => h.total,
      (h) => h.used,
    ),
  );

const limits = (now: Limits, sure: Limits): Limits => ({
  implants: judged(
    { ...now.implants, max: stat(now.implants.max, sure.implants.max) },
    now.implants.used !== sure.implants.used,
  ),
  invested: judged(
    now.invested,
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
    e.situational,
  ];
  const deals = (e: DamagePart): boolean =>
    e.dice !== 0 || (e.value ?? 0) !== 0;
  return {
    damage: {
      ...now,
      bonus: stat(now.bonus, sure?.bonus),
      extra: [
        ...pairs.map(([e, s]) =>
          line(e, s === undefined || !same(shown(e), shown(s))),
        ),
        ...lost
          .filter(deals)
          .map((e) => ({ ...e, dice: 0, value: 0, unverified: true })),
      ],
    },
    differs:
      sure === undefined ||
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
      return judged(
        { ...n, attack: stat(n.attack, s?.attack), damage: dealt.damage },
        s === undefined ||
          dealt.differs ||
          differ(
            n,
            s,
            (a) => a.map,
            traitsOf,
            (a) => a.rangeIncrement,
            (a) => a.printedAmmunition,
            (a) => a.situational,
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
    return judged(
      {
        ...n,
        ...(n.dc === undefined ? {} : { dc: stat(n.dc, s?.dc) }),
        ...(dealt === undefined ? {} : { damage: dealt.damage }),
      },
      s === undefined ||
        dealt?.differs === true ||
        differ(
          n,
          s,
          (a) => a.damage === undefined,
          (a) => a.actions,
          (a) => a.save,
          (a) => a.shape,
          (a) => a.size,
          (a) => a.range,
          (a) => a.printedAmmunition,
          traitsOf,
          isSituational,
        ),
    );
  });

type Slot = SpellcastingEntry["slots"][number];

/** A rank that only `sure` has slots of has 0 of them. */
function slots(now: readonly Slot[], sure: readonly Slot[]): Slot[] {
  const { pairs, lost } = paired(now, sure, (s) => s.rank);
  return [
    ...pairs.map(([n, s]) => judged(n, s?.count !== n.count)),
    ...lost.map((s) => ({ rank: s.rank, count: 0, unverified: true })),
  ].toSorted((a, b) => a.rank - b.rank);
}

/** What a spell states, in which the order of the sources says nothing. What gives it doesn't count. */
const spellSays = (s: EntrySpell): unknown => [
  s.cantrip,
  s.castable,
  s.signature,
  s.onSpellList,
  s.cached,
  s.removedTraits.toSorted(compareStrings),
  s.notes.map(exact).toSorted(compareStrings),
];

const entrySpells = (
  now: readonly EntrySpell[],
  sure: readonly EntrySpell[],
): EntrySpell[] =>
  paired(now, sure, (s) => [
    s.spell ?? s.sources.map((from) => from.source),
    s.rank,
  ]).pairs.map(([n, s]) =>
    judged(n, s === undefined || differ(n, s, spellSays)),
  );

const spellcasting = (
  now: readonly SpellcastingEntry[],
  sure: readonly SpellcastingEntry[],
): SpellcastingEntry[] =>
  paired(now, sure, (e) => e.id).pairs.map(([n, s]) =>
    judged(
      {
        ...n,
        slots: slots(n.slots, s?.slots ?? []),
        spells: entrySpells(n.spells, s?.spells ?? []),
      },
      s === undefined ||
        differ(
          n,
          s,
          (e) => e.kind,
          (e) => e.tradition,
          (e) => e.attribute,
          (e) => e.attack,
          (e) => e.dc,
          (e) => e.recharge,
        ),
    ),
  );

const focusPool = (now: FocusPool, sure: FocusPool | undefined): FocusPool =>
  judged(now, now.max !== sure?.max);

/**
 * `now` with each number marked unverified that `sure`, the sheet without what is unverified, has another of or lacks. A line
 * keeps the mark of its source too. What counts only in `sure` shows as an unverified line of 0.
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
    speeds: new Map(
      [...now.speeds].map(([id, s]) => {
        const known = sure.speeds.get(id);
        return [
          id,
          stat(
            s,
            known,
            s.total !== known?.total ||
              s.situationalOnly !== known.situationalOnly,
          ),
        ];
      }),
    ),
    senses: granted(now.senses, sure.senses),
    languages: granted(now.languages, sure.languages),
    resistances: highest(now.resistances, sure.resistances),
    weaknesses: highest(now.weaknesses, sure.weaknesses),
    immunities: granted(now.immunities, sure.immunities),
    resources: granted(now.resources, sure.resources),
    notes: granted(now.notes, sure.notes),

    wealth: wealth(now.wealth, sure.wealth),
    bulk: bulk(now.bulk, sure.bulk),
    hands: hands(now.hands, sure.hands),
    limits: limits(now.limits, sure.limits),
    strikes: strikes(now.strikes, sure.strikes),
    areaAttacks: areaAttacks(now.areaAttacks, sure.areaAttacks),
    spellcasting: spellcasting(now.spellcasting, sure.spellcasting),
    ...(now.focusPool === undefined
      ? {}
      : { focusPool: focusPool(now.focusPool, sure.focusPool) }),
  };
}
