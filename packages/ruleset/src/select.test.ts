import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { createCatalog } from "./catalog.ts";
import { chooseReleases, completeSelection } from "./select.ts";
import { bundle, entity, patch, remove, replace } from "./testing.ts";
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

function pinOf(key: string): ReleasePin {
  const [sourceId = "", releaseDate = ""] = key.split("@");
  return { sourceId, releaseDate };
}

/** An entity that refers to `ids`. */
const referring = (id: string, ...ids: string[]): JsonObject =>
  entity(id, { effects: ids.map((entityId) => ({ grantEntity: { entityId } })) });

const describeAdded = (a: AddedRelease) =>
  [pinKey(a.pin), a.reason, pinKey(a.from), a.entityId, a.referrerId]
    .filter((s) => s !== undefined)
    .join(" ");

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

describe("completeSelection pins", () => {
  const bundles = [release("a@2031-01-01"), release("b@2031-01-01"), release("a@2032-01-01")];

  it("[RULESET-003] lists pins in catalog order without repeats", () => {
    const selection = complete(bundles, "a@2032-01-01", "b@2031-01-01", "a@2032-01-01");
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
        ["z@2031-01-01", "a@2031-01-01", "a@2031-01-02", "z@2031-01-01"].map(pinOf),
      ),
    );
    expect(found).toEqual([
      expect.stringContaining("a@2031-01-02"),
      expect.stringContaining("z@2031-01-01"),
    ]);
  });

  it("[RULESET-006] does not take a malformed pin for a release with the same text", () => {
    // Both have the text form `a@x@2031-01-01`.
    const catalog = createCatalog([bundle({ source: "a@x", date: "2031-01-01" })]);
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
    expect(completeSelection(createCatalog(bundles), pins.toReversed())).toEqual(selection);
  });
});

describe("completeSelection stage 1", () => {
  it("[RULESET-004] adds a supersedes chain across sources", () => {
    expect(
      addedBy(
        [
          release("a@2031-01-01"),
          release("b@2032-01-01", { supersedes: ["a@2031-01-01"] }),
          release("c@2033-01-01", { supersedes: ["b@2032-01-01"] }),
        ],
        "c@2033-01-01",
      ),
    ).toEqual(["a@2031-01-01 supersedes b@2032-01-01", "b@2032-01-01 supersedes c@2033-01-01"]);
  });

  it("[RULESET-004] adds a superseded release with a later date, and applies it first", () => {
    const selection = complete(
      [
        release("a@2031-01-01", { supersedes: ["b@2031-06-01"] }),
        release("b@2031-06-01", { kind: "SOURCE_KIND_ERRATA", amends: "a" }),
      ],
      "a@2031-01-01",
    );
    expect(keys(selection)).toEqual(["b@2031-06-01", "a@2031-01-01"]);
    expect(selection.added.map(describeAdded)).toEqual(["b@2031-06-01 supersedes a@2031-01-01"]);
  });

  it("[RULESET-004] adds the earlier releases of an added release's source", () => {
    expect(
      addedBy(
        [
          release("a@2031-01-01"),
          release("a@2031-02-01"),
          release("a@2031-03-01"),
          release("a@2031-04-01"),
          release("b@2032-01-01", { supersedes: ["a@2031-03-01"] }),
        ],
        "b@2032-01-01",
      ),
    ).toEqual([
      "a@2031-01-01 earlier-release a@2031-03-01",
      "a@2031-02-01 earlier-release a@2031-03-01",
      "a@2031-03-01 supersedes b@2032-01-01",
    ]);
  });

  it("[RULESET-004] uses catalog order, not dates, for earlier releases", () => {
    expect(
      addedBy(
        [
          release("a@2031-02-01"),
          // Applies after a@2031-02-01, because it supersedes it.
          release("a@2031-01-01", { supersedes: ["x@2031-03-01"] }),
          release("x@2031-03-01", { kind: "SOURCE_KIND_ERRATA", amends: "a" }),
          release("b@2032-01-01", { supersedes: ["a@2031-02-01"] }),
        ],
        "b@2032-01-01",
      ),
    ).toEqual(["a@2031-02-01 supersedes b@2032-01-01"]);
  });

  it("[RULESET-004] exempts the caller's pins from earlier releases", () => {
    const bundles = [
      release("a@2031-01-01"),
      release("a@2031-02-01"),
      release("b@2032-01-01", { supersedes: ["a@2031-02-01"] }),
    ];
    expect(addedBy(bundles, "a@2031-02-01", "b@2032-01-01")).toEqual([]);
  });

  it("[RULESET-005] records a supersedes before an earlier release found in the same run", () => {
    // The first run adds d and the later a, and the second finds the earlier a through both.
    expect(
      addedBy(
        [
          release("a@2031-01-01"),
          release("a@2031-02-01"),
          release("d@2031-03-01", { supersedes: ["a@2031-01-01"] }),
          release("p@2031-04-01", { supersedes: ["a@2031-02-01", "d@2031-03-01"] }),
        ],
        "p@2031-04-01",
      ),
    ).toEqual([
      "a@2031-01-01 supersedes d@2031-03-01",
      "a@2031-02-01 supersedes p@2031-04-01",
      "d@2031-03-01 supersedes p@2031-04-01",
    ]);
  });

  it("[RULESET-005] keeps the cause of the run that adds a release", () => {
    // The second run adds e and the earlier a. Only the third finds that e supersedes a.
    expect(
      addedBy(
        [
          release("a@2031-01-01"),
          release("a@2031-02-01"),
          release("e@2031-03-01", { supersedes: ["a@2031-01-01"] }),
          release("d@2031-04-01", { supersedes: ["e@2031-03-01"] }),
          release("p@2031-05-01", { supersedes: ["a@2031-02-01", "d@2031-04-01"] }),
        ],
        "p@2031-05-01",
      ),
    ).toEqual([
      "a@2031-01-01 earlier-release a@2031-02-01",
      "a@2031-02-01 supersedes p@2031-05-01",
      "e@2031-03-01 supersedes d@2031-04-01",
      "d@2031-04-01 supersedes p@2031-05-01",
    ]);
  });

  it("[RULESET-005] breaks ties by the needing release in catalog order", () => {
    expect(
      addedBy(
        [
          release("z@2031-01-01"),
          release("c@2032-01-01", { supersedes: ["z@2031-01-01"] }),
          release("b@2033-01-01", { supersedes: ["z@2031-01-01"] }),
        ],
        "b@2033-01-01",
        "c@2032-01-01",
      ),
    ).toEqual(["z@2031-01-01 supersedes c@2032-01-01"]);
  });
});

