import { type DescField, getOption } from "@bufbuild/protobuf";
import { field as fieldRules } from "@goodmustache/sf2e-schema/ts/buf/validate/validate_pb.js";
import { AttributeSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import { ChoiceSetSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import { EntitySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { SourceReleaseSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/source_pb.js";
import type { Attribute } from "./types.ts";

/** The pattern a string field's values must match. */
function stringPattern(f: DescField): string | undefined {
  const { type } = getOption(f, fieldRules);
  return type.case === "string" ? type.value.pattern : undefined;
}

/** The pattern of `f` as a regular expression, so a rule is read from the schema, not copied. */
export function schemaPattern(f: DescField): RegExp {
  const pattern = stringPattern(f);
  if (pattern === undefined || pattern === "") {
    throw new Error(`${f.parent.name}.${f.name} has no pattern`);
  }
  return new RegExp(pattern);
}

/** An entity id, sf2e-schema's `Entity.id`. */
export const ENTITY_ID = schemaPattern(EntitySchema.field.id);

/** A slug: a choice id or an option, sf2e-schema's `ChoiceSet.id`. */
export const SLUG = schemaPattern(ChoiceSetSchema.field.id);

/** A release date's form, `YYYY-MM-DD`, sf2e-schema's `SourceRelease.release_date`. */
export const RELEASE_DATE = schemaPattern(
  SourceReleaseSchema.field.releaseDate,
);

/** The attributes, in the order of the `Attribute` enum. */
export const ATTRIBUTES: readonly Attribute[] = AttributeSchema.values
  .filter((v) => v.number !== 0)
  .map((v) => v.localName.toLowerCase() as Attribute);
