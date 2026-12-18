import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { createCatalog } from "./catalog.ts";
import { resolveRuleset } from "./resolve.ts";
import {
  chooseReleases,
  completePins,
  completeSelection,
  dependents,
} from "./select.ts";
import { bundle, entity, replace } from "./testing.ts";
import {
  type AddedRelease,
  pinKey,
  type ReleasePin,
  type Selection,
  SelectionError,
} from "./types.ts";

type Change = Omit<Parameters<typeof bundle>[0], "source" | "date">;

/** The bundle of `sourceId@releaseDate`. */
function release(key: string, change: Change = {}): JsonObject {
  const { sourceId, releaseDate } = pinOf(key);
  return bundle({ source: sourceId, date: releaseDate, ...change });
}

/** An errata release of `key` that amends `amends`. */
const errata = (key: string, amends: string, change: Change = {}): JsonObject =>
  release(key, { kind: "SOURCE_KIND_ERRATA", amends, ...change });

function pinOf(key: string): ReleasePin {
  const [sourceId = "", releaseDate = ""] = key.split("@");
  return { sourceId, releaseDate };
}

/** An entity that refers to `ids`. */
const referring = (id: string, ...ids: string[]): JsonObject =>
  entity(id, {
    effects: ids.map((entityId) => ({ grantEntity: { entityId } })),
  });

const describeAdded = (a: AddedRelease) =>
  `${pinKey(a.pin)} ${a.reason} ${pinKey(a.from)}`;

const keys = (selection: Selection) => selection.pins.map(pinKey);

/** Completes `pins` and checks that completing the result adds nothing. */
function complete(bundles: JsonObject[], ...pins: string[]): Selection {
  const catalog = createCatalog(bundles);
  const selection = completeSelection(catalog, pins.map(pinOf));
  const again = completeSelection(catalog, selection.pins);
  expect(again).toEqual({ pins: selection.pins, added: [] });
  return selection;
}

const addedBy = (bundles: JsonObject[], ...pins: string[]) =>
  complete(bundles, ...pins).added.map(describeAdded);

function problems(select: () => unknown): readonly string[] {
  try {
    select();
  } catch (error) {
    expect(error).toBeInstanceOf(SelectionError);
    return (error as SelectionError).problems;
  }
  return [];
}

/** Chooses releases and checks that completing or resolving the result adds nothing. */
function choose(
  bundles: JsonObject[],
  sourceIds: string[],
  asOf?: string,
  excludeSources?: string[],
): Selection {
  const catalog = createCatalog(bundles);
  const selection = chooseReleases(catalog, {
    sourceIds,
    ...(asOf !== undefined && { asOf }),
    ...(excludeSources !== undefined && { excludeSources }),
  });
  expect(completeSelection(catalog, selection.pins)).toEqual({
    pins: selection.pins,
    added: [],
  });
  expect(resolveRuleset(catalog, selection.pins).selection.added).toEqual([]);
  return selection;
}

const chosen = (...args: Parameters<typeof choose>) =>
  choose(...args).added.map(describeAdded);

