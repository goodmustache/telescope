// The order in which an entity's effects apply (BUILD-002).
import type { Effect } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import { SelectorTarget } from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";

/** What the character is and has. */
const TRAIT = 1;
const SKILL_TRAINING = 2;
const SKILL_MIRROR = 3;
/** Grants of entities and feat slots, with the entity a redundant training grants instead. */
export const GRANT = 4;

/** The steps, in the order they apply. */
export const STEPS = [TRAIT, SKILL_TRAINING, SKILL_MIRROR, GRANT] as const;
type Step = (typeof STEPS)[number];

type Kind = Effect["kind"];
type KindCase = NonNullable<Kind["case"]>;
type ValueOf<C extends KindCase> = Extract<Kind, { case: C }>["value"];

/**
 * The step of each effect kind, or `undefined` for one that the graph doesn't apply by step: it is worked out from the
 * final state, opens a slot before the effects apply, or belongs to phase A.
 *
 * Modelling choice: an effect applies after the effects whose results it can read, and in list order within a step
 * (RULING-014).
 */
const STEP_OF: {
  readonly [C in KindCase]:
    Step | undefined | ((value: ValueOf<C>) => Step | undefined);
} = {
  setSize: TRAIT,
  grantHands: TRAIT,
  grantSense: TRAIT,
  setSpeed: TRAIT,
  grantLanguage: TRAIT,
  grantSanctification: TRAIT,
  grantFeatPool: TRAIT,
  weaponFamiliarity: TRAIT,
  armorFamiliarity: TRAIT,
  grantProficiency: ({ selector }) =>
    selector?.target === SelectorTarget.SKILL ? SKILL_TRAINING : TRAIT,
  mirrorProficiency: ({ to }) =>
    to?.target === SelectorTarget.SKILL ? SKILL_MIRROR : TRAIT,
  grantEntity: GRANT,
  grantFeatSlot: GRANT,
  attributeBoosts: undefined,
  choiceSet: undefined,
  modifier: undefined,
  note: undefined,
  resource: undefined,
  resistance: undefined,
  weakness: undefined,
  immunity: undefined,
  grantSpellcasting: undefined,
  grantSpells: undefined,
  modifySpellcasting: undefined,
  grantSlot: undefined,
  modifyItem: undefined,
  armorStrength: undefined,
  grantAccess: undefined,
};

/** The step in which `effect` applies among its entity's effects, or `undefined` when it has none. */
export function stepOf({ kind }: Effect): Step | undefined {
  if (kind.case === undefined) return undefined;
  const step = STEP_OF[kind.case];
  // The entry of a kind takes that kind's value, a link between the two that the type of `kind` loses.
  return typeof step === "function"
    ? (step as (value: typeof kind.value) => Step | undefined)(kind.value)
    : step;
}
