import { create } from "@bufbuild/protobuf";
import {
  SelectorSchema,
  SelectorTarget,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/selector_pb.js";
import { describe, expect, it } from "vitest";
import {
  compareStrings,
  loreTopicKey,
  ownerChoiceKey,
  trainingKey,
} from "./keys.ts";

const selector = (target: SelectorTarget, key = "") =>
  create(SelectorSchema, { target, key });

describe("compareStrings", () => {
  it("[BUILD-001] compares by UTF-16 code unit", () => {
    expect(compareStrings("\u{1F600}", "￿")).toBe(-1);
    expect(compareStrings("B", "a")).toBe(-1);
    expect(compareStrings("a", "a")).toBe(0);
    expect(compareStrings("b", "a")).toBe(1);
  });
});

describe("loreTopicKey", () => {
  it("[BUILD-021] normalizes to NFC and lowercases, as CHAR-004 compares topics", () => {
    expect(loreTopicKey("Cafe\u0301 Lore")).toBe("caf\u00e9 lore");
    expect(loreTopicKey("CAF\u00c9")).toBe(loreTopicKey("cafe\u0301"));
  });
});

describe("ownerChoiceKey", () => {
  it("[BUILD-003] keys a local choice by its owner instance", () => {
    expect(ownerChoiceKey({ entityId: "class.fixture" }, "pick")).toBe(
      "class.fixture/pick@1",
    );
    expect(
      ownerChoiceKey(
        { entityId: "feat.twice", via: "character/general-feat-1@1" },
        "pick",
      ),
    ).toBe("character/general-feat-1@1>feat.twice/pick@1");
    expect(
      ownerChoiceKey(
        { entityId: "feat.twice", via: "class.fixture/bonus@1" },
        "pick",
      ),
    ).toBe("class.fixture/bonus@1>feat.twice/pick@1");
  });
});

describe("trainingKey", () => {
  it.each([
    [selector(SelectorTarget.SKILL, "skill.brawn"), undefined, "skill.brawn"],
    [
      selector(SelectorTarget.SKILL, "skill.lore"),
      "Fixture Ships",
      "lore.fixture ships",
    ],
    [selector(SelectorTarget.SKILL), undefined, undefined],
    [selector(SelectorTarget.PERCEPTION), undefined, "perception"],
    [selector(SelectorTarget.SAVE, "fortitude"), undefined, "save.fortitude"],
    [selector(SelectorTarget.CLASS_DC), undefined, "class-dc"],
    [
      selector(SelectorTarget.ARMOR_PROFICIENCY, "ARMOR_CATEGORY_UNARMORED"),
      undefined,
      undefined,
    ],
    [selector(SelectorTarget.WEAPON_PROFICIENCY), undefined, undefined],
    [selector(SelectorTarget.SPELL_ATTACK), undefined, "spell-attack"],
    [selector(SelectorTarget.SPELL_DC, "entry"), undefined, "spell-dc.entry"],
    [selector(SelectorTarget.UNSPECIFIED), undefined, undefined],
    [selector(99 as SelectorTarget), undefined, undefined],
  ])("[BUILD-024] %o with lore %j is %j", (given, lore, expected) => {
    expect(trainingKey(given, lore)).toBe(expected);
  });
});
