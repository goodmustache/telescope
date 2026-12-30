/**
 * The effects that apply once the owned items are placed (BUILD-029, BUILD-037): those of the items the grant graph
 * left out, and those of granted entities whose `when` reads the loadout.
 */

import {
  Activation,
  type Effect,
  type GrantProficiency,
  OnRedundant,
  type TemporaryLimit,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { SelectorTarget } from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";

import type { EffectiveItem } from "./effective.ts";
import { compareStrings, trainingKey } from "./keys.ts";
import { type EvalContext, type Loadout, loadoutBefore } from "./loadout.ts";
import { type Address, ownerOf } from "./owned.ts";
import type { ModifierSource } from "./pipeline.ts";
import { isActive, isWhile } from "./place.ts";
import { evaluate, readsLoadout, trainingRank } from "./predicate.ts";
import { expressionProblems } from "./problems.ts";
import {
  choosesReplacement,
  dataProblem,
  effectLimit,
  grantedSkills,
  ofEffect,
  readsOf,
  redundantSkills,
  show,
  topicLimit,
} from "./slots.ts";
import {
  firstItemOrder,
  instanceKey,
  instanceOrder,
  type Owner,
  type State,
  stricter,
  limitedTo,
  type Training,
} from "./state.ts";
import { type GearTraining, gearSelector, keyedTrainings } from "./training.ts";
import type { BuildProblem } from "./types.ts";

export interface Activated {
  readonly sources: readonly ModifierSource[];
  /** What the sources train: it raises the ranks the sheet shows and nothing else. */
  readonly itemTrainings: readonly Training[];
  readonly gearTrainings: readonly GearTraining[];
  readonly problems: readonly BuildProblem[];
}

/** What only the grant graph can apply. Attribute boosts of granted entities are the graph's problem (BUILD-009). */
const NEEDS_GRAPH: ReadonlySet<Effect["kind"]["case"]> = new Set([
  "grantEntity",
  "grantFeatSlot",
  "grantFeatPool",
  "attributeBoosts",
  "grantSanctification",
  "setSize",
  "weaponFamiliarity",
  "armorFamiliarity",
  "mirrorProficiency",
] as const);

/** Whether the effect opens a choice of its own (BUILD-014). */
const opensChoice = ({ kind }: Effect): boolean =>
  kind.case === "choiceSet" ||
  (kind.case === "grantLanguage" && kind.value.choiceCount !== undefined);

const cannotApply = (entityId: string, effect: Effect): BuildProblem =>
  ofEffect(
    effect,
    dataProblem(
      entityId,
      `Effect ${show(effect.id)} of ${show(entityId)} is of a kind (${show(effect.kind.case)}) that cannot apply there, so it does nothing.`,
      undefined,
      "warning",
    ),
  );

/** A skill grant that replaces a redundant training with something else, and what it trains. */
interface ReplacedGrant {
  readonly effect: Effect;
  readonly grant: GrantProficiency;
  readonly entity: Entity;
  readonly owner: Owner;
  readonly order: number;
  readonly trained: readonly Training[];
}

/**
 * The limit of what `owner` gives: that of its instance, or for a part built into a granted item that of the item, whose
 * address the part's extends (BUILD-058).
 */
function giverLimit(
  { instances, copies }: State,
  owner: Owner,
  item: Address | undefined,
): TemporaryLimit | undefined {
  const known = instances?.get(instanceKey(owner));
  if (known !== undefined || item === undefined) return known?.temporary;
  for (
    let end = item.lastIndexOf("+");
    end > 0;
    end = item.lastIndexOf("+", end - 1)
  ) {
    const whole = copies?.get(item.slice(0, end));
    if (whole !== undefined)
      return instances?.get(instanceKey(whole.owner))?.temporary;
  }
  return undefined;
}

/** One warning for an entity that isn't an item and has an effect that waits for how an item is worn or held (BUILD-029). */
export const whileProblems = ({ id, body, effects }: Entity): BuildProblem[] =>
  body.case !== "item" && effects.some(isWhile)
    ? [
        dataProblem(
          id,
          `${show(id)} has an effect that applies only while an item is worn, wielded, held or invested, but it isn't an item, so the effect does nothing.`,
          undefined,
          "warning",
        ),
      ]
    : [];

/** Collects the sources that hold and what they train. */
class Collector {
  readonly sources: ModifierSource[] = [];
  readonly itemTrainings: Training[] = [];
  readonly gearTrainings: GearTraining[] = [];
  readonly problems: BuildProblem[] = [];
  private readonly replaced: ReplacedGrant[] = [];

  /** `earlier` are the trainings that others than the graph gave before these sources. */
  constructor(
    private readonly state: State,
    private readonly earlier: readonly Training[] = [],
  ) {}

  /** Whether the effect's expressions can be computed with `ctx`; reports the ones that can't. */
  computes(
    entityId: string,
    effect: Effect,
    owner: Owner,
    ctx: EvalContext,
  ): boolean {
    const faults = expressionProblems(
      this.state,
      [{ entity: { id: entityId, effects: [effect] }, owner }],
      [],
      ctx,
    );
    this.problems.push(...faults);
    return faults.length === 0;
  }

  /** Adds `source`, which belongs to `owner`; a proficiency grant that always holds trains. */
  add(source: ModifierSource, owner: Owner, entity: Entity): void {
    this.sources.push(source);
    const { effect, truth, order } = source;
    if (truth !== true || effect.activation === Activation.TOGGLED) return;
    if (effect.kind.case !== "grantProficiency") return;
    const { selector } = effect.kind.value;
    const rank = trainingRank(effect.kind.value.rank);
    if (rank === undefined || selector === undefined) return;
    const limit = stricter(
      giverLimit(this.state, owner, source.item),
      effectLimit(entity, effect, this.state, owner),
    );
    const training = {
      rank,
      source: source.source,
      order,
      ...(source.unverified ? { unverified: true } : {}),
    };
    const gear = gearSelector(selector);
    if (gear !== undefined) {
      this.gearTrainings.push({
        ...gear,
        ...training,
        owner,
        ...limitedTo(limit),
      });
      return;
    }
    const grant = effect.kind.value;
    const keys =
      selector.target === SelectorTarget.SKILL
        ? grantedSkills(grant, entity, this.state, owner)
        : [trainingKey(selector)];
    const trained = keys.flatMap((key) =>
      key === undefined
        ? []
        : [
            {
              selector: key,
              ...training,
              ...limitedTo(
                stricter(
                  limit,
                  topicLimit(grant, key, entity, this.state, owner),
                ),
              ),
            },
          ],
    );
    this.itemTrainings.push(...trained);
    if (
      selector.target === SelectorTarget.SKILL &&
      (choosesReplacement(grant) ||
        grant.onRedundant === OnRedundant.GRANT_ENTITY)
    )
      this.replaced.push({ effect, grant, entity, owner, order, trained });
  }

  /**
   * Reports the skill grants that would replace a training the character has already: only the graph can do that. Of
   * two that train the same skill, the later by owner is redundant.
   */
  judgeRedundant(): void {
    const { state } = this;
    const pending = new Set(this.replaced.flatMap((r) => r.trained));
    const held = [
      ...this.earlier,
      ...this.itemTrainings.filter((t) => !pending.has(t)),
    ];
    const byOwner = this.replaced.toSorted((a, b) =>
      compareStrings(instanceKey(a.owner), instanceKey(b.owner)),
    );
    for (const { effect, grant, entity, owner, order, trained } of byOwner) {
      const before = [...keyedTrainings(state, order), ...held];
      if (redundantSkills(grant, entity, state, owner, before).length > 0)
        this.problems.push(
          ofEffect(
            effect,
            dataProblem(
              entity.id,
              `Effect ${show(effect.id)} of ${show(entity.id)} trains a skill that is trained already, and what should replace it cannot apply there.`,
              undefined,
              "warning",
            ),
          ),
        );
      held.push(...trained);
    }
  }
}

/**
 * The effects of the owned items that the graph didn't apply, each by its item's state: every effect of an item the
 * graph left out, and the `WHILE_*` effects of the others.
 *
 * Rules: Starfinder Player Core › Equipment › Magic Items › Investing Magic Items
 * Rules: Starfinder Player Core › Equipment › Items and Sizes › Wielding Items
 * Modelling choice: `WHILE_EQUIPPED` merges worn, held and carried, so it applies in every state of an item the
 * character has with them. In a storage slot it doesn't, unless the effect or the slot says otherwise (RULING-021).
 *
 * `inGraph` are the entities that the graph applies, which has reported their attribute boosts, and `earlier` is
 * what `applyLoadout` trained. The items at `unverified` stand unverified, and so does what they give.
 */
export function activate(
  items: ReadonlyMap<Address, EffectiveItem>,
  state: State,
  loadout: Loadout,
  inGraph: ReadonlySet<string> = new Set(),
  earlier: readonly Training[] = [],
  unverified: ReadonlySet<Address> = new Set(),
): Activated {
  const out = new Collector(state, earlier);
  const ctx: EvalContext = { loadout };
  const first = firstItemOrder(state);
  [...items.values()].forEach(({ placed: item }, index) => {
    const { entity } = item;
    if (entity === undefined) return;
    const owner = ownerOf(item, state);
    const before = instanceOrder(state, owner);
    const active = item.placed && !item.notComputed;
    for (const effect of item.effects) {
      if (item.viaGraph && !isWhile(effect)) continue;
      if (effect.kind.case === "attributeBoosts" && inGraph.has(entity.id))
        continue;
      if (
        NEEDS_GRAPH.has(effect.kind.case) ||
        (item.viaGraph && opensChoice(effect))
      ) {
        out.problems.push(cannotApply(entity.id, effect));
        continue;
      }
      if (!out.computes(entity.id, effect, owner, ctx)) continue;
      if (!active || !isActive(effect, item)) continue;
      const { when } = effect;
      out.add(
        {
          effect,
          source: entity.id,
          truth:
            when === undefined || evaluate(when, state, before, owner, ctx),
          unverified: unverified.has(item.address),
          order: item.viaGraph ? before : first + index,
          item: item.address,
          siblings: item.effects,
          ctx,
          ...(when === undefined ? {} : { when }),
          ...(owner.via === undefined ? {} : { via: owner.via }),
        },
        owner,
        { ...entity, effects: [...item.effects] },
      );
    }
  });
  out.judgeRedundant();
  return out;
}

/**
 * The sources of granted entities with the loadout: the ones whose `when` reads it are judged again, and what they
 * then train is collected. Each reads the hands from before its own instance (BUILD-032). Every expression is judged
 * here, with the loadout it is computed with.
 *
 * `phaseA` are the entities whose attribute boosts phase A applies: no other stage reports theirs. A source that
 * `stands` says doesn't is judged and adds nothing.
 */
export function applyLoadout(
  granted: readonly ModifierSource[],
  state: State,
  loadout: Loadout,
  phaseA: ReadonlySet<string> = new Set(),
  stands: (source: ModifierSource) => boolean = () => true,
): Activated {
  const out = new Collector(state);
  const contexts = new Map<number, EvalContext>();
  for (const source of granted) {
    const { effect, order, via, when } = source;
    let ctx = contexts.get(order);
    if (ctx === undefined) {
      ctx = { loadout: loadoutBefore(loadout, state, order) };
      contexts.set(order, ctx);
    }
    const owner: Owner = {
      entityId: source.source,
      ...(via === undefined ? {} : { via }),
    };
    if (when === undefined || !readsLoadout(when)) {
      // The sheet leaves out a value that can't be computed.
      out.computes(source.source, effect, owner, ctx);
      if (stands(source)) out.sources.push({ ...source, ctx });
      continue;
    }
    if (opensChoice(effect) || NEEDS_GRAPH.has(effect.kind.case)) {
      if (effect.kind.case !== "attributeBoosts" || phaseA.has(source.source))
        out.problems.push(cannotApply(source.source, effect));
      continue;
    }
    const entity = state.entities.get(source.source);
    if (entity === undefined) continue;
    if (!out.computes(source.source, effect, owner, ctx)) continue;
    if (!stands(source)) continue;
    const read = readsOf(effect, state, owner);
    const reads =
      read === state ? ctx : { loadout: loadoutBefore(loadout, read, order) };
    out.add(
      { ...source, ctx, truth: evaluate(when, read, order, owner, reads) },
      owner,
      entity,
    );
  }
  out.judgeRedundant();
  return out;
}
