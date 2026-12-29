/**
 * What a test declares about the schema rules its records break (BUILD-057).
 * It imports nothing, so a fixture that the developer tools load can use it.
 */

/** A schema rule that a record breaks. */
export interface Broken {
  /** The record's id, or its message type when it has none. */
  readonly record: string;
  readonly field: string;
  /** The rule's id, or undefined when the rule can't be evaluated. */
  readonly ruleId: string | undefined;
  readonly message: string;
}

/** The rules that a file and its running test break on purpose. */
export class Declarations {
  readonly #file = new Map<string, { broken: boolean }>();
  #test: Map<string, { broken: boolean }> | undefined;

  /** Declares rules for the running test, or for the file when none runs. */
  declare(ruleIds: readonly string[]): void {
    const scope = this.#test ?? this.#file;
    for (const id of ruleIds) {
      if (!scope.has(id)) scope.set(id, { broken: false });
    }
  }

  startTest(): void {
    this.#test = new Map();
  }

  /** Ends the test and gives the rules that it declared and nothing broke. */
  endTest(): string[] {
    const stale = unbroken(this.#test);
    this.#test = undefined;
    return stale;
  }

  /** The rules that the file declared and nothing broke. */
  staleInFile(): string[] {
    return unbroken(this.#file);
  }

  /** What of `broken` nothing declares; the rest makes its declarations hold. */
  undeclared(broken: readonly Broken[]): Broken[] {
    return broken.filter(({ ruleId }) => {
      if (ruleId === undefined) return true;
      const found = [this.#test, this.#file].flatMap(
        (scope) => scope?.get(ruleId) ?? [],
      );
      for (const declared of found) declared.broken = true;
      return found.length === 0;
    });
  }
}

function unbroken(
  scope: ReadonlyMap<string, { broken: boolean }> = new Map(),
): string[] {
  return [...scope].filter(([, { broken }]) => !broken).map(([id]) => id);
}

/** The declarations of the test file being run. */
export const declarations = new Declarations();

/**
 * Declares schema rules, by protovalidate's rule id, that records of the
 * running test break on purpose. Outside a test it covers the whole file.
 * A declared rule that nothing breaks fails the test, or the file.
 */
export function breaksRule(...ruleIds: [string, ...string[]]): void {
  declarations.declare(ruleIds);
}
