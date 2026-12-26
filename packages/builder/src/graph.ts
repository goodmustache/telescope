// Phase B: the grant graph, walked in application order (BUILD-002, BUILD-003, BUILD-014, BUILD-015, BUILD-019).
import { Rarity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  type Effect,
  type GrantEntity,
  type GrantProficiency,
  OnRedundant,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { SelectorTarget } from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import {
  changedSize,
  type HandPart,
  handPart,
  type SizeChange,
} from "./body.ts";
import { GRANT, STEPS, stepOf } from "./effect-steps.ts";
import { compareStrings, ownerChoiceKey, trainingKey } from "./keys.ts";
import {
  type FeatStageItem,
  categoryRank,
  featStageOrder,
  slotRank,
} from "./graph-feats.ts";
import {
  characterFeatCategory,
  featCheck,
  type PlacementInfo,
  pickPlacementOf,
} from "./graph-placements.ts";
import { checkPicks, isLineageFeat } from "./legality.ts";
import { traitName } from "./pools.ts";
import { trainingRank } from "./predicate.ts";
import {
  grantedPlacement,
  type Placement,
  pickPlacement,
} from "./prerequisites.ts";
import {
  CHARACTER,
  characterSlots,
  dataProblem,
  effectApplies,
  entitySlots,
  grantedSkills,
  pickKey,
  redundantBefore,
  type SlotDef,
  show,
  skillPickKey,
} from "./slots.ts";
import {
  type GrantedCopy,
  type InstanceGrant,
  instanceKey,
  type OwnedEntry,
  type Owner,
  type State,
  type Training,
} from "./state.ts";
import {
  type ArmorFamiliarityEntry,
  type GearTraining,
  gearSelector,
  hasBadGearTerm,
  type Mirror,
  type WeaponFamiliarityEntry,
} from "./training.ts";
import type { Attribute, BuildProblem, OpenChoice, Pick } from "./types.ts";
import { worship } from "./worship.ts";

/** What every phase-B run shares: the ruleset, phase A's result and the stored picks. */
export interface GraphInput {
  /** Every entity of the resolved ruleset; one map for every run, so per-map caches are shared. */
  readonly entities: ReadonlyMap<string, Entity>;
  readonly attributes: Readonly<Record<Attribute, number>>;
  readonly keyAttribute?: Attribute;
  /** The stored picks by choice key. */
  readonly stored: ReadonlyMap<string, readonly Pick[]>;
  /** The legal picks of the root slots (ancestry, heritage, background, class, worship, patron deity) by key. */
  readonly rootPicks: ReadonlyMap<string, readonly Pick[]>;
  readonly progression?: Entity;
  /** The active variant entities, in id order. */
  readonly variants: readonly Entity[];
  /** The entities whose `attributeBoosts` effects phase A applies. */
  readonly phaseA: ReadonlySet<string>;
  /** The entity ids the ruleset reports missing (`missingIds`), already a `data` problem each. */
  readonly gaps: ReadonlySet<string>;
  /** The file's number of hands (BUILD-032). */
  readonly fileHands?: number;
  /** The inventory as a choice of owned items reads it, by entry id (BUILD-016). */
  readonly owned?: ReadonlyMap<string, OwnedEntry>;
  /** The addresses of the granted items whose effects and choice sets the graph skips (BUILD-002). */
  readonly skipped?: (
    copies: ReadonlyMap<string, GrantedCopy>,
  ) => ReadonlySet<string>;
}

/** One granted instance of an entity, in application order. */
export interface Instance {
  readonly entity: Entity;
  readonly owner: Owner;
  readonly order: number;
  readonly grantor?: string;
  /** The placement of a feat (BUILD-019). */
  readonly placement?: Placement;
  /** The instance that granted this one; unset for a root. */
  readonly parent?: Instance;
  /** A pick of an uncommon or rarer entity (RULING-012). */
  readonly uncommonPick: boolean;
  /** A granted item whose effects and choice sets do not apply here (BUILD-002). */
  readonly skipped?: boolean;
}

export type { PlacementInfo } from "./graph-placements.ts";

/** One phase-B run with a fixed set of dropped placements. */
export interface GraphRun {
  readonly state: State;
  readonly instances: readonly Instance[];
  /** The slots granted entities opened, judged, in application order. */
  readonly defs: readonly SlotDef[];
  readonly problems: readonly BuildProblem[];
  /** Every placement the run reached, dropped or not. */
  readonly placements: ReadonlyMap<Placement, PlacementInfo>;
}

const DIVINE_SKILL = `${CHARACTER}/divine-skill@1`;
const ADDITIONAL_SKILLS = `${CHARACTER}/additional-skills@1`;
/** Who asks for a skill when no slot does so for its own judgement. */
const ANYONE = "";

/** The open choice `checkPicks` needs to find `def` again: its key, slot, grantor and `via`. */
export function choiceOf(def: SlotDef): OpenChoice {
  return {
    key: def.key,
    slot: def.slot,
    level: 1,
    ...(def.via === undefined ? {} : { via: def.via }),
    grantor: def.grantor,
    kind: def.kind,
    optional: def.optional,
    options: [],
    freeLore: def.freeLore,
    loreTopics: def.loreTopics,
    picks: [],
    complete: false,
  };
}

type Exclusions = ReadonlyMap<string, ReadonlyMap<number, BuildProblem>>;

/** `a` with what `b` leaves out too. */
function withExclusions(a: Exclusions, b: Exclusions): Exclusions {
  const all = new Map(a);
  for (const [key, picks] of b)
    all.set(key, new Map([...(a.get(key) ?? []), ...picks]));
  return all;
}

/**
 * Runs phase B with `dropped` placements left out. A choice is judged when the walk opens it, against the state so
 * far; a pick that the final state then refuses (a duplicate or lineage feat held by a choice whose key sorts first,
 * a repeat across instances, a skill something later trains) is excluded and the walk reruns, until the final state
 * refuses no applying pick.
 *
 * What a refused skill pick trained or made the graph grant can be why another pick was refused. So once a skill pick is
 * refused, only the refused skill picks stay out, and every other pick is judged again. Skill picks left out only grow,
 * and between two of them so do the others, so this ends within (stored picks + 1)² walks.
 *
 * Modelling choice: legality is judged on the final level-1 state, as prerequisites are (RULING-007).
 */
export function runGraph(
  input: GraphInput,
  dropped: ReadonlySet<Placement>,
): GraphRun {
  let ofSkills: Exclusions = new Map();
  let excluded = ofSkills;
  const stored = [...input.stored.values()].reduce(
    (n, picks) => n + picks.length,
    0,
  );
  const limit = (stored + 1) ** 2;
  for (let i = 1; ; i++) {
    const walk = settledWalk(input, dropped, excluded);
    const { refused, ofSkill } = walk.recheck();
    if (refused.size === 0 || i >= limit) return walk.result();
    if (ofSkill) {
      ofSkills = withExclusions(ofSkills, refused);
      excluded = ofSkills;
    } else excluded = withExclusions(excluded, refused);
  }
}

/**
 * The walk that skips exactly the granted items `input.skipped` names among its own copies. Which copies there are, and
 * which address each has, depends on what the skipped ones no longer grant, so each rerun skips what the walk before it
 * named. Where the reruns come back to an earlier set (an item in a host it itself grants), every address named within
 * the loop is skipped in all further walks. That set grows with each loop, so the walk ends, and it takes no side in the
 * loop, so the order of the file doesn't matter.
 */
function settledWalk(
  input: GraphInput,
  dropped: ReadonlySet<Placement>,
  excluded: Exclusions,
): Walk {
  const same = (a: ReadonlySet<string>, b: ReadonlySet<string>): boolean =>
    a.size === b.size && [...a].every((address) => b.has(address));
  let always: ReadonlySet<string> = new Set();
  let tried: ReadonlySet<string>[] = [always];
  for (;;) {
    const skip = tried.at(-1) ?? always;
    const walk = new Walk(input, dropped, excluded, skip);
    walk.run();
    const named = input.skipped?.(walk.copies) ?? [];
    const next: ReadonlySet<string> = new Set([...always, ...named]);
    if (same(next, skip)) return walk;
    const loop = tried.findIndex((earlier) => same(earlier, next));
    if (loop < 0) tried.push(next);
    else {
      always = new Set(tried.slice(loop).flatMap((set) => [...set]));
      tried = [always];
    }
  }
}

interface GrantOptions {
  readonly grantor?: string;
  readonly parent?: Instance;
  readonly placement?: Placement;
  /** The placement was judged when its choice was (a pick), so the grant records no check. */
  readonly picked?: boolean;
  readonly uncommonPick?: boolean;
  readonly ignorePrerequisites?: boolean;
  /** The id of the granting effect, which picks the presets the instance takes (BUILD-016). */
  readonly effectId?: string;
  /** `<grantor>/<effect id>` of a fixed grant or of an item's, which tells a second instance under one `via` apart. */
  readonly collisionTag?: string;
  readonly grant?: GrantEntity;
}

class Walk {
  private order = 0;
  private readonly granted = new Map<
    string,
    { entity: Entity; grantor?: string; order: number; via?: string }
  >();
  private readonly trainings: Training[] = [];
  private readonly gearTrainings: GearTraining[] = [];
  private readonly weaponFamiliarity: WeaponFamiliarityEntry[] = [];
  private readonly armorFamiliarity: ArmorFamiliarityEntry[] = [];
  private readonly mirrors: Mirror[] = [];
  private readonly sizes: SizeChange[] = [];
  private readonly hands: HandPart[] = [];
  private readonly choicePicks = new Map<string, readonly Pick[]>();
  private readonly grantedIds = new Map<string, number>();
  private readonly selfTraits = new Set<string>();
  private readonly featPoolTraits = new Set<string>();
  readonly state: State;
  private readonly instances: Instance[] = [];
  /** Judged slots by key: the granted entities' and the character feat and additional-skills slots. */
  private readonly defs = new Map<string, SlotDef>();
  private readonly faulty = new Set<string>();
  private readonly keyProblems = new Map<string, BuildProblem[]>();
  private readonly problems: BuildProblem[] = [];
  /** The stored index of each applying pick, by choice key (preset picks by their own index). */
  private readonly pickIndex = new Map<string, readonly number[]>();
  private readonly placements = new Map<Placement, PlacementInfo>();
  private readonly stack: string[] = [];
  private readonly owners = new Set<string>();
  private readonly grants = new Map<string, InstanceGrant>();
  private readonly byInstance = new Map<
    string,
    { owner: Owner; order: number }
  >();
  private readonly fixedFeats = new Set<string>();
  private readonly redundant = new Map<string, readonly string[]>();
  private readonly deferred: FeatStageItem[] = [];
  private featStage = false;
  private readonly boostWarned = new Set<string>();
  readonly copies = new Map<string, GrantedCopy>();
  /** What tells the copies of one item apart: `copyKey` of every copy a later grant merges into. */
  private readonly copyKeys = new Set<string>();
  /** The walk has granted everything, so `state` is final. */
  private finished = false;
  /** The state of a rerun without one skill pick, by the pick's stored place. */
  private readonly withoutPick = new Map<string, State>();
  /** Who asked for each skill or Lore while the walk granted: the one slot, by key, or `ANYONE`. */
  private readonly askers = new Map<string, string>();
  /** The replacement slots whose picks nothing reads but through the trainings they give. */
  private readonly trainOnly = new Set<string>();
  /** A pick that applied for a while went again, so what the walk granted meanwhile can rest on it. */
  private pickWent = false;

  constructor(
    private readonly input: GraphInput,
    private readonly dropped: ReadonlySet<Placement>,
    private readonly excluded: Exclusions,
    private readonly skip: ReadonlySet<string>,
  ) {
    this.state = {
      level: 1,
      entities: input.entities,
      attributes: input.attributes,
      ...(input.keyAttribute === undefined
        ? {}
        : { keyAttribute: input.keyAttribute }),
      granted: this.granted,
      trainings: this.trainings,
      choicePicks: this.choicePicks,
      openDefs: this.defs,
      faultyChoices: this.faulty,
      grantedIds: this.grantedIds,
      selfTraits: this.selfTraits,
      featPoolTraits: this.featPoolTraits,
      grants: this.grants,
      fixedFeats: this.fixedFeats,
      instances: this.byInstance,
      redundant: this.redundant,
      gearTrainings: this.gearTrainings,
      weaponFamiliarity: this.weaponFamiliarity,
      armorFamiliarity: this.armorFamiliarity,
      mirrors: this.mirrors,
      sizes: this.sizes,
      hands: this.hands,
      ...(input.fileHands === undefined ? {} : { fileHands: input.fileHands }),
      copies: this.copies,
      gaps: input.gaps,
      withoutSkillPick: (key, training) =>
        this.finished ? this.withoutSkillPick(key, training) : undefined,
      asked: (skill, by = ANYONE) => {
        if (this.finished) return;
        const known = this.askers.get(skill);
        if (known !== by)
          this.askers.set(skill, known === undefined ? by : ANYONE);
      },
      ...(input.owned === undefined ? {} : { owned: input.owned }),
    };
  }

  /**
   * Phase B in application order: progression, variants, ancestry, heritage, background, patron deity, class (its
   * effects, subclass, class features), the feat stage, then the additional skills.
   *
   * Rules: Starfinder Player Core › Introduction › Character Creation
   * Modelling choice: the application order follows the creation steps; feats apply in slot order, a feat's own
   * slots and grants right after it (RULING-014).
   */
  run(): void {
    for (const [key, picks] of this.input.rootPicks)
      this.choicePicks.set(key, picks);
    const divine = this.kept(DIVINE_SKILL);
    if (divine.length > 0) {
      // The divine-skill slot opens only once a granted effect reads it; its picks stand until `recheck` judges them.
      this.choicePicks.set(
        DIVINE_SKILL,
        divine.map((e) => e.pick),
      );
      this.pickIndex.set(
        DIVINE_SKILL,
        divine.map((e) => e.index),
      );
    }
    if (this.input.progression !== undefined) {
      this.grant(
        this.input.progression,
        { entityId: this.input.progression.id },
        {},
      );
    }
    for (const v of this.input.variants) this.grant(v, { entityId: v.id }, {});
    for (const name of ["ancestry", "heritage", "background"])
      this.grantRoot(name);
    const { entities: worshipped, patron } = worship(this.state);
    if (patron !== undefined) this.grantRoot(undefined, patron);
    // Rules: Starfinder Player Core › Introduction › Character Creation › Step 10: Finishing Details › Deity
    // Modelling choice: other worshipped deities and philosophies apply no effects; they count as worshipped for
    // `HAS_ENTITY` and `HAS_KIND` (RULING-024).
    for (const e of worshipped) {
      if (e !== patron && !this.granted.has(e.id)) {
        this.granted.set(e.id, { entity: e, order: this.order++ });
      }
    }
    this.grantRoot("class");
    this.runFeatStage();
    this.runAdditionalSkills();
    this.finished = true;
  }

  private grantRoot(name: string | undefined, entity?: Entity): void {
    const pick =
      entity ??
      (() => {
        const p = this.choicePicks.get(`${CHARACTER}/${name}@1`)?.[0];
        return typeof p === "string" ? this.input.entities.get(p) : undefined;
      })();
    if (pick === undefined) return;
    this.grant(
      pick,
      { entityId: pick.id },
      { uncommonPick: pick.rarity > Rarity.COMMON },
    );
  }

  /**
   * Grants one instance of `entity`, opens its slots and applies its effects step by step (`STEPS`), each step in list
   * order, so a granted entity reads what its grantor gives wherever its grant is listed (BUILD-002, BUILD-020).
   */
  private grant(entity: Entity, owner: Owner, opts: GrantOptions): void {
    const fixedFeat =
      opts.placement !== undefined &&
      !opts.picked &&
      entity.body.case === "feat";
    const cycle = this.stack.includes(entity.id);
    if (fixedFeat && !cycle && this.repeatsFixedFeat(entity, opts.grantor))
      return;
    if (fixedFeat && opts.placement !== undefined) {
      this.placements.set(opts.placement, {
        check: featCheck(
          entity,
          owner,
          false,
          opts.ignorePrerequisites ?? false,
        ),
        featId: entity.id,
      });
      if (this.dropped.has(opts.placement)) return;
    }
    if (cycle) {
      this.problems.push(
        dataProblem(
          entity.id,
          `${show(entity.id)} is granted again through its own grants (${show([...this.stack, entity.id].join(" > "))}), a grant cycle; it grants nothing further.`,
        ),
      );
      return;
    }
    if (fixedFeat) this.fixedFeats.add(entity.id);
    if (entity.body.case === "item" && opts.grant?.separate !== true) {
      const key = this.copyKey(entity, opts);
      if (this.copyKeys.has(key)) return;
      this.copyKeys.add(key);
    }
    const own = this.distinctOwner(entity.id, owner, opts.collisionTag);
    if (opts.parent !== undefined) {
      this.grants.set(instanceKey(own), {
        grantor: opts.parent.owner,
        ...(opts.effectId === undefined ? {} : { effectId: opts.effectId }),
      });
    }
    const order = this.order++;
    this.byInstance.set(instanceKey(own), { owner: own, order });
    if (!this.granted.has(entity.id)) {
      this.granted.set(entity.id, {
        entity,
        ...(opts.grantor === undefined ? {} : { grantor: opts.grantor }),
        order,
        ...(own.via === undefined ? {} : { via: own.via }),
      });
    }
    const skipped =
      entity.body.case === "item" && this.addCopy(entity, owner, own, opts);
    const inst: Instance = {
      entity,
      owner: own,
      order,
      ...(opts.grantor === undefined ? {} : { grantor: opts.grantor }),
      ...(opts.placement === undefined ? {} : { placement: opts.placement }),
      ...(opts.parent === undefined ? {} : { parent: opts.parent }),
      uncommonPick: opts.uncommonPick ?? false,
      ...(skipped ? { skipped } : {}),
    };
    this.instances.push(inst);
    if (skipped) return;
    this.addTraits(entity);
    this.stack.push(entity.id);
    this.openSlots(inst);
    this.warnBoosts(entity);
    const instead = new Map<Effect, GrantEntity>();
    for (const step of STEPS) {
      for (const effect of entity.effects) {
        if (stepOf(effect) === step) this.applyEffect(inst, effect, instead);
        const grant = step === GRANT ? instead.get(effect) : undefined;
        if (grant !== undefined) this.grantFrom(inst, effect, grant);
      }
    }
    if (entity.body.case === "class")
      this.grantClassParts(inst, entity.body.value);
    if (entity.body.case === "progression")
      this.grantUnarmedAttacks(inst, entity.body.value.unarmedAttackIds);
    this.stack.pop();
  }

  /** What two grants of one item must share to give one copy: its own grade and the sets of picks that configure it. */
  private copyKey(entity: Entity, { grant, parent }: GrantOptions): string {
    const config = grant?.weaponConfig;
    const picks = [
      config?.damageTypeChoice,
      config?.groupChoice,
      config?.traitsChoice,
    ].map((id) =>
      id === undefined || id === "" || parent === undefined
        ? []
        : (this.choicePicks.get(ownerChoiceKey(parent.owner, id)) ?? [])
            .map((pick) => JSON.stringify(pick))
            .toSorted(compareStrings),
    );
    return JSON.stringify([entity.id, grant?.grade ?? 0, picks]);
  }

  /**
   * Records a copy of a granted item under its address, and tells whether the graph skips it. `owner` is the grant's
   * own, before a second instance under one `via` got another; no other copy of the item has that one.
   *
   * Rules: Starfinder Player Core › Classes › Solarian › Solarian Feats › 1st Level › Twin Weapons
   */
  private addCopy(
    entity: Entity,
    owner: Owner,
    own: Owner,
    { grant, parent }: GrantOptions,
  ): boolean {
    const grantor = parent?.owner ?? { entityId: CHARACTER };
    const first = `granted:${entity.id}`;
    const further = `${first}@${owner.via ?? grantor.entityId}`;
    const address =
      [first, further].find((a) => !this.copies.has(a)) ??
      `${first}@${own.via ?? grantor.entityId}`;
    const skipped = this.skip.has(address);
    this.copies.set(address, {
      address,
      entity,
      owner: own,
      grantor,
      ...(grant === undefined ? {} : { grant }),
      skipped,
    });
    return skipped;
  }

  /** The unarmed attacks every character has (BUILD-002). */
  private grantUnarmedAttacks(inst: Instance, ids: readonly string[]): void {
    for (const id of ids) {
      const e = this.input.entities.get(id);
      if (e === undefined) this.missing(inst.entity.id, id);
      else
        this.grant(e, viaOf(e.id, inst.owner.via), {
          grantor: inst.entity.id,
          parent: inst,
          collisionTag: `${inst.entity.id}/unarmed-attacks`,
        });
    }
  }

  /**
   * Whether a fixed grant of feat `entity` repeats an earlier fixed grant that applies: the same feat without
   * `repeatable`, or a second lineage feat. Such a grant is one `data` warning and gives nothing; a pick of either
   * feat is the problem instead (`checkPicks`).
   *
   * Rules: Starfinder Player Core › Ancestries & Backgrounds › Versatile Heritages › Playing a Versatile Heritage › Lineage Feats
   * Modelling choice: a feat without `repeatable` is taken at most once (RULING-013), and of two fixed grants the
   * first in application order applies.
   */
  private repeatsFixedFeat(
    entity: Entity,
    grantor: string | undefined,
  ): boolean {
    const by = grantor === undefined ? "" : ` by ${show(grantor)}`;
    let message: string | undefined;
    if (
      entity.body.case === "feat" &&
      !entity.body.value.repeatable &&
      this.fixedFeats.has(entity.id)
    ) {
      message = `${show(entity.id)} is granted again${by}; a feat that is not repeatable is taken at most once, so this grant gives nothing.`;
    } else if (
      isLineageFeat(entity, this.state) &&
      [...this.fixedFeats].some(
        (id) =>
          id !== entity.id &&
          isLineageFeat(this.input.entities.get(id), this.state),
      )
    ) {
      message = `${show(entity.id)} is granted${by} as a second lineage feat; a character has at most one, so this grant gives nothing.`;
    }
    if (message === undefined) return false;
    this.problems.push(dataProblem(entity.id, message, undefined, "warning"));
    return true;
  }

  /**
   * The owner of a new instance: `owner`, unless an instance of the same entity already has that `via` (two fixed
   * grants under one nearest choice, or two grants of one picked item), when the grant's `<grantor>/<effect id>@1`
   * extends the `via` so the two instances' choice keys differ.
   *
   * Modelling choice: the first instance in application order keeps the plain `via`, so the keys are deterministic.
   */
  private distinctOwner(
    entityId: string,
    owner: Owner,
    tag: string | undefined,
  ): Owner {
    let o = owner;
    if (this.owners.has(instanceKey(o)) && tag !== undefined) {
      const base = owner.via === undefined ? "" : `${owner.via}>`;
      o = { entityId, via: `${base}${tag}@1` };
      for (let n = 2; this.owners.has(instanceKey(o)); n++)
        o = { entityId, via: `${base}${tag}-${n}@1` };
    }
    this.owners.add(instanceKey(o));
    return o;
  }

  /**
   * Self traits and feat-pool traits.
   *
   * Rules: Starfinder Player Core › Ancestries & Backgrounds › Ancestry Entries › Ancestry Feats
   * Rules: Starfinder Player Core › Ancestries & Backgrounds › Versatile Heritages › Playing a Versatile Heritage
   */
  private addTraits(entity: Entity): void {
    const b = entity.body;
    if (b.case === "ancestry" || b.case === "heritage" || b.case === "class") {
      for (const t of entity.traits) this.selfTraits.add(traitName(t.name));
    }
    if (b.case === "ancestry" || b.case === "heritage")
      for (const t of b.value.featTraits) this.featPoolTraits.add(traitName(t));
  }

  /** Opens and judges every slot of `inst`, again while a judged pick changes another of its slots. */
  private openSlots(inst: Instance): void {
    const { entity, owner } = inst;
    const seen = new Set<string>();
    let previous: string | undefined;
    let result = entitySlots(entity.id, this.state, owner.via);
    for (let i = 0; i <= result.defs.length + 1; i++) {
      for (const def of result.defs) {
        this.judge(def);
        seen.add(def.key);
      }
      const signature = result.defs
        .map((d) => `${d.key}=${JSON.stringify(this.choicePicks.get(d.key))}`)
        .join("\n");
      if (signature === previous) break;
      previous = signature;
      result = entitySlots(entity.id, this.state, owner.via);
    }
    const live = new Set(result.defs.map((d) => d.key));
    for (const key of seen) {
      if (!live.has(key)) this.closeSlot(key);
    }
    for (const def of result.defs) this.defs.set(def.key, def);
    this.problems.push(...result.problems);
    for (const { key } of result.problems)
      if (key !== undefined) this.faulty.add(key);
  }

  /**
   * Opens or closes the slot that conditional `effect` of `inst` gives, when its step comes, on what the effects
   * before it gave (BUILD-002). A choice set opens before every effect, and `train` opens a replacement slot.
   */
  private updateSlot({ entity, owner }: Instance, effect: Effect): void {
    const kind = effect.kind.case;
    const replaces = kind === "grantProficiency";
    if (
      effect.when === undefined ||
      !(
        replaces ||
        kind === "grantFeatSlot" ||
        kind === "grantLanguage" ||
        kind === "grantSanctification"
      )
    )
      return;
    const key = ownerChoiceKey(owner, effect.id);
    const open = this.defs.has(key);
    if (replaces && !open) return;
    const { defs, problems } = entitySlots(
      entity.id,
      this.state,
      owner.via,
      effect.id,
    );
    const def = defs[0];
    if (def === undefined) {
      if (open) this.closeSlot(key);
    } else if (!open) this.judge(def);
    for (const p of problems) {
      if (this.faulty.has(key)) continue;
      this.problems.push(p);
      this.faulty.add(key);
    }
  }

  private closeSlot(key: string): void {
    this.setPicks(key, []);
    this.choicePicks.delete(key);
    this.defs.delete(key);
    this.keyProblems.delete(key);
    this.pickIndex.delete(key);
  }

  private setPicks(key: string, picks: readonly Pick[]): void {
    // By value: a preset gives new picks each time its slot is worked out.
    const now = new Set(picks.map(pickKey));
    const earlier = this.choicePicks.get(key) ?? [];
    if (earlier.some((pick) => !now.has(pickKey(pick)))) this.pickWent = true;
    this.choicePicks.set(key, picks);
  }

  /** The stored picks of `key` that no earlier rerun excluded, with their stored index. */
  private kept(key: string): { pick: Pick; index: number }[] {
    const ex = this.excluded.get(key);
    return (this.input.stored.get(key) ?? [])
      .map((pick, index) => ({ pick, index }))
      .filter(({ index }) => ex?.has(index) !== true);
  }

  /** Judges the stored picks of `def` on the state so far; the applying ones go into `choicePicks`. */
  private judge(def: SlotDef): void {
    const kept = this.kept(def.key);
    const r = checkPicks(
      choiceOf(def),
      kept.map((e) => e.pick),
      { ...this.state, ranksPending: true },
      kept.map((e) => e.index),
    );
    const problems = r.problems.map((p) =>
      p.pick === undefined ? p : { ...p, pick: kept[p.pick]?.index ?? p.pick },
    );
    for (const p of this.excluded.get(def.key)?.values() ?? [])
      problems.push(p);
    let entries: { pick: Pick; index: number }[];
    if (def.preset !== undefined)
      entries = r.legal.map((pick, index) => ({ pick, index }));
    else {
      const bad = new Set(r.problems.map((p) => p.pick));
      // A pick of an entry whose item is missing has no problem of its own, and does not apply either.
      const legal = new Set(r.legal);
      entries = kept.filter((e, i) => !bad.has(i) && legal.has(e.pick));
    }
    const applying = entries.filter(({ pick, index }) => {
      const p = pickPlacementOf(this.input.entities, def, pick, index);
      if (p === undefined) return true;
      this.placements.set(p.placement, p.info);
      return !this.dropped.has(p.placement);
    });
    this.setPicks(
      def.key,
      applying.map((e) => e.pick),
    );
    this.pickIndex.set(
      def.key,
      applying.map((e) => e.index),
    );
    this.keyProblems.set(def.key, problems);
    this.defs.set(def.key, def);
  }

  /**
   * Reports the first attribute boost effect of an entity that has none in phase A, once per entity.
   *
   * Modelling choice: at level 1 only the ancestry, heritage, background, class and patron deity boost attributes
   * (RULING-015).
   */
  private warnBoosts(entity: Entity): void {
    const effect = entity.effects.find(
      (e) => e.kind.case === "attributeBoosts",
    );
    if (
      effect === undefined ||
      this.input.phaseA.has(entity.id) ||
      this.boostWarned.has(entity.id)
    )
      return;
    this.boostWarned.add(entity.id);
    this.problems.push(
      dataProblem(
        entity.id,
        `${show(entity.id)} has an attribute boost effect, ${show(effect.id)}; at 1st level only the ancestry, heritage, background, class and patron deity boost attributes, so it does not apply.`,
      ),
    );
  }

  /** Applies `effect`; `instead` takes what a redundant training grants, for the grants' step. */
  private applyEffect(
    inst: Instance,
    effect: Effect,
    instead: Map<Effect, GrantEntity>,
  ): void {
    const { entity, owner } = inst;
    const k = effect.kind;
    this.updateSlot(inst, effect);
    if (!effectApplies(effect, this.state, owner)) return;
    const given = { source: entity.id, order: inst.order, owner };
    switch (k.case) {
      case "grantProficiency":
        this.train(inst, effect, k.value, instead);
        break;
      case "weaponFamiliarity":
        this.weaponFamiliarity.push({ matches: k.value.weapon, ...given });
        break;
      case "armorFamiliarity":
        this.armorFamiliarity.push({ matches: k.value.armor, ...given });
        break;
      case "mirrorProficiency": {
        const { from, to, minRank, classFeaturesOnly } = k.value;
        if (from === undefined || to === undefined) break;
        this.mirrors.push({
          from,
          to,
          minRank: trainingRank(minRank) ?? 1,
          classFeaturesOnly,
          ...given,
        });
        break;
      }
      case "setSize": {
        const size = changedSize(this.state, k.value);
        if (size !== undefined)
          this.sizes.push({ size, source: entity.id, order: inst.order });
        break;
      }
      case "grantHands": {
        const part = handPart(k.value, entity.id, inst.order);
        if (part !== undefined) this.hands.push(part);
        break;
      }
      case "grantEntity":
        this.grantFrom(inst, effect, k.value);
        break;
      case "grantSense":
        this.addId(k.value.senseId, inst.order);
        break;
      case "setSpeed":
        this.addId(k.value.movementId, inst.order);
        break;
      case "grantLanguage":
        for (const id of k.value.fixed) this.addId(id, inst.order);
        for (const p of this.choicePicks.get(
          ownerChoiceKey(owner, effect.id),
        ) ?? []) {
          if (typeof p === "string") this.addId(p, inst.order);
        }
        break;
      case "grantFeatPool":
        // Rules: Starfinder Player Core › Feats › Adopted Ancestry
        for (const t of k.value.traits) this.featPoolTraits.add(traitName(t));
        if (k.value.fromChoice !== "") {
          for (const p of this.choicePicks.get(
            ownerChoiceKey(owner, k.value.fromChoice),
          ) ?? []) {
            const a =
              typeof p === "string" ? this.input.entities.get(p) : undefined;
            if (a?.body.case === "ancestry") {
              for (const t of a.body.value.featTraits)
                this.featPoolTraits.add(traitName(t));
            }
          }
        }
        break;
      case "grantSanctification":
        // Rules: Starfinder Player Core › Introduction › Religion › Deities › Sanctification
        for (const p of this.choicePicks.get(
          ownerChoiceKey(owner, effect.id),
        ) ?? []) {
          if (
            typeof p === "object" &&
            "option" in p &&
            (p.option === "holy" || p.option === "unholy")
          )
            this.selfTraits.add(p.option);
        }
        break;
      case "grantFeatSlot": {
        if (k.value.level > this.state.level) break;
        const key = ownerChoiceKey(owner, effect.id);
        if (!this.defs.has(key)) break;
        const run = (): void => this.grantPicks(key, inst, {});
        if (this.featStage) run();
        else
          this.deferred.push({
            rank: slotRank(inst, k.value.category),
            key,
            run,
          });
        break;
      }
      default:
        break;
    }
  }

  private addId(id: string, order: number): void {
    if (id !== "" && !this.grantedIds.has(id)) this.grantedIds.set(id, order);
  }

  /**
   * A proficiency grant's trainings; a skill a training applied before it already gives at its rank or better is
   * redundant, and its `onRedundant` decides what replaces it (BUILD-014).
   *
   * Rules: Starfinder Player Core › Skills
   * Rules: Starfinder Player Core › Ancestries & Backgrounds › Pahtra › Pahtra Ancestry Feats › 1st Level › Harmonic Sensitivity
   * Modelling choice: a redundant `CHOOSE_SKILL` training is replaced by the slot's picks (RULING-001); `NONE` or
   * unset gives nothing in its place (RULING-019).
   */
  private train(
    inst: Instance,
    effect: Effect,
    gp: GrantProficiency,
    instead: Map<Effect, GrantEntity>,
  ): void {
    const rank = trainingRank(gp.rank);
    if (rank === undefined) return;
    const push = (selector: string, choice?: string): void => {
      this.trainings.push({
        selector,
        rank,
        source: inst.entity.id,
        order: inst.order,
        ...(choice === undefined ? {} : { choice }),
      });
    };
    const gear =
      gp.selector === undefined ? undefined : gearSelector(gp.selector);
    if (gear !== undefined) {
      this.gearTrainings.push({
        ...gear,
        rank,
        source: inst.entity.id,
        order: inst.order,
        owner: inst.owner,
      });
      return;
    }
    if (gp.selector?.target !== SelectorTarget.SKILL) {
      const key =
        gp.selector === undefined ? undefined : trainingKey(gp.selector);
      if (key !== undefined) push(key);
      return;
    }
    const key = ownerChoiceKey(inst.owner, effect.id);
    const redundant = redundantBefore(gp, inst.entity, this.state, inst.owner);
    this.redundant.set(key, redundant);
    for (const k of grantedSkills(gp, inst.entity, this.state, inst.owner))
      push(k);
    if (redundant.length === 0) return;
    if (gp.onRedundant === OnRedundant.CHOOSE_SKILL) {
      // The instance's slots opened before its effects applied, so a training that one of them gives already is
      // redundant only now: the slot opens, or takes its count, here.
      const def = entitySlots(
        inst.entity.id,
        this.state,
        inst.owner.via,
        effect.id,
      ).defs[0];
      if (def !== undefined) {
        this.judge(def);
        this.defs.set(key, def);
      }
      if (!namesChoice(inst.entity, effect.id)) this.trainOnly.add(key);
      for (const p of this.choicePicks.get(key) ?? []) {
        const k = skillPickKey(p);
        if (k !== undefined) push(k, key);
      }
    } else if (
      gp.onRedundant === OnRedundant.GRANT_ENTITY &&
      gp.redundantGrant !== undefined
    ) {
      instead.set(effect, gp.redundantGrant);
    }
  }

  /** The entities a `GrantEntity` grants: its fixed id, or the picks of a local choice. */
  private grantFrom(inst: Instance, effect: Effect, g: GrantEntity): void {
    if (g.source.case === "entityId") {
      const e = this.input.entities.get(g.source.value);
      if (e === undefined) {
        this.missing(inst.entity.id, g.source.value);
        return;
      }
      this.grant(e, viaOf(e.id, inst.owner.via), {
        grantor: inst.entity.id,
        parent: inst,
        ...(e.body.case === "feat"
          ? {
              placement: grantedPlacement(
                inst.placement ?? inst.entity.id,
                effect.id,
                0,
              ),
            }
          : {}),
        ignorePrerequisites: g.ignorePrerequisites,
        effectId: effect.id,
        collisionTag: `${inst.entity.id}/${effect.id}`,
        grant: g,
      });
    } else if (g.source.case === "choiceId") {
      this.grantPicks(ownerChoiceKey(inst.owner, g.source.value), inst, {
        effectId: effect.id,
        grant: g,
      });
    }
  }

  private missing(grantor: string, id: string): void {
    if (this.input.gaps.has(id)) return;
    this.problems.push(
      dataProblem(
        grantor,
        `${show(grantor)} grants ${show(id)}, which is not in the ruleset.`,
      ),
    );
  }

  /** Grants the entity picks of choice `key`, each with that key as its `via` (or none, for a subclass slot). */
  private grantPicks(
    key: string,
    parent: Instance | undefined,
    opts: { noVia?: boolean; effectId?: string; grant?: GrantEntity },
  ): void {
    const picks = this.choicePicks.get(key) ?? [];
    const indices = this.pickIndex.get(key) ?? [];
    picks.forEach((pick, i) => {
      if (typeof pick !== "string") return;
      const e = this.input.entities.get(pick);
      if (e === undefined) return;
      this.grant(
        e,
        opts.noVia === true ? { entityId: e.id } : { entityId: e.id, via: key },
        {
          ...(parent === undefined
            ? {}
            : { grantor: parent.entity.id, parent }),
          ...(e.body.case === "feat"
            ? { placement: pickPlacement(key, indices[i] ?? i) }
            : {}),
          ...(e.body.case === "item" &&
          parent !== undefined &&
          opts.effectId !== undefined
            ? { collisionTag: `${parent.entity.id}/${opts.effectId}` }
            : {}),
          picked: true,
          uncommonPick: e.rarity > Rarity.COMMON,
          ...(opts.effectId === undefined ? {} : { effectId: opts.effectId }),
          ...(opts.grant === undefined ? {} : { grant: opts.grant }),
        },
      );
    });
  }

  /**
   * A class's subclass picks, then its class features at level ≤ 1 in advancement order.
   *
   * Rules: Starfinder Player Core › Classes › Reading Class Entries › Class Features
   */
  private grantClassParts(
    inst: Instance,
    body: {
      subclassSlots: readonly { id: string; level: number }[];
      advancement: readonly { level: number; featureIds: readonly string[] }[];
    },
  ): void {
    for (const sub of body.subclassSlots) {
      if (sub.level > this.state.level) continue;
      this.grantPicks(ownerChoiceKey(inst.owner, sub.id), inst, {
        noVia: true,
      });
    }
    // Each level-1 class feature has its own placement index, so dropping one feat drops no other.
    let n = 0;
    for (const adv of body.advancement) {
      if (adv.level > this.state.level) continue;
      for (const id of adv.featureIds) {
        const index = n++;
        const e = this.input.entities.get(id);
        if (e === undefined) {
          this.missing(inst.entity.id, id);
          continue;
        }
        this.grant(e, viaOf(e.id, inst.owner.via), {
          grantor: inst.entity.id,
          parent: inst,
          ...(e.body.case === "feat"
            ? {
                placement: grantedPlacement(
                  inst.placement ?? inst.entity.id,
                  "advancement",
                  index,
                ),
              }
            : {}),
          collisionTag: `${inst.entity.id}/advancement`,
        });
      }
    }
  }

  /**
   * The feat stage: the feat slots opened so far and the progression's, in slot order (ancestry, background-granted,
   * class, skill, general, variant, then the rest; `featStageOrder`), each feat followed by its own slots and grants.
   */
  private runFeatStage(): void {
    this.featStage = true;
    const items = [...this.deferred];
    for (const def of characterSlots(this.state).defs) {
      const category = characterFeatCategory(def.slot);
      if (category === undefined) continue;
      const key = def.key;
      items.push({
        rank: categoryRank(category),
        key,
        run: () => {
          const now = characterSlots(this.state).defs.find(
            (d) => d.key === key,
          );
          if (now === undefined) return;
          this.judge(now);
          this.grantPicks(key, undefined, {});
        },
      });
    }
    for (const item of featStageOrder(items)) item.run();
  }

  /** `character/additional-skills`, last in the order: each pick is trained. */
  private runAdditionalSkills(): void {
    const def = characterSlots(this.state).defs.find(
      (d) => d.key === ADDITIONAL_SKILLS,
    );
    if (def === undefined) return;
    this.judge(def);
    const order = this.order++;
    for (const p of this.choicePicks.get(ADDITIONAL_SKILLS) ?? []) {
      const k = skillPickKey(p);
      if (k !== undefined)
        this.trainings.push({
          selector: k,
          rank: 1,
          source: CHARACTER,
          order,
          choice: ADDITIONAL_SKILLS,
        });
    }
  }

  /** The stored index of the applying pick of skill slot `key` that gives `training`. */
  private skillPickIndex(key: string, training: string): number | undefined {
    const at = (this.choicePicks.get(key) ?? []).findIndex(
      (p) => skillPickKey(p) === training,
    );
    return this.pickIndex.get(key)?.[at];
  }

  /**
   * `State.withoutSkillPick` on the final state, by running the walk again. The other stored picks that do not apply
   * stay out of the rerun: a pick refused because of this one must not come back and refuse it. The additional skills
   * need no rerun: they are the walk's last step, so nothing the graph grants can read them. Nor does the pick of a
   * replacement slot when nothing but the slot's own judgement read, while the walk granted, whether its skill is
   * trained: then only the training goes. A pick that applied only for a while stays out of the rerun from the start, so
   * with one, every pick is judged by the rerun.
   */
  private withoutSkillPick(key: string, training: string): State | undefined {
    if (key === ADDITIONAL_SKILLS) return undefined;
    if (
      !this.pickWent &&
      this.trainOnly.has(key) &&
      (this.askers.get(training) ?? key) === key
    )
      return undefined;
    const index = this.skillPickIndex(key, training);
    if (index === undefined) return undefined;
    const place = `${index}:${key}`;
    let without = this.withoutPick.get(place);
    if (without === undefined) {
      const refused: BuildProblem = {
        kind: "illegal-pick",
        severity: "error",
        key,
        pick: index,
        message: "",
      };
      const excluded = new Map(
        [...this.input.stored].map(([k, picks]) => {
          const applying = this.pickIndex.get(k) ?? [];
          const out = picks
            .map((_, i) => i)
            .filter((i) => !applying.includes(i) || (k === key && i === index));
          return [k, new Map(out.map((i) => [i, refused]))];
        }),
      );
      without = settledWalk(this.input, this.dropped, excluded).state;
      this.withoutPick.set(place, without);
    }
    return without;
  }

  /**
   * The applying picks the final state refuses, by key and stored index, with the problem it gives. Picks of skill
   * slots come last and one at a time, the latest in application order first: leaving one out can make the others
   * legal (BUILD-014). `ofSkill` says that it is such a pick.
   */
  recheck(): { readonly refused: Exclusions; readonly ofSkill: boolean } {
    const refused = this.refusedPicks();
    const given = this.trainings.flatMap(({ choice, selector }) =>
      choice === undefined ? [] : [{ key: choice, selector }],
    );
    const skillSlots = new Set(given.map(({ key }) => key));
    const others = new Map(
      [...refused].filter(([key]) => !skillSlots.has(key)),
    );
    if (others.size > 0) return { refused: others, ofSkill: false };
    for (const { key, selector } of given.toReversed()) {
      const index = this.skillPickIndex(key, selector);
      const problem =
        index === undefined ? undefined : refused.get(key)?.get(index);
      if (index !== undefined && problem !== undefined)
        return {
          refused: new Map([[key, new Map([[index, problem]])]]),
          ofSkill: true,
        };
    }
    return { refused: new Map(), ofSkill: false };
  }

  private refusedPicks(): Map<string, Map<number, BuildProblem>> {
    const found = new Map<string, Map<number, BuildProblem>>();
    const keys = [...this.defs.keys()];
    const divine = characterSlots(this.state).defs.find(
      (d) => d.key === DIVINE_SKILL,
    );
    if (divine !== undefined && this.pickIndex.has(DIVINE_SKILL)) {
      this.defs.set(DIVINE_SKILL, divine);
      keys.push(DIVINE_SKILL);
    }
    for (const key of keys) {
      const def = this.defs.get(key);
      if (def === undefined) continue;
      const kept = this.kept(key);
      const applying = new Set(this.pickIndex.get(key) ?? []);
      const r = checkPicks(
        choiceOf(def),
        kept.map((e) => e.pick),
        this.state,
        kept.map((e) => e.index),
      );
      for (const p of r.problems) {
        const index = p.pick === undefined ? undefined : kept[p.pick]?.index;
        if (
          index === undefined ||
          !applying.has(index) ||
          p.kind === "orphaned-pick"
        )
          continue;
        const m = found.get(key) ?? new Map<number, BuildProblem>();
        m.set(index, { ...p, pick: index });
        found.set(key, m);
      }
    }
    return found;
  }

  /** One problem for each entity the run reached, a dropped feat included, that holds a term BUILD-020 rejects. */
  private badGearTerms(): BuildProblem[] {
    const reached = new Map<string, Entity>();
    for (const { entity } of this.instances) reached.set(entity.id, entity);
    for (const { featId } of this.placements.values()) {
      const feat =
        featId === undefined ? undefined : this.input.entities.get(featId);
      if (feat !== undefined) reached.set(feat.id, feat);
    }
    return [...reached.values()]
      .filter(hasBadGearTerm)
      .map(({ id }) =>
        dataProblem(
          id,
          `${show(id)} has a weapon or armor proficiency condition that does not name only categories or only items, so it is never met.`,
        ),
      );
  }

  result(): GraphRun {
    const problems = [...this.problems];
    for (const ps of this.keyProblems.values()) problems.push(...ps);
    problems.push(...this.badGearTerms());
    return {
      state: this.state,
      instances: this.instances,
      defs: [...this.defs.values()].filter((d) => d.grantor !== CHARACTER),
      problems,
      placements: this.placements,
    };
  }
}

const strings = new WeakMap<Entity, ReadonlyMap<string, number>>();

/** How often each string stands in the data of `entity`. */
function stringsOf(entity: Entity): ReadonlyMap<string, number> {
  const known = strings.get(entity);
  if (known !== undefined) return known;
  const found = new Map<string, number>();
  const rest: unknown[] = [entity];
  for (let v = rest.pop(); v !== undefined; v = rest.pop()) {
    if (typeof v === "string") found.set(v, (found.get(v) ?? 0) + 1);
    else if (typeof v === "object" && v !== null)
      rest.push(...Object.values(v).filter((e) => e !== undefined));
  }
  strings.set(entity, found);
  return found;
}

/**
 * Whether the data of `entity` names its effect `id` anywhere but as the effect's own id, so that something can read
 * the picks of its slot. An entity's data names only its own choices.
 */
const namesChoice = (entity: Entity, id: string): boolean =>
  (stringsOf(entity).get(id) ?? 0) > 1;

function viaOf(entityId: string, via: string | undefined): Owner {
  return via === undefined ? { entityId } : { entityId, via };
}
