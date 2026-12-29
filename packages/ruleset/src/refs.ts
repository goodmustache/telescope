import {
  type DescField,
  type DescMessage,
  getOption,
  isMessage,
} from "@bufbuild/protobuf";
import { type ReflectMessage, reflect } from "@bufbuild/protobuf/reflect";
import { field as fieldRules } from "@goodmustache/sf2e-schema/ts/buf/validate/validate_pb.js";
import {
  AncestryBodySchema,
  ClassBodySchema,
  HeritageBodySchema,
  ProgressionBodySchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/bodies_pb.js";
import { TraitSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import {
  ChoiceFilterSchema,
  GrantFeatPoolSchema,
  GrantSanctificationSchema,
  ImmunitySchema,
  SpellGrantSchema,
  SpellcastingMatchSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import {
  type Entity,
  EntitySchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import {
  TermKind,
  TermSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import {
  SelectorSchema,
  SelectorTarget,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";

/** The targets whose `Selector.key` is an entity id. */
const ENTITY_KEY_TARGETS: ReadonlySet<SelectorTarget> = new Set([
  SelectorTarget.SKILL,
  SelectorTarget.SPEED,
  SelectorTarget.STRIKE_ATTACK,
  SelectorTarget.STRIKE_DAMAGE,
]);

/** The kinds whose `Term.value` is an entity id. */
const ENTITY_VALUE_TERMS: ReadonlySet<TermKind> = new Set([
  TermKind.SELF_CONDITION,
  TermKind.HAS_ENTITY,
  TermKind.WEAPON_GROUP,
  TermKind.CHOICE_EQUALS,
]);

/** The kinds whose `Term.value` is a trait name. */
const TRAIT_VALUE_TERMS: ReadonlySet<TermKind> = new Set([
  TermKind.SELF_TRAIT,
  TermKind.EFFECT_TRAIT,
  TermKind.ACTION_TRAIT,
  TermKind.ITEM_TRAIT,
  TermKind.TARGET_TRAIT,
]);

/** The pattern a string field's values, or a string list's items, must match. */
export function stringPattern(f: DescField): string | undefined {
  const { type } = getOption(f, fieldRules);
  const rules = type.case === "repeated" ? type.value.items?.type : type;
  return rules?.case === "string" ? rules.value.pattern : undefined;
}

const ENTITY_ID_PATTERN = entityIdPattern();

function entityIdPattern(): string {
  const pattern = stringPattern(EntitySchema.field.id);
  if (pattern === undefined || pattern === "")
    throw new Error("Entity.id has no pattern");
  return pattern;
}

/** The fields of a message that hold references, and those that hold messages. */
interface Shape {
  readonly references: readonly DescField[];
  readonly messages: readonly DescField[];
}

const shapes = new Map<DescMessage, Shape>();

function shapeOf(desc: DescMessage): Shape {
  let shape = shapes.get(desc);
  if (shape === undefined) {
    shape = {
      references: desc.fields.filter(
        (f) =>
          f !== EntitySchema.field.id && stringPattern(f) === ENTITY_ID_PATTERN,
      ),
      messages: desc.fields.filter((f) => f.message !== undefined),
    };
    shapes.set(desc, shape);
  }
  return shape;
}

/**
 * Every field reachable from `Entity` whose schema pattern makes it a
 * reference, as `Message.jsonName`, sorted.
 */
export function referenceFields(): readonly string[] {
  const names: string[] = [];
  const reached = new Set<DescMessage>([EntitySchema]);
  // A Set iterates over members added during the iteration.
  for (const desc of reached) {
    const { references, messages } = shapeOf(desc);
    for (const f of references) names.push(`${desc.name}.${f.jsonName}`);
    for (const f of messages)
      if (f.message !== undefined) reached.add(f.message);
  }
  return names.sort();
}

/** The references that string fields without a pattern hold by convention. */
function conventionRefs({ message }: ReflectMessage): readonly string[] {
  const trait = (name: string): string => (name === "" ? "" : `trait.${name}`);
  if (isMessage(message, SelectorSchema)) {
    return ENTITY_KEY_TARGETS.has(message.target) ? [message.key] : [];
  }
  if (isMessage(message, TermSchema)) {
    if (ENTITY_VALUE_TERMS.has(message.kind)) return [message.value];
    return TRAIT_VALUE_TERMS.has(message.kind) ? [trait(message.value)] : [];
  }
  if (isMessage(message, TraitSchema)) return [trait(message.name)];
  if (isMessage(message, ChoiceFilterSchema)) return message.traits.map(trait);
  if (isMessage(message, AncestryBodySchema))
    return message.featTraits.map(trait);
  if (isMessage(message, HeritageBodySchema))
    return message.featTraits.map(trait);
  if (isMessage(message, GrantFeatPoolSchema)) return message.traits.map(trait);
  if (isMessage(message, SpellGrantSchema))
    return message.removeTraits.map(trait);
  if (isMessage(message, SpellcastingMatchSchema))
    return message.featTraits.map(trait);
  if (isMessage(message, ClassBodySchema)) return [trait(message.classTrait)];
  if (isMessage(message, ProgressionBodySchema))
    return [trait(message.lineageTrait)];
  // A sanctification pick grants one of these traits (model.md "Reference closure").
  if (isMessage(message, GrantSanctificationSchema))
    return [trait("holy"), trait("unholy")];
  if (isMessage(message, ImmunitySchema)) {
    return message.target.case === "trait" ? [trait(message.target.value)] : [];
  }
  return [];
}

/** The values of a set field: a list's items, or the field's one value. */
function values(msg: ReflectMessage, f: DescField): Iterable<unknown> {
  return f.fieldKind === "list" ? msg.get(f) : [msg.get(f)];
}

function collect(msg: ReflectMessage, into: Set<string>): void {
  const add = (id: unknown): void => {
    if (typeof id === "string" && id !== "") into.add(id);
  };
  const { references, messages } = shapeOf(msg.desc);
  for (const f of references)
    if (msg.isSet(f)) for (const id of values(msg, f)) add(id);
  for (const id of conventionRefs(msg)) add(id);
  for (const f of messages) {
    if (!msg.isSet(f)) continue;
    for (const child of values(msg, f)) collect(child as ReflectMessage, into);
  }
}

/** The ids of the entities that `entity` refers to. */
export function entityRefs(entity: Entity): ReadonlySet<string> {
  const ids = new Set<string>();
  collect(reflect(EntitySchema, entity), ids);
  return ids;
}
