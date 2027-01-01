// Phase A: attribute boosts and flaws (BUILD-009 to BUILD-011, BUILD-018).
import { Attribute as SchemaAttribute } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { compareStrings } from "./keys.ts";
import { readsLoadout } from "./predicate.ts";
import type {
  Attribute,
  AttributeValue,
  BuildProblem,
  OpenChoice,
  Part,
  Pick,
} from "./types.ts";

/** The role of an entity whose `attributeBoosts` effects apply in phase A. */
export type BoostRole =
  "ancestry" | "heritage" | "background" | "class" | "patron-deity";

export interface BoostSource {
  readonly role: BoostRole;
  readonly entity: Entity;
}

/**
 * What phase A reads (BUILD-002): only entity picks and the stored picks of its own slots, never attribute values.
 * The patron deity's `divineAttributes` serve `fromDeity` choices; without a patron deity those choices stay open.
 */
export interface AttributeInput {
  /** The picked ancestry, heritage, background, class and patron deity, each present only when picked, in that order. */
  readonly sources: readonly BoostSource[];
  /** `ProgressionBody.level1FreeBoosts`, for `character/free-boosts`; 0 without a progression. */
  readonly level1FreeBoosts: number;
  /** `ProgressionBody.alternateAncestryFreeBoosts`, for `character/alternate-ancestry-boosts`; 0 without a progression. */
  readonly alternateAncestryFreeBoosts: number;
  /** The stored picks of the phase-A slots, by slot (`<grantor>/<effect id>` or `character/<name>`). */
  readonly picks: ReadonlyMap<string, readonly Pick[]>;
}

/** The six attributes in `Attribute` enum order, the order of every attribute option list. */
const ATTRIBUTES: readonly Attribute[] = [
  "strength",
  "dexterity",
  "constitution",
  "intelligence",
  "wisdom",
  "charisma",
];

const FREE_BOOSTS = "character/free-boosts";
const ALTERNATE_ANCESTRY_BOOSTS = "character/alternate-ancestry-boosts";
const VOLUNTARY_FLAWS = "character/voluntary-flaws";

const ROLE_LABEL: Readonly<Record<BoostRole, string>> = {
  ancestry: "Ancestry",
  heritage: "Heritage",
  background: "Background",
  class: "Class",
  "patron-deity": "Patron deity",
};

/** Phase-A sources apply in this order; the ancestry is first, then the voluntary flaws, then the rest. */
const ROLE_ORDER: readonly BoostRole[] = [
  "heritage",
  "background",
  "class",
  "patron-deity",
];

const attributeOf = (a: SchemaAttribute): Attribute | undefined =>
  a === SchemaAttribute.UNSPECIFIED
    ? undefined
    : (SchemaAttribute[a]?.toLowerCase() as Attribute | undefined);

const pickedAttribute = (pick: Pick): Attribute | undefined =>
  typeof pick === "object" &&
  "attribute" in pick &&
  ATTRIBUTES.includes(pick.attribute)
    ? pick.attribute
    : undefined;

/** `value` for a problem message: JSON-escaped and at most 200 characters, so a message stays under 1,000. */
function show(value: unknown): string {
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 200 ? `${text.slice(0, 199)}…` : text;
}

const keyOf = (slot: string): string => `${slot}@1`;

/** An opened slot whose applying picks are known only once every adjustment has applied. */
interface PendingChoice {
  readonly choice: Omit<OpenChoice, "picks" | "complete">;
  /** The picks that passed the slot's checks, with their stored index. */
  readonly legal: readonly { readonly pick: Pick; readonly index: number }[];
  readonly complete: (applying: number) => boolean;
}

/** One boost or flaw waiting to apply, with where a problem about it points. */
interface Adjustment {
  readonly attribute: Attribute;
  readonly flaw: boolean;
  readonly label: string;
  readonly source: string;
  readonly key?: string;
  readonly pick?: number;
  readonly entityId?: string;
}

