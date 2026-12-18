import {
  create,
  type DescField,
  fromJson,
  type JsonValue,
} from "@bufbuild/protobuf";
import {
  type ReleaseBundle,
  ReleaseBundleSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/bundle_pb.js";
import {
  type Entity,
  EntitySchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import {
  type Override,
  OverrideOp,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/override_pb.js";
import {
  SourceKind,
  SourceReleaseSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/source_pb.js";
import schemaPackage from "@goodmustache/sf2e-schema/package.json" with { type: "json" };
import { orderReleases, supersedesCycles, uncheckedPinKey } from "./order.ts";
import { stringPattern } from "./refs.ts";
import { sourceFacts } from "./relations.ts";
import { compareStrings } from "./strings.ts";
import {
  type Catalog,
  CatalogError,
  type CatalogRelease,
  pinKey,
  type ReleasePin,
} from "./types.ts";

/** A `schemaVersion`: `MAJOR.MINOR.PATCH`, numbers without leading zeros except the patch. */
const SCHEMA_VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.\d+$/;
/** The oldest schema whose bundles this build reads: the first whose `TextBlock` fields the builder reads. */
const OLDEST_SCHEMA = [0, 9] as const;
/** The installed schema's major and minor: the newest whose bundles this build reads. */
const NEWEST_SCHEMA = installedSchema();
const SCHEMA_RANGE = `\`${OLDEST_SCHEMA.join(".")}.0\` to \`${NEWEST_SCHEMA.join(".")}.x\``;

function installedSchema(): readonly [number, number] {
  const installed = majorMinor(schemaPackage.version);
  if (installed === undefined)
    throw new Error(
      "@goodmustache/sf2e-schema has no MAJOR.MINOR.PATCH version",
    );
  return installed;
}

function majorMinor(version: string): readonly [number, number] | undefined {
  const match = SCHEMA_VERSION.exec(version);
  return match === null ? undefined : [Number(match[1]), Number(match[2])];
}

/** Whether `[major, minor]` `a` comes before `b`. */
const before = (
  a: readonly [number, number],
  b: readonly [number, number],
): boolean => a[0] < b[0] || (a[0] === b[0] && a[1] < b[1]);

/** Whether this build reads bundles that declare `version`. */
function isSupportedSchema(version: string): boolean {
  const given = majorMinor(version);
  if (given === undefined) return false;
  return !before(given, OLDEST_SCHEMA) && !before(NEWEST_SCHEMA, given);
}

const RELEASE_DATE = releaseDatePattern();

function releaseDatePattern(): RegExp {
  const pattern = stringPattern(SourceReleaseSchema.field.releaseDate);
  if (pattern === undefined || pattern === "")
    throw new Error("SourceRelease.release_date has no pattern");
  return new RegExp(pattern);
}

/** Whether `text` has the form of a release date, `YYYY-MM-DD`. */
export const isReleaseDate = (text: string): boolean => RELEASE_DATE.test(text);

/** The members of the `Entity.body` oneof. */
export const BODY_FIELDS: readonly DescField[] = EntitySchema.fields.filter(
  (f) => f.oneof?.name === "body",
);

/** The id prefix of entities whose body is `member`. */
const prefixOf = (member: DescField): string =>
  member.name.replaceAll("_", "-");

/** The body member that an entity id's prefix names. */
export function bodyMemberOf(id: string): DescField | undefined {
  const dot = id.indexOf(".");
  return dot < 0
    ? undefined
    : BODY_FIELDS.find((f) => prefixOf(f) === id.slice(0, dot));
}

/** `"class_feature.level"` as it is written in JSON, `"classFeature.level"`. */
function jsonPath(path: string): string {
  return path.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());
}

/** The value of the first of `keys` that `json` holds as a non-empty string. */
function stringMember(
  json: JsonValue | undefined,
  keys: readonly string[],
): string | undefined {
  if (typeof json !== "object" || json === null || Array.isArray(json))
    return undefined;
  return keys
    .map((k) => json[k])
    .find((v) => typeof v === "string" && v !== "") as string | undefined;
}

/** The pin that unparsed bundle JSON names, as far as it can be read. */
function pinOfJson(json: JsonValue): ReleasePin {
  const isObject =
    typeof json === "object" && json !== null && !Array.isArray(json);
  const release = isObject ? json["release"] : undefined;
  return {
    sourceId: stringMember(release, ["sourceId", "source_id"]) ?? "",
    releaseDate: stringMember(release, ["releaseDate", "release_date"]) ?? "",
  };
}

/** Where the body of `entity` fails to match the prefix of `id`, if it does. */
function bodyProblem(entity: Entity, id: string): string | undefined {
  const member = BODY_FIELDS.find((f) => f.localName === entity.body.case);
  if (member === undefined) return "has no body";
  if (id === "" || bodyMemberOf(id) === member) return undefined;
  return `has the body \`${member.jsonName}\`, whose id prefix is \`${prefixOf(member)}\``;
}

function sourceProblems(bundle: ReleaseBundle): string[] {
  const { schemaVersion, source, release } = bundle;
  const problems: string[] = [];
  if (!isSupportedSchema(schemaVersion)) {
    problems.push(`schemaVersion \`${schemaVersion}\` is not ${SCHEMA_RANGE}`);
  }
  if (source === undefined) {
    problems.push("no source");
  } else {
    if (source.id === "") problems.push("no source.id");
    // Enums are open: `fromJson` accepts numbers the schema does not name.
    if (
      source.kind === SourceKind.UNSPECIFIED ||
      SourceKind[source.kind] === undefined
    ) {
      problems.push(`source.kind ${source.kind} is not a source kind`);
    }
  }
  if (release === undefined) {
    problems.push("no release");
  } else {
    if (release.sourceId === "") {
      problems.push("no release.sourceId");
    } else if (
      source !== undefined &&
      source.id !== "" &&
      source.id !== release.sourceId
    ) {
      problems.push(
        `release.sourceId \`${release.sourceId}\` is not source.id \`${source.id}\``,
      );
    }
    if (!isReleaseDate(release.releaseDate)) {
      problems.push(`releaseDate \`${release.releaseDate}\` is not YYYY-MM-DD`);
    }
  }
  return problems;
}

function entityProblems(entities: readonly Entity[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [i, entity] of entities.entries()) {
    const { id } = entity;
    const name = id === "" ? `entity #${i + 1}` : `entity \`${id}\``;
    if (id === "") problems.push(`${name} has no id`);
    else if (seen.has(id)) problems.push(`${name} is repeated`);
    seen.add(id);
    const body = bodyProblem(entity, id);
    if (body !== undefined) problems.push(`${name} ${body}`);
  }
  return problems;
}

/** What is wrong with one fieldMask path, in proto field names, for a patch of `targetId`. */
function pathProblem(path: string, targetId: string): string | undefined {
  const [head = "", ...rest] = path.split(".");
  if (head === "id") return "names the id";
  let field = EntitySchema.fields.find((f) => f.name === head);
  if (
    field?.oneof?.name === "body" &&
    targetId !== "" &&
    field !== bodyMemberOf(targetId)
  ) {
    return "names a body member that is not the target's";
  }
  for (const segment of rest) {
    // Only singular message fields have paths below them.
    field =
      field?.fieldKind === "message"
        ? field.message.fields.find((f) => f.name === segment)
        : undefined;
  }
  return field === undefined ? "does not exist on Entity" : undefined;
}

function overrideProblems(override: Override): string[] {
  const { targetId, op, entity, fieldMask } = override;
  const problems: string[] = [];
  if (targetId === "") problems.push("has no targetId");
  // Enums are open: `fromJson` accepts numbers the schema does not name.
  const opName = OverrideOp[op];
  if (op === OverrideOp.UNSPECIFIED || opName === undefined) {
    return [...problems, `has the unknown op ${op}`];
  }
  if (op === OverrideOp.REMOVE) {
    if (entity !== undefined) problems.push("REMOVE must not carry an entity");
  } else if (entity === undefined) {
    problems.push(`${opName} must carry an entity`);
  } else {
    if (targetId !== "" && entity.id !== targetId) {
      problems.push(
        `has entity.id \`${entity.id}\`, which is not its targetId`,
      );
    }
    const body =
      op === OverrideOp.REPLACE ? bodyProblem(entity, targetId) : undefined;
    if (body !== undefined) problems.push(`entity ${body}`);
  }
  if (op !== OverrideOp.PATCH) {
    if (fieldMask !== undefined)
      problems.push(`${opName} must not carry a fieldMask`);
  } else if (fieldMask === undefined || fieldMask.paths.length === 0) {
    problems.push("PATCH must carry a non-empty fieldMask");
  } else {
    for (const path of fieldMask.paths) {
      const problem = pathProblem(path, targetId);
      if (problem !== undefined)
        problems.push(`fieldMask path \`${jsonPath(path)}\` ${problem}`);
    }
  }
  return problems;
}

function overridesProblems(overrides: readonly Override[]): string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const [i, override] of overrides.entries()) {
    const { targetId } = override;
    const name =
      targetId === "" ? `override #${i + 1}` : `override of \`${targetId}\``;
    if (targetId !== "" && seen.has(targetId))
      problems.push(`${name} is repeated`);
    seen.add(targetId);
    for (const problem of overrideProblems(override))
      problems.push(`${name} ${problem}`);
  }
  return problems;
}

/**
 * What is wrong with the references to superseded releases, once for each
 * reference. `named` holds the `uncheckedPinKey` of every named release.
 */
function supersedesProblems(
  bundle: ReleaseBundle,
  named: ReadonlyMap<string, ReleaseBundle>,
): string[] {
  const supersedes = new Map(
    (bundle.release?.supersedes ?? []).map((pin) => [
      uncheckedPinKey(pin),
      pin,
    ]),
  );
  const problems: string[] = [];
  for (const [key, pin] of supersedes) {
    const { sourceId, releaseDate } = pin;
    if (sourceId === "" || !isReleaseDate(releaseDate)) {
      problems.push(
        `supersedes a malformed reference: sourceId \`${sourceId}\`, releaseDate \`${releaseDate}\``,
      );
    } else if (!named.has(key)) {
      problems.push(`supersedes unknown release \`${pinKey(pin)}\``);
    }
  }
  return problems;
}

/** Parses bundle JSON, or says why it does not parse. */
function parse(
  json: JsonValue,
): { bundle: ReleaseBundle } | { problem: string } {
  try {
    return { bundle: fromJson(ReleaseBundleSchema, json) };
  } catch (error) {
    return { problem: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Parses, checks and orders every published release bundle. `fromJson` accepts
 * missing fields, so this checks each value that resolution relies on.
 *
 * @throws {CatalogError} with every problem found.
 */
export function createCatalog(bundles: Iterable<JsonValue>): Catalog {
  const problems: string[] = [];
  // Every release with a name, even a rejected one, so that a release that
  // supersedes a rejected one is not reported as well. The values of rejected
  // bundles are unchecked, so the keys are too.
  const named = new Map<string, ReleaseBundle>();
  const labelled: { label: string; bundle: ReleaseBundle }[] = [];
  let number = 0;
  for (const json of bundles) {
    number += 1;
    const parsed = parse(json);
    const bundle =
      "bundle" in parsed
        ? parsed.bundle
        : create(ReleaseBundleSchema, { release: pinOfJson(json) });
    const { sourceId = "", releaseDate = "" } = bundle.release ?? {};
    const pin: ReleasePin = { sourceId, releaseDate };
    const isNamed = sourceId !== "" && releaseDate !== "";
    const label = isNamed ? pinKey(pin) : `bundle #${number}`;
    labelled.push({ label, bundle });
    const found =
      "bundle" in parsed
        ? [
            ...sourceProblems(bundle),
            ...entityProblems(bundle.entities),
            ...overridesProblems(bundle.overrides),
          ]
        : [parsed.problem];
    if (isNamed) {
      const key = uncheckedPinKey(pin);
      if (named.has(key)) found.push(`repeated by bundle #${number}`);
      else named.set(key, bundle);
    }
    for (const problem of found) problems.push(`${label}: ${problem}`);
  }

  for (const { label, bundle } of labelled) {
    for (const problem of supersedesProblems(bundle, named))
      problems.push(`${label}: ${problem}`);
  }
  // Only a malformed reference could name a release without a release date, and
  // it is reported as malformed.
  const dated = [...named.values()].filter((b) =>
    isReleaseDate(b.release?.releaseDate ?? ""),
  );
  for (const problem of supersedesCycles(dated)) problems.push(problem);
  if (problems.length > 0) throw new CatalogError(problems);

  const facts = sourceFacts(dated);
  const { order, problems: orderProblems } = orderReleases(dated, facts);
  // A source already in a relation cycle gets no second cycle problem.
  const reported = new Set(
    facts.problems.map((p) => JSON.stringify([p.sourceId, p.relation])),
  );
  const relationProblems = [
    ...facts.problems,
    ...orderProblems.filter(
      (p) => !reported.has(JSON.stringify([p.sourceId, p.relation])),
    ),
  ].toSorted(
    (a, b) =>
      compareStrings(a.sourceId, b.sourceId) ||
      compareStrings(a.relation, b.relation),
  );

  const releases: CatalogRelease[] = [];
  const definers = new Map<string, CatalogRelease[]>();
  for (const bundle of order) {
    const { sourceId = "", releaseDate = "" } = bundle.release ?? {};
    const pin: ReleasePin = { sourceId, releaseDate };
    const release: CatalogRelease = {
      pin,
      key: pinKey(pin),
      index: releases.length,
      bundle,
    };
    releases.push(release);
    for (const { id } of bundle.entities) {
      const defining = definers.get(id);
      if (defining === undefined) definers.set(id, [release]);
      else defining.push(release);
    }
  }
  return {
    releases,
    byKey: new Map(releases.map((r) => [r.key, r])),
    definers,
    sources: facts.sources,
    ...(facts.coreSourceId === undefined
      ? {}
      : { coreSourceId: facts.coreSourceId }),
    relationProblems,
  };
}