describe("completeSelection stage 2", () => {
  it.each([
    ["REPLACE", replace("feat.a")],
    ["PATCH", patch("feat.a", "name", { name: "New" })],
  ])("[RULESET-004] adds the latest definer before a %s", (_op, override) => {
    expect(
      addedBy(
        [
          release("old@2031-01-01", { entities: [entity("feat.a")] }),
          release("new@2032-01-01", { entities: [entity("feat.a")] }),
          release("errata@2033-01-01", { overrides: [override] }),
          release("reprint@2034-01-01", { entities: [entity("feat.a")] }),
        ],
        "errata@2033-01-01",
      ),
    ).toEqual(["new@2032-01-01 override-target errata@2033-01-01 feat.a"]);
  });

  it("[RULESET-004] adds nothing for an override in the bundle that defines its target", () => {
    expect(
      addedBy(
        [
          release("old@2031-01-01", { entities: [entity("feat.a")] }),
          release("core@2032-01-01", {
            entities: [entity("feat.a")],
            overrides: [patch("feat.a", "name", { name: "New" })],
          }),
        ],
        "core@2032-01-01",
      ),
    ).toEqual([]);
  });

  it("[RULESET-004] adds nothing for a target the selection has from another release", () => {
    expect(
      addedBy(
        [
          release("old@2031-01-01", { entities: [entity("feat.a")] }),
          release("new@2032-01-01", { entities: [entity("feat.a")] }),
          release("errata@2033-01-01", { overrides: [patch("feat.a", "name", {})] }),
        ],
        "old@2031-01-01",
        "errata@2033-01-01",
      ),
    ).toEqual([]);
  });

  it("[RULESET-004] adds nothing for a target that only a later release defines", () => {
    expect(
      addedBy(
        [
          release("errata@2031-01-01", { overrides: [replace("feat.a")] }),
          release("core@2032-01-01", { entities: [entity("feat.a")] }),
        ],
        "errata@2031-01-01",
      ),
    ).toEqual([]);
  });

  it("[RULESET-004] adds nothing when the latest definer is selected, even if an earlier is not", () => {
    expect(
      addedBy(
        [
          release("old@2031-01-01", { entities: [entity("feat.a")] }),
          release("new@2032-01-01", { entities: [entity("feat.a")] }),
          release("cut@2033-01-01", { overrides: [remove("feat.a")] }),
          release("errata@2034-01-01", { overrides: [replace("feat.a")] }),
        ],
        "new@2032-01-01",
        "cut@2033-01-01",
        "errata@2034-01-01",
      ),
    ).toEqual([]);
  });

  it("[RULESET-004] adds nothing for a REMOVE of an absent target", () => {
    expect(
      addedBy(
        [
          release("core@2031-01-01", { entities: [entity("feat.a")] }),
          release("errata@2032-01-01", { overrides: [remove("feat.a")] }),
        ],
        "errata@2032-01-01",
      ),
    ).toEqual([]);
  });

  it("[RULESET-005] adds the definers of every missing target in one run", () => {
    // core supersedes book, but both qualify in the run before that applies.
    expect(
      addedBy(
        [
          release("book@2031-01-01", { entities: [entity("feat.b")] }),
          release("core@2031-02-01", {
            entities: [entity("feat.a")],
            supersedes: ["book@2031-01-01"],
          }),
          release("errata@2032-01-01", { overrides: [replace("feat.a"), replace("feat.b")] }),
        ],
        "errata@2032-01-01",
      ),
    ).toEqual([
      "book@2031-01-01 override-target errata@2032-01-01 feat.b",
      "core@2031-02-01 override-target errata@2032-01-01 feat.a",
    ]);
  });

  it("[RULESET-005] breaks ties by the needing release, then by entity id", () => {
    const bundles = [
      release("core@2031-01-01", { entities: ["a", "b", "c"].map((x) => entity(`feat.${x}`)) }),
      release("z@2032-01-01", { overrides: [replace("feat.c"), replace("feat.b")] }),
      release("y@2033-01-01", { overrides: [replace("feat.a")] }),
    ];
    expect(addedBy(bundles, "y@2033-01-01", "z@2032-01-01")).toEqual([
      "core@2031-01-01 override-target z@2032-01-01 feat.b",
    ]);
  });
});

