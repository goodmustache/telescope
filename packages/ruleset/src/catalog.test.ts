import type { JsonObject, JsonValue } from "@bufbuild/protobuf";
import schemaPackage from "@goodmustache/sf2e-schema/package.json" with { type: "json" };
import { SourceKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/source_pb.js";
import { describe, expect, it, vi } from "vitest";
import { bodyMemberOf, createCatalog } from "./catalog.ts";
import { bundle, entity, patch, remove, replace } from "./testing.ts";
import { CatalogError } from "./types.ts";

const DATE = "2030-01-01";
const KEY = `core@${DATE}`;

type BundleOptions = Parameters<typeof bundle>[0];

const core = (extra: Partial<BundleOptions> = {}): JsonObject =>
  bundle({ source: "core", date: DATE, ...extra });

/** `core()` with some members of one of its objects replaced. */
function coreWith(part: "source" | "release", members: JsonObject): JsonObject {
  const base = core();
  return { ...base, [part]: { ...(base[part] as JsonObject), ...members } };
}

function problemsOf(bundles: readonly JsonValue[]): readonly string[] {
  try {
    createCatalog(bundles);
  } catch (error) {
    expect(error).toBeInstanceOf(CatalogError);
    return (error as CatalogError).problems;
  }
  return [];
}

/** Expects exactly one problem, naming the `core` bundle and matching `detail`. */
function expectProblem(bundles: readonly JsonValue[], detail: string): void {
  expect(problemsOf(bundles)).toEqual([expect.stringContaining(detail)]);
  expect(problemsOf(bundles)[0]).toContain(KEY);
}

const overriding = (...overrides: JsonObject[]): JsonObject[] => [
  core({ overrides }),
];

describe("createCatalog result", () => {
  it("[RULESET-001] accepts no bundles", () => {
    const catalog = createCatalog([]);
    expect(catalog.releases).toEqual([]);
    expect(catalog.byKey.size).toBe(0);
    expect(catalog.definers.size).toBe(0);
  });

  it("[RULESET-002] orders, keys and indexes the releases", () => {
    const shared = entity("feat.shared");
    const catalog = createCatalog([
      bundle({ source: "late", date: "2031-01-01", entities: [shared] }),
      core({
        entities: [shared, entity("feat.only")],
        overrides: [remove("feat.other")],
      }),
    ]);
    expect(catalog.releases.map((r) => [r.index, r.key, r.pin])).toEqual([
      [0, KEY, { sourceId: "core", releaseDate: DATE }],
      [1, "late@2031-01-01", { sourceId: "late", releaseDate: "2031-01-01" }],
    ]);
    expect([...catalog.byKey.keys()].toSorted()).toEqual([
      KEY,
      "late@2031-01-01",
    ]);
    expect(catalog.byKey.get(KEY)).toBe(catalog.releases[0]);
    expect(catalog.releases[0]?.bundle.entities).toHaveLength(2);
    expect(catalog.definers.get("feat.shared")?.map((r) => r.index)).toEqual([
      0, 1,
    ]);
    expect(catalog.definers.get("feat.only")?.map((r) => r.index)).toEqual([0]);
    expect(catalog.definers.has("feat.other")).toBe(false);
  });

  it("[RULESET-001] reads any iterable", () => {
    function* bundles(): Generator<JsonValue> {
      yield core();
    }
    expect(createCatalog(bundles()).releases).toHaveLength(1);
  });

  it("[RULESET-001] accepts proto field names and numeric enums", () => {
    const { schemaVersion, source, ...rest } = core({
      entities: [entity("feat.sample")],
    });
    const catalog = createCatalog([
      {
        ...rest,
        schema_version: schemaVersion!,
        source: { ...(source as JsonObject), kind: 1 },
        release: { source_id: "core", release_date: DATE },
        overrides: [
          {
            target_id: "feat.sample",
            op: 2,
            entity: { id: "feat.sample" },
            field_mask: "traits",
          },
        ],
      },
    ]);
    expect(catalog.releases[0]?.key).toBe(KEY);
  });

  it("[RULESET-001] accepts every id prefix", () => {
    const ids = [
      "class-feature.sample",
      "damage-type.sample",
      "class.sample",
      "feat.sample.deep",
    ];
    expect(
      problemsOf([core({ entities: ids.map((id) => entity(id)) })]),
    ).toEqual([]);
  });

  it("[RULESET-011] leaves the JSON as it was", () => {
    const input = [
      core({
        entities: [entity("feat.sample")],
        overrides: [patch("feat.sample", "traits", {})],
      }),
    ];
    const before = JSON.stringify(input);
    createCatalog(input);
    expect(JSON.stringify(input)).toBe(before);
  });
});

describe("createCatalog bundle checks", () => {
  it.each<[string, JsonValue]>([
    ["null", null],
    ["an array", []],
    ["a nested array", [[core()]]],
    ["a number", 7],
    ["a string", "bundle"],
    ["a boolean", true],
    ["an object of wrong types", { source: 1, release: [], entities: {} }],
    [
      "null parts",
      { source: null, release: null, entities: null, overrides: null },
    ],
    ["a null entity", { ...core(), entities: [null] }],
    [
      "a null superseded release",
      { ...core(), release: { supersedes: [null] } },
    ],
    ["an empty object", {}],
    [
      "wrongly typed release parts",
      { release: { sourceId: 1, releaseDate: {} } },
    ],
  ])("[RULESET-001] rejects %s as a CatalogError", (_, json) => {
    const problems = problemsOf([json]);
    expect(problems).not.toEqual([]);
    for (const problem of problems)
      expect(problem).toMatch(/^(bundle #1|core@2030-01-01): /);
  });

  it("[RULESET-001] rejects too deeply nested JSON as a CatalogError", () => {
    let test: JsonObject = { term: {} };
    for (let i = 0; i < 20_000; i++) test = { not: test };
    const deep = entity("feat.sample", { feat: { prerequisites: test } });
    expectProblem([core({ entities: [deep] })], "cannot");
  });

  it.each(["releaseDate", "release_date"])(
    "[RULESET-001] names a bundle that does not parse (%s)",
    (dateKey) => {
      const release = { sourceId: "core", [dateKey]: DATE };
      expectProblem([{ ...core(), release, nope: 1 }], '"nope"');
    },
  );

  it("[RULESET-001] names a bundle that does not parse by the first name it has", () => {
    const named = {
      sourceId: "core",
      source_id: "x",
      releaseDate: DATE,
      release_date: "x",
    };
    expect(problemsOf([{ release: named }])).toEqual([
      expect.stringMatching(/^core@2030-01-01: cannot decode/),
    ]);
  });

  it.each<[JsonObject]>([
    [{}],
    [{ release: null }],
    [{ release: { sourceId: "core" } }],
    [{ release: { releaseDate: DATE } }],
  ])(
    "[RULESET-001] numbers the unparseable bundle without a name %j",
    (json) => {
      expect(problemsOf([core(), { ...json, nope: 1 }])).toEqual([
        expect.stringMatching(/^bundle #2: cannot decode/),
      ]);
    },
  );

  it("[RULESET-001] does not call bundles without names repeated", () => {
    const unnamed = coreWith("release", { releaseDate: "" });
    expect(problemsOf([unnamed, unnamed])).toEqual([
      expect.stringMatching(/^bundle #1: releaseDate/),
      expect.stringMatching(/^bundle #2: releaseDate/),
    ]);
  });

  it("[RULESET-001] runs against an installed schema at 0.12.x", () => {
    expect(schemaPackage.version).toMatch(/^0\.12\.\d+$/);
  });

  it.each(["0.10.1", "0.9.0", "0.13.0", "1.0.0"])(
    "[RULESET-001] rejects schemaVersion %j on an unsupported line",
    (schemaVersion) => {
      expect(problemsOf([{ ...core(), schemaVersion }])).toEqual([
        `${KEY}: schemaVersion \`${schemaVersion}\` is not \`0.11.x\` or \`0.12.x\``,
      ]);
    },
  );

  it.each([
    "0.1.0",
    "1.2.0",
    "0.010.0",
    "0.02.0",
    "00.2.0",
    "0.2",
    "0.2.x",
    "0.2.0-rc.1",
    "0x2.0",
    "0.2x0",
    "v0.2.0",
    "0.2.0\n",
    "",
    null,
  ])("[RULESET-001] rejects schemaVersion %j", (schemaVersion) => {
    expectProblem([{ ...core(), schemaVersion }], "schemaVersion");
  });

  it("[RULESET-001] rejects an unset schemaVersion", () => {
    const rest = core();
    delete rest["schemaVersion"];
    expectProblem([rest], "schemaVersion");
  });

  it.each(["0.11.0", "0.11.7", "0.12.0", "0.12.9"])(
    "[RULESET-001] accepts schemaVersion %j",
    (schemaVersion) => {
      expect(problemsOf([{ ...core(), schemaVersion }])).toEqual([]);
    },
  );

  it("[RULESET-001] fails to load with an installed schema that has no version", async () => {
    vi.resetModules();
    vi.doMock("@goodmustache/sf2e-schema/package.json", () => ({
      default: { version: "next" },
    }));
    try {
      await expect(import("./catalog.ts")).rejects.toThrow(
        "@goodmustache/sf2e-schema has no MAJOR.MINOR.PATCH version",
      );
    } finally {
      vi.doUnmock("@goodmustache/sf2e-schema/package.json");
      vi.resetModules();
    }
  });

  it("[RULESET-001] rejects a missing source", () => {
    expectProblem([{ ...core(), source: null }], "no source");
  });

  it("[RULESET-001] rejects a missing release", () => {
    expect(problemsOf([{ ...core(), release: null }])).toEqual([
      "bundle #1: no release",
    ]);
  });

  it.each([null, "SOURCE_KIND_UNSPECIFIED", 0, 99, -1])(
    "[RULESET-001] rejects source kind %j",
    (kind) => {
      expectProblem([coreWith("source", { kind })], "source.kind");
    },
  );

  it.each([null, "", "other"])("[RULESET-001] rejects source.id %j", (id) => {
    expectProblem([coreWith("source", { id })], "source.id");
  });

  it.each([null, ""])(
    "[RULESET-001] rejects release.sourceId %j",
    (sourceId) => {
      expect(problemsOf([coreWith("release", { sourceId })])).toEqual([
        expect.stringMatching(/^bundle #1: .*sourceId/),
      ]);
    },
  );

  it("[RULESET-001] rejects a source and release that both lack the source id", () => {
    const { source } = coreWith("source", { id: "" });
    expect(
      problemsOf([
        { ...coreWith("release", { sourceId: "" }), source: source! },
      ]),
    ).toEqual([
      expect.stringContaining("source.id"),
      expect.stringContaining("release.sourceId"),
    ]);
  });

  it.each([
    "2030-1-1",
    "2030-01-01T00:00",
    " 2030-01-01",
    "2030-01-01\n",
    "20300101",
    "soon",
  ])("[RULESET-001] rejects a malformed releaseDate %j", (releaseDate) => {
    const problems = problemsOf([coreWith("release", { releaseDate })]);
    expect(problems).toEqual([expect.stringContaining("releaseDate")]);
    expect(problems[0]).toContain("core@");
  });

  it.each([null, ""])(
    "[RULESET-001] rejects a null or empty releaseDate %j",
    (releaseDate) => {
      expect(problemsOf([coreWith("release", { releaseDate })])).toEqual([
        expect.stringMatching(/^bundle #1: .*releaseDate/),
      ]);
    },
  );

  it("[RULESET-001] rejects a repeated release", () => {
    expectProblem(
      [core(), bundle({ source: "other", date: DATE }), core()],
      "bundle #3",
    );
  });

  it("[RULESET-001] rejects an unknown superseded release", () => {
    expectProblem(
      [core({ supersedes: ["gone@2029-01-01"] })],
      "gone@2029-01-01",
    );
  });

  it.each<JsonObject>([
    {},
    { sourceId: "core" },
    { releaseDate: DATE },
    { sourceId: null },
  ])("[RULESET-001] rejects the incomplete superseded release %j", (ref) => {
    expectProblem([coreWith("release", { supersedes: [ref] })], "supersedes");
  });

  it("[RULESET-001] rejects a supersedes cycle", () => {
    expectProblem(
      [
        core({ supersedes: ["other@2030-01-01"] }),
        bundle({ source: "other", date: DATE, supersedes: [KEY] }),
      ],
      "cycle",
    );
  });

  it("[RULESET-001] does not call a rejected bundle unknown", () => {
    const later = bundle({
      source: "later",
      date: "2031-01-01",
      supersedes: [KEY],
    });
    expectProblem([later, { ...core(), nope: 1 }], '"nope"');
    expectProblem([later, coreWith("source", { kind: null })], "source.kind");
  });

  it("[RULESET-001] reports every problem of every bundle", () => {
    const problems = problemsOf([
      core({
        entities: [entity("", { feat: {} })],
        overrides: [remove(""), patch("feat.a", "nope,id", {})],
      }),
      7,
      bundle({
        source: "late",
        date: "2031-01-01",
        supersedes: ["gone@2029-01-01"],
      }),
      {
        ...bundle({
          source: "old",
          date: DATE,
          kind: "SOURCE_KIND_UNSPECIFIED",
        }),
        schemaVersion: "9",
      },
    ]);
    expect(problems.map((p) => p.slice(0, p.indexOf(": ")))).toEqual([
      KEY,
      KEY,
      KEY,
      KEY,
      "bundle #2",
      "old@2030-01-01",
      "old@2030-01-01",
      "late@2031-01-01",
    ]);
  });
});

describe("createCatalog relation facts", () => {
  it("[RULESET-001] bundles without relation fields build a catalog with no core source", () => {
    const catalog = createCatalog([
      core(),
      bundle({ source: "book", date: "2031-01-01" }),
      bundle({ source: "fix", date: "2031-06-01", kind: "SOURCE_KIND_ERRATA" }),
    ]);
    expect(catalog.coreSourceId).toBeUndefined();
    expect("coreSourceId" in catalog).toBe(false);
    expect(catalog.sources.get("book")).toEqual({
      kind: SourceKind.RULEBOOK,
      core: false,
      requires: [],
      revises: [],
    });
    expect(catalog.sources.get("fix")?.amends).toBeUndefined();
    expect(catalog.relationProblems).toEqual([
      { sourceId: "fix", relation: "amends", message: expect.any(String) },
    ]);
  });

  it("[RULESET-001] records the core source and sorted relation problems", () => {
    const catalog = createCatalog([
      bundle({ source: "z", date: DATE, requires: ["gone"] }),
      core({ core: true }),
      bundle({ source: "b", date: DATE, revises: ["b"], requires: ["gone"] }),
    ]);
    expect(catalog.coreSourceId).toBe("core");
    expect(catalog.sources.get("core")?.core).toBe(true);
    expect(
      catalog.relationProblems.map((p) => [p.sourceId, p.relation]),
    ).toEqual([
      ["b", "requires"],
      ["b", "revises"],
      ["z", "requires"],
    ]);
  });

  it("[RULESET-001] differing relation fields across releases are a mismatch problem, not a CatalogError", () => {
    const catalog = createCatalog([
      core(),
      bundle({ source: "a", date: "2030-01-01" }),
      bundle({ source: "a", date: "2031-01-01", requires: ["core"] }),
    ]);
    expect(catalog.sources.get("a")?.requires).toEqual(["core"]);
    expect(catalog.relationProblems).toEqual([
      {
        sourceId: "a",
        relation: "mismatch",
        message: expect.stringContaining("a@2030-01-01"),
      },
    ]);
  });

  it("[RULESET-001] a cross-source supersedes outside the allowed set is a problem, not a CatalogError", () => {
    const catalog = createCatalog([
      core(),
      bundle({ source: "late", date: "2031-01-01", supersedes: [KEY] }),
    ]);
    expect(catalog.releases.map((r) => r.key)).toEqual([
      KEY,
      "late@2031-01-01",
    ]);
    expect(catalog.relationProblems).toEqual([
      {
        sourceId: "late",
        relation: "supersedes",
        message: `\`late@2031-01-01\` supersedes \`${KEY}\`, which is neither of the same source nor of an errata or FAQ that amends it`,
      },
    ]);
  });

  it("[RULESET-001] a supersedes cycle still throws CatalogError", () => {
    const fix = (supersedes: string[]): JsonObject =>
      bundle({
        source: "fix",
        date: DATE,
        kind: "SOURCE_KIND_ERRATA",
        amends: "core",
        supersedes,
      });
    expect(
      problemsOf([core({ supersedes: [`fix@${DATE}`] }), fix([KEY])]),
    ).toEqual([`${KEY}: supersedes cycle: ${KEY}, fix@${DATE}`]);
    expect(
      problemsOf([
        core({ supersedes: [`other@${DATE}`] }),
        bundle({ source: "other", date: DATE, supersedes: [KEY] }),
      ]),
    ).toEqual([`${KEY}: supersedes cycle: ${KEY}, other@${DATE}`]);
  });

  it("[RULESET-002] orders releases by source relations", () => {
    const catalog = createCatalog([
      bundle({ source: "a", date: DATE, requires: ["b"] }),
      bundle({ source: "b", date: DATE }),
      core({ core: true }),
      bundle({ source: "late", date: "2029-01-01", supersedes: [KEY] }),
    ]);
    expect(catalog.releases.map((r) => r.key)).toEqual([
      "late@2029-01-01",
      KEY,
      `b@${DATE}`,
      `a@${DATE}`,
    ]);
  });

  it("[RULESET-002] an order cycle is a relation problem, once for each source", () => {
    const catalog = createCatalog([
      core({ core: true, requires: ["a"] }),
      bundle({ source: "a", date: DATE }),
      bundle({ source: "b", date: DATE, requires: ["c"] }),
      bundle({ source: "c", date: DATE, requires: ["b"] }),
    ]);
    expect(catalog.releases.map((r) => r.key)).toEqual([
      `a@${DATE}`,
      KEY,
      `b@${DATE}`,
      `c@${DATE}`,
    ]);
    expect(catalog.relationProblems).toEqual([
      {
        sourceId: "a",
        relation: "cycle",
        message: `release order cycle: a@${DATE}, ${KEY}`,
      },
      {
        sourceId: "b",
        relation: "cycle",
        message: "relation cycle: b, c",
      },
      {
        sourceId: "c",
        relation: "cycle",
        message: "relation cycle: b, c",
      },
      {
        sourceId: "core",
        relation: "core",
        message: "is the core source but declares requires, amends or revises",
      },
      {
        sourceId: "core",
        relation: "cycle",
        message: `release order cycle: a@${DATE}, ${KEY}`,
      },
    ]);
  });
});

describe("bodyMemberOf", () => {
  it("[RULESET-001] gives the body member that an id prefix names", () => {
    expect(bodyMemberOf("class-feature.sample")?.name).toBe("class_feature");
    expect(bodyMemberOf("feat.sample.deep")?.name).toBe("feat");
  });

  it.each(["name.sample", "effects.sample", "feats", "feat", ".feat", ""])(
    "[RULESET-001] gives none for %j",
    (id) => {
      expect(bodyMemberOf(id)).toBeUndefined();
    },
  );
});

describe("createCatalog supersedes checks", () => {
  const GONE = "gone@2029-01-01";
  const gone = (label: string): string =>
    `${label}: supersedes unknown release \`${GONE}\``;
  const malformed = (
    label: string,
    sourceId: string,
    releaseDate: string,
  ): string =>
    `${label}: supersedes a malformed reference: sourceId \`${sourceId}\`, releaseDate \`${releaseDate}\``;
  /** `core()` that supersedes `refs`, given as JSON. */
  const superseding = (...refs: JsonObject[]): JsonObject =>
    coreWith("release", { supersedes: refs });

  it("[RULESET-001] reports every unknown release once per bundle, in order", () => {
    expect(
      problemsOf([
        core({ supersedes: ["z@2029-01-01", GONE, "z@2029-01-01"] }),
        bundle({ source: "a", date: "2029-06-01", supersedes: [GONE] }),
      ]),
    ).toEqual([
      `${KEY}: supersedes unknown release \`z@2029-01-01\``,
      gone(KEY),
      gone("a@2029-06-01"),
    ]);
  });

  it("[RULESET-001] checks a repeated bundle", () => {
    expect(problemsOf([core(), core({ supersedes: [GONE] })])).toEqual([
      `${KEY}: repeated by bundle #2`,
      gone(KEY),
    ]);
  });

  it.each([{ sourceId: "" }, { releaseDate: "" }])(
    "[RULESET-001] checks a bundle without a name %j",
    (unnamed) => {
      const supersedes = [{ sourceId: "gone", releaseDate: "2029-01-01" }];
      expect(
        problemsOf([core(), coreWith("release", { ...unnamed, supersedes })]),
      ).toEqual([expect.stringMatching(/^bundle #2: /), gone("bundle #2")]);
    },
  );

  it("[RULESET-001] does not check an unparseable bundle", () => {
    expectProblem([{ ...core({ supersedes: [GONE] }), nope: 1 }], '"nope"');
  });

  it("[RULESET-001] finds a release that any bundle names, in any order", () => {
    const later = bundle({
      source: "later",
      date: "2031-01-01",
      supersedes: [KEY],
    });
    const repeated = { ...later, nope: 1 };
    const superseding = core({ supersedes: ["later@2031-01-01"] });
    const unparseable = [
      { release: { sourceId: "core", releaseDate: DATE }, nope: 1 },
      { release: { source_id: "core", release_date: DATE }, nope: 1 },
      {
        release: {
          sourceId: "",
          source_id: "core",
          releaseDate: DATE,
          nope: 1,
        },
      },
    ];
    for (const named of [
      core(),
      coreWith("source", { kind: null }),
      ...unparseable,
    ]) {
      for (const bundles of [
        [named, later],
        [later, named],
      ]) {
        expect(problemsOf(bundles).join("\n")).not.toContain("unknown release");
      }
    }
    for (const bundles of [
      [superseding, repeated],
      [repeated, superseding],
    ]) {
      expect(problemsOf(bundles)).toEqual([expect.stringContaining('"nope"')]);
    }
  });

  it("[RULESET-001] finds cycles among the first bundles of each release", () => {
    const other = (supersedes: string[]): JsonObject =>
      bundle({ source: "other", date: DATE, supersedes });
    const cyclic = core({ supersedes: [`other@${DATE}`] });
    expect(problemsOf([core(), other([KEY]), cyclic])).toEqual([
      `${KEY}: repeated by bundle #3`,
    ]);
    expect(problemsOf([cyclic, other([KEY]), core()])).toEqual([
      `${KEY}: repeated by bundle #3`,
      `${KEY}: supersedes cycle: ${KEY}, other@${DATE}`,
    ]);
  });

  it.each([
    ["", "2029-01-01"],
    ["gone", ""],
    ["", ""],
    ["gone", "2029-1-1"],
    ["gone", "2029-01-01\n"],
    ["gone", "x2029-01-01"],
  ])(
    "[RULESET-001] reports the malformed reference %j@%j once",
    (sourceId, releaseDate) => {
      expect(
        problemsOf([
          superseding({ sourceId, releaseDate }, { sourceId, releaseDate }),
        ]),
      ).toEqual([malformed(KEY, sourceId, releaseDate)]);
    },
  );

  // Each pair of names below reads the same when joined with the separator.
  const SEPARATORS = ["", " ", "@", "\0"];

  it.each(SEPARATORS)(
    "[RULESET-001] reports malformed references in order, telling them apart (%j)",
    (sep) => {
      expect(
        problemsOf([
          superseding(
            { sourceId: "a", releaseDate: `b${sep}c` },
            { sourceId: "gone", releaseDate: "2029-01-01" },
            { sourceId: `a${sep}b`, releaseDate: "c" },
          ),
        ]),
      ).toEqual([
        malformed(KEY, "a", `b${sep}c`),
        gone(KEY),
        malformed(KEY, `a${sep}b`, "c"),
      ]);
    },
  );

  it.each(SEPARATORS)(
    "[RULESET-001] does not take a malformed reference for a release with the same text (%j)",
    (sep) => {
      const source = `a${sep}b`;
      const real = (supersedes: JsonObject[]): JsonObject => {
        const base = bundle({ source, date: DATE });
        return {
          ...base,
          release: { ...(base["release"] as JsonObject), supersedes },
        };
      };
      const alias = { sourceId: "a", releaseDate: `b${sep}${DATE}` };
      const bad = (label: string): string =>
        malformed(label, "a", alias.releaseDate);
      expect(problemsOf([real([])])).toEqual([]);
      expect(problemsOf([real([]), superseding(alias)])).toEqual([bad(KEY)]);
      expect(problemsOf([real([alias])])).toEqual([bad(`${source}@${DATE}`)]);
    },
  );

  it.each(SEPARATORS)(
    "[RULESET-001] does not take a malformed release for one with the same text (%j)",
    (sep) => {
      const source = `a${sep}b`;
      const pin = { sourceId: "a", releaseDate: `b${sep}${DATE}` };
      const label = `a@${pin.releaseDate}`;
      const base = bundle({ source: "a", date: DATE });
      const alias = { ...base, release: pin };
      const selfAlias = { ...base, release: { ...pin, supersedes: [pin] } };
      const real = bundle({ source, date: DATE });
      const later = superseding({ sourceId: source, releaseDate: DATE });
      const bad = `${label}: releaseDate \`${pin.releaseDate}\` is not YYYY-MM-DD`;
      expect(problemsOf([real, alias])).toEqual([bad]);
      expect(problemsOf([alias, real, later])).toEqual([bad]);
      expect(problemsOf([alias, later])).toEqual([
        bad,
        `${KEY}: supersedes unknown release \`${source}@${DATE}\``,
      ]);
      // Reported as malformed, so not also as a cycle.
      expect(problemsOf([selfAlias])).toEqual([
        bad,
        malformed(label, "a", pin.releaseDate),
      ]);
      expect(problemsOf([alias, alias])).toEqual([
        bad,
        bad,
        `${label}: repeated by bundle #2`,
      ]);
    },
  );
});

describe("createCatalog problem counts", () => {
  it("[RULESET-001] reports 200,000 entity problems", () => {
    const entities = Array.from({ length: 100_000 }, () => ({}));
    const problems = problemsOf([core({ entities })]);
    expect(problems).toHaveLength(200_000);
    expect(problems.at(-1)).toBe(`${KEY}: entity #100000 has no body`);
  });

  it("[RULESET-001] reports 300,000 problems of one override", () => {
    const mask = Array.from({ length: 300_000 }, () => "nope").join(",");
    expect(problemsOf(overriding(patch("feat.a", mask, {})))).toHaveLength(
      300_000,
    );
  });

  it("[RULESET-001] reports 200,000 unknown superseded releases", () => {
    const supersedes = Array.from(
      { length: 200_000 },
      (_, i) => `gone-${i}@2029-01-01`,
    );
    expect(problemsOf([core({ supersedes })])).toHaveLength(200_000);
  });

  it("[RULESET-001] reports problems too long to list in the message", () => {
    const base = bundle({ source: "s".repeat(1 << 20), date: DATE });
    const problems = problemsOf([
      { ...base, entities: Array.from({ length: 600 }, () => ({})) },
    ]);
    expect(problems).toHaveLength(1200);
  });
});

describe("createCatalog entity checks", () => {
  it.each([null, ""])("[RULESET-001] rejects entity id %j", (id) => {
    expectProblem(
      [core({ entities: [{ ...entity("feat.sample"), id }] })],
      "entity #1",
    );
  });

  it("[RULESET-001] rejects an unset entity id", () => {
    const rest = entity("feat.sample");
    delete rest["id"];
    expectProblem(
      [core({ entities: [entity("feat.other"), rest] })],
      "entity #2",
    );
  });

  it("[RULESET-001] reports entities without ids as missing, not as repeated", () => {
    const problems = problemsOf([
      core({ entities: [entity("", { feat: {} }), entity("", { feat: {} })] }),
    ]);
    expect(problems).toEqual([
      expect.stringContaining("entity #1"),
      expect.stringContaining("entity #2"),
    ]);
  });

  it("[RULESET-001] rejects an entity without a body", () => {
    expectProblem([core({ entities: [{ id: "feat.sample" }] })], "no body");
    expectProblem(
      [core({ entities: [{ ...entity("feat.sample"), feat: null }] })],
      "no body",
    );
  });

  it.each([
    ["feat.sample", "item"],
    ["class-feature.sample", "class"],
    ["class_feature.sample", "classFeature"],
    ["classFeature.sample", "classFeature"],
    ["Feat.sample", "feat"],
    ["feats.sample", "feat"],
    ["feat", "feat"],
    ["feats", "feat"],
    [".feat", "feat"],
    ["constructor.sample", "feat"],
  ])("[RULESET-001] rejects id %s with body %s", (id, member) => {
    expectProblem([core({ entities: [{ id, [member]: {} }] })], `\`${id}\``);
  });

  it("[RULESET-001] rejects a repeated entity id", () => {
    expectProblem(
      [
        core({
          entities: [entity("feat.a"), entity("feat.b"), entity("feat.a")],
        }),
      ],
      "`feat.a`",
    );
  });
});

describe("createCatalog override checks", () => {
  it("[RULESET-001] accepts valid overrides", () => {
    expect(
      problemsOf(
        overriding(
          replace("feat.a"),
          patch("feat.b", "name", { name: "Sample" }),
          remove("feat.c"),
          { ...remove("feat.d"), entity: null, fieldMask: null },
        ),
      ),
    ).toEqual([]);
  });

  it("[RULESET-001] accepts an override of an entity of the same bundle", () => {
    expect(
      problemsOf([
        core({ entities: [entity("feat.a")], overrides: [remove("feat.a")] }),
      ]),
    ).toEqual([]);
  });

  it.each([null, ""])("[RULESET-001] rejects target id %j", (targetId) => {
    expectProblem(overriding({ ...remove("feat.a"), targetId }), "override #1");
    expectProblem(
      overriding({ ...replace("feat.a"), targetId }),
      "override #1",
    );
    expectProblem(
      overriding({ ...patch("feat.a", "feat.level", {}), targetId }),
      "override #1",
    );
  });

  it.each([null, "OVERRIDE_OP_UNSPECIFIED", 0, 4, -1])(
    "[RULESET-001] rejects op %j",
    (op) => {
      expectProblem(overriding({ ...remove("feat.a"), op }), "op");
    },
  );

  it("[RULESET-001] reports a REPLACE whose entity has neither the target's id nor its body", () => {
    const override = { ...replace("feat.a"), entity: entity("skill.a") };
    expect(problemsOf(overriding(override))).toEqual([
      `${KEY}: override of \`feat.a\` has entity.id \`skill.a\`, which is not its targetId`,
      `${KEY}: override of \`feat.a\` entity has the body \`skill\`, whose id prefix is \`skill\``,
    ]);
  });

  it("[RULESET-001] reports an unknown op and a missing target id", () => {
    expect(problemsOf(overriding({ targetId: "", op: 4 }))).toEqual([
      `${KEY}: override #1 has no targetId`,
      `${KEY}: override #1 has the unknown op 4`,
    ]);
  });

  it("[RULESET-001] rejects an unset op", () => {
    expectProblem(overriding({ targetId: "feat.a" }), "op");
  });

  it("[RULESET-001] rejects a repeated override target", () => {
    expectProblem(
      overriding(replace("feat.a"), remove("feat.b"), remove("feat.a")),
      "`feat.a`",
    );
  });

  it("[RULESET-001] reports overrides without targets as missing, not as repeated", () => {
    expect(problemsOf(overriding(remove(""), remove("")))).toEqual([
      expect.stringContaining("override #1"),
      expect.stringContaining("override #2"),
    ]);
  });

  it.each([
    ["REPLACE", replace("feat.a")],
    ["PATCH", patch("feat.a", "traits", {})],
  ])("[RULESET-001] rejects a %s without an entity", (op, override) => {
    expectProblem(
      overriding({ ...override, entity: null }),
      `${op} must carry an entity`,
    );
  });

  it.each([
    ["REPLACE", replace("feat.a")],
    ["PATCH", patch("feat.a", "traits", {})],
  ])(
    "[RULESET-001] rejects a %s whose entity id is not the target id",
    (_, override) => {
      const given = override["entity"] as JsonObject;
      for (const id of ["feat.b", "", null]) {
        expectProblem(
          overriding({ ...override, entity: { ...given, id } }),
          "entity.id",
        );
      }
    },
  );

  it("[RULESET-001] rejects a REPLACE whose body does not match the target id", () => {
    expectProblem(
      overriding({ ...replace("feat.a"), entity: { id: "feat.a" } }),
      "no body",
    );
    expectProblem(overriding(replace("feat.a", { item: {} })), "item");
    expectProblem(overriding(replace("widget.a", { item: {} })), "item");
  });

  it("[RULESET-001] accepts a PATCH entity without a body", () => {
    expect(problemsOf(overriding(patch("feat.a", "feat.level", {})))).toEqual(
      [],
    );
  });

  it.each([null, ""])(
    "[RULESET-001] rejects a PATCH with fieldMask %j",
    (fieldMask) => {
      expectProblem(
        overriding({ ...patch("feat.a", "", {}), fieldMask }),
        "fieldMask",
      );
    },
  );

  it.each(["", "traits"])(
    "[RULESET-001] rejects a REPLACE with fieldMask %j",
    (fieldMask) => {
      expectProblem(
        overriding({ ...replace("feat.a"), fieldMask }),
        "fieldMask",
      );
    },
  );

  it("[RULESET-001] rejects a REMOVE that carries an entity or a fieldMask", () => {
    expectProblem(overriding({ ...remove("feat.a"), entity: {} }), "entity");
    expectProblem(
      overriding({ ...remove("feat.a"), fieldMask: "" }),
      "fieldMask",
    );
    expectProblem(
      overriding({ ...remove("feat.a"), fieldMask: "traits" }),
      "fieldMask",
    );
  });

  it.each([
    ["feat,,traits", "``"],
    [",", "``"],
    ["Feat", "`Feat`"],
    ["feat.Level", "`feat.Level`"],
    ["id", "`id`"],
    ["id.x", "`id.x`"],
    ["nope", "`nope`"],
    ["feat.nope", "`feat.nope`"],
    ["feat.level.x", "`feat.level.x`"],
    ["feat.", "`feat.`"],
    [".feat", "`.feat`"],
    ["traits.name", "`traits.name`"],
    ["text.0", "`text.0`"],
    ["item", "`item`"],
    ["item.level", "`item.level`"],
    ["constructor", "`constructor`"],
    ["body", "`body`"],
    ["__proto__", "fieldMask"],
    ["feat.action_cost", "fieldMask"],
    [" traits", "` traits`"],
    ["feat.level,nope", "`nope`"],
  ])("[RULESET-001] rejects fieldMask %j", (mask, detail) => {
    const problems = problemsOf(overriding(patch("feat.a", mask, {})));
    expect(problems).not.toEqual([]);
    for (const problem of problems) expect(problem).toContain(KEY);
    expect(problems[0]).toMatch(/[fF]ieldMask/);
    if (detail !== "fieldMask") expect(problems[0]).toContain(detail);
  });

  it.each([
    ["feat.a", "feat.level,traits"],
    ["feat.a", "feat"],
    ["feat.a", "feat.actionCost.actions,provenance.page"],
    ["class-feature.a", "classFeature.level"],
    ["class.a", "class.keyAttributes"],
  ])("[RULESET-001] accepts a patch of %s with fieldMask %s", (id, mask) => {
    expect(problemsOf(overriding(patch(id, mask, {})))).toEqual([]);
  });
});