/**
 * Settles every attribute from the phase-A sources and picks, and opens the phase-A slots.
 *
 * Order: the ancestry's `attributeBoosts` effects, or the alternate ancestry boosts when that slot has
 * legal picks; the voluntary flaws; the heritage, background, class and patron deity effects; the free boosts. Each
 * effect opens `<grantor>/<effect id>` when it has `chooseOneOf` entries or free boosts, and its picks are
 * positional: one per `chooseOneOf` entry, then the free ones. Boosts from one entity, and those of one engine
 * slot, go to different attributes; flaws do not count for that.
 *
 * Problems: `illegal-pick` for a pick that is not an attribute, not offered at its position, or a second boost of
 * one source to an attribute; `too-many-picks` for a pick past the count; `attribute-over-cap` for a boost that
 * would raise a partial +4 (its pick then neither stands on its choice nor counts towards completing it); one
 * `orphaned-pick` per ancestry boost slot holding picks while legal alternate boosts replace it (that slot does not
 * open); one `data` problem for an effect that needs a slot but has no id (its fixed boosts and flaws still apply). Problems come sorted by choice key, then pick index.
 *
 * `character/alternate-ancestry-boosts` and `character/voluntary-flaws` are optional: the first is complete when
 * empty or full, the second always. `character/free-boosts` and the alternate slot open only with a count above 0.
 *
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 7: Record Class Details › Attribute Modifier Overview › Attribute Boosts
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 7: Record Class Details › Attribute Modifier Overview › Attribute Flaws
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 6: Finish Attribute Modifiers
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 8: Buy Equipment › Alternate Ancestry Boosts
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 10: Finishing Details › Optional: Voluntary Flaws
 * Modelling choice: phase A applies in the order of the creation steps (RULING-014).
 * Modelling choice: alternate ancestry boosts combine with voluntary flaws (RULING-005).
 * Modelling choice: legal picks apply in stored order up to the count, the rest are too many (RULING-016).
 * Modelling choice: a heritage's bar on the ancestry's free boost covers both alternate boosts (RULING-082).
 */
