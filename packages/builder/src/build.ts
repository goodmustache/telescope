// Build assembly (BUILD-001, BUILD-002): roots, phase A, phase B with the prerequisite fixed point, the open choices and
// the problems. `assemble.ts` makes the items and the sheet.
import { Activation } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import {
  doubtedItems,
  picksUncommon,
  settleGear,
  sheetOf,
} from "./assemble.ts";
import { verifiedAccess } from "./access.ts";
import { whileProblems } from "./activate.ts";
import { type BoostSource, settleAttributes } from "./attributes.ts";
import { attributeName } from "./expr.ts";
import {
  choiceOf,
  type GraphInput,
  type GraphRun,
  isRepeatable,
  runGraph,
} from "./graph.ts";
import type { PlacementInfo } from "./graph-placements.ts";
import { movedCopies, unverifiedAfter, verifiedRun } from "./graph-second.ts";
import { choiceKey, compareStrings } from "./keys.ts";
import { checkPicks } from "./legality.ts";
import { ownedEntries, skippedOriginals } from "./owned.ts";
import { inFeatPool } from "./pools.ts";
import {
  type DropReason,
  fixedPoint,
  keepPlacement,
  nonMonotonePlacement,
  type Placement,
  verdictWithoutState,
} from "./prerequisites.ts";
import {
  expressionProblems,
  gapProblems,
  markProblems,
  missingIds,
  selectionProblems,
  sortProblems,
} from "./problems.ts";
import {
  CHARACTER,
  characterSlotProblems,
  characterSlots,
  dataProblem,
  entityDataProblems,
  possibleChoices,
  show,
  toChoices,
} from "./slots.ts";
import type { Owner, State } from "./state.ts";
import type {
  Attribute,
  Build,
  BuildProblem,
  CharacterFile,
  OpenChoice,
  Pick,
  Ruleset,
} from "./types.ts";
import { activeVariants } from "./variants.ts";
import { markDifferences } from "./verified.ts";
import { worship } from "./worship.ts";

/** The fixed point's result over every round: the drops, and the last round's unverified and failed placements. */
interface FixedPointResult {
  readonly dropped: ReadonlyMap<Placement, DropReason>;
  readonly unverified: ReadonlySet<Placement>;
  readonly failedOnce: ReadonlySet<Placement>;
}

const ZERO: Readonly<Record<Attribute, number>> = {
  strength: 0,
  dexterity: 0,
  constitution: 0,
  intelligence: 0,
  wisdom: 0,
  charisma: 0,
};

/** The root slots, judged before phase A in this order: each may read the ones before it. */
const ROOTS = [
  "ancestry",
  "heritage",
  "background",
  "class",
  "deity",
  "patron-deity",
] as const;