describe("completeSelection stage 3", () => {
  it("[RULESET-004] adds the latest definer of a reference, up to its referrer", () => {
    expect(
      addedBy(
        [
          release("old@2031-01-01", { entities: [entity("feat.b")] }),
          release("new@2032-01-01", { entities: [entity("feat.b")] }),
          release("core@2033-01-01", { entities: [referring("feat.a", "feat.b")] }),
          release("reprint@2034-01-01", { entities: [entity("feat.b")] }),
        ],
        "core@2033-01-01",
      ),
    ).toEqual(["new@2032-01-01 reference core@2033-01-01 feat.b feat.a"]);
  });

  it.each([
    ["PATCH", { overrides: [patch("feat.a", "name", {})] }],
    ["REPLACE", { overrides: [{ ...replace("feat.a"), entity: referring("feat.a", "feat.b") }] }],
    ["redefinition", { entities: [referring("feat.a", "feat.b")] }],
  ])("[RULESET-004] looks up to the last release that contributed, by a %s", (_op, change) => {
    expect(
      addedBy(
        [
          release("core@2031-01-01", { entities: [referring("feat.a", "feat.b")] }),
          release("more@2032-01-01", { entities: [entity("feat.b")] }),
          release("errata@2033-01-01", change),
        ],
        "core@2031-01-01",
        "errata@2033-01-01",
      ),
    ).toEqual(["more@2032-01-01 reference errata@2033-01-01 feat.b feat.a"]);
  });

  it("[RULESET-004] adds nothing for a reference that only later releases define", () => {
    expect(
      addedBy(
        [
          release("core@2031-01-01", { entities: [referring("feat.a", "feat.b")] }),
          release("more@2032-01-01", { entities: [entity("feat.b")] }),
        ],
        "core@2031-01-01",
      ),
    ).toEqual([]);
  });

  it("[RULESET-004] counts a definition in the referrer's own release", () => {
    // The latest definer is core itself, which is selected, so nothing is added.
    expect(
      addedBy(
        [
          release("old@2031-01-01", { entities: [entity("feat.b")] }),
          release("core@2032-01-01", {
            entities: [referring("feat.a", "feat.b"), entity("feat.b")],
            overrides: [remove("feat.b")],
          }),
        ],
        "core@2032-01-01",
      ),
    ).toEqual([]);
  });

  it("[RULESET-004] follows a chain of overrides and references", () => {
    expect(
      addedBy(
        [
          release("d@2031-01-01", { entities: [entity("feat.c")] }),
          release("c@2031-02-01", { entities: [referring("feat.b", "feat.c")] }),
          release("b@2031-03-01", { entities: [entity("feat.x")] }),
          release("b@2031-04-01", { entities: [referring("feat.a", "feat.b")] }),
          release("errata@2032-01-01", { overrides: [patch("feat.a", "name", {})] }),
        ],
        "errata@2032-01-01",
      ),
    ).toEqual([
      "d@2031-01-01 reference c@2031-02-01 feat.c feat.b",
      "c@2031-02-01 reference errata@2032-01-01 feat.b feat.a",
      "b@2031-03-01 earlier-release b@2031-04-01",
      "b@2031-04-01 override-target errata@2032-01-01 feat.a",
    ]);
  });

  const book = release("book@2031-01-01", { entities: [entity("feat.b")] });
  const core = release("core@2031-02-01", { entities: [referring("feat.a", "feat.b")] });

  it("[RULESET-004] adds no book for a reference that a selected release takes out", () => {
    const errata = release("errata@2032-01-01", { overrides: [replace("feat.a")] });
    expect(addedBy([book, core, errata], "core@2031-02-01", "errata@2032-01-01")).toEqual([]);
    const cut = release("cut@2032-01-01", { overrides: [remove("feat.a")] });
    expect(addedBy([book, core, cut], "core@2031-02-01", "cut@2032-01-01")).toEqual([]);
  });

  it("[RULESET-004] reads references only after stage 1 adds nothing", () => {
    const errata = release("errata@2032-01-01", { overrides: [replace("feat.a")] });
    const later = release("later@2033-01-01", { supersedes: ["errata@2032-01-01"] });
    expect(addedBy([book, core, errata, later], "core@2031-02-01", "later@2033-01-01")).toEqual([
      "errata@2032-01-01 supersedes later@2033-01-01",
    ]);
  });

  it("[RULESET-004] reads references only after stage 2 adds nothing", () => {
    const definer = release("definer@2032-01-01", {
      entities: [entity("feat.c")],
      overrides: [replace("feat.a")],
    });
    const errata = release("errata@2033-01-01", { overrides: [patch("feat.c", "name", {})] });
    expect(addedBy([book, core, definer, errata], "core@2031-02-01", "errata@2033-01-01")).toEqual([
      "definer@2032-01-01 override-target errata@2033-01-01 feat.c",
    ]);
  });

  it("[RULESET-004] runs stage 1 again after stage 2 adds a release", () => {
    // Stage 2 adds mid, and stage 1 what mid supersedes, which defines the reference.
    expect(
      addedBy(
        [
          release("base@2031-01-01", { entities: [entity("feat.b")] }),
          release("mid@2032-01-01", {
            entities: [entity("feat.a")],
            supersedes: ["base@2031-01-01"],
          }),
          release("errata@2033-01-01", {
            overrides: [patch("feat.a", "name", {})],
          }),
          release("faq@2034-01-01", { entities: [referring("feat.c", "feat.b")] }),
        ],
        "errata@2033-01-01",
        "faq@2034-01-01",
      ),
    ).toEqual([
      "base@2031-01-01 supersedes mid@2032-01-01",
      "mid@2032-01-01 override-target errata@2033-01-01 feat.a",
    ]);
  });

  it("[RULESET-004] never withdraws an addition that is no longer needed", () => {
    // fix, which book supersedes, takes the reference to book out.
    const bundles = [
      core,
      release("fix@2031-03-01", { overrides: [replace("feat.a")] }),
      release("book@2031-04-01", {
        entities: [entity("feat.b")],
        supersedes: ["fix@2031-03-01"],
      }),
      release("errata@2031-05-01", { overrides: [patch("feat.a", "name", {})] }),
    ];
    expect(addedBy(bundles, "core@2031-02-01", "errata@2031-05-01")).toEqual([
      "fix@2031-03-01 supersedes book@2031-04-01",
      "book@2031-04-01 reference errata@2031-05-01 feat.b feat.a",
    ]);
  });

  it("[RULESET-005] breaks ties by needing release, entity id, then referring entity id", () => {
    const targets = release("book@2031-01-01", { entities: [entity("feat.x"), entity("feat.y")] });
    const first = release("first@2032-01-01", {
      entities: [
        referring("feat.b", "feat.y"),
        referring("feat.d", "feat.x"),
        referring("feat.c", "feat.y", "feat.x"),
      ],
    });
    const second = release("second@2033-01-01", { entities: [referring("feat.a", "feat.x")] });
    expect(addedBy([targets, first, second], "second@2033-01-01", "first@2032-01-01")).toEqual([
      "book@2031-01-01 reference first@2032-01-01 feat.x feat.c",
    ]);
  });

  it("[RULESET-005] breaks ties by referring entity id, not by which was defined first", () => {
    const bundles = [
      release("book@2031-01-01", { entities: [entity("feat.x")] }),
      release("older@2032-01-01", { entities: [referring("feat.b", "feat.x")] }),
      release("newer@2033-01-01", {
        entities: [referring("feat.a", "feat.x"), referring("feat.b", "feat.x")],
      }),
    ];
    expect(addedBy(bundles, "older@2032-01-01", "newer@2033-01-01")).toEqual([
      "book@2031-01-01 reference newer@2033-01-01 feat.x feat.a",
    ]);
  });

  it("[RULESET-005] breaks ties by code unit", () => {
    const book = release("book@2031-01-01", { entities: [entity("feat.x"), entity("feat.Y")] });
    const entityIds = release("core@2032-01-01", {
      entities: [referring("feat.a", "feat.x", "feat.Y")],
    });
    expect(addedBy([book, entityIds], "core@2032-01-01")).toEqual([
      "book@2031-01-01 reference core@2032-01-01 feat.Y feat.a",
    ]);
    const referrers = release("core@2032-01-01", {
      entities: [referring("feat.a", "feat.x"), referring("feat.B", "feat.x")],
    });
    // The first release contributes to feat.a first, so the fold lists it before feat.B.
    const first = release("first@2031-06-01", { entities: [entity("feat.a")] });
    expect(addedBy([book, first, referrers], "first@2031-06-01", "core@2032-01-01")).toEqual([
      "book@2031-01-01 reference core@2032-01-01 feat.x feat.B",
    ]);
  });

  it("[RULESET-004] selects both sources of a cycle", () => {
    const entities = (from: string, to: string) => [referring(from, to)];
    const references = [
      release("a@2031-01-01", { entities: entities("feat.a", "feat.b") }),
      release("b@2031-01-01", { entities: entities("feat.b", "feat.a") }),
    ];
    expect(addedBy(references, "b@2031-01-01")).toEqual([
      "a@2031-01-01 reference b@2031-01-01 feat.a feat.b",
    ]);
    const overrides = [
      release("a@2031-01-01", { entities: [entity("feat.a")] }),
      release("b@2031-02-01", { entities: [entity("feat.b")], overrides: [replace("feat.a")] }),
      release("a@2031-03-01", { overrides: [replace("feat.b")] }),
    ];
    const all = ["a@2031-01-01", "b@2031-02-01", "a@2031-03-01"];
    for (const start of ["b@2031-02-01", "a@2031-03-01"]) {
      const needed = start === "a@2031-03-01" ? all : all.slice(0, 2);
      expect(keys(complete(overrides, start))).toEqual(needed);
    }
  });
});

