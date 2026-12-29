import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import { evalExpr } from "./expr.ts";
import { expr, makeState } from "./pipeline.testing.ts";

const owner = { entityId: "feat.sample" };
const attr = (attribute: string): JsonObject => ({
  ref: { kind: "REF_KIND_ATTRIBUTE_MODIFIER", attribute },
});
const op = (operator: string, ...args: JsonObject[]): JsonObject => ({
  op: { operator: `OPERATOR_${operator}`, args },
});

describe("evalExpr", () => {
  it("[BUILD-027] evaluates a constant", () => {
    expect(evalExpr(expr({ constant: 3 }), makeState(), owner)).toEqual({
      value: 3,
    });
  });

  it("[BUILD-027] reads the level, an attribute modifier and the key attribute modifier", () => {
    const state = makeState({
      attributes: { wisdom: 3, strength: -1 },
      keyAttribute: "wisdom",
    });
    expect(
      evalExpr(expr({ ref: { kind: "REF_KIND_LEVEL" } }), state, owner),
    ).toEqual({ value: 1 });
    expect(evalExpr(expr(attr("ATTRIBUTE_STRENGTH")), state, owner)).toEqual({
      value: -1,
    });
    expect(
      evalExpr(
        expr({ ref: { kind: "REF_KIND_KEY_ATTRIBUTE_MODIFIER" } }),
        state,
        owner,
      ),
    ).toEqual({ value: 3 });
  });

  it("[BUILD-027] reads the key attribute modifier as 0 before a class sets it", () => {
    expect(
      evalExpr(
        expr({ ref: { kind: "REF_KIND_KEY_ATTRIBUTE_MODIFIER" } }),
        makeState(),
        owner,
      ),
    ).toEqual({ value: 0 });
  });

  it("[BUILD-027] counts the picks of the owner instance's choice, 0 when none", () => {
    const ref = expr({ ref: { kind: "REF_KIND_CHOICE", choiceId: "pick" } });
    const picks = new Map([
      ["feat.sample/pick@1", ["skill.a", "skill.b"]],
      ["x/y@1>feat.sample/pick@1", ["skill.c"]],
    ]);
    const state = makeState({ choicePicks: picks });
    expect(evalExpr(ref, state, owner)).toEqual({ value: 2 });
    expect(
      evalExpr(ref, state, { entityId: "feat.sample", via: "x/y@1" }),
    ).toEqual({ value: 1 });
    expect(evalExpr(ref, state, { entityId: "feat.other" })).toEqual({
      value: 0,
    });
  });

  it("[BUILD-027] OPERATOR_MAX: 1 + max(0, Int) is 1 at Int −1 and 3 at Int +2", () => {
    const e = expr(
      op(
        "ADD",
        { constant: 1 },
        op("MAX", { constant: 0 }, attr("ATTRIBUTE_INTELLIGENCE")),
      ),
    );
    expect(
      evalExpr(e, makeState({ attributes: { intelligence: -1 } }), owner),
    ).toEqual({
      value: 1,
    });
    expect(
      evalExpr(e, makeState({ attributes: { intelligence: 2 } }), owner),
    ).toEqual({
      value: 3,
    });
  });

  it("[BUILD-027] folds SUB and the divisions left; MUL and MIN over all arguments", () => {
    const s = makeState();
    const c = (n: number) => ({ constant: n });
    expect(evalExpr(expr(op("SUB", c(10), c(3), c(2))), s, owner)).toEqual({
      value: 5,
    });
    expect(evalExpr(expr(op("MUL", c(2), c(3), c(4))), s, owner)).toEqual({
      value: 24,
    });
    expect(evalExpr(expr(op("MIN", c(2), c(-3), c(4))), s, owner)).toEqual({
      value: -3,
    });
    expect(evalExpr(expr(op("DIV_FLOOR", c(7), c(2))), s, owner)).toEqual({
      value: 3,
    });
    expect(evalExpr(expr(op("DIV_FLOOR", c(-7), c(2))), s, owner)).toEqual({
      value: -4,
    });
    expect(evalExpr(expr(op("DIV_CEIL", c(7), c(2))), s, owner)).toEqual({
      value: 4,
    });
  });

  it("[BUILD-027] a level table takes the highest entry at or below level 1, 0 when none", () => {
    const table = (...levels: number[]) =>
      expr({
        levelTable: {
          entries: levels.map((l) => ({
            minLevel: l,
            value: { constant: l * 10 },
          })),
        },
      });
    expect(evalExpr(table(5, 1, 0), makeState(), owner)).toEqual({ value: 10 });
    expect(evalExpr(table(3, 5), makeState(), owner)).toEqual({ value: 0 });
  });

  it("[BUILD-027] division by zero is an error", () => {
    const e = expr(
      op("DIV_FLOOR", { constant: 4 }, attr("ATTRIBUTE_CHARISMA")),
    );
    expect(evalExpr(e, makeState(), owner)).toEqual({
      error: "the expression divides by zero",
    });
  });

  describe("the choice an expression counts", () => {
    const reading = (choiceId: string) =>
      expr({ ref: { kind: "REF_KIND_CHOICE", choiceId } });
    const OWN_ERROR = {
      error: "the expression reads the picks of the choice it counts",
    };
    const state = makeState({
      choicePicks: new Map([["feat.sample/other@1", ["skill.a"]]]),
    });

    it("[BUILD-027] a choice count that reads its own choice is an error, not a loop", () => {
      expect(evalExpr(reading("pick"), state, owner, "pick")).toEqual(
        OWN_ERROR,
      );
      expect(
        evalExpr(
          expr(
            op(
              "ADD",
              { constant: 1 },
              { ref: { kind: "REF_KIND_CHOICE", choiceId: "pick" } },
            ),
          ),
          state,
          owner,
          "pick",
        ),
      ).toEqual(OWN_ERROR);
    });

    it("[BUILD-027] a choice count that reads a different choice's picks works", () => {
      expect(evalExpr(reading("other"), state, owner, "pick")).toEqual({
        value: 1,
      });
    });

    it("[BUILD-027] with no counting choice, any choice ref counts its picks", () => {
      expect(evalExpr(reading("other"), state, owner)).toEqual({ value: 1 });
      expect(evalExpr(reading("pick"), state, owner)).toEqual({ value: 0 });
    });
  });

  it("[BUILD-027] a situational ref makes the expression situational", () => {
    const e = expr(
      op("ADD", { constant: 1 }, { ref: { kind: "REF_KIND_ITEM_GRADE" } }),
    );
    expect(evalExpr(e, makeState(), owner)).toEqual({ situational: true });
    expect(
      evalExpr(
        expr({
          ref: {
            kind: "REF_KIND_CONDITION_VALUE",
            entityId: "condition.sample",
          },
        }),
        makeState(),
        owner,
      ),
    ).toEqual({ situational: true });
  });

  it("[BUILD-027] a hands ref is the number of hands, before `before` when it is given; free hands are situational", () => {
    const hands = expr({ ref: { kind: "REF_KIND_HANDS" } });
    const state = {
      ...makeState(),
      hands: [{ value: 2, source: "feat.sample", order: 1, holdOnly: false }],
    };
    expect(evalExpr(hands, state, owner)).toEqual({ value: 4 });
    expect(evalExpr(hands, state, owner, undefined, 1)).toEqual({ value: 2 });
    expect(
      evalExpr(
        expr(op("ADD", { ref: { kind: "REF_KIND_HANDS" } })),
        state,
        owner,
        undefined,
        1,
      ),
    ).toEqual({ value: 2 });
    expect(
      evalExpr(expr({ ref: { kind: "REF_KIND_FREE_HANDS" } }), state, owner),
    ).toEqual({ situational: true });
  });

  it("[BUILD-027] an error wins over situational", () => {
    const e = expr(
      op(
        "ADD",
        { ref: { kind: "REF_KIND_ITEM_LEVEL" } },
        op("DIV_CEIL", { constant: 1 }, { constant: 0 }),
      ),
    );
    expect(evalExpr(e, makeState(), owner)).toEqual({
      error: "the expression divides by zero",
    });
  });

  it("[BUILD-027] an unknown ref kind, an unknown operator and an unset expression are errors", () => {
    breaksRule("enum.defined_only", "required");
    expect(evalExpr(expr({ ref: { kind: 99 } }), makeState(), owner)).toEqual({
      error: "the expression has an unknown ref kind 99",
    });
    expect(
      evalExpr(
        expr({ op: { operator: 42, args: [{ constant: 1 }] } }),
        makeState(),
        owner,
      ),
    ).toEqual({
      error: "the expression has an unknown operator 42",
    });
    expect(evalExpr(expr({}), makeState(), owner)).toEqual({
      error: "the expression is unset",
    });
  });

  it("[BUILD-027] a result outside the safe integers is an error", () => {
    const big = { constant: 2_000_000_000 };
    const e = expr(op("MUL", big, big, big));
    expect(evalExpr(e, makeState(), owner)).toEqual({
      error: "the expression's value is outside the safe integers",
    });
  });
});