/** Turns a character file and a resolved ruleset into open choices, problems and a computed sheet. */
export const build = (file: CharacterFile, ruleset: Ruleset): Build => {
  const entities = new Map<string, Entity>(
    [...ruleset.entities].map(([id, r]) => [id, r.entity] as const),
  );
  const problems: BuildProblem[] = [];
  if (file.level !== 1) {
    problems.push({
      kind: "unsupported-level",
      severity: "error",
      message: `The builder builds 1st level only; the character is level ${show(file.level)}, so the sheet is computed at 1st level.`,
    });
  }
  problems.push(
    ...selectionProblems(ruleset.selection),
    ...gapProblems(ruleset.gaps),
  );
  const gaps = missingIds(ruleset.gaps);

  const progressions = [...entities.values()]
    .filter((e) => e.body.case === "progression")
    .toSorted((a, b) => compareStrings(a.id, b.id));
  const progression = progressions.length === 1 ? progressions[0] : undefined;
  if (progressions.length !== 1) {
    problems.push(
      dataProblem(
        progressions[0]?.id ?? "progression",
        `The ruleset has ${progressions.length} progression entities (${show(progressions.map((p) => p.id))}); it needs exactly one.`,
      ),
    );
  }

  const stored = new Map<string, readonly Pick[]>();
  for (const c of file.choices) stored.set(choiceKey(c), c.picks);

  // Roots, then phase A from the picked entities.
  const roots = judgeRoots(entities, stored);
  problems.push(...roots.problems);
  const rootEntity = (name: string): Entity | undefined => {
    const p = roots.picks.get(`${CHARACTER}/${name}@1`)?.[0];
    return typeof p === "string" ? entities.get(p) : undefined;
  };
  const patron = worship(roots.state).patron;
  const sources: BoostSource[] = [];
  for (const role of ["ancestry", "heritage", "background", "class"] as const) {
    const e = rootEntity(role);
    if (e !== undefined) sources.push({ role, entity: e });
  }
  if (patron !== undefined)
    sources.push({ role: "patron-deity", entity: patron });
  const phaseAPicks = new Map<string, readonly Pick[]>();
  for (const [key, picks] of stored) {
    if (!key.includes(">") && key.endsWith("@1"))
      phaseAPicks.set(key.slice(0, -2), picks);
  }
  const prog =
    progression?.body.case === "progression"
      ? progression.body.value
      : undefined;
  const settled = settleAttributes({
    sources,
    level1FreeBoosts: prog?.level1FreeBoosts ?? 0,
    alternateAncestryFreeBoosts: prog?.alternateAncestryFreeBoosts ?? 0,
    picks: phaseAPicks,
  });
  problems.push(...settled.problems);
  const attributes = Object.fromEntries(
    Object.entries(settled.values).map(([a, v]) => [a, v.modifier]),
  ) as Record<Attribute, number>;
  const klass = rootEntity("class");
  const keyAttribute = keyAttributeOf(klass, settled.values);

  const variants = activeVariants(file.ruleset.variants, entities);
  problems.push(...variants.problems);

  const input: GraphInput = {
    entities,
    attributes,
    ...(keyAttribute === undefined ? {} : { keyAttribute }),
    stored,
    rootPicks: roots.picks,
    ...(progression === undefined ? {} : { progression }),
    variants: variants.variants,
    phaseA: new Set(sources.map((s) => s.entity.id)),
    gaps,
    owned: ownedEntries(file, entities),
    skipped: skippedOriginals(file, entities),
    ...(file.hands === undefined ? {} : { fileHands: file.hands }),
  };

  // Phase B inside the prerequisite fixed point (BUILD-019).
  const runs = new Map<string, GraphRun>();
  const byState = new WeakMap<State, GraphRun>();
  const known = new Map<
    Placement,
    {
      featId?: string;
      key?: string;
      reason: string;
      waived: boolean;
    }
  >();
  /** The placements whose prerequisite was judged false. */
  const failed = new Set<Placement>();
  /**
   * Phase B without `dropped`; one that judges a placement gets its feat and what the run being judged drops. The final
   * run leaves out what a failed feat gives as those do, so it names its own drops.
   */
  const run = (
    dropped: ReadonlySet<Placement>,
    withoutFeat?: string,
    droppedThere: ReadonlySet<Placement> = new Set(),
  ): GraphRun => {
    // Only once a prerequisite has failed does a rerun depend on `droppedThere`.
    const feats = new Set(
      [...droppedThere].flatMap((p) =>
        failed.has(p) ? (known.get(p)?.featId ?? []) : [],
      ),
    );
    const id = JSON.stringify([
      withoutFeat ?? "",
      [...dropped].toSorted(compareStrings),
      feats.size === 0 ? [] : [...droppedThere].toSorted(compareStrings),
    ]);
    let r = runs.get(id);
    if (r === undefined) {
      r = runGraph(
        {
          ...input,
          ...(withoutFeat === undefined ? {} : { withoutFeat }),
          ...(feats.size === 0
            ? {}
            : { failed: { feats, reached: run(droppedThere).placements } }),
        },
        dropped,
      );
      runs.set(id, r);
      byState.set(r.state, r);
      for (const [p, info] of r.placements) {
        if (!known.has(p)) {
          known.set(p, {
            ...(info.featId === undefined ? {} : { featId: info.featId }),
            ...(info.key === undefined ? {} : { key: info.key }),
            reason: info.check.reason,
            waived: info.check.ignorePrerequisites,
          });
        }
      }
    }
    return r;
  };
  // A drop can unmask placements the earlier runs never reached: a pick or a later fixed grant that was a duplicate of
  // the dropped feat (a dropped grant holds nothing), a grant whose `when` the dropped feat made false. The fixed point
  // then runs again over every placement reached so far, with the drops so far kept out for good. This ends: placements
  // are finite, every round adds or drops at least one, and a drop is for good.
  const dropped = new Map<Placement, DropReason>();
  const reached = new Set<Placement>(run(new Set()).placements.keys());
  // A repeat whose prerequisite is false gives nothing and gets no problem, but where the feat it repeats is left out it
  // would stand: a run that judges another feat goes without it, unless it stands in the run being judged.
  // Known limit: only a repeat inside a grant cycle gets here, since the graph records no other. Another repeat can
  // stand in a run that judges a second feat, and meet that feat's prerequisite though its own is false. It takes a
  // feat that leads, by a waived grant, to the feat that meets its prerequisite, and a later source of that one that
  // isn't waived. A second lineage feat with a false prerequisite, from another choice or a grant, can do the same when
  // it is refused beside the feat being judged.
  const hollow = new Set<Placement>();
  let fp: FixedPointResult;
  let final: GraphRun;
  for (;;) {
    const hollowBefore = hollow.size;
    const placements = [...reached].filter((p) => !dropped.has(p));
    const allBut = (kept: ReadonlySet<Placement>): Set<Placement> =>
      new Set([...dropped.keys(), ...placements.filter((p) => !kept.has(p))]);
    // By the set itself: each pass judges every placement against one set, and naming a run takes as long as a walk.
    const judgedRuns = new WeakMap<ReadonlySet<Placement>, GraphRun>();
    const judgedRun = (judged: ReadonlySet<Placement>): GraphRun => {
      const r = judgedRuns.get(judged) ?? run(allBut(judged));
      judgedRuns.set(judged, r);
      return r;
    };
    const standing = new WeakMap<GraphRun, ReadonlySet<string | undefined>>();
    /** Whether the feat of `p` applies in `r`; a repeat of it does not. */
    const stands = (p: Placement, r: GraphRun): boolean => {
      const all =
        standing.get(r) ?? new Set(r.instances.map((i) => i.placement));
      standing.set(r, all);
      return all.has(p);
    };
    /** What a run that judges a feat of `r` goes without. */
    const hollowIn = (r: GraphRun): Placement[] =>
      [...hollow].filter((q) => !stands(q, r));
    // What only the run being judged reaches is judged by the check recorded there. What neither reaches has lost its
    // grantor or slot: it is not judged, so a drop never cascades.
    const infoOf = (
      p: Placement,
      state: State,
      judged: ReadonlySet<Placement>,
    ): PlacementInfo | undefined =>
      byState.get(state)?.placements.get(p) ??
      judgedRun(judged).placements.get(p);
    /** Whether `p` repeats, in the run being judged, a feat that stands there. */
    const repeats = (p: Placement, judged: ReadonlySet<Placement>): boolean => {
      const r = judgedRun(judged);
      return r.placements.get(p)?.featId !== undefined && !stands(p, r);
    };
    // A waived grant that gives nothing in the run `r` being judged stays in: with it the feat applies whatever the
    // others say. Known limit: when what makes the grant stands only because of the feat, the feat can still meet its
    // own prerequisite. It takes two feats that each have a source of their own: the first gives what its own
    // prerequisite asks for, and the second grants the first by a waived grant and has a prerequisite that only the
    // first meets.
    const idle = (
      kept: Iterable<Placement>,
      featId: string,
      r: GraphRun,
    ): Placement[] =>
      [...kept].filter((q) => {
        const info = known.get(q);
        return info?.waived === true && info.featId === featId && !stands(q, r);
      });
    const without = (p: Placement): Placement[] => {
      const info = known.get(p);
      return placements.filter((q) => {
        const other = known.get(q);
        if (info?.featId !== undefined) return other?.featId === info.featId;
        return other?.reason === "when" && other.key === info?.key;
      });
    };
    const verdictOf = (p: Placement, info: PlacementInfo, state: State) => {
      const verdict = keepPlacement(info.check, state, inFeatPool);
      // The pool is judged first, and hides a prerequisite that is false too.
      const own =
        verdict === "pool"
          ? keepPlacement(info.check, state, () => true)
          : verdict;
      if (own === "prerequisite") failed.add(p);
      return verdict;
    };
    /** What a pass didn't judge. */
    const missed = new Set<Placement>();
    const round = fixedPoint(
      placements,
      (kept, p, judged) => {
        const featId = known.get(p)?.featId;
        const r = judgedRun(judged);
        const stay = featId === undefined ? [] : idle(judged, featId, r);
        const repeated = hollowIn(r);
        return run(
          new Set([...allBut(new Set([...kept, ...stay])), ...repeated]),
          featId,
          new Set([...allBut(judged), ...repeated]),
        ).state;
      },
      without,
      (p, state, judged) => {
        const info = infoOf(p, state, judged);
        const repeat = repeats(p, judged);
        if (info !== undefined && !repeat) return verdictOf(p, info, state);
        missed.add(p);
        if (
          info !== undefined &&
          keepPlacement(info.check, state, () => true) === "prerequisite"
        ) {
          failed.add(p);
          hollow.add(p);
        }
        return true;
      },
      (p, state, judged) => {
        const info = infoOf(p, state, judged);
        return info === undefined || repeats(p, judged)
          ? true
          : nonMonotonePlacement(info.check, state);
      },
      (p, judged) => {
        const info = judgedRun(judged).placements.get(p);
        return info === undefined ? undefined : verdictWithoutState(info.check);
      },
    );
    for (const [p, reason] of round.dropped) dropped.set(p, reason);
    const out = new Set(dropped.keys());
    final = run(out, undefined, out);
    const unverified = new Set(round.unverified);
    const failedOnce = new Set(round.failedOnce);
    fp = { dropped, unverified, failedOnce };
    const unseen = [...final.placements.keys()].filter((p) => !reached.has(p));
    for (const p of unseen) reached.add(p);
    if (unseen.length > 0) continue;
    // The final run leaves out more than the runs being judged, so a pick refused there can stand here with what it
    // gives. What no pass judged, or only by a run without its feat, is judged here.
    let settled = hollow.size === hollowBefore;
    const { placements: judgedLast } = run(out);
    for (const p of [...final.placements.keys()].toSorted(compareStrings)) {
      const info = final.placements.get(p);
      if (info === undefined || dropped.has(p)) continue;
      if (judgedLast.has(p) && !missed.has(p)) continue;
      const { featId } = info;
      if (featId !== undefined && !stands(p, final)) continue;
      const stay = new Set(
        featId === undefined ? [] : idle(placements, featId, final),
      );
      const repeated = hollowIn(final);
      const { state } = run(
        new Set([
          ...out,
          ...repeated,
          ...without(p).filter((q) => !stay.has(q)),
        ]),
        featId,
        new Set([...out, ...repeated]),
      );
      const verdict = verdictOf(p, info, state);
      if (verdict !== true && verdict !== "situational") {
        dropped.set(p, verdict);
        settled = false;
        continue;
      }
      const late = nonMonotonePlacement(info.check, state);
      if (late === false) failedOnce.add(p);
      else if (verdict === "situational" || late === "situational")
        unverified.add(p);
    }
    if (settled) break;
  }
  const state = final.state;
  const closed = closedChoices(final);
  problems.push(
    ...[...final.problems, ...placementProblems(final, fp)].filter(
      (p) => p.key === undefined || !closed.has(p.key),
    ),
  );

  // Data problems of the granted entities, once per entity.
  const applied = final.instances.filter((i) => i.skipped !== true);
  const grantedIds = [...new Set(applied.map((i) => i.entity.id))];
  for (const id of grantedIds) {
    problems.push(...entityDataProblems(id, state));
    const entity = entities.get(id);
    if (entity !== undefined) problems.push(...whileProblems(entity));
  }
  problems.push(...characterSlotProblems(state));
  // The effects that apply once the loadout is known are judged with it, by `applyLoadout` and `activate`.
  problems.push(
    ...expressionProblems(
      state,
      applied.map(({ entity, owner }) => ({
        entity: {
          id: entity.id,
          effects: entity.effects.filter(
            (e) => e.activation === Activation.UNSPECIFIED,
          ),
        },
        owner,
      })),
      // Those of dropped feats and option picks too: another part of the prerequisite or condition can be false.
      [...final.placements.values()].map(({ featId, check }) => ({
        featId: featId ?? check.owner.entityId,
        reason: check.reason,
        ...(check.predicate === undefined
          ? {}
          : { predicate: check.predicate }),
        owner: check.owner,
      })),
    ),
  );

  // The sheet, and a second one without what is unverified, which says what of the first depends on that (BUILD-049).
  const access = verifiedAccess(
    final,
    final.instances.map(
      ({ placement }) =>
        placement !== undefined && fp.unverified.has(placement),
    ),
  );
  const second = verifiedRun(
    input,
    final,
    {
      dropped: new Set([...fp.dropped.keys(), ...final.leftOut]),
      unverified: fp.unverified,
    },
    access,
  );
  const unverified = unverifiedAfter(final, second, fp.unverified);
  const items = settleGear(final, {
    file,
    unverified,
    onlyVerified: false,
    access,
  });
  const sureRun = second ?? final;
  const chosen = items.placed.worn.armor;
  const sureItems =
    second !== undefined ||
    items.owned.unverified.size > 0 ||
    picksUncommon(items, access)
      ? settleGear(sureRun, {
          file,
          unverified: [],
          onlyVerified: true,
          access,
          first: {
            placed: new Set(
              items.placed.items.flatMap((i) => (i.placed ? [i.address] : [])),
            ),
            ...(chosen === undefined ? {} : { armor: chosen.address }),
          },
        })
      : undefined;
  const how = {
    file,
    entities,
    attributes: settled.values,
    reliable: variants.reliable,
    ancestry: rootEntity("ancestry"),
    klass,
    phaseA: input.phaseA,
    unverified,
  };
  const doubted = doubtedItems(
    items,
    sureItems,
    movedCopies(final, second, fp.unverified),
  );
  const assembled = sheetOf(final, items, doubted, how);
  const standing = (entity: Entity | undefined): Entity | undefined =>
    sureRun.instances.some((i) => i.entity.id === entity?.id)
      ? entity
      : undefined;
  const sure =
    sureItems &&
    sheetOf(sureRun, sureItems, new Set(), {
      ...how,
      unverified: [],
      ancestry: standing(how.ancestry),
      klass: standing(how.klass),
    });
  const sheet =
    sure === undefined
      ? assembled.sheet
      : markDifferences(assembled.sheet, sure.sheet);

  // The open choices, by key.
  const choices = new Map<string, OpenChoice>();
  for (const c of settled.choices) choices.set(c.key, c);
  for (const c of toChoices(characterSlots(state).defs, state))
    choices.set(c.key, c);
  for (const c of toChoices(
    final.defs.filter((def) => !closed.has(def.key)),
    state,
    items.itemState,
  ))
    choices.set(c.key, c);

  // Stored choices the graph does not open.
  // Phase A reports its own stored slots, such as the ancestry's boosts that alternate boosts replace.
  const reported = new Set(settled.problems.map((p) => p.key));
  const openSlots = new Set([...choices.values()].map((c) => c.slot));
  // A choice under a pick that is already a problem is that problem's consequence, so it is not reported again.
  const refused = [
    ...new Set(
      problems.flatMap((p) =>
        p.pick === undefined || p.key === undefined ? [] : [p.key],
      ),
    ),
  ];
  const underRefused = (via: string | undefined): boolean =>
    via !== undefined &&
    refused.some((k) => via === k || via.startsWith(`${k}>`));
  // Above level 1, a choice of a higher level, or one under it, is a consequence of the one unsupported-level problem.
  const aboveLevel1 = (c: CharacterFile["choices"][number]): boolean =>
    file.level !== 1 &&
    (c.level > 1 || (c.via ?? "").split(">").some((k) => !k.endsWith("@1")));
  // The stored picks of an item whose choice sets the graph skips stay with the owned item (BUILD-033).
  const skipped = [...(state.copies?.values() ?? [])]
    .filter((copy) => copy.skipped)
    .map(({ owner }) => choicePrefix(owner));
  // So do those in and under the choices of a temporary copy that a permanent one replaces, until it applies again (BUILD-058).
  const replaced = [...(state.instances?.values() ?? [])]
    .filter((i) => i.unapplied === true)
    .flatMap(({ owner }) => possibleChoices(owner, state));
  const isKept = (key: string): boolean =>
    skipped.some((prefix) => key.startsWith(prefix)) ||
    replaced.some((k) => key === k || key.startsWith(`${k}>`));
  for (const c of file.choices) {
    const key = choiceKey(c);
    if (
      choices.has(key) ||
      isKept(key) ||
      reported.has(key) ||
      c.picks.length === 0 ||
      underRefused(c.via) ||
      aboveLevel1(c)
    )
      continue;
    if (
      (c.via !== undefined && !choices.has(c.via)) ||
      (c.level === 1 && openSlots.has(c.slot))
    ) {
      problems.push({
        kind: "bad-via",
        severity: "error",
        key,
        message: `The stored choice ${show(key)} names ${c.via === undefined ? "no via" : `the via ${show(c.via)}`}, which is not the choice that granted its slot ${show(c.slot)}.`,
      });
    } else {
      problems.push({
        kind: "orphaned-pick",
        severity: "error",
        key,
        message: `The picks of ${show(key)} do not apply: the character has no such slot.`,
      });
    }
  }

  return {
    choices: [...choices.values()].toSorted((a, b) =>
      compareStrings(a.key, b.key),
    ),
    problems: sortProblems([
      ...problems,
      ...(sure === undefined
        ? assembled.problems
        : markProblems(assembled.problems, sure.problems)),
    ]),
    items: assembled.items,
    sheet,
  };
};

