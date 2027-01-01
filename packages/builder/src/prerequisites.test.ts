import { fromJson, type JsonObject } from "@bufbuild/protobuf";
import {
  type Entity,
  EntitySchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { PredicateSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import { describe, expect, it } from "vitest";
import { entity } from "../test/fixtures/index.ts";
import {
  fixedPoint,
  grantedPlacement,
  keepPlacement,
  nonMonotonePlacement,
  type Placement,
  type PlacementCheck,
  pickPlacement,
  verdictWithoutState,
} from "./prerequisites.ts";
import type { State } from "./state.ts";
import type { Pick } from "./types.ts";

/**
 * One placement of a small invented build: a feat in a slot, a feat another placement grants, or a pick of an
 * option-list choice. `run` below plays phase B over them: a placement applies when it is kept and its grantor
 * applies.
 */
interface Spec {
  /** The feat id, or for an option pick the option slug. */
  readonly id: string;
  readonly kind: "feat" | "option";
  /** For an option pick: the choice key whose picks it joins. */
  readonly choice?: string;
  readonly grantor?: Placement;
  readonly ancestrySlot?: boolean;
  readonly traits?: readonly string[];
  readonly check?: JsonObject;
  readonly textOnly?: boolean;
  readonly ignorePrerequisites?: boolean;
  /** Entity ids it grants that are not placements. */
  readonly grants?: readonly string[];
  readonly poolTraits?: readonly string[];
}

const has = (id: string): JsonObject => ({
  term: { kind: "TERM_KIND_HAS_ENTITY", value: id },
});
const feat = (id: string, extra: Partial<Spec> = {}): Spec => ({
  id,
  kind: "feat",
  ...extra,
});
const BASE_POOL = ["fixture"];

function world(specs: Readonly<Record<Placement, Spec>>) {
  const placements = Object.keys(specs);
  const spec = (p: Placement): Spec => {
    const s = specs[p];
    if (s === undefined) throw new Error(`no spec for ${p}`);
    return s;
  };
  const entities = new Map(
    placements
      .filter((p) => spec(p).kind === "feat")
      .map((p) => {
        const s = spec(p);
        const traits = (s.traits ?? []).map((name) => ({ name }));
        return [
          s.id,
          fromJson(EntitySchema, entity(s.id, { traits })),
        ] as const;
      }),
  );
  let runs = 0;

  const run = (kept: ReadonlySet<Placement>): State => {
    runs += 1;
    const applies = (p: Placement): boolean => {
      const g = spec(p).grantor;
      return kept.has(p) && (g === undefined || applies(g));
    };
    const granted = new Map<string, { entity: Entity; order: number }>();
    const choicePicks = new Map<string, Pick[]>();
    const featPoolTraits = new Set(BASE_POOL);
    for (const p of placements.filter(applies)) {
      const s = spec(p);
      if (s.kind === "feat") {
        const e = entities.get(s.id);
        if (e !== undefined)
          granted.set(s.id, { entity: e, order: granted.size });
      } else if (s.choice !== undefined) {
        choicePicks.set(s.choice, [
          ...(choicePicks.get(s.choice) ?? []),
          { option: s.id },
        ]);
      }
      for (const id of s.grants ?? []) {
        granted.set(id, {
          entity: fromJson(EntitySchema, entity(id)),
          order: granted.size,
        });
      }
      for (const t of s.poolTraits ?? []) featPoolTraits.add(t);
    }
    return {
      level: 1,
      entities,
      attributes: {
        strength: 0,
        dexterity: 0,
        constitution: 0,
        intelligence: 0,
        wisdom: 0,
        charisma: 0,
      },
      granted,
      trainings: [],
      choicePicks,
      grantedIds: new Map(),
      selfTraits: new Set(),
      featPoolTraits,
    };
  };

  const without = (p: Placement): Placement[] => {
    const s = spec(p);
    return placements.filter((q) => {
      const o = spec(q);
      return s.kind === "feat"
        ? o.kind === "feat" && o.id === s.id
        : o.choice === s.choice;
    });
  };

  const check = (p: Placement): PlacementCheck => {
    const s = spec(p);
    const owner =
      s.kind === "feat"
        ? { entityId: s.id, via: p.split("#")[0] ?? p }
        : { entityId: (s.choice ?? "").split("/")[0] ?? "" };
    return {
      owner,
      reason: s.kind === "feat" ? "prerequisite" : "when",
      ...(s.kind === "feat" ? { featId: s.id } : {}),
      ...(s.check === undefined
        ? {}
        : { predicate: fromJson(PredicateSchema, s.check) }),
      ancestrySlot: s.ancestrySlot ?? false,
      textOnly: s.textOnly ?? false,
      ignorePrerequisites: s.ignorePrerequisites ?? false,
    };
  };
  const inPool = (featId: string, state: State): boolean =>
    (state.entities.get(featId)?.traits ?? []).some((t) =>
      state.featPoolTraits.has(t.name),
    );

  return {
    placements,
    run,
    runs: () => runs,
    solve: (order: readonly Placement[] = placements) =>
      fixedPoint(
        order,
        run,
        without,
        (p, state) => keepPlacement(check(p), state, inPool),
        (p, state) => nonMonotonePlacement(check(p), state),
      ),
  };
}

const slot = (name: string, n = 1): string =>
  pickPlacement(`character/${name}@1`, n - 1);
const ANC = slot("ancestry-feat-1");
const GEN = slot("general-feat-1");
const SKL = slot("skill-feat-1");
const CLS = slot("class-feat-1");

describe("prerequisite fixed point [BUILD-019]", () => {
  it("[BUILD-019] a chain drops A, then B that needs A, in two dropping passes", () => {
    const w = world({
      [GEN]: feat("feat.a", { check: has("feat.x") }),
      [SKL]: feat("feat.b", { check: has("feat.a") }),
    });
    const r = w.solve();
    expect([...r.dropped]).toEqual([
      [GEN, "prerequisite"],
      [SKL, "prerequisite"],
    ]);
    expect([...r.kept]).toEqual([]);
    expect(r.passes).toBe(3);
  });

  it("[BUILD-019] a mutually dependent pair both survive", () => {
    const w = world({
      [GEN]: feat("feat.a", { check: has("feat.b") }),
      [SKL]: feat("feat.b", { check: has("feat.a") }),
    });
    const r = w.solve();
    expect([...r.kept].toSorted()).toEqual([GEN, SKL].toSorted());
    expect(r.dropped.size).toBe(0);
    expect(r.passes).toBe(1);
  });

  it("[BUILD-019] permuting the placements gives the same result", () => {
    const w = world({
      [ANC]: feat("feat.p", { ancestrySlot: true, traits: ["adopted"] }),
      [GEN]: feat("feat.a", { check: has("feat.x"), poolTraits: ["adopted"] }),
      [SKL]: feat("feat.b", { check: has("feat.a") }),
      [CLS]: feat("feat.c", { check: { not: has("feat.d") } }),
      [slot("general-feat-2")]: feat("feat.d"),
    });
    const forward = w.solve();
    const backward = w.solve(w.placements.toReversed());
    expect(backward).toEqual(forward);
    expect([...backward.dropped]).toEqual([...forward.dropped]);
    expect([...backward.kept]).toEqual([...forward.kept]);
  });

  it("[BUILD-019] a non-monotone prerequisite false at the end is failed once, not dropped", () => {
    const w = world({
      [GEN]: feat("feat.a", { check: { not: has("feat.c") } }),
      [SKL]: feat("feat.c"),
    });
    const r = w.solve();
    expect(r.kept.has(GEN)).toBe(true);
    expect([...r.failedOnce]).toEqual([GEN]);
    expect(r.dropped.size).toBe(0);
  });

  it("[BUILD-019] a situational prerequisite leaves the feat standing, unverified", () => {
    const w = world({
      [GEN]: feat("feat.a", {
        check: {
          all: {
            items: [
              has("feat.c"),
              {
                term: {
                  kind: "TERM_KIND_SELF_CONDITION",
                  value: "condition.x",
                },
              },
            ],
          },
        },
      }),
      [SKL]: feat("feat.c"),
    });
    const r = w.solve();
    expect(r.kept.has(GEN)).toBe(true);
    expect([...r.unverified]).toEqual([GEN]);
    expect(r.failedOnce.size).toBe(0);
  });

  it("[BUILD-019] a prerequisite given only as text leaves the feat standing, unverified", () => {
    const r = world({ [GEN]: feat("feat.a", { textOnly: true }) }).solve();
    expect([...r.kept]).toEqual([GEN]);
    expect([...r.unverified]).toEqual([GEN]);
  });

  it("[BUILD-019] an ignorePrerequisites grant skips the check", () => {
    const r = world({
      [GEN]: feat("feat.a", {
        check: has("feat.x"),
        ignorePrerequisites: true,
      }),
    }).solve();
    expect([...r.kept]).toEqual([GEN]);
    expect(r.dropped.size).toBe(0);
  });

  it("[BUILD-019] an ancestry-slot feat whose pool trait came from a dropped feat drops next pass with `pool`", () => {
    const w = world({
      [ANC]: feat("feat.p", { ancestrySlot: true, traits: ["adopted"] }),
      [GEN]: feat("feat.a", { check: has("feat.x"), poolTraits: ["adopted"] }),
    });
    const r = w.solve();
    expect([...r.dropped]).toEqual([
      [GEN, "prerequisite"],
      [ANC, "pool"],
    ]);
    expect(r.passes).toBe(3);
  });

  it("[BUILD-019] a feat failing both the pool and its prerequisite drops with `pool`", () => {
    const r = world({
      [ANC]: feat("feat.p", {
        ancestrySlot: true,
        traits: ["other"],
        check: has("feat.x"),
      }),
    }).solve();
    expect([...r.dropped]).toEqual([[ANC, "pool"]]);
  });

  it("[BUILD-019] a repeatable feat whose prerequisite names its own id is not met by its twin", () => {
    const GEN2 = slot("general-feat-2");
    const r = world({
      [GEN]: feat("feat.r", { check: has("feat.r") }),
      [GEN2]: feat("feat.r", { check: has("feat.r") }),
    }).solve();
    expect([...r.dropped]).toEqual([
      [GEN, "prerequisite"],
      [GEN2, "prerequisite"],
    ]);
  });

  it("[BUILD-019] two placements of a repeatable feat each granting a feat get distinct granted keys", () => {
    const GEN2 = slot("general-feat-2");
    const first = grantedPlacement(GEN, "bonus", 0);
    const second = grantedPlacement(GEN2, "bonus", 0);
    expect(first).toBe("character/general-feat-1@1#0/bonus#0");
    expect(second).not.toBe(first);
    expect(grantedPlacement("class.fixture", "bonus", 1)).toBe(
      "class.fixture/bonus#1",
    );
    const r = world({
      [GEN]: feat("feat.r"),
      [GEN2]: feat("feat.r"),
      [first]: feat("feat.q", { grantor: GEN }),
      [second]: feat("feat.q", { grantor: GEN2 }),
    }).solve();
    expect([...r.kept].toSorted()).toEqual(
      [GEN, GEN2, first, second].toSorted(),
    );
  });

  it("[BUILD-017] a repeatable feat in an ancestry slot (out of pool) and a general slot keeps the general one", () => {
    const r = world({
      [ANC]: feat("feat.r", { ancestrySlot: true, traits: ["general"] }),
      [GEN]: feat("feat.r", { traits: ["general"] }),
    }).solve();
    expect([...r.kept]).toEqual([GEN]);
    expect([...r.dropped]).toEqual([[ANC, "pool"]]);
  });

  it("[BUILD-017] an option pick whose monotone `when` reads a dropped feat drops the pass after, for good", () => {
    const choice = "class.fixture/weapon@1";
    const pick = pickPlacement(choice, 0);
    const r = world({
      [GEN]: feat("feat.b", { check: has("feat.x") }),
      [pick]: { id: "twin", kind: "option", choice, check: has("feat.b") },
    }).solve();
    expect([...r.dropped]).toEqual([
      [GEN, "prerequisite"],
      [pick, "when"],
    ]);
    expect(r.kept.has(pick)).toBe(false);
    expect(r.passes).toBe(3);
  });

  it("[BUILD-017] an option's `when` is not met by its own pick or by what that pick grants", () => {
    const choice = "class.fixture/weapon@1";
    const own = pickPlacement(choice, 0);
    const reader = pickPlacement("class.fixture/grip@1", 0);
    const other = pickPlacement("class.fixture/style@1", 0);
    const weaponIs = (value: string): JsonObject => ({
      term: { kind: "TERM_KIND_CHOICE_OPTION", choiceId: "weapon", value },
    });
    const r = world({
      [own]: { id: "twin", kind: "option", choice, check: weaponIs("twin") },
      [reader]: {
        id: "firm",
        kind: "option",
        choice: "class.fixture/grip@1",
        check: weaponIs("twin"),
      },
      [other]: {
        id: "agile",
        kind: "option",
        choice: "class.fixture/style@1",
        grants: ["feat.g"],
        check: has("feat.g"),
      },
    }).solve();
    // `reader` holds in the first pass, so the term resolved to the pick; it drops once `own` is gone.
    expect([...r.dropped]).toEqual([
      [other, "when"],
      [own, "when"],
      [reader, "when"],
    ]);
    expect(r.passes).toBe(3);
  });

  it("[BUILD-017] an option's `when` is judged without every pick of its choice", () => {
    const choice = "class.fixture/weapon@1";
    const first = pickPlacement(choice, 0);
    const second = pickPlacement(choice, 1);
    const reader = pickPlacement("class.fixture/grip@1", 0);
    const weaponIs = (value: string): JsonObject => ({
      term: { kind: "TERM_KIND_CHOICE_OPTION", choiceId: "weapon", value },
    });
    const r = world({
      [first]: { id: "twin", kind: "option", choice, check: weaponIs("agile") },
      [second]: { id: "agile", kind: "option", choice },
      [reader]: {
        id: "firm",
        kind: "option",
        choice: "class.fixture/grip@1",
        check: weaponIs("agile"),
      },
    }).solve();
    expect([...r.dropped]).toEqual([[first, "when"]]);
    expect([...r.kept].toSorted()).toEqual([reader, second].toSorted());
  });

  it("[BUILD-017] a non-monotone `when` false on the final state fails once and the pick stays", () => {
    const choice = "class.fixture/weapon@1";
    const pick = pickPlacement(choice, 0);
    const r = world({
      [GEN]: feat("feat.c"),
      [pick]: {
        id: "twin",
        kind: "option",
        choice,
        check: { not: has("feat.c") },
      },
    }).solve();
    expect(r.kept.has(pick)).toBe(true);
    expect([...r.failedOnce]).toEqual([pick]);
  });

  it("[BUILD-019] a dropped placement never returns, even when a later state would keep it", () => {
    let pass = 0;
    const r = fixedPoint(
      ["a", "b"],
      (kept) => ({ kept }) as unknown as State,
      (p) => [p],
      (p, state) => {
        const kept = (state as unknown as { kept: ReadonlySet<string> }).kept;
        if (p === "a") pass += 1;
        // `a` fails only while `b` stands; `b` fails once `a` is gone.
        if (p === "a") return kept.has("b") ? "prerequisite" : true;
        return kept.has("a") ? true : "prerequisite";
      },
      () => true,
    );
    expect([...r.dropped]).toEqual([
      ["a", "prerequisite"],
      ["b", "prerequisite"],
    ]);
    expect([...r.kept]).toEqual([]);
    expect(pass).toBe(1);
  });

  it("[BUILD-019] no placements: one pass, nothing kept", () => {
    const r = fixedPoint(
      [],
      () => ({}) as State,
      () => [],
      () => true,
      () => true,
    );
    expect(r).toEqual({
      kept: new Set(),
      dropped: new Map(),
      unverified: new Set(),
      failedOnce: new Set(),
      passes: 1,
    });
  });

  it("[BUILD-019] a 200-feat chain runs at most placements + 1 passes and (placements + 1)² runs", () => {
    const specs: Record<Placement, Spec> = {};
    for (let i = 0; i < 200; i += 1) {
      specs[slot("general-feat", i + 1)] = feat(`feat.f${i}`, {
        check: has(i === 0 ? "feat.missing" : `feat.f${i - 1}`),
      });
    }
    const w = world(specs);
    const r = w.solve();
    expect(r.dropped.size).toBe(200);
    expect(r.passes).toBe(201);
    expect(r.passes).toBeLessThanOrEqual(w.placements.length + 1);
    expect(w.runs()).toBeLessThanOrEqual((w.placements.length + 1) ** 2);
  });

  it("[BUILD-019] the fixed point itself stays fast on a 200-feat chain", () => {
    // A constant-time `run`: the state's granted view reads the kept set directly, so the time measured is the
    // fixed point's own. The bound guards against a complexity regression, not a speed target.
    const placements = Array.from({ length: 200 }, (_, i) =>
      slot("general-feat", i + 1),
    );
    const featOf = (p: Placement) => `feat.f${placements.indexOf(p)}`;
    const placementOf = new Map(placements.map((p, i) => [`feat.f${i}`, p]));
    const prerequisite = (i: number) =>
      fromJson(
        PredicateSchema,
        has(i === 0 ? "feat.missing" : `feat.f${i - 1}`),
      );
    const checks = new Map(
      placements.map((p, i): [Placement, PlacementCheck] => [
        p,
        {
          owner: { entityId: featOf(p), via: p },
          reason: "prerequisite",
          featId: featOf(p),
          predicate: prerequisite(i),
          ancestrySlot: false,
          textOnly: false,
          ignorePrerequisites: false,
        },
      ]),
    );
    const viewOf = (kept: ReadonlySet<Placement>): State =>
      ({
        granted: {
          get: (id: string) => {
            const p = placementOf.get(id);
            return p !== undefined && kept.has(p) ? { order: 0 } : undefined;
          },
        },
        grantedIds: new Map(),
        trainings: [],
        featPoolTraits: new Set(),
      }) as unknown as State;
    const started = Date.now();
    const r = fixedPoint(
      placements,
      viewOf,
      (p) => [p],
      (p, state) => {
        const check = checks.get(p);
        return check === undefined
          ? true
          : keepPlacement(check, state, () => true);
      },
      () => true,
    );
    expect(Date.now() - started).toBeLessThan(5000);
    expect(r.passes).toBe(201);
    expect(r.dropped.size).toBe(200);
  });
});

describe("the names of placements", () => {
  it("[BUILD-019] a pick that a preset fills holds the picked value beside the index", () => {
    expect(pickPlacement("feat.once/pick@1", 1)).toBe("feat.once/pick@1#1");
    expect(pickPlacement("feat.once/pick@1", 1, "feat.a")).toBe(
      'feat.once/pick@1#1="feat.a"',
    );
    expect(pickPlacement("feat.once/pick@1", 1, { option: "one" })).toBe(
      'feat.once/pick@1#1={"option":"one"}',
    );
  });
});

describe("what the callbacks of the fixed point get", () => {
  it("[BUILD-019] each run and verdict gets the placements kept in the pass that judges", () => {
    const calls: unknown[] = [];
    const state = world({}).run(new Set());
    fixedPoint(
      ["p", "q"],
      (kept, p, judged) => {
        calls.push(["run", p, [...kept], [...judged]]);
        return state;
      },
      (p) => [p],
      (p, _, judged) => {
        calls.push(["keep", p, [...judged]]);
        return p === "p" ? "prerequisite" : true;
      },
      (p, _, judged) => {
        calls.push(["late", p, [...judged]]);
        return true;
      },
    );
    expect(calls).toEqual([
      ["run", "p", ["q"], ["p", "q"]],
      ["keep", "p", ["p", "q"]],
      ["run", "q", ["p"], ["p", "q"]],
      ["keep", "q", ["p", "q"]],
      ["run", "q", [], ["q"]],
      ["keep", "q", ["q"]],
      ["late", "q", ["q"]],
    ]);
  });
});

describe("a verdict that no state can change", () => {
  const check = (extra: Partial<PlacementCheck> = {}): PlacementCheck => ({
    owner: { entityId: "feat.a" },
    reason: "prerequisite",
    featId: "feat.a",
    ancestrySlot: false,
    textOnly: false,
    ignorePrerequisites: false,
    ...extra,
  });
  const predicate = fromJson(PredicateSchema, has("feat.x"));

  it.each([
    ["no prerequisite", {}, true],
    ["one given only as text", { textOnly: true }, "situational"],
    ["a waived one", { predicate, ignorePrerequisites: true }, true],
    [
      "a waived one given only as text",
      { textOnly: true, ignorePrerequisites: true },
      true,
    ],
    ["one that reads the state", { predicate }, undefined],
    ["an ancestry slot", { ancestrySlot: true }, undefined],
    [
      "an ancestry slot, with a waived prerequisite",
      { ancestrySlot: true, predicate, ignorePrerequisites: true },
      undefined,
    ],
  ] as const)("[BUILD-019] %s", (_, extra, verdict) => {
    expect(verdictWithoutState(check(extra))).toBe(verdict);
  });

  it("[BUILD-019] a settled placement is judged without a run", () => {
    const state = world({}).run(new Set());
    const settled = new Map<Placement, true | "situational">([
      ["sure", true],
      ["text", "situational"],
    ]);
    const ran: Placement[] = [];
    const asked: unknown[] = [];
    const solve = (
      known?: (
        p: Placement,
        judged: ReadonlySet<Placement>,
      ) => true | "situational" | undefined,
    ) =>
      fixedPoint(
        ["fails", "holds", "sure", "text"],
        (_, p) => {
          ran.push(p);
          return state;
        },
        (p) => [p],
        (p) =>
          p === "fails" ? "prerequisite" : p === "text" ? "situational" : true,
        () => true,
        known,
      );
    const without = solve();
    expect(new Set(ran)).toEqual(new Set(["fails", "holds", "sure", "text"]));
    ran.length = 0;
    const r = solve((p, judged) => {
      asked.push([p, [...judged]]);
      return settled.get(p);
    });
    expect(ran).toEqual(["fails", "holds", "holds"]);
    expect(r).toEqual(without);
    expect([...r.unverified]).toEqual(["text"]);
    const first = ["fails", "holds", "sure", "text"];
    const second = ["holds", "sure", "text"];
    expect(asked).toEqual([
      ...first.map((p) => [p, first]),
      ...second.map((p) => [p, second]),
    ]);
  });
});