describe("completeSelection pins", () => {
  const bundles = [
    release("a@2031-01-01"),
    release("b@2031-01-01"),
    release("a@2032-01-01"),
  ];

  it("[RULESET-003] lists pins in catalog order without repeats", () => {
    const selection = complete(
      bundles,
      "a@2032-01-01",
      "b@2031-01-01",
      "a@2032-01-01",
    );
    expect(selection).toEqual({
      pins: [pinOf("b@2031-01-01"), pinOf("a@2032-01-01")],
      added: [],
    });
  });

  it("[RULESET-003] completes an empty pin list, or an empty catalog, to nothing", () => {
    expect(complete(bundles)).toEqual({ pins: [], added: [] });
    expect(complete([])).toEqual({ pins: [], added: [] });
  });

  it("[RULESET-006] throws a SelectionError naming every pin that is not in the catalog", () => {
    const found = problems(() =>
      completeSelection(
        createCatalog(bundles),
        ["z@2031-01-01", "a@2031-01-01", "a@2031-01-02", "z@2031-01-01"].map(
          pinOf,
        ),
      ),
    );
    expect(found).toEqual([
      expect.stringContaining("a@2031-01-02"),
      expect.stringContaining("z@2031-01-01"),
    ]);
  });

  it("[RULESET-006] does not take a malformed pin for a release with the same text", () => {
    // Both have the text form `a@x@2031-01-01`.
    const catalog = createCatalog([
      bundle({ source: "a@x", date: "2031-01-01" }),
    ]);
    const pin = { sourceId: "a@x", releaseDate: "2031-01-01" };
    expect(completeSelection(catalog, [pin]).pins).toEqual([pin]);
    const alias = { sourceId: "a", releaseDate: "x@2031-01-01" };
    expect(problems(() => completeSelection(catalog, [alias]))).toEqual([
      "release `a@x@2031-01-01` is not in the catalog",
    ]);
  });

  it("[RULESET-011] does not change its pins or depend on their order", () => {
    const pins = ["a@2032-01-01", "b@2031-01-01"].map(pinOf);
    const catalog = createCatalog(bundles.toReversed());
    const selection = completeSelection(catalog, pins);
    expect(pins).toEqual(["a@2032-01-01", "b@2031-01-01"].map(pinOf));
    expect(
      completeSelection(createCatalog(bundles), pins.toReversed()),
    ).toEqual(selection);
  });
});