/** What the keys of the choices of instance `owner`, and of those under them, begin with. */
const choicePrefix = ({ entityId, via }: Owner): string =>
  `${via === undefined ? "" : `${via}>`}${entityId}/`;

/**
 * The keys of the choices of temporary copies that a permanent one replaces, where no pick changes anything (BUILD-058). The choices whose picks make a copy of a repeatable feat one of its own stay open.
 */
function closedChoices({ defs, state }: GraphRun): ReadonlySet<string> {
  const repeats = (id: string): boolean => {
    const entity = state.entities.get(id);
    return entity !== undefined && isRepeatable(entity);
  };
  const replaced = [...(state.instances?.values() ?? [])]
    .filter((i) => i.unapplied === true)
    .map(({ owner }) => ({
      prefix: choicePrefix(owner),
      repeatable: repeats(owner.entityId),
    }));
  return new Set(
    replaced.flatMap(({ prefix, repeatable }) =>
      defs
        .filter(
          (def) =>
            def.key.startsWith(prefix) &&
            !(repeatable && def.distinctAcrossInstances),
        )
        .map((def) => def.key),
    ),
  );
}

/** Judges the root slots' stored picks in `ROOTS` order, each on the picks before it. */
function judgeRoots(
  entities: ReadonlyMap<string, Entity>,
  stored: ReadonlyMap<string, readonly Pick[]>,
): {
  picks: Map<string, readonly Pick[]>;
  problems: BuildProblem[];
  state: State;
} {
  const picks = new Map<string, readonly Pick[]>();
  const state: State = {
    level: 1,
    entities,
    attributes: ZERO,
    granted: new Map(),
    trainings: [],
    choicePicks: picks,
    grantedIds: new Map(),
    selfTraits: new Set(),
    featPoolTraits: new Set(),
  };
  const problems: BuildProblem[] = [];
  for (const name of ROOTS) {
    const key = `${CHARACTER}/${name}@1`;
    const def = characterSlots(state).defs.find((d) => d.key === key);
    if (def === undefined) continue;
    const r = checkPicks(choiceOf(def), stored.get(key) ?? [], state);
    picks.set(key, r.legal);
    problems.push(...r.problems);
  }
  return { picks, problems, state };
}

