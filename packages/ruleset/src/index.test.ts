import { describe, expect, it } from "vitest";
import * as ruleset from "./index.ts";

describe("@telescope/ruleset", () => {
  it("[RULESET-001] [RULESET-003] [RULESET-006] [RULESET-010] [RULESET-012] [RULESET-013] exports the public API", () => {
    expect(Object.keys(ruleset).toSorted()).toEqual([
      "CatalogError",
      "SelectionError",
      "chooseReleases",
      "citationOf",
      "completeSelection",
      "createCatalog",
      "dependents",
      "pinKey",
      "resolveRuleset",
      "valueOrigin",
    ]);
  });
});