describe("completeSelection by relations", () => {
  const core = [
    release("core@2031-01-01", { core: true }),
    release("core@2032-01-01", { core: true }),
    release("core@2033-01-01", { core: true }),
  ];

  it("[RULESET-004] core is added with its releases up to asOf, else its earliest", () => {
    expect(
      addedBy([...core, release("book@2032-06-01")], "book@2032-06-01"),
    ).toEqual([
      "core@2031-01-01 core book@2032-06-01",
      "core@2032-01-01 core book@2032-06-01",
    ]);
    expect(
      addedBy([...core, release("book@2030-06-01")], "book@2030-06-01"),
    ).toEqual(["core@2031-01-01 core book@2030-06-01"]);
    const book = release("book@2031-06-01");
    expect(chosen([...core, book], ["book"], "2032-06-01")).toEqual([
      "core@2031-01-01 core book@2031-06-01",
      "core@2032-01-01 as-of core@2031-01-01",
    ]);
    expect(chosen([...core, book], ["book"], "2031-06-01")).toEqual([
      "core@2031-01-01 core book@2031-06-01",
    ]);
    expect(
      chosen([...core, release("book@2030-06-01")], ["book"], "2030-12-31"),
    ).toEqual(["core@2031-01-01 core book@2030-06-01"]);
    // Nothing selected, nothing needed.
    expect(addedBy(core)).toEqual([]);
  });

  it("[RULESET-004] requires is transitive with the same date rule", () => {
    const bundles = [
      release("x@2030-06-01"),
      release("b@2031-01-01", { requires: ["x"] }),
      release("a@2032-01-01", { requires: ["b", "a", "ghost"] }),
      release("x@2032-06-01"),
      release("b@2033-01-01", { requires: ["x"] }),
    ];
    expect(addedBy(bundles, "a@2032-01-01")).toEqual([
      "x@2030-06-01 requires a@2032-01-01",
      "b@2031-01-01 requires a@2032-01-01",
    ]);
    const late = [
      release("a@2032-01-01", { requires: ["z"] }),
      release("z@2035-01-01"),
    ];
    expect(addedBy(late, "a@2032-01-01")).toEqual([
      "z@2035-01-01 requires a@2032-01-01",
    ]);
  });

  it("[RULESET-004] a requires cycle adds each source once", () => {
    const bundles = [
      release("a@2031-01-01", { requires: ["b"] }),
      release("b@2031-02-01", { requires: ["a"] }),
    ];
    expect(addedBy(bundles, "b@2031-02-01")).toEqual([
      "a@2031-01-01 requires b@2031-02-01",
    ]);
  });

  it("[RULESET-004] a selected errata adds its amend target", () => {
    const bundles = [
      release("book@2031-01-01"),
      errata("fix@2032-01-01", "book"),
      release("book@2033-01-01"),
      release("faq@2034-01-01", { kind: "SOURCE_KIND_FAQ", amends: "book" }),
    ];
    expect(addedBy(bundles, "fix@2032-01-01")).toEqual([
      "book@2031-01-01 amend-target fix@2032-01-01",
    ]);
    expect(addedBy(bundles, "faq@2034-01-01")).toEqual([
      "book@2031-01-01 amend-target faq@2034-01-01",
      "book@2033-01-01 amend-target faq@2034-01-01",
    ]);
    // Only an errata or FAQ amends.
    const book = [
      release("book@2031-01-01"),
      release("other@2032-01-01", { amends: "book" }),
    ];
    expect(addedBy(book, "other@2032-01-01")).toEqual([]);
  });

  it("[RULESET-004] an errata amending itself or an unknown source adds nothing and is no dependent", () => {
    const bundles = [
      release("book@2031-01-01"),
      errata("self@2032-01-01", "self"),
      errata("lost@2032-02-01", "gone"),
    ];
    const catalog = createCatalog(bundles);
    expect(addedBy(bundles, "self@2032-01-01", "lost@2032-02-01")).toEqual([]);
    expect(
      keys(chooseReleases(catalog, { sourceIds: ["self", "lost"] })),
    ).toEqual(["self@2032-01-01", "lost@2032-02-01"]);
    expect(dependents(catalog, ["book", "self", "lost"])).toEqual(
      new Map([
        ["book", []],
        ["lost", []],
        ["self", []],
      ]),
    );
  });

  it("[RULESET-004] errata of selected sources are added up to asOf unless excluded", () => {
    const bundles = [
      release("book@2031-01-01"),
      errata("e1@2032-01-01", "book"),
      release("faq@2032-06-01", { kind: "SOURCE_KIND_FAQ", amends: "book" }),
      errata("e2@2033-01-01", "book"),
      errata("e1@2034-01-01", "book"),
      errata("other@2032-01-01", "elsewhere"),
    ];
    expect(chosen(bundles, ["book"], "2033-06-01")).toEqual([
      "e1@2032-01-01 errata book@2031-01-01",
      "faq@2032-06-01 errata book@2031-01-01",
      "e2@2033-01-01 errata book@2031-01-01",
    ]);
    expect(chosen(bundles, ["book"], "2033-06-01", ["e2"])).toEqual([
      "e1@2032-01-01 errata book@2031-01-01",
      "faq@2032-06-01 errata book@2031-01-01",
    ]);
    expect(chosen(bundles, ["book"]).at(-1)).toBe(
      "e1@2034-01-01 errata book@2031-01-01",
    );
  });

  it("[RULESET-004] completes what the errata rule adds", () => {
    const bundles = [
      release("book@2031-01-01"),
      release("x@2031-06-01"),
      errata("fix@2032-01-01", "book", { requires: ["x"] }),
    ];
    expect(chosen(bundles, ["book"])).toEqual([
      "x@2031-06-01 requires fix@2032-01-01",
      "fix@2032-01-01 errata book@2031-01-01",
    ]);
  });

  it("[RULESET-004] supersedes adds nothing", () => {
    const bundles = [
      release("a@2031-01-01"),
      release("b@2032-01-01", { supersedes: ["a@2031-01-01"] }),
      release("x@2031-01-01"),
      release("x@2032-01-01", { supersedes: ["x@2031-01-01"] }),
      errata("fix@2032-01-01", "x"),
      release("x@2033-01-01", { supersedes: ["fix@2032-01-01"] }),
    ];
    expect(addedBy(bundles, "b@2032-01-01")).toEqual([]);
    expect(addedBy(bundles, "x@2032-01-01")).toEqual([]);
    expect(addedBy(bundles, "x@2033-01-01")).toEqual([]);
  });

  it("[RULESET-004] completePins adds only unpinned sources, dated on or before the latest needing pin", () => {
    const bundles = [
      release("lib@2031-01-01"),
      release("a@2031-06-01", { requires: ["lib"] }),
      release("lib@2032-01-01"),
      release("b@2032-06-01", { requires: ["lib"] }),
      release("lib@2033-01-01"),
    ];
    expect(addedBy(bundles, "a@2031-06-01", "b@2032-06-01")).toEqual([
      "lib@2031-01-01 requires a@2031-06-01",
      "lib@2032-01-01 requires b@2032-06-01",
    ]);
    expect(
      addedBy(bundles, "a@2031-06-01", "b@2032-06-01", "lib@2032-01-01"),
    ).toEqual([]);
  });

  it("[RULESET-004] completePins does not add errata", () => {
    const bundles = [
      release("book@2031-01-01"),
      errata("fix@2032-01-01", "book"),
    ];
    expect(addedBy(bundles, "book@2031-01-01")).toEqual([]);
  });

  it("[RULESET-004] adds the earlier releases of an added release's source, by catalog order", () => {
    // a@2031-01-01 applies after a@2031-02-01, because it supersedes it.
    const bundles = [
      release("a@2031-02-01"),
      release("a@2031-01-01", { supersedes: ["a@2031-02-01"] }),
      release("b@2031-01-15", { requires: ["a"] }),
    ];
    expect(addedBy(bundles, "b@2031-01-15")).toEqual([
      "a@2031-02-01 earlier-release a@2031-01-01",
      "a@2031-01-01 requires b@2031-01-15",
    ]);
    // The caller's pins are exempt.
    expect(addedBy(bundles, "a@2031-01-01", "b@2031-01-15")).toEqual([]);
  });

  it("[RULESET-004] adds nothing for a missing override target or reference, and reports it", () => {
    const bundles = [
      release("book@2031-01-01", {
        entities: [entity("feat.a"), entity("feat.b")],
      }),
      release("core@2032-01-01", { entities: [referring("feat.c", "feat.b")] }),
      release("fix@2033-01-01", { overrides: [replace("feat.a")] }),
    ];
    const catalog = createCatalog(bundles);
    const { selection, unmet } = completePins(
      catalog,
      ["core@2032-01-01", "fix@2033-01-01"].map(pinOf),
    );
    expect(selection.added).toEqual([]);
    expect(
      unmet.map((u) => [u.reason, u.from.key, u.entityId, u.referrerId]),
    ).toEqual([
      ["override-target", "fix@2033-01-01", "feat.a", undefined],
      ["reference", "core@2032-01-01", "feat.b", "feat.c"],
    ]);
  });

  it("[RULESET-005] from tie-break: reason order core, requires, amend-target, errata, earlier-release, as-of, then catalog order", () => {
    expect(
      addedBy(
        [...core, release("book@2034-01-01", { requires: ["core"] })],
        "book@2034-01-01",
      ),
    ).toEqual([
      "core@2031-01-01 core book@2034-01-01",
      "core@2032-01-01 core book@2034-01-01",
      "core@2033-01-01 core book@2034-01-01",
    ]);
    const lib = [
      release("lib@2031-01-01"),
      errata("fix@2032-01-01", "lib", { requires: ["lib"] }),
    ];
    expect(addedBy(lib, "fix@2032-01-01")).toEqual([
      "lib@2031-01-01 requires fix@2032-01-01",
    ]);
    // fix@2032-06-01 is both an errata of lib and an as-of release of fix.
    const errataFirst = [
      release("lib@2031-01-01"),
      errata("fix@2031-02-01", "lib"),
      release("a@2031-06-01", { requires: ["lib", "fix"] }),
      errata("fix@2032-06-01", "lib"),
    ];
    expect(chosen(errataFirst, ["a"])).toEqual([
      "lib@2031-01-01 requires a@2031-06-01",
      "fix@2031-02-01 requires a@2031-06-01",
      "fix@2032-06-01 errata lib@2031-01-01",
    ]);
    const order = [
      release("lib@2031-01-01"),
      release("z@2032-01-01", { requires: ["lib"] }),
      release("y@2033-01-01", { requires: ["lib"] }),
    ];
    expect(addedBy(order, "y@2033-01-01", "z@2032-01-01")).toEqual([
      "lib@2031-01-01 requires z@2032-01-01",
    ]);
  });

  it("[RULESET-005] resolving chooseReleases output adds nothing", () => {
    const bundles = [
      ...core,
      release("lib@2031-03-01"),
      release("book@2031-06-01", { requires: ["lib"] }),
      errata("fix@2032-06-01", "book"),
      release("lib@2033-03-01"),
    ];
    const catalog = createCatalog(bundles);
    for (const asOf of [undefined, "2032-01-01", "2033-06-01"]) {
      const { pins } = chooseReleases(catalog, {
        sourceIds: ["book"],
        ...(asOf && { asOf }),
      });
      expect(resolveRuleset(catalog, pins).selection).toEqual({
        pins,
        added: [],
      });
    }
  });
});

