import { describe, expect, it } from "vitest";
import * as ruleset from "./index.ts";

describe("@telescope/ruleset", () => {
  it("[RULESET-001] [RULESET-003] [RULESET-006] [RULESET-010] exports the public API", () => {
    expect(Object.keys(ruleset).toSorted()).toEqual([
      "CatalogError",
      "SelectionError",
      "chooseReleases",
      "completeSelection",
      "createCatalog",
      "pinKey",
      "resolveRuleset",
      "valueOrigin",
    ]);
  });
});