/**
 * The key attribute: the class's only one, or the one of its key attributes that the class's own boost raised, since
 * a class that offers a choice gives its boost to the key attribute chosen (BUILD-009).
 *
 * Rules: Starfinder Player Core › Classes › Reading Class Entries › Key Attribute
 */
function keyAttributeOf(
  klass: Entity | undefined,
  values: Readonly<
    Record<
      Attribute,
      { readonly parts: readonly { source?: string; value: number }[] }
    >
  >,
): Attribute | undefined {
  if (klass?.body.case !== "class") return undefined;
  const keys = klass.body.value.keyAttributes.flatMap(
    (a) => attributeName(a) ?? [],
  );
  if (keys.length === 1) return keys[0];
  return keys.find((a) =>
    values[a].parts.some((p) => p.source === klass.id && p.value >= 0),
  );
}

/**
 * The fixed point's problems, for the placements the final run reaches: a drop or a failed non-monotone check is one
 * problem on its choice key and pick (a granted feat has neither, only its entity id). A pick that the final run alone
 * leaves out has one too: its feat's prerequisite is false, or the feat stands without the pick.
 *
 * Known limits:
 * - A pick or grant that only the final run turns into a repeat is judged like one that stands. The pick can get
 *   `prerequisite-not-met` where `duplicate-feat` fits, and the grant a problem it shouldn't have; the sheet's numbers
 *   are right. It takes a drop that lets in another source of the same feat, which was refused until then: a second
 *   lineage feat that grants it, or a repeated feat whose own choice or conditional grant
 *   leads to it.
 * - A pick can get `prerequisite-not-met` here on top of its `too-many-picks` from the graph: it was within the count
 *   when first judged, and over it once a later choice was filled. It takes a choice whose count falls as a later
 *   choice of the same entity fills, and a drop that makes the pick in that later choice legal.
 */