describe("chooseReleases", () => {
  function choose(bundles: JsonObject[], sourceIds: string[], asOf?: string): Selection {
    const catalog = createCatalog(bundles);
    const selection = chooseReleases(catalog, { sourceIds, ...(asOf !== undefined && { asOf }) });
    expect(completeSelection(catalog, selection.pins)).toEqual({
      pins: selection.pins,
      added: [],
    });
    return selection;
  }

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
      problems(() => chooseReleases(catalog, { sourceIds: ["y", "core", "Z"], asOf: "2031" })),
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
      expect(problems(() => chooseReleases(catalog, { sourceIds: [], asOf }))).toEqual([
        `asOf \`${asOf}\` is not YYYY-MM-DD`,
      ]);
    },
  );

  it("[RULESET-003] adds an added source's other releases up to asOf", () => {
    const bundles = [
      ...core,
      release("errata@2031-06-01", { overrides: [patch("feat.a", "name", {})] }),
    ];
    expect(choose(bundles, ["errata"], "2032-06-01").added.map(describeAdded)).toEqual([
      "core@2031-01-01 override-target errata@2031-06-01 feat.a",
      "core@2032-01-01 as-of core@2031-01-01",
    ]);
    expect(choose(bundles, ["errata"]).added.map(describeAdded)).toEqual([
      "core@2031-01-01 override-target errata@2031-06-01 feat.a",
      "core@2032-01-01 as-of core@2031-01-01",
      "core@2033-01-01 as-of core@2031-01-01",
    ]);
  });

  it("[RULESET-003] adds the other releases of every added source", () => {
    const bundles = [
      ...core,
      release("book@2031-02-01"),
      release("book@2032-02-01"),
      release("errata@2031-06-01", {
        overrides: [patch("feat.a", "name", {})],
        supersedes: ["book@2031-02-01"],
      }),
    ];
    expect(choose(bundles, ["errata"], "2032-06-01").added.map(describeAdded)).toEqual([
      "core@2031-01-01 override-target errata@2031-06-01 feat.a",
      "book@2031-02-01 supersedes errata@2031-06-01",
      "core@2032-01-01 as-of core@2031-01-01",
      "book@2032-02-01 as-of book@2031-02-01",
    ]);
  });

  it("[RULESET-003] needs an as-of release by the source's earliest added release", () => {
    // Completion adds core@2032-01-01 first, then the earlier release.
    const errata = release("errata@2032-06-01", { supersedes: ["core@2032-01-01"] });
    expect(choose([...core, errata], ["errata"]).added.map(describeAdded)).toEqual([
      "core@2031-01-01 earlier-release core@2032-01-01",
      "core@2032-01-01 supersedes errata@2032-06-01",
      "core@2033-01-01 as-of core@2031-01-01",
    ]);
  });

  it("[RULESET-003] completes what as-of adds", () => {
    const bundles = [
      release("core@2031-01-01", { entities: [entity("feat.a")] }),
      release("book@2031-02-01", { entities: [entity("feat.b")] }),
      release("core@2031-03-01", { entities: [referring("feat.c", "feat.b")] }),
      release("book@2031-04-01"),
      release("errata@2031-05-01", { overrides: [patch("feat.a", "name", {})] }),
    ];
    expect(choose(bundles, ["errata"]).added.map(describeAdded)).toEqual([
      "core@2031-01-01 override-target errata@2031-05-01 feat.a",
      "book@2031-02-01 reference core@2031-03-01 feat.b feat.c",
      "core@2031-03-01 as-of core@2031-01-01",
      "book@2031-04-01 as-of book@2031-02-01",
    ]);
  });

  it("[RULESET-003] adds a dependency dated after asOf", () => {
    const bundles = [
      release("late@2032-01-01"),
      release("core@2031-01-01", { supersedes: ["late@2032-01-01"] }),
      release("late@2030-01-01"),
      release("late@2033-01-01"),
    ];
    expect(choose(bundles, ["core"], "2031-01-01").added.map(describeAdded)).toEqual([
      "late@2030-01-01 earlier-release late@2032-01-01",
      "late@2032-01-01 supersedes core@2031-01-01",
    ]);
  });

  it("[RULESET-004] adds the releases before one that as-of added", () => {
    const bundles = [
      release("ext@2031-01-01", { entities: [entity("feat.x")] }),
      release("core@2031-02-01", { entities: [referring("feat.a", "feat.x")] }),
      release("ext@2031-06-01"),
      release("other@2031-07-01", { kind: "SOURCE_KIND_ERRATA", amends: "ext" }),
      // Applies after ext@2031-06-01, because of what it supersedes.
      release("ext@2031-03-01", { supersedes: ["other@2031-07-01"] }),
    ];
    expect(choose(bundles, ["core"], "2031-04-01").added.map(describeAdded)).toEqual([
      "ext@2031-01-01 reference core@2031-02-01 feat.x feat.a",
      "ext@2031-06-01 earlier-release ext@2031-03-01",
      "other@2031-07-01 supersedes ext@2031-03-01",
      "ext@2031-03-01 as-of ext@2031-01-01",
    ]);
    // A named source's own releases are the caller's.
    expect(keys(choose(bundles, ["core", "ext"], "2031-04-01"))).toEqual([
      "ext@2031-01-01",
      "core@2031-02-01",
      "other@2031-07-01",
      "ext@2031-03-01",
    ]);
  });
});