export const settleAttributes = (
  input: AttributeInput,
): {
  values: Record<Attribute, AttributeValue>;
  choices: OpenChoice[];
  problems: BuildProblem[];
} => {
  const pending: PendingChoice[] = [];
  const problems: BuildProblem[] = [];
  const adjustments: Adjustment[] = [];
  const patron = input.sources.find((s) => s.role === "patron-deity")?.entity;
  const deityAttributes =
    patron?.body.case === "deity"
      ? patron.body.value.divineAttributes.flatMap((a) => attributeOf(a) ?? [])
      : [];
  const storedPicks = (slot: string): readonly Pick[] =>
    input.picks.get(slot) ?? [];

  const barred = new Set(
    input.sources
      .filter((s) => s.role === "heritage")
      .flatMap(({ entity }) => boostEffects(entity))
      .flatMap(({ kind }) =>
        kind.value.barredAncestryBoosts.map((a) => attributeOf(a)),
      ),
  );
  /** What a free boost of the ancestry can raise. */
  const ancestryFree = ATTRIBUTES.filter((a) => !barred.has(a));

  const altCount = Math.max(0, input.alternateAncestryFreeBoosts);
  // The alternate boosts replace the ancestry's effect only through legal picks, so one bad pick cascades nowhere.
  const alternateAdjustments =
    altCount > 0
      ? engineSlot(
          ALTERNATE_ANCESTRY_BOOSTS,
          altCount,
          ancestryFree,
          false,
          "Alternate ancestry boost",
          "empty-or-full",
        )
      : [];
  const alternate = alternateAdjustments.length > 0;

  const entitySources = (role: BoostRole) =>
    input.sources.filter((s) => s.role === role);

  // The ancestry, or the alternate boosts that replace its whole effect.
  const ancestryFlaws = new Set<Attribute>();
  for (const { entity } of entitySources("ancestry")) {
    if (alternate) {
      for (const effect of boostEffects(entity)) {
        const slot = `${entity.id}/${effect.id}`;
        if (effect.id !== "" && storedPicks(slot).length > 0) {
          problems.push({
            kind: "orphaned-pick",
            severity: "error",
            key: keyOf(slot),
            entityId: entity.id,
            message: `The picks of ${show(slot)} do not apply: the alternate ancestry boosts replace the ancestry's boosts and flaws.`,
          });
        }
      }
    } else {
      for (const a of entitySourceAdjustments("ancestry", entity)) {
        if (a.flaw) ancestryFlaws.add(a.attribute);
        adjustments.push(a);
      }
    }
  }
  adjustments.push(...alternateAdjustments);

  // Voluntary flaws, at most one flaw per attribute counting the ancestry's.
  adjustments.push(
    ...engineSlot(
      VOLUNTARY_FLAWS,
      ATTRIBUTES.length - ancestryFlaws.size,
      ATTRIBUTES.filter((a) => !ancestryFlaws.has(a)),
      true,
      "Voluntary flaw",
      "always",
    ),
  );

  for (const role of ROLE_ORDER) {
    for (const { entity } of entitySources(role))
      adjustments.push(...entitySourceAdjustments(role, entity));
  }

  const freeCount = Math.max(0, input.level1FreeBoosts);
  if (freeCount > 0) {
    adjustments.push(
      ...engineSlot(
        FREE_BOOSTS,
        freeCount,
        ATTRIBUTES,
        false,
        "Free boost",
        "full",
      ),
    );
  }

  const { values, overCap } = applyAdjustments(adjustments, problems);
  // A boost over the cap does not apply, so its pick neither stands on its choice nor counts towards completing it.
  const choices = pending.map(({ choice, legal, complete }): OpenChoice => {
    const picks = legal.filter(
      ({ index }) => !overCap.has(`${choice.key}#${index}`),
    );
    return {
      ...choice,
      picks: picks.map(({ pick }) => pick),
      complete: complete(picks.length),
    };
  });
  problems.sort(
    (x, y) =>
      compareStrings(x.key ?? "", y.key ?? "") ||
      (x.pick ?? -1) - (y.pick ?? -1),
  );
  return { values, choices, problems };

  /** The adjustments of every `attributeBoosts` effect of one entity, opening each effect's slot. */
  function entitySourceAdjustments(
    role: BoostRole,
    entity: Entity,
  ): Adjustment[] {
    const label = ROLE_LABEL[role];
    const out: Adjustment[] = [];
    const used = new Set<Attribute>();
    for (const effect of boostEffects(entity)) {
      const boosts = effect.kind.value;
      const fixed = boosts.fixed.flatMap((a) => attributeOf(a) ?? []);
      for (const attribute of fixed) {
        if (used.has(attribute)) {
          problems.push({
            kind: "data",
            severity: "error",
            entityId: entity.id,
            message: `${show(entity.id)} boosts ${show(attribute)} twice; boosts from one source go to different attributes, so it applies once.`,
          });
          continue;
        }
        used.add(attribute);
        out.push({
          attribute,
          flaw: false,
          label: `${label} boost`,
          source: entity.id,
          entityId: entity.id,
        });
      }
      const positions: (readonly Attribute[])[] = [
        ...boosts.chooseOneOf.map((c) =>
          c.fromDeity
            ? deityAttributes
            : c.attributes.flatMap((a) => attributeOf(a) ?? []),
        ),
        ...Array.from({ length: Math.max(0, boosts.freeCount) }, () =>
          role === "ancestry" ? ancestryFree : ATTRIBUTES,
        ),
      ];
      if (positions.length > 0) {
        if (effect.id === "") {
          problems.push({
            kind: "data",
            severity: "error",
            entityId: entity.id,
            message: `An attribute boost effect of ${show(entity.id)} has no id, so its choice does not open.`,
          });
        } else {
          out.push(
            ...positionalSlot(
              entity,
              `${entity.id}/${effect.id}`,
              positions,
              fixed,
              used,
              label,
            ),
          );
        }
      }
      for (const attribute of boosts.flaws.flatMap(
        (a) => attributeOf(a) ?? [],
      )) {
        out.push({
          attribute,
          flaw: true,
          label: `${label} flaw`,
          source: entity.id,
          entityId: entity.id,
        });
      }
    }
    return out;
  }

  /** An entity's boost slot: pick i fills position i, from that position's attributes minus the entity's boosts. */
  function positionalSlot(
    entity: Entity,
    slot: string,
    positions: readonly (readonly Attribute[])[],
    fixed: readonly Attribute[],
    used: Set<Attribute>,
    label: string,
  ): Adjustment[] {
    const key = keyOf(slot);
    const out: Adjustment[] = [];
    const legal: { pick: Pick; index: number }[] = [];
    storedPicks(slot).forEach((pick, index) => {
      const where = { key, pick: index, entityId: entity.id };
      const offered = positions[index];
      if (offered === undefined) {
        problems.push({
          ...where,
          kind: "too-many-picks",
          severity: "error",
          message: `${show(slot)} takes ${positions.length} pick(s); pick ${index + 1} is one too many.`,
        });
        return;
      }
      const attribute = pickedAttribute(pick);
      if (attribute === undefined || !offered.includes(attribute)) {
        const why =
          offered.length === 0
            ? "it reads the patron deity, and there is none"
            : `it offers ${show(offered)}`;
        problems.push({
          ...where,
          kind: "illegal-pick",
          severity: "error",
          message: `Pick ${index + 1} of ${show(slot)}, ${show(pick)}, is not allowed: ${why}.`,
        });
        return;
      }
      if (used.has(attribute)) {
        problems.push({
          ...where,
          kind: "illegal-pick",
          severity: "error",
          message: `Pick ${index + 1} of ${show(slot)} boosts ${show(attribute)}, which ${show(entity.id)} already boosts.`,
        });
        return;
      }
      used.add(attribute);
      legal.push({ pick, index });
      out.push({
        ...where,
        attribute,
        flaw: false,
        label: `${label} boost`,
        source: entity.id,
      });
    });
    const offered = new Set(positions.flat().filter((a) => !fixed.includes(a)));
    pending.push({
      choice: {
        key,
        slot,
        level: 1,
        grantor: entity.id,
        kind: "attribute",
        count: positions.length,
        optional: false,
        options: ATTRIBUTES.filter((a) => offered.has(a)).map((attribute) => ({
          attribute,
        })),
        freeLore: false,
        loreTopics: [],
      },
      legal,
      complete: (n) => n === positions.length,
    });
    return out;
  }

  /** An engine slot of distinct attributes: legal picks apply in stored order up to `count`. */
  function engineSlot(
    slot: string,
    count: number,
    offered: readonly Attribute[],
    flaw: boolean,
    label: string,
    completion: "full" | "empty-or-full" | "always",
  ): Adjustment[] {
    const key = keyOf(slot);
    const out: Adjustment[] = [];
    const legal: { pick: Pick; index: number }[] = [];
    const used = new Set<Attribute>();
    storedPicks(slot).forEach((pick, index) => {
      const where = { key, pick: index };
      const attribute = pickedAttribute(pick);
      const why =
        attribute === undefined
          ? "it is not an attribute"
          : used.has(attribute)
            ? `${show(attribute)} is already picked here`
            : offered.includes(attribute)
              ? undefined
              : flaw
                ? `${show(attribute)} already has the ancestry's flaw`
                : `the heritage bars ${show(attribute)} from the ancestry's free boosts`;
      if (attribute === undefined || why !== undefined) {
        problems.push({
          ...where,
          kind: "illegal-pick",
          severity: "error",
          message: `Pick ${index + 1} of ${show(slot)}, ${show(pick)}, is not allowed: ${why}.`,
        });
        return;
      }
      if (legal.length >= count) {
        problems.push({
          ...where,
          kind: "too-many-picks",
          severity: "error",
          message: `${show(slot)} takes ${count} pick(s); pick ${index + 1} is one too many.`,
        });
        return;
      }
      used.add(attribute);
      legal.push({ pick, index });
      out.push({ ...where, attribute, flaw, label, source: slot });
    });
    pending.push({
      choice: {
        key,
        slot,
        level: 1,
        grantor: "character",
        kind: "attribute",
        count,
        optional: completion !== "full",
        options: offered.map((attribute) => ({ attribute })),
        freeLore: false,
        loreTopics: [],
      },
      legal,
      complete: (n) =>
        completion === "always" ||
        n === count ||
        (completion === "empty-or-full" && n === 0),
    });
    return out;
  }
};