function placementProblems(
  final: GraphRun,
  fp: FixedPointResult,
): BuildProblem[] {
  const out: BuildProblem[] = [];
  const report = (
    p: Placement,
    reason: "duplicate" | "pool" | "prerequisite" | "when",
    kept: boolean,
  ): void => {
    const info = final.placements.get(p);
    if (info === undefined) return;
    const where = {
      ...(info.key === undefined ? {} : { key: info.key }),
      ...(info.pick === undefined ? {} : { pick: info.pick }),
      ...(info.featId === undefined ? {} : { entityId: info.featId }),
    };
    const tail = kept ? "" : ", so it does not apply";
    if (reason === "duplicate") {
      out.push({
        ...where,
        kind: "duplicate-feat",
        severity: "error",
        message: `Feat ${show(info.featId)} is already taken and cannot be taken again.`,
      });
    } else if (reason === "pool") {
      out.push({
        ...where,
        kind: "illegal-pick",
        severity: "error",
        message: `Feat ${show(info.featId)} is not in the character's ancestry feat pool${tail}.`,
      });
    } else if (reason === "prerequisite") {
      out.push({
        ...where,
        kind: "prerequisite-not-met",
        severity: "error",
        message: `The prerequisites of feat ${show(info.featId)} are not met${tail}.`,
      });
    } else {
      out.push({
        ...where,
        kind: "illegal-pick",
        severity: "error",
        message: `The condition of option pick ${(info.pick ?? 0) + 1} of ${show(info.key)} is not met${tail}.`,
      });
    }
  };
  for (const [p, reason] of fp.dropped) report(p, reason, false);
  for (const p of final.leftOut) {
    const info = final.placements.get(p);
    if (info?.key === undefined) continue;
    const duplicate = final.instances.some(
      ({ entity, temporary }) =>
        entity.id === info.featId &&
        !isRepeatable(entity) &&
        (temporary === undefined) === (info.check.temporary === undefined),
    );
    report(p, duplicate ? "duplicate" : "prerequisite", false);
  }
  for (const p of fp.failedOnce) {
    const info = final.placements.get(p);
    if (info !== undefined) report(p, info.check.reason, true);
  }
  return out;
}
