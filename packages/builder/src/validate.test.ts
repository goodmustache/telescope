// Tests for docs/specs/builder.md: the check of the test data against the schema (BUILD-057).
import {
  type DescMessage,
  fromJson,
  type JsonObject,
} from "@bufbuild/protobuf";
import { ReleaseBundleSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/bundle_pb.js";
import { EntitySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { WeaponMatchSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/match_pb.js";
import { OverrideSchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/override_pb.js";
import { createCatalog } from "@telescope/ruleset";
import { describe, expect, it, type RunnerTask } from "vitest";
import { bundle, entity, patch, replace } from "../../ruleset/src/testing.ts";
import { type Broken, breaksRule, Declarations } from "../test/breaks-rule.ts";
import {
  brokenRules,
  FileCheck,
  type Parsed,
  report,
} from "../test/validate.setup.ts";

const RARITY = "enum.not_in";
const PATTERN = "string.pattern";

const noRarity = (id: string): JsonObject =>
  entity(id, { rarity: "RARITY_UNSPECIFIED" });
const badId = (): JsonObject => entity("feat.Bad", { feat: {} });
const release = (parts: {
  entities?: JsonObject[];
  overrides?: JsonObject[];
}): JsonObject => bundle({ source: "core", date: "2025-08-01", ...parts });

/** The rules that a message breaks, as `record field rule`. */
const broken = (schema: DescMessage, json: JsonObject): string[] =>
  brokenRules([{ schema, message: fromJson(schema, json) }]).map(
    ({ record, field, ruleId }) => `${record} ${field} ${ruleId}`,
  );

// This file declares a rule that only the record parsed here breaks.
breaksRule(PATTERN);
fromJson(EntitySchema, badId());

describe("the check of the test data", () => {
  it.fails("[BUILD-057] an invalid record fails its test", () => {
    fromJson(EntitySchema, noRarity("feat.a"));
  });

  it("[BUILD-057] a record that breaks a declared rule passes", () => {
    breaksRule(RARITY);
    fromJson(EntitySchema, noRarity("feat.a"));
  });

  it.fails(
    "[BUILD-057] a declared rule that nothing breaks fails its test",
    () => {
      breaksRule(RARITY);
      fromJson(EntitySchema, entity("feat.a"));
    },
  );

  it.fails("[BUILD-057] a declaration covers no other test", () => {
    fromJson(EntitySchema, noRarity("feat.a"));
  });

  it("[BUILD-057] reaches what the ruleset package parses", () => {
    breaksRule(RARITY);
    createCatalog([release({ entities: [noRarity("feat.a")] })]);
  });

  it("[BUILD-057] what fromJson refuses is still refused, and is no record", () => {
    expect(() => fromJson(EntitySchema, { id: 1 })).toThrow(/id/);
  });
});

describe("the records of a message", () => {
  it("[BUILD-057] a record is checked by itself, whatever its message type", () => {
    breaksRule(RARITY, "required");
    expect(broken(EntitySchema, noRarity("feat.a"))).toEqual([
      `feat.a rarity ${RARITY}`,
    ]);
    expect(broken(WeaponMatchSchema, { traits: [{}] })).toEqual([
      "sf2e.v1.WeaponMatch traits[0].name required",
    ]);
  });

  it("[BUILD-057] a bundle's entities and the entities of its REPLACE overrides are checked", () => {
    breaksRule(RARITY);
    const overrides = [{ ...replace("feat.b"), entity: noRarity("feat.b") }];
    expect(
      broken(
        ReleaseBundleSchema,
        release({ entities: [noRarity("feat.a")], overrides }),
      ),
    ).toEqual([`feat.a rarity ${RARITY}`, `feat.b rarity ${RARITY}`]);
    expect(broken(OverrideSchema, overrides[0]!)).toEqual([
      `feat.b rarity ${RARITY}`,
    ]);
  });

  it("[BUILD-057] the part of an entity that a PATCH holds is not checked", () => {
    const part = patch("feat.a", "rarity", { rarity: "RARITY_UNSPECIFIED" });
    expect(broken(OverrideSchema, part)).toEqual([]);
    expect(broken(ReleaseBundleSchema, release({ overrides: [part] }))).toEqual(
      [],
    );
  });
});

describe("what is declared", () => {
  const rule = (ruleId: string | undefined): Broken => ({
    record: "feat.a",
    field: "rarity",
    ruleId,
    message: "must differ",
  });

  it("[BUILD-057] a rule that can't be evaluated can't be declared", () => {
    const declared = new Declarations();
    declared.declare(["a"]);
    expect(declared.undeclared([rule(undefined)])).toHaveLength(1);
  });

  it("[BUILD-057] a failure names the record, the field and the rule, and each stale rule", () => {
    expect(report([], [])).toBeUndefined();
    const text = report([rule("enum.a"), rule("enum.a")], ["string.b"]);
    expect(text?.split("\n").slice(1)).toEqual([
      "  feat.a: rarity: must differ [enum.a]",
      '  breaksRule("string.b"): no record breaks this rule',
    ]);
  });
});

describe("the check of a file", () => {
  /** A file of one test for each state, the check of it and what it has parsed. */
  function file(...states: string[]) {
    const tests = states.map((state) => ({ result: { state } }));
    const whole = { tasks: [{ tasks: tests }] };
    const tasks = tests.map(
      (test) => Object.assign(test, { file: whole }) as unknown as RunnerTask,
    );
    const messages: Parsed[] = [];
    const declared = new Declarations();
    return {
      check: new FileCheck(messages, declared),
      tasks,
      declare: () => declared.declare([RARITY]),
      parse: () =>
        messages.push({
          schema: EntitySchema,
          message: fromJson(EntitySchema, noRarity("feat.a")),
        }),
    };
  }
  const BROKEN = /feat\.a: rarity: .*\[enum\.not_in\]/;
  const STALE = /breaksRule\("enum\.not_in"\)/;

  it("[BUILD-057] what a file parses while it loads is checked first, under the file's declarations", () => {
    breaksRule(RARITY);
    const plain = file("pass");
    plain.parse();
    expect(plain.check.loaded()).toMatch(BROKEN);
    const declared = file("pass");
    declared.declare();
    declared.parse();
    expect(declared.check.loaded()).toBeUndefined();
    declared.check.startTest(declared.tasks[0]!);
    expect(declared.check.endTest(declared.tasks[0]!)).toBeUndefined();
    expect(declared.check.finished()).toBeUndefined();
  });

  it("[BUILD-057] a declaration for the file covers each of its tests, and one in a test only that test", () => {
    breaksRule(RARITY);
    const whole = file("pass", "pass");
    whole.declare();
    const one = file("pass", "pass");
    const [first, second] = [whole, one].map(({ check, tasks, parse }, i) =>
      tasks.map((task, at) => {
        check.startTest(task);
        if (i === 1 && at === 0) one.declare();
        parse();
        return check.endTest(task);
      }),
    );
    expect(first).toEqual([undefined, undefined]);
    expect(second).toEqual([undefined, expect.stringMatching(BROKEN)]);
  });

  it("[BUILD-057] what is parsed or declared after the last test counts for the file", () => {
    breaksRule(RARITY);
    const { check, tasks, declare, parse } = file("pass");
    check.startTest(tasks[0]!);
    check.endTest(tasks[0]!);
    parse();
    expect(check.finished()).toMatch(BROKEN);
    declare();
    expect(check.finished()).toMatch(STALE);
  });

  it.each([
    ["passed", ["pass", "pass"], true],
    ["failed", ["pass", "fail"], false],
    ["was left out", ["pass", "skip"], false],
  ])(
    "[BUILD-057] when a test %s, whether an unused declaration for the file is stale",
    (_, states, stale) => {
      const { check, tasks, declare } = file(...states);
      declare();
      for (const task of tasks) {
        check.startTest(task);
        expect(check.endTest(task)).toBeUndefined();
      }
      if (stale) expect(check.finished()).toMatch(STALE);
      else expect(check.finished()).toBeUndefined();
    },
  );

  it("[BUILD-057] an unused declaration in a test that failed isn't stale", () => {
    const { check, tasks, declare } = file("fail");
    check.startTest(tasks[0]!);
    declare();
    expect(check.endTest(tasks[0]!)).toBeUndefined();
  });

  it("[BUILD-057] a file of which no test ran has no stale declaration", () => {
    const { check, declare } = file("skip");
    declare();
    expect(check.finished()).toBeUndefined();
  });
});