/** The `attributeBoosts` effects of `entity`, in list order, without those that wait for the loadout (BUILD-037). */
function boostEffects(entity: Entity) {
  return entity.effects.flatMap((effect) =>
    effect.kind.case === "attributeBoosts" && !readsLoadout(effect.when)
      ? [{ id: effect.id, kind: { value: effect.kind.value } }]
      : [],
  );
}

/**
 * Applies the adjustments in order from +0. A boost at +4 or higher sets the partial-boost bit instead; a boost to a
 * partial attribute would raise it past +4, which level 1 does not allow, so it is `attribute-over-cap` and does
 * not apply. `overCap` holds `<choice key>#<pick index>` of each such picked boost.
 *
 * Rules: Starfinder Player Core › Introduction › Character Creation › Step 7: Record Class Details › Attribute Modifier Overview › Attribute Boosts
 */
function applyAdjustments(
  adjustments: readonly Adjustment[],
  problems: BuildProblem[],
): { values: Record<Attribute, AttributeValue>; overCap: Set<string> } {
  const overCap = new Set<string>();
  const state = new Map<
    Attribute,
    { modifier: number; partial: boolean; parts: Part[] }
  >(ATTRIBUTES.map((a) => [a, { modifier: 0, partial: false, parts: [] }]));
  for (const adj of adjustments) {
    const value = state.get(adj.attribute);
    if (value === undefined) continue;
    if (adj.flaw) {
      value.modifier -= 1;
      value.parts.push({ label: adj.label, value: -1, source: adj.source });
    } else if (value.modifier < 4) {
      value.modifier += 1;
      value.parts.push({ label: adj.label, value: 1, source: adj.source });
    } else if (!value.partial) {
      value.partial = true;
      value.parts.push({
        label: `${adj.label} (partial)`,
        value: 0,
        source: adj.source,
      });
    } else {
      if (adj.key !== undefined && adj.pick !== undefined)
        overCap.add(`${adj.key}#${adj.pick}`);
      problems.push({
        kind: "attribute-over-cap",
        severity: "error",
        ...(adj.key === undefined ? {} : { key: adj.key }),
        ...(adj.pick === undefined ? {} : { pick: adj.pick }),
        ...(adj.entityId === undefined ? {} : { entityId: adj.entityId }),
        message: `${adj.label} to ${show(adj.attribute)} does not apply: at 1st level no attribute modifier can be higher than +4.`,
      });
    }
  }
  const value = (a: Attribute): AttributeValue => {
    const v = state.get(a) ?? { modifier: 0, partial: false, parts: [] };
    return { modifier: v.modifier, partial: v.partial, parts: v.parts };
  };
  const values = {
    strength: value("strength"),
    dexterity: value("dexterity"),
    constitution: value("constitution"),
    intelligence: value("intelligence"),
    wisdom: value("wisdom"),
    charisma: value("charisma"),
  };
  return { values, overCap };
}
