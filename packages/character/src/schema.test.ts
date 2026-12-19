import { EntitySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { describe, expect, it } from "vitest";
import {
  ATTRIBUTES,
  ENTITY_ID,
  GRADES,
  RELEASE_DATE,
  schemaPattern,
  SIZES,
  SLUG,
} from "./schema.ts";
import type { Attribute } from "./types.ts";

describe("rules read from sf2e-schema", () => {
  it("[CHAR-004] the attributes are the Attribute enum's names, lowercased, in enum order", () => {
    expect(ATTRIBUTES).toEqual([
      "strength",
      "dexterity",
      "constitution",
      "intelligence",
      "wisdom",
      "charisma",
    ]);
  });

  it("[CHAR-004] the Attribute type accepts an attribute name and rejects unspecified", () => {
    const strength = "strength" satisfies Attribute;
    // @ts-expect-error the enum's zero value is not an attribute
    const unspecified: Attribute = "unspecified";
    expect([strength, unspecified]).toHaveLength(2);
  });

  it("[CHAR-003] the entity id pattern accepts and rejects one sample", () => {
    expect(ENTITY_ID.test("feat.terrain-expertise")).toBe(true);
    expect(ENTITY_ID.test("Feat.terrain")).toBe(false);
  });

  it("[CHAR-003] the slug pattern accepts and rejects one sample", () => {
    expect(SLUG.test("free-boost")).toBe(true);
    expect(SLUG.test("a.b")).toBe(false);
  });

  it("[CHAR-002] the release date pattern accepts and rejects one sample", () => {
    expect(RELEASE_DATE.test("2026-03-01")).toBe(true);
    expect(RELEASE_DATE.test("2026-3-1")).toBe(false);
  });

  it("[CHAR-013] the grades and sizes are the enums' names, lowercased, in enum order", () => {
    expect(GRADES).toEqual([
      "commercial",
      "tactical",
      "advanced",
      "superior",
      "elite",
      "ultimate",
      "paragon",
    ]);
    expect(SIZES).toEqual([
      "tiny",
      "small",
      "medium",
      "large",
      "huge",
      "gargantuan",
    ]);
  });

  it("[CHAR-003] a field without a pattern is an error", () => {
    expect(() => schemaPattern(EntitySchema.field.name)).toThrow(
      "Entity.name has no pattern",
    );
  });
});