describe("chooseReleases", () => {
  const core = [
    release("core@2031-01-01", { entities: [entity("feat.a")] }),
    release("core@2032-01-01"),
    release("core@2033-01-01"),
    release("other@2031-01-01"),
  ];

  it("[RULESET-003] pins every release of the sources, up to and including asOf", () => {
    expect(keys(choose(core, ["core"]))).toEqual([
      "core@2031-01-01",
      "core@2032-01-01",
      "core@2033-01-01",
    ]);
    expect(choose(core, ["core", "core"], "2032-01-01")).toEqual({
      pins: ["core@2031-01-01", "core@2032-01-01"].map(pinOf),
      added: [],
    });
    expect(keys(choose(core, ["core"], "2030-12-31"))).toEqual([]);
  });

  it("[RULESET-003] chooses nothing for no sources", () => {
    expect(choose(core, [])).toEqual({ pins: [], added: [] });
    expect(choose([], [])).toEqual({ pins: [], added: [] });
  });

  it("[RULESET-006] throws a SelectionError for unknown sources and a malformed asOf", () => {
    const catalog = createCatalog(core);
    expect(
      problems(() =>
        chooseReleases(catalog, {
          sourceIds: ["y", "core", "Z"],
          asOf: "2031",
        }),
      ),
    ).toEqual([
      "asOf `2031` is not YYYY-MM-DD",
      "source `Z` is not in the catalog",
      "source `y` is not in the catalog",
    ]);
  });

  it.each(["", "2031-1-1", "2031-01-01T00:00", " 2031-01-01"])(
    "[RULESET-006] rejects the malformed asOf %j",
    (asOf) => {
      const catalog = createCatalog(core);
      expect(
        problems(() => chooseReleases(catalog, { sourceIds: [], asOf })),
      ).toEqual([`asOf \`${asOf}\` is not YYYY-MM-DD`]);
    },
  );

  it("[RULESET-003] excludeSources naming a rulebook, a named source or a required errata throws SelectionError", () => {
    const bundles = [
      release("book@2031-01-01"),
      errata("e1@2032-01-01", "book"),
      errata("e2@2033-01-01", "book", { requires: ["e1"] }),
      errata("e3@2033-06-01", "book"),
    ];
    const catalog = createCatalog(bundles);
    const select = (sourceIds: string[], excludeSources: string[]) => () =>
      chooseReleases(catalog, { sourceIds, excludeSources });
    expect(problems(select(["e3"], ["book", "e3", "ghost"]))).toEqual([
      "excluded source `book` is not an errata or FAQ",
      "excluded source `e3` is also named",
      "source `ghost` is not in the catalog",
    ]);
    expect(problems(select(["book"], ["e1"]))).toEqual([
      "excluded source `e1` is needed by `e2`",
    ]);
    expect(problems(select(["book", "e3"], ["e3", "e1"]))).toEqual([
      "excluded source `e1` is needed by `e2`",
      "excluded source `e3` is also named",
    ]);
    // An errata of an errata brings the errata it amends.
    const fixes = createCatalog([...bundles, errata("e4@2034-01-01", "e3")]);
    expect(
      problems(() =>
        chooseReleases(fixes, { sourceIds: ["e4"], excludeSources: ["e3"] }),
      ),
    ).toEqual(["excluded source `e3` is needed by `e4`"]);
    expect(
      keys(
        chooseReleases(catalog, {
          sourceIds: ["book"],
          excludeSources: ["e2"],
        }),
      ),
    ).toEqual(["book@2031-01-01", "e1@2032-01-01", "e3@2033-06-01"]);
    expect(
      keys(
        chooseReleases(catalog, {
          sourceIds: ["book"],
          excludeSources: ["e1", "e2"],
        }),
      ),
    ).toEqual(["book@2031-01-01", "e3@2033-06-01"]);
  });

  it("[RULESET-003] adds an added source's other releases up to asOf", () => {
    const bundles = [
      release("lib@2031-01-01"),
      release("lib@2032-01-01"),
      release("book@2032-06-01", { requires: ["lib", "ext"] }),
      release("ext@2032-03-01"),
      release("lib@2033-01-01"),
      release("ext@2033-03-01"),
    ];
    expect(chosen(bundles, ["book"], "2033-01-01")).toEqual([
      "lib@2031-01-01 requires book@2032-06-01",
      "lib@2032-01-01 requires book@2032-06-01",
      "ext@2032-03-01 requires book@2032-06-01",
      "lib@2033-01-01 as-of lib@2031-01-01",
    ]);
    expect(chosen(bundles, ["book"]).slice(-2)).toEqual([
      "lib@2033-01-01 as-of lib@2031-01-01",
      "ext@2033-03-01 as-of ext@2032-03-01",
    ]);
  });

  it("[RULESET-003] adds a dependency dated after asOf", () => {
    const bundles = [
      release("a@2031-01-01", { requires: ["late"] }),
      release("late@2032-01-01"),
      release("late@2033-01-01"),
    ];
    expect(chosen(bundles, ["a"], "2031-01-01")).toEqual([
      "late@2032-01-01 requires a@2031-01-01",
    ]);
  });

  it("[RULESET-004] adds the releases before one that as-of added", () => {
    // ext@2031-03-01 applies after ext@2031-06-01, because it supersedes it.
    const bundles = [
      release("ext@2031-01-01"),
      release("core@2031-02-01", { requires: ["ext"] }),
      release("ext@2031-06-01"),
      release("ext@2031-03-01", { supersedes: ["ext@2031-06-01"] }),
    ];
    expect(chosen(bundles, ["core"], "2031-04-01")).toEqual([
      "ext@2031-01-01 requires core@2031-02-01",
      "ext@2031-06-01 earlier-release ext@2031-03-01",
      "ext@2031-03-01 as-of ext@2031-01-01",
    ]);
    // A named source's own releases are the caller's.
    expect(keys(choose(bundles, ["core", "ext"], "2031-04-01"))).toEqual([
      "ext@2031-01-01",
      "core@2031-02-01",
      "ext@2031-03-01",
    ]);
  });
});

