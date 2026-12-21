// `ChoiceSet` slots and the presets that fill them (BUILD-016).
import type {
  ChoiceFilter,
  ChoicePreset,
  ChoiceSet,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import { TraitsMatch } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import {
  EntityKind,
  ProficiencyRank,
  Rarity,
  WeaponCategory,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { compareStrings, loreTopicKey, ownerChoiceKey } from "./keys.ts";
import { isPicked, type ItemView, itemMatches } from "./match.ts";
import { listedView } from "./owned.ts";
import { traitName, traitNames } from "./pools.ts";
import { evaluate, trainingRank } from "./predicate.ts";
import {
  dataProblem,
  entitiesOfKind,
  evalCount,
  isSkillEntity,
  kindOf,
  type SlotDef,
  show,
} from "./slots.ts";
import { instanceKey, type Owner, type State } from "./state.ts";
import { gearRank, withoutChoice } from "./training.ts";
import type { BuildProblem, ChoiceKind, Pick } from "./types.ts";
import { divineSkill } from "./worship.ts";

/** The picks a preset fills a choice with, whether they are all known, and the key of the choice they come from. */
export type Preset = { picks: Pick[]; complete: boolean; reads?: string };

// ---- Presets (BUILD-002, BUILD-016) ----------------------------------------------------------------------------

/**
 * The presets that fill choices of `entityId`, by choice id, from the `GrantEntity` (or `redundantGrant`) of its
 * grantor that granted it. `parentKey` is the entity's `via`. The presets come from the instance's own grant in
 * `state.grants`; only a state without `state.grants` falls back to the entity's first grantor, with its `via`
 * recovered from `parentKey`.
 */
export function presetsFor(
  entityId: string,
  state: State,
  parentKey: string | undefined,
): Map<string, Preset> {
  const out = new Map<string, Preset>();
  const record = state.grants?.get(
    instanceKey({
      entityId,
      ...(parentKey === undefined ? {} : { via: parentKey }),
    }),
  );
  if (record !== undefined) {
    const effect = state.entities
      .get(record.grantor.entityId)
      ?.effects.find((e) => e.id === record.effectId);
    const k = effect?.kind;
    const grant =
      k?.case === "grantEntity"
        ? k.value
        : k?.case === "grantProficiency"
          ? k.value.redundantGrant
          : undefined;
    for (const preset of grant?.presets ?? [])
      out.set(preset.choiceId, resolvePreset(preset, state, record.grantor));
    return out;
  }
  // The walk records every instance a `GrantEntity` gives, so an instance without a record took no grant's presets.
  if (state.grants !== undefined) return out;
  const grantorId = state.granted.get(entityId)?.grantor;
  const grantor =
    grantorId === undefined ? undefined : state.entities.get(grantorId);
  if (grantor === undefined) return out;
  for (const effect of grantor.effects) {
    const k = effect.kind;
    const grant =
      k.case === "grantEntity"
        ? k.value
        : k.case === "grantProficiency"
          ? k.value.redundantGrant
          : undefined;
    if (grant === undefined || grant.presets.length === 0) continue;
    let grantorVia: string | undefined;
    if (grant.source.case === "entityId") {
      if (grant.source.value !== entityId) continue;
      grantorVia = parentKey;
    } else if (grant.source.case === "choiceId") {
      const tail = `${grantor.id}/${grant.source.value}@1`;
      if (parentKey === tail) grantorVia = undefined;
      else if (parentKey?.endsWith(`>${tail}`))
        grantorVia = parentKey.slice(0, -tail.length - 1);
      else continue;
    } else {
      continue;
    }
    const grantorOwner: Owner = {
      entityId: grantor.id,
      ...(grantorVia === undefined ? {} : { via: grantorVia }),
    };
    for (const preset of grant.presets)
      out.set(preset.choiceId, resolvePreset(preset, state, grantorOwner));
  }
  return out;
}

/** The picks `preset` fills a choice with; a `fromChoice` reads the choice of `grantor`. */
export function resolvePreset(
  preset: ChoicePreset,
  state: State,
  grantor: Owner,
): Preset {
  const v = preset.value;
  if (v.case === "picks") {
    const picks: Pick[] = [];
    for (const p of v.value.picks) {
      if (p.kind.case === "entityId") picks.push(p.kind.value);
      else if (p.kind.case === "lore") picks.push({ lore: p.kind.value });
      else if (p.kind.case === "option") picks.push({ option: p.kind.value });
    }
    return { picks, complete: true };
  }
  if (v.case === "fromChoice") {
    const reads = ownerChoiceKey(grantor, v.value);
    const picks = [...(state.choicePicks.get(reads) ?? [])];
    return { picks, complete: picks.length > 0, reads };
  }
  if (v.case === "deityDivineSkill") {
    const skill = divineSkill(state);
    return skill === undefined
      ? { picks: [], complete: false }
      : { picks: [skill], complete: true };
  }
  return { picks: [], complete: false };
}

// ---- Choice sets (BUILD-016) -----------------------------------------------------------------------------------

/** What a filter judges: an entity, with the item it is when it is one (an owned one has an address). */
interface Candidate {
  readonly entity: Entity;
  readonly item?: ItemView | undefined;
}

/** A candidate's level for a filter's `maxLevel`: a feat's, class feature's or item's level, a spell's rank. */
function levelOf({ entity, item }: Candidate): number | undefined {
  if (item !== undefined) return item.level;
  const b = entity.body;
  if (b.case === "feat" || b.case === "classFeature") return b.value.level;
  if (b.case === "spell") return b.value.rank;
  return undefined;
}

/**
 * Why a picked feat's level keeps it out of a choice: a picked feat's level is at most the character's (BUILD-017).
 *
 * Rules: Starfinder Player Core › Ancestries & Backgrounds › Ancestry Entries › Ancestry Feats
 * Modelling choice: only a fixed grant skips the level cap, so a feat offered by an explicit list is a pick.
 */
function featLevelReason(e: Entity, state: State): string | undefined {
  return e.body.case === "feat" && e.body.value.level > state.level
    ? "its level is above the character's"
    : undefined;
}

/**
 * Whether the character has the filter's `minRank` with `item`. What the choice's own pick trains does not count, and
 * while the graph still grants, every item may yet reach the rank (RULING-007).
 *
 * Rules: Starfinder Absalom Station: Center of the Galaxy › Factions › Stewards › Peacekeeper › Peacekeeper’s Armory
 * Modelling choice: an unarmed attack counts as a weapon only for a filter that asks for one (RULING-029).
 */
function reachesRank(
  filter: ChoiceFilter,
  item: ItemView,
  state: State,
  owner: Owner,
  choiceId: string,
): boolean {
  if (filter.minRank === ProficiencyRank.UNSPECIFIED) return true;
  const namesUnarmed =
    filter.item?.weapon.some(
      (w) => w.includeUnarmed || w.categories.includes(WeaponCategory.UNARMED),
    ) === true;
  const rank = gearRank(
    withoutChoice(state, owner, choiceId),
    item,
    namesUnarmed,
  );
  if (rank === undefined) return false;
  return (
    state.ranksPending === true || rank >= (trainingRank(filter.minRank) ?? 0)
  );
}

/** Whether `candidate` is one of the picks of the choice `matchesChoice` names. */
const isMatched = ({ entity, item }: Candidate, picks: readonly Pick[]) =>
  item?.address === undefined
    ? picks.includes(entity.id)
    : isPicked(picks, item);

function filterAccepts(
  filter: ChoiceFilter,
  candidate: Candidate,
  state: State,
  maxLevel: number | undefined,
  matched: readonly Pick[] | undefined,
  owner: Owner,
  choiceId: string,
): string | undefined {
  const { entity: e, item } = candidate;
  if (filter.kind !== EntityKind.UNSPECIFIED && kindOf(e) !== filter.kind)
    return "it is not of the slot's kind";
  // A Lore is picked by its topic, never as the template skill.
  if (e.body.case === "skill" && e.body.value.isLoreTemplate)
    return "a Lore is picked as a topic";
  if (filter.traits.length > 0) {
    const has =
      item === undefined
        ? traitNames(e)
        : new Set(item.traits.map((t) => traitName(t.name)));
    const wanted = filter.traits.map(traitName);
    const ok =
      filter.traitsMatch === TraitsMatch.ALL
        ? wanted.every((t) => has.has(t))
        : wanted.some((t) => has.has(t));
    if (!ok) return "it lacks the slot's traits";
  }
  if (filter.rarity !== Rarity.UNSPECIFIED && e.rarity !== filter.rarity)
    return "it is not of the slot's rarity";
  const level = levelOf(candidate);
  if (maxLevel !== undefined && level !== undefined && level > maxLevel)
    return "its level is above the slot's";
  const tooHigh = featLevelReason(e, state);
  if (tooHigh !== undefined) return tooHigh;
  if (
    filter.traditionId !== "" &&
    !(
      e.body.case === "spell" &&
      e.body.value.traditions.includes(filter.traditionId)
    )
  ) {
    return "it is not of the slot's tradition";
  }
  if (matched !== undefined && !isMatched(candidate, matched))
    return "it is not a pick of the matched choice";
  if (item !== undefined) {
    if (
      filter.item !== undefined &&
      !itemMatches(filter.item, item, { characterLevel: state.level })
    )
      return "it is not an item the slot takes";
    if (!reachesRank(filter, item, state, owner, choiceId))
      return "the character lacks the proficiency rank it needs";
  }
  return undefined;
}

/** The slot of a `ChoiceSet`, or undefined when its count or level bound cannot be computed (a data problem). */
export function choiceSetDef(
  cs: ChoiceSet,
  entityId: string,
  owner: Owner,
  state: State,
  preset: Preset | undefined,
  problems: BuildProblem[],
): SlotDef | undefined {
  const key = ownerChoiceKey(owner, cs.id);
  const slot = `${entityId}/${cs.id}`;
  // Modelling choice: an unset count is 1, the schema's documented default for a single pick.
  const size =
    cs.budget === undefined
      ? evalCount(cs.count, state, owner, 1, cs.id)
      : evalCount(cs.budget, state, owner, 0, cs.id);
  if ("problem" in size) {
    problems.push(
      dataProblem(
        entityId,
        `The count of slot ${show(slot)} ${size.problem}.`,
        key,
      ),
    );
    return undefined;
  }
  const opts = cs.options;
  let maxLevel: number | undefined;
  if (opts.case === "filter" && opts.value.maxLevel !== undefined) {
    const r = evalCount(opts.value.maxLevel, state, owner, 0, cs.id);
    if ("problem" in r) {
      problems.push(
        dataProblem(
          entityId,
          `The level bound of slot ${show(slot)} ${r.problem}.`,
          key,
        ),
      );
      return undefined;
    }
    maxLevel = r.value;
  }
  // Modelling choice: the schema names the matched choice but not the match, so `matchesChoice` limits the options to
  // the picks of that choice of the same instance.
  const matched =
    opts.case === "filter" && opts.value.matchesChoice !== ""
      ? (state.choicePicks.get(
          ownerChoiceKey(owner, opts.value.matchesChoice),
        ) ?? [])
      : undefined;
  const topics = new Set(cs.loreTopics.map(loreTopicKey));

  const itemFilter =
    opts.case === "filter" && opts.value.kind === EntityKind.ITEM
      ? opts.value
      : undefined;
  const judge = (filter: ChoiceFilter, candidate: Candidate) =>
    filterAccepts(filter, candidate, state, maxLevel, matched, owner, cs.id);

  /**
   * Why the slot refuses the inventory entry `id`.
   *
   * Rules: Starfinder Galaxy Guide › Ancestries › Kalo › Kalo Ancestry Feats › 1st Level › Check It Out!
   * Modelling choice: a custom item has no data a filter can judge, so it is never offered.
   */
  const acceptOwned = (id: string): string | undefined => {
    if (itemFilter?.owned !== true)
      return "the slot does not take an owned item";
    const item = state.owned?.get(id);
    if (item === "custom") return "it is a custom item";
    const entity =
      typeof item === "object" ? state.entities.get(item.itemId) : undefined;
    return typeof item !== "object" || entity === undefined
      ? "it is not in the ruleset"
      : judge(itemFilter, { entity, item });
  };

  const acceptEntity = (id: string): string | undefined => {
    const e = state.entities.get(id);
    if (opts.case === "explicit") {
      if (!opts.value.ids.includes(id) || e === undefined)
        return "it is not offered";
      return featLevelReason(e, state);
    }
    if (opts.case === "filter") {
      if (itemFilter?.owned === true)
        return "the slot takes an item the character owns";
      return e === undefined
        ? "it is not in the ruleset"
        : judge(opts.value, { entity: e, item: listedView(e) });
    }
    return "the slot does not take an entity";
  };
  const option = (id: string) =>
    opts.case === "optionList"
      ? opts.value.options.find((o) => o.id === id)
      : undefined;

  let kind: ChoiceKind = "entity";
  if (opts.case === "optionList") kind = "option";
  else if (opts.case === undefined && cs.allowLoreTopic) kind = "lore";
  else if (opts.case === "filter" && opts.value.kind === EntityKind.SKILL)
    kind = "skill";
  else if (
    opts.case === "explicit" &&
    opts.value.ids.length > 0 &&
    opts.value.ids.every((id) => isSkillEntity(state.entities.get(id)))
  ) {
    kind = "skill";
  }

  return {
    key,
    slot,
    ...(owner.via === undefined ? {} : { via: owner.via }),
    grantor: entityId,
    kind,
    ...(cs.budget === undefined
      ? { count: size.value }
      : { budget: size.value }),
    optional: cs.budget !== undefined && cs.optional,
    freeLore: cs.allowLoreTopic && cs.loreTopics.length === 0,
    loreTopics: cs.loreTopics,
    distinctAcrossInstances: cs.distinctAcrossInstances,
    ...(preset === undefined ? {} : { preset }),
    ...(itemFilter?.owned === true
      ? {
          absent: (pick: Pick) => {
            if (typeof pick === "string" || !("owned" in pick))
              return undefined;
            const entry = state.owned?.get(pick.owned);
            if (entry === undefined) return "orphaned";
            return entry === "missing" ? "reported" : undefined;
          },
        }
      : {}),
    // Rules: Starfinder Player Core › Ancestries & Backgrounds › Shirren › Shirren Ancestry Feats › 1st Level › Unconventional Weaponry
    // Modelling choice: the rules offer items the data may not have, so a choice that can offer none holds nothing open.
    mayLackOptions:
      itemFilter !== undefined && preset === undefined && !cs.allowLoreTopic,
    ...(opts.case === "filter" && matched?.length === 0
      ? { waitsFor: ownerChoiceKey(owner, opts.value.matchesChoice) }
      : {}),
    // Modelling choice: an option with no cost (0, the proto default) costs 1, so every pick spends the budget.
    cost: (pick) => {
      const o =
        typeof pick === "object" && "option" in pick
          ? option(pick.option)
          : undefined;
      return o === undefined || o.cost === 0 ? 1 : o.cost;
    },
    accept: (pick) => {
      if (typeof pick === "string") return acceptEntity(pick);
      if ("lore" in pick) {
        if (!cs.allowLoreTopic) return "the slot does not take a Lore topic";
        return topics.size === 0 || topics.has(loreTopicKey(pick.lore))
          ? undefined
          : "the Lore topic is not offered";
      }
      if ("option" in pick) {
        if (opts.case !== "optionList")
          return "the slot does not take an option";
        return option(pick.option) === undefined
          ? "the option is not offered"
          : undefined;
      }
      if ("owned" in pick) return acceptOwned(pick.owned);
      return "the slot does not take this kind of pick";
    },
    options: () => {
      const out: Pick[] = [];
      if (opts.case === "explicit")
        out.push(
          ...opts.value.ids.filter((id) => acceptEntity(id) === undefined),
        );
      if (itemFilter?.owned === true)
        out.push(
          ...[...(state.owned?.keys() ?? [])]
            .filter((id) => acceptOwned(id) === undefined)
            .map((owned) => ({ owned })),
        );
      else if (opts.case === "filter") {
        const pool =
          opts.value.kind === EntityKind.UNSPECIFIED
            ? [...state.entities.values()].toSorted((a, b) =>
                compareStrings(a.id, b.id),
              )
            : entitiesOfKind(state, opts.value.kind);
        out.push(
          ...pool
            .filter((e) => acceptEntity(e.id) === undefined)
            .map((e) => e.id),
        );
      }
      if (opts.case === "optionList") {
        // Shown while its `when` is not false; the pick itself is judged in the fixed point (BUILD-019; RULING-007).
        for (const o of opts.value.options) {
          if (
            o.when === undefined ||
            evaluate(o.when, state, Number.POSITIVE_INFINITY, owner) !== false
          ) {
            out.push({ option: o.id });
          }
        }
      }
      out.push(...cs.loreTopics.map((lore) => ({ lore })));
      return out;
    },
  };
}
