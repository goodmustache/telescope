// Builders for test data: ReleaseBundle JSON with invented content.
import type { JsonObject, JsonValue } from "@bufbuild/protobuf";
import { EntitySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import schemaPackage from "@goodmustache/sf2e-schema/package.json" with { type: "json" };

/** `Entity.body` members by JSON name, with the id prefix of each. */
const BODY_PREFIXES: ReadonlyMap<string, string> = new Map(
  EntitySchema.fields
    .filter((f) => f.oneof?.name === "body")
    .map((f) => [f.jsonName, f.name.replaceAll("_", "-")]),
);

/** The body fields a whole entity must set. */
const REQUIRED_BODY_FIELDS: Readonly<Record<string, JsonObject>> = {
  ancestry: { size: "SIZE_MEDIUM" },
  class: { keyAttributes: ["ATTRIBUTE_STRENGTH"] },
  // A reference: give `classId` when the class matters to the test.
  subclass: { classId: "class.sample", subclassKind: "sample" },
  feat: { category: "FEAT_CATEGORY_GENERAL" },
  skill: { attribute: "ATTRIBUTE_STRENGTH" },
};

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * A whole entity, except that `bundle()` fills its provenance. The body member
 * is the one `extra` names, else the one the id prefix names, else none; its
 * required fields get defaults. Every other field of `extra` is used as is.
 */
export function entity(id: string, extra: JsonObject = {}): JsonObject {
  const built: JsonObject = {
    id,
    name: `Sample ${id}`,
    text: [
      { origin: "TEXT_ORIGIN_ORIGINAL", markdown: `Sample text for ${id}.` },
    ],
    rarity: "RARITY_COMMON",
    automation: "AUTOMATION_NONE",
    ...extra,
  };
  const prefix = id.split(".")[0];
  const member =
    [...BODY_PREFIXES.keys()].find((m) => m in extra) ??
    [...BODY_PREFIXES].find(([, p]) => p === prefix)?.[0];
  if (member !== undefined) {
    const given = extra[member] ?? {};
    built[member] = isObject(given)
      ? { ...REQUIRED_BODY_FIELDS[member], ...given }
      : given;
  }
  return built;
}

/** A REPLACE override; `bundle()` fills its entity's provenance. */
export function replace(id: string, extra: JsonObject = {}): JsonObject {
  return { targetId: id, op: "OVERRIDE_OP_REPLACE", entity: entity(id, extra) };
}

/** A PATCH override. `fieldMask` is comma-separated lowerCamelCase paths. */
export function patch(
  id: string,
  fieldMask: string,
  partial: JsonObject,
): JsonObject {
  return {
    targetId: id,
    op: "OVERRIDE_OP_PATCH",
    entity: { id, ...partial },
    fieldMask,
  };
}

/** A REMOVE override. */
export function remove(id: string): JsonObject {
  return { targetId: id, op: "OVERRIDE_OP_REMOVE" };
}

/**
 * A release bundle. `kind` is a `SourceKind` JSON name (default
 * `SOURCE_KIND_RULEBOOK`), `schemaVersion` defaults to the installed schema's
 * version, and `supersedes` lists `sourceId@releaseDate`. The source's relation fields
 * (`core`, `requires`, `amends`, `revises`) are set only when given.
 * Entities and REPLACE overrides get this release's provenance, under any
 * provenance fields they set themselves.
 */
export function bundle(opts: {
  source: string;
  date: string;
  kind?: string;
  schemaVersion?: string;
  supersedes?: string[];
  core?: boolean;
  requires?: string[];
  amends?: string;
  revises?: string[];
  entities?: JsonObject[];
  overrides?: JsonObject[];
}): JsonObject {
  const {
    source,
    date,
    kind = "SOURCE_KIND_RULEBOOK",
    schemaVersion = schemaPackage.version,
  } = opts;
  const relations: JsonObject = {};
  for (const field of ["core", "requires", "amends", "revises"] as const) {
    const value = opts[field];
    if (value !== undefined) relations[field] = value;
  }
  const withProvenance = (e: JsonObject): JsonObject => {
    const given = e["provenance"] ?? {};
    if (!isObject(given)) return e;
    return {
      ...e,
      provenance: { sourceId: source, releaseDate: date, ...given },
    };
  };
  return {
    schemaVersion,
    source: {
      id: source,
      title: `Sample source ${source}`,
      kind,
      publisher: "Sample Publisher",
      license: "LICENSE_ORIGINAL",
      attribution: "Original test content.",
      ...relations,
    },
    release: {
      sourceId: source,
      releaseDate: date,
      supersedes: (opts.supersedes ?? []).map((key) => {
        const [sourceId = "", releaseDate = ""] = key.split("@");
        return { sourceId, releaseDate };
      }),
    },
    entities: (opts.entities ?? []).map(withProvenance),
    overrides: (opts.overrides ?? []).map((o) =>
      o["op"] === "OVERRIDE_OP_REPLACE" && isObject(o["entity"])
        ? { ...o, entity: withProvenance(o["entity"]) }
        : o,
    ),
  };
}
