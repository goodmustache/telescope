import { defineConfig } from "vitest/config";
import { BaseSequencer, type TestSpecification } from "vitest/node";

/**
 * Starts the longest file first: without a result cache, as in CI, vitest starts
 * larger files first, and this one would wait for many of them.
 */
class SpeedFirst extends BaseSequencer {
  override async sort(
    files: TestSpecification[],
  ): Promise<TestSpecification[]> {
    const isSpeed = ({ moduleId }: TestSpecification): number =>
      Number(moduleId.endsWith("/src/speed.test.ts"));
    return (await super.sort(files)).toSorted(
      (a, b) => isSpeed(b) - isSpeed(a),
    );
  }
}

export default defineConfig({
  test: {
    name: "builder",
    include: ["src/**/*.test.ts", "tools/**/*.test.ts"],
    setupFiles: ["test/validate.setup.ts"],
    sequence: { sequencer: SpeedFirst },
    // The tests over generated rulesets take seconds, and several times longer
    // on a slow machine. A test of speed asserts its own bound.
    testTimeout: 60_000,
    // The check after each test validates everything it parsed (BUILD-057).
    hookTimeout: 60_000,
  },
});
