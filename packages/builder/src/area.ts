/** The Area Fire and Auto-Fire attacks of the weapons that can attack, each with its breakdown (BUILD-043). */

import { isFieldSet } from "@bufbuild/protobuf";
import type { Effect } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import {
  AreaSave,
  AreaShape,
  type AreaStats,
  AreaStatsSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import type { Launches } from "@goodmustache/sf2e-schema/ts/sf2e/v1/item_pb.js";
import {
  type Selector,
  SelectorTarget,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import {
  AREA_ACTION,
  attackCondition,
  type AttackCondition,
  printedAmmunition,
  type ReadyAttack,
  readyAttacks,
} from "./attacks.ts";
import {
  type AddedArea,
  attackViewOf,
  type EffectiveItem,
  hostReach,
  type HostReach,
} from "./effective.ts";
import type { Gear } from "./gear.ts";
import { compareStrings } from "./keys.ts";
import { itemMatches, type MatchContext } from "./match.ts";
import { ownerOf } from "./owned.ts";
import { computeStat, type ModifierSource, type OwnLine } from "./pipeline.ts";
import { isActive } from "./place.ts";
import { traitName } from "./pools.ts";
import { dataProblem, show } from "./slots.ts";
import { instanceOrder, type Owner } from "./state.ts";
import { attributePart, proficiencyPart, TEN } from "./stats.ts";
import {
  conditionOf,
  contextOf,
  damageLines,
  type DamageRun,
  damageRun,
  extraPart,
  freeHandNotes,
  judge,
  matching,
  numberIn,
  onlyCarrier,
  ownerAt,
  playNotes,
  report,
  reportEffect,
  type Reports,
  shoddyLines,
  sizeNotes,
  strikes,
  trackingLines,
  valueOf,
} from "./strikes.ts";
import type {
  AreaAttack,
  BuildProblem,
  Granted,
  Part,
  Stat,
  Strike,
} from "./types.ts";

/**
 * Every Strike and area attack the character can make, a note for each launcher with nothing to fire, and one problem
 * for each thing that only an attack makes fail and for each item or effect with an area of no size.
 */
export function attacks(gear: Gear): {
  strikes: readonly Strike[];
  areaAttacks: readonly AreaAttack[];
  notes: readonly Granted[];
  problems: readonly BuildProblem[];
} {
  const problems: Reports = new Map();
  const area = areaAttacks(gear, problems);
  return {
    strikes: strikes(gear, problems),
    areaAttacks: area.value,
    notes: area.notes,
    problems: [...inOrder(gear, problems), ...area.unsized],
  };
}

/** Those of the items themselves in the order of the owned items, then those of effects, in no order of the file. */
function inOrder(gear: Gear, problems: Reports): readonly BuildProblem[] {
  const places = new Map([...gear.items.keys()].map((a, i) => [a, i]));
  const placeOf = ({ item }: BuildProblem): number =>
    (item === undefined ? undefined : places.get(item)) ?? places.size;
  return [...problems]
    .toSorted(
      ([a, p], [b, q]) =>
        placeOf(p.problem) - placeOf(q.problem) || compareStrings(a, b),
    )
    .map(([, { problem }]) => problem);
}

function areaAttacks(
  gear: Gear,
  problems: Reports,
): {
  value: readonly AreaAttack[];
  notes: readonly Granted[];
  unsized: readonly BuildProblem[];
} {
  const dcSource = dcSourceOf(gear);
  const run: Run = {
    ...damageRun(gear, problems),
    base: [
      TEN,
      attributePart(gear.state, gear.state.keyAttribute),
      proficiencyPart(gear.ranks, "class-dc"),
    ],
    sources: gear.sources.flatMap(dcSource),
    dcSource,
    ownNotes: new Map(),
    damage: new Map(),
    unsized: new Map(),
  };
  const value: AreaAttack[] = [];
  const notes: Granted[] = [];
  let charges: readonly ReadyAttack[] | undefined;
  for (const [item, attacks] of Map.groupBy(
    readyAttacks(gear, AREA_ACTION),
    (attack) => attack.item,
  )) {
    const { launches } = item.body.weapon ?? {};
    if (launches === undefined) {
      for (const attack of attacks) value.push(...ownAttacks(run, attack));
      continue;
    }
    charges ??= chargesOf(gear);
    const taken = chargesFor(gear, item, launches, charges);
    if (taken.length === 0) notes.push(emptyNote(gear, item));
    for (const launcher of attacks)
      if (!isTwin(launcher))
        value.push(...launched(run, launcher, launches, taken));
  }
  return {
    value,
    notes,
    unsized: [...run.unsized.values()].map((r) => r.problem),
  };
}

interface Run extends DamageRun {
  /** The class DC without modifiers. */
  readonly base: readonly Part[];
  readonly sources: readonly DcSource[];
  readonly dcSource: ReturnType<typeof dcSourceOf>;
  /** What `notesOf` gives for every charge so far. */
  readonly ownNotes: Map<EffectiveItem, readonly DcSource[]>;
  /** Of every mode so far: each launcher of a grenade deals the same, and each attack here is an area action. */
  readonly damage: Map<ReadyAttack["mode"], AreaAttack["damage"]>;
  /** The problems of areas without a size, by the item or the effect that has the area. */
  readonly unsized: Reports;
}

// ---- The attacks of a weapon -------------------------------------------------------------------------------------

/** An area attack before its numbers: what it covers, and what the area doesn't say. */
interface Shot {
  readonly action: AreaAttack["action"];
  readonly area?: AreaStats;
  readonly shape: AreaAttack["shape"];
  /** In feet. */
  readonly size: number;
  readonly added?: AddedArea | undefined;
}

const SHAPES: Readonly<Record<AreaShape, AreaAttack["shape"]>> = {
  [AreaShape.UNSPECIFIED]: "cone",
  [AreaShape.BURST]: "burst",
  [AreaShape.CONE]: "cone",
  [AreaShape.LINE]: "line",
};

const SAVES: Readonly<Record<AreaSave, AreaAttack["save"]>> = {
  [AreaSave.UNSPECIFIED]: "reflex",
  [AreaSave.REFLEX]: "reflex",
  [AreaSave.FORTITUDE]: "fortitude",
  [AreaSave.WILL]: "will",
  [AreaSave.NONE]: undefined,
};

/** The actions of an area attack that names none. */
const ACTIONS = 2;

/** What a weapon that fires itself gives in one mode: its own area, its automatic fire, then what effects add. */
function ownAttacks(run: Run, attack: ReadyAttack): readonly AreaAttack[] {
  const { mode } = attack;
  const shots = [
    ...ownShot(run, attack),
    ...autoShot(attack),
    ...addedShots(run, attack),
  ];
  if (shots.length === 0) return [];
  const dc = dcOf(run, attack);
  return shots.map((shot) =>
    areaAttack(run, attack, shot, {
      dc,
      actions: shot.area?.actions || ACTIONS,
      range: mode.range,
    }),
  );
}

/** The mode's own area, which the throw of a melee weapon doesn't repeat. */
const ownShot = (run: Run, attack: ReadyAttack): readonly Shot[] =>
  attack.mode.area === undefined ? [] : shotOf(run, attack, attack.mode.area);

const addedShots = (run: Run, attack: ReadyAttack): readonly Shot[] =>
  attack.mode.areas.flatMap((added) => shotOf(run, attack, added.area, added));

/**
 * Rules: Starfinder Player Core › Playing the Game › Actions › Basic Actions › Specialty Basic Actions › Auto-Fire
 * Modelling choice: half of a range increment is rounded down, and a weapon with an area of its own fires that one.
 */
function autoShot({ mode, kind }: ReadyAttack): readonly Shot[] {
  const { range, area, fullRangeAutoFire } = mode;
  if (
    range === undefined ||
    area !== undefined ||
    kind === "thrown" ||
    valueOf(mode, "automatic") === undefined
  )
    return [];
  const size = fullRangeAutoFire ? range : Math.floor(range / 2);
  return [{ action: "auto", shape: "cone", size }];
}

/** The area with the size it has for the weapon in that mode; without one it is a problem of what gives the area. */
function shotOf(
  { unsized }: Run,
  { item, mode }: ReadyAttack,
  area: AreaStats,
  added?: AddedArea,
): readonly Shot[] {
  const size = sizeOf(area, mode);
  if (size !== undefined)
    return [{ action: "area", area, shape: SHAPES[area.shape], size, added }];
  if (added === undefined) {
    const id = item.placed.entity?.id ?? "";
    report(
      unsized,
      ["area", id],
      dataProblem(
        id,
        `${show(nameOf(item))} has an area attack without a size, so the sheet leaves it out.`,
      ),
    );
  } else {
    const { source, effectId, from } = added;
    const problem = {
      ...dataProblem(
        source,
        `${show(from)} adds an area without a size to a weapon, so the sheet leaves that attack out.`,
      ),
      effectId,
      part: "area" as const,
    };
    report(unsized, ["area", source, effectId], problem);
  }
  return [];
}

/**
 * Rules: Starfinder Player Core › Playing the Game › Actions › Basic Actions › Specialty Basic Actions › Area Fire
 * Rules: Starfinder Player Core › Equipment › Weapons › Weapon Traits
 * Modelling choice: the reach of a weapon is the value of its reach trait, 10 feet when that has none and 5 without it.
 */
function sizeOf(
  area: AreaStats,
  mode: ReadyAttack["mode"],
): number | undefined {
  if (isFieldSet(area, AreaStatsSchema.field.size)) return area.size;
  if (!area.sizeFromReach)
    return area.shape === AreaShape.BURST ? undefined : mode.range;
  const reach = valueOf(mode, "reach");
  return reach === undefined ? 5 : (numberIn(reach) ?? 10);
}

/** What a launcher or the weapon itself decides of an attack. */
interface Fired {
  readonly dc: Stat;
  readonly actions: number;
  /** The range increment, which only a burst uses. */
  readonly range: number | undefined;
  /** The weapon that fires the attack's own. */
  readonly launcher?: ReadyAttack;
}

/** One attack with the damage and traits of `attack`, the grenade when a launcher fires it. */
function areaAttack(
  run: Run,
  attack: ReadyAttack,
  { action, area, shape, size, added }: Shot,
  { dc, actions, range, launcher }: Fired,
): AreaAttack {
  const { gear } = run;
  const { item, mode } = launcher ?? attack;
  const parts = launcher === undefined ? [attack] : [launcher, attack];
  const saving = launcher === undefined ? area : attack.mode.area;
  const save = SAVES[saving?.save ?? AreaSave.UNSPECIFIED];
  const damage = damageOf(run, attack);
  const conditions = parts.map((p) => conditionOf(run, p));
  return {
    item: item.placed.address,
    itemId: item.placed.entity?.id ?? "",
    ...(launcher === undefined ? {} : { with: attack.item.placed.address }),
    ...(added === undefined
      ? {}
      : {
          from: added.from,
          source: added.source,
          effectId: added.effectId,
        }),
    ...(mode.id === undefined ? {} : { modeId: mode.id }),
    name: parts.map(titleOf).join(": "),
    action,
    actions,
    ...(save === undefined ? {} : { save, dc }),
    shape,
    size,
    ...(range === undefined || shape !== "burst" ? {} : { range }),
    ...printedAmmunition(
      launcher ?? attack,
      action === "auto" ? "per-target" : "expend",
    ),
    ...(damage === undefined ? {} : { damage }),
    traits: attack.mode.traits.map((t) =>
      t.value === "" ? traitName(t.name) : `${traitName(t.name)} ${t.value}`,
    ),
    unverified: false,
    notes: [
      ...new Set([
        ...parts.flatMap((p) => playNotes(run, p)),
        ...sizeNotes(gear, launcher ?? attack),
        ...freeHandNotes(launcher ?? attack),
        ...conditionNotes(conditions),
      ]),
    ],
  };
}

const UNKNOWN = "Whether you can make this attack couldn't be worked out.";
const IN_PLAY = "Only play decides whether you can make this attack.";

/** Whether only something in play decides if the attack can be made, which its notes alone say. */
export const isSituational = ({ notes }: AreaAttack): boolean =>
  notes.includes(IN_PLAY) || notes.includes(UNKNOWN);

/** What the attack's conditions leave open. */
function conditionNotes(conditions: readonly AttackCondition[]): string[] {
  if (conditions.some((c) => c.problems.length > 0)) return [UNKNOWN];
  return conditions.some((c) => c.truth === "situational") ? [IN_PLAY] : [];
}

const nameOf = ({ placed }: EffectiveItem): string =>
  placed.entity?.name || (placed.entity?.id ?? "");

const titleOf = ({ item, mode }: ReadyAttack): string =>
  mode.label === "" ? nameOf(item) : `${nameOf(item)} (${mode.label})`;

/** Whether this is the throw of a mode that also strikes in hand, which has the areas. */
const isTwin = ({ item, mode, kind }: ReadyAttack): boolean =>
  kind === "thrown" &&
  item.modes.some((m) => m.id === mode.id && m.kind === "melee");

// ---- Launchers ---------------------------------------------------------------------------------------------------

/**
 * What a launcher could fire: every mode with an area of its own of the owned items, in their order, but of none that
 * is elsewhere or on a companion.
 *
 * Modelling choice: what is fired leaves the character's hands, so a grenade that isn't wielded counts too.
 */
function chargesOf(gear: Gear): readonly ReadyAttack[] {
  const out: ReadyAttack[] = [];
  for (const item of gear.items.values()) {
    if (
      item.body.weapon?.launches !== undefined ||
      item.placed.notComputed ||
      item.placed.effectiveState === "elsewhere"
    )
      continue;
    for (const mode of item.modes) {
      const view = attackViewOf(item, mode);
      if (view === undefined || mode.area === undefined) continue;
      const charge: ReadyAttack = {
        item,
        mode,
        kind: mode.kind,
        view,
        actionTraits: AREA_ACTION,
      };
      if (attackCondition(gear, charge).truth !== false) out.push(charge);
    }
  }
  return out;
}

/**
 * The trait that makes an item a grenade.
 *
 * Rules: Starfinder Player Core › Equipment › Grenades
 */
const GRENADE = "grenade";

/** The modes of the grenades that the launcher takes: every grenade when it names no items. */
function chargesFor(
  { state }: Gear,
  { view: host }: EffectiveItem,
  { items }: Launches,
  charges: readonly ReadyAttack[],
): readonly ReadyAttack[] {
  const context: MatchContext = { characterLevel: state.level, host };
  const fits = (view: EffectiveItem["view"]): boolean =>
    view.traits.some((t) => traitName(t.name) === GRENADE) &&
    (items === undefined || itemMatches(items, view, context));
  return charges.filter((charge) => fits(charge.item.view));
}

const emptyNote = (
  gear: Gear,
  { placed, ...item }: EffectiveItem,
): Granted => ({
  id: `${show(nameOf({ placed, ...item }))} has nothing to fire.`,
  source: placed.entity?.id ?? "",
  unverified: gear.unverifiedItems.has(placed.address),
});

/**
 * What a launcher gives in one mode: for each grenade its attack, then one for each area that effects add to the
 * launcher.
 *
 * Rules: Starfinder Player Core › Equipment › Grenades › Grenade Launchers
 * Modelling choice: the grenade gives the save, the damage and the traits, and the launcher the DC, the actions and
 * the range (RULING-035). The notes on area DCs say what the grenade does, so those that reach it are on the DC too,
 * its own wherever it is.
 */
function launched(
  run: Run,
  launcher: ReadyAttack,
  launches: Launches,
  charges: readonly ReadyAttack[],
): readonly AreaAttack[] {
  const actions = launches.actions || ACTIONS;
  const { range } = launcher.mode;
  const added = addedShots(run, launcher);
  const dcs = new Map<string, Stat>();
  const areaNotes = run.sources.filter(({ source }) =>
    isAreaNote(source.effect),
  );
  const dcFor = (charge: ReadyAttack): Stat => {
    const lines = shoddyLines(run.gear, charge);
    const sources = [...areaNotes, ...notesOf(run, charge)];
    const notes = sourcesOf({ ...run, sources }, charge).filter(
      (s) => s.truth !== false,
    );
    const key = JSON.stringify([
      lines,
      notes.map((s) => [s.source, s.via, s.effect.id]),
    ]);
    const known = dcs.get(key);
    if (known !== undefined) return known;
    const dc = dcOf(run, launcher, lines, notes);
    dcs.set(key, dc);
    return dc;
  };
  return charges.flatMap((charge) => {
    const { area } = charge.mode;
    if (area === undefined) return [];
    const fired = { dc: dcFor(charge), actions, range, launcher };
    return [...shotOf(run, charge, area), ...added].map((shot) =>
      areaAttack(run, charge, shot, fired),
    );
  });
}

const isAreaNote = ({ kind }: Effect): boolean =>
  kind.case === "note" &&
  kind.value.selector?.target === SelectorTarget.AREA_DC;

/**
 * The grenade's own notes on area DCs that apply while it is worn, with those that apply where it is: a DC shows each
 * text of a source once. Only the attack that fires the grenade has the others.
 *
 * Modelling choice: a grenade that a launcher fires counts as loaded, whatever it is in (RULING-035).
 */
function notesOf(
  { gear, dcSource, ownNotes }: Run,
  { item }: ReadyAttack,
): readonly DcSource[] {
  const known = ownNotes.get(item);
  if (known !== undefined) return known;
  const { state, loadout } = gear;
  const { placed } = item;
  const { entity, invested, needsInvesting } = placed;
  const owner = ownerOf(placed, state);
  const order = instanceOrder(state, owner);
  const out =
    entity === undefined
      ? []
      : placed.effects
          .filter(
            (effect) =>
              isAreaNote(effect) &&
              isActive(effect, {
                effectiveState: "worn",
                invested,
                needsInvesting,
              }),
          )
          .flatMap((effect) =>
            dcSource({
              effect,
              source: entity.id,
              // `sourcesOf` judges `when` with the attack.
              truth: true,
              unverified: gear.unverifiedItems.has(placed.address),
              order,
              item: placed.address,
              siblings: placed.effects,
              ctx: { loadout },
              ...(effect.when === undefined ? {} : { when: effect.when }),
              ...(owner.via === undefined ? {} : { via: owner.via }),
            }),
          );
  ownNotes.set(item, out);
  return out;
}

// ---- Damage ------------------------------------------------------------------------------------------------------

/**
 * The dice of the mode and what effects and kickback add to them, unset for an attack that deals none.
 *
 * Rules: Starfinder Player Core › Playing the Game › Actions › Basic Actions › Specialty Basic Actions › Area Fire
 * Modelling choice: no attribute and no modifier on Strike damage is added (RULING-033, RULING-034).
 */
function damageOf(run: Run, attack: ReadyAttack): AreaAttack["damage"] {
  const { gear } = run;
  const { mode } = attack;
  if (run.damage.has(mode)) return run.damage.get(mode);
  const { damage } = mode;
  const extra = mode.extraDamage.flatMap((d) => extraPart(run, attack, d));
  const out: AreaAttack["damage"] =
    damage === undefined && extra.length === 0
      ? undefined
      : {
          dice: damage?.dice ?? 0,
          die: damage?.die ?? 0,
          typeId: damage?.damageTypeId ?? "",
          bonus: computeStat(
            "area-damage",
            [],
            [],
            gear.state,
            () => true,
            damage === undefined ? [] : damageLines(gear, attack),
          ),
          extra,
        };
  run.damage.set(mode, out);
  return out;
}

// ---- The DC ------------------------------------------------------------------------------------------------------

interface DcSource {
  readonly source: ModifierSource;
  readonly owner: Owner;
  readonly reaches: (attack: ReadyAttack) => boolean;
}

const DC_TARGETS: ReadonlySet<SelectorTarget> = new Set([
  SelectorTarget.AREA_DC,
  SelectorTarget.CLASS_DC,
  SelectorTarget.ALL_CHECKS_AND_DCS,
]);

/** Gives for a modifier or note on area DCs what it reaches, and nothing for any other source. */
function dcSourceOf(
  gear: Gear,
): (source: ModifierSource) => readonly DcSource[] {
  const reachOfHost = hostReach(gear.loadout.entries, gear.state);
  return (source) => {
    const { kind } = source.effect;
    if (kind.case !== "modifier" && kind.case !== "note") return [];
    const { selector } = kind.value;
    if (selector === undefined || !DC_TARGETS.has(selector.target)) return [];
    const owner = ownerAt(source.source, source.via);
    return [
      {
        source,
        owner,
        reaches: onlyCarrier(
          gear,
          selector,
          owner,
          reachOf(gear, selector, owner, reachOfHost),
        ),
      },
    ];
  };
}

function reachOf(
  gear: Gear,
  { target, key, weapon }: Selector,
  owner: Owner,
  reachOfHost: HostReach,
): DcSource["reaches"] {
  if (target !== SelectorTarget.AREA_DC) return () => true;
  if (weapon !== undefined) return matching(gear, weapon, owner, reachOfHost);
  return ({ view: { item } }) =>
    key === "" || item.itemId === key || item.baseItemId === key;
}

/**
 * The class DC with what reaches the weapon's area attacks, `more` lines and `notes`.
 *
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 10: Finishing Details › Class DC
 */
function dcOf(
  run: Run,
  attack: ReadyAttack,
  more: readonly OwnLine[] = [],
  notes: readonly ModifierSource[] = [],
): Stat {
  const { gear, base } = run;
  return computeStat(
    "area-dc",
    base,
    [...sourcesOf(run, attack), ...notes],
    gear.state,
    () => true,
    [...trackingLines(gear, attack), ...shoddyLines(gear, attack), ...more],
  );
}

/**
 * The sources that reach the attack, judged again with it and with the hands that each reads anywhere else. One that
 * only the attack makes fail is a problem.
 */
function sourcesOf(
  { gear, sources, problems }: Run,
  attack: ReadyAttack,
): readonly ModifierSource[] {
  const { state } = gear;
  return sources.flatMap(({ source, owner, reaches }) => {
    if (!reaches(attack)) return [];
    const { effect } = source;
    const ctx = contextOf(gear, attack, source);
    if (reportEffect(problems, effect, owner, state, ctx)) return [];
    return [{ ...source, ctx, truth: judge(source, state, owner, ctx) }];
  });
}
