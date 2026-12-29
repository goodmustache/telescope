// Checks every record a test parses against the rules of the schema (BUILD-057).
import type { DescMessage, Message } from "@bufbuild/protobuf";
import { pathToString } from "@bufbuild/protobuf/reflect";
import { createValidator } from "@bufbuild/protovalidate";
import {
  type ReleaseBundle,
  ReleaseBundleSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/bundle_pb.js";
import { EntitySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import {
  type Override,
  OverrideOp,
  OverrideSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/override_pb.js";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  type RunnerTask,
  vi,
} from "vitest";
import { type Broken, type Declarations, declarations } from "./breaks-rule.ts";

/** A message that `fromJson` returned. */
export interface Parsed {
  readonly schema: DescMessage;
  readonly message: Message;
}

const { parsed } = vi.hoisted(() => ({ parsed: [] as Parsed[] }));

// Only notes what is parsed: some tests time what they parse, so the check runs after them.
vi.mock("@bufbuild/protobuf", async (original) => {
  const actual = await original<typeof import("@bufbuild/protobuf")>();
  const fromJson: typeof actual.fromJson = (schema, json, options) => {
    const message = actual.fromJson(schema, json, options);
    parsed.push({ schema, message });
    return message;
  };
  return { ...actual, fromJson };
});

/** The records in a parsed message. A PATCH holds only part of an entity, so it is none. */
export function recordsOf({ schema, message }: Parsed): Parsed[] {
  if (schema.typeName === ReleaseBundleSchema.typeName) {
    const { entities, overrides } = message as ReleaseBundle;
    return [
      ...entities.map((entity) => ({ schema: EntitySchema, message: entity })),
      ...overrides.flatMap(replacement),
    ];
  }
  if (schema.typeName === OverrideSchema.typeName) {
    return replacement(message as Override);
  }
  return schema.typeName.startsWith("sf2e.v1.") ? [{ schema, message }] : [];
}

function replacement({ op, entity }: Override): Parsed[] {
  return op === OverrideOp.REPLACE && entity
    ? [{ schema: EntitySchema, message: entity }]
    : [];
}

const validator = createValidator();

/** The schema rules that the records of these messages break. */
export function brokenRules(messages: readonly Parsed[]): Broken[] {
  return messages
    .flatMap(recordsOf)
    .flatMap(({ schema, message }): Broken[] => {
      const result = validator.validate(schema, message);
      if (result.kind === "valid") return [];
      const id = (message as { id?: unknown }).id;
      const record = typeof id === "string" && id ? id : schema.typeName;
      if (result.kind === "error") {
        const { message: text } = result.error;
        return [{ record, field: "", ruleId: undefined, message: text }];
      }
      return result.violations.map((violation) => ({
        record,
        field: pathToString(violation.field),
        ruleId: violation.ruleId,
        message: violation.message,
      }));
    });
}

/** What a check reports, as one message, or nothing. */
export function report(
  undeclared: readonly Broken[],
  stale: readonly string[],
): string | undefined {
  const lines = new Set([
    ...undeclared.map(
      ({ record, field, ruleId, message }) =>
        `${record}: ${field ? `${field}: ` : ""}${message} [${ruleId ?? "can't be evaluated"}]`,
    ),
    ...stale.map((id) => `breaksRule("${id}"): no record breaks this rule`),
  ]);
  return lines.size === 0
    ? undefined
    : ["The test data doesn't fit the schema (BUILD-057):", ...lines].join(
        "\n  ",
      );
}

/** Whether every test ran and passed: a rule that nothing broke is then stale. */
function allPassed(task: RunnerTask): boolean {
  return "tasks" in task
    ? task.tasks.every(allPassed)
    : task.result?.state === "pass";
}

/** The check of one test file. Each step gives what fails there, if anything. */
export class FileCheck {
  readonly #messages: Parsed[];
  readonly #declared: Declarations;
  #file: RunnerTask | undefined;

  /** `messages` is emptied as they are checked. */
  constructor(messages: Parsed[], declared: Declarations) {
    this.#messages = messages;
    this.#declared = declared;
  }

  loaded(): string | undefined {
    return report(this.#undeclared(), []);
  }

  startTest({ file }: RunnerTask): void {
    this.#file = file;
    this.#declared.startTest();
  }

  endTest({ result }: RunnerTask): string | undefined {
    const broken = this.#undeclared();
    const stale = this.#declared.endTest();
    return report(broken, result?.state === "pass" ? stale : []);
  }

  finished(): string | undefined {
    const broken = this.#undeclared();
    const complete = this.#file !== undefined && allPassed(this.#file);
    return report(broken, complete ? this.#declared.staleInFile() : []);
  }

  #undeclared(): Broken[] {
    return this.#declared.undeclared(brokenRules(this.#messages.splice(0)));
  }
}

function failOn(message: string | undefined): void {
  if (message !== undefined) throw new Error(message);
}

const check = new FileCheck(parsed, declarations);

// These hooks are registered first, so each `before` runs ahead of the file's own and each `after` behind them.
beforeAll(() => {
  failOn(check.loaded());
});
beforeEach(({ task }) => {
  check.startTest(task);
});
afterEach(({ task }) => {
  failOn(check.endTest(task));
});
afterAll(() => {
  failOn(check.finished());
});