describe("dependents", () => {
  const bundles = [
    release("core@2031-01-01", { core: true }),
    release("x@2031-02-01"),
    release("b@2031-03-01", { requires: ["x"] }),
    release("a@2031-04-01", { requires: ["b", "a", "ghost"] }),
    errata("e1@2032-01-01", "a"),
    errata("e2@2032-02-01", "a", { requires: ["e1"] }),
  ];
  const catalog = createCatalog(bundles);
  const plain = (ids: string[]) => Object.fromEntries(dependents(catalog, ids));

  it("[RULESET-012] dependents lists requirers, amenders, errata requiring errata, and everyone for core", () => {
    expect(plain(["e2", "e1", "x", "b", "a", "core", "a"])).toEqual({
      a: ["e1", "e2"],
      b: ["a"],
      core: ["a", "b", "e1", "e2", "x"],
      e1: ["e2"],
      e2: [],
      x: ["a", "b"],
    });
    expect([...dependents(catalog, ["x", "a"]).keys()]).toEqual(["a", "x"]);
    expect(plain(["x", "a"])).toEqual({ a: [], x: ["a"] });
    expect(plain([])).toEqual({});
  });

  it("[RULESET-012] throws a SelectionError for an unknown source", () => {
    expect(problems(() => dependents(catalog, ["a", "ghost"]))).toEqual([
      "source `ghost` is not in the catalog",
    ]);
  });
});
