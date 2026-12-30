// `bun run bench` (BUILD-051): the best build time of each size of a generator, and with `--base` the same for another
// commit's builder, with what the two build from made-up characters compared.
import type { build as Build } from "../src/build.ts";
import { build } from "../src/build.ts";
import { character } from "../test/fixtures/activate.ts";
import {
  conditions,
  failingChanges,
  gradeChangers,
  grantChain,
  makersInABox,
  makersInTheirHosts,
  nestedPacks,
  randomChangers,
  randomGear,
  randomSkills,
  replacements,
  type Sized,
} from "../test/fixtures/speed.ts";

const USAGE =
  "usage: bun run bench [generator] [--n 400,800] [--runs 8] [--base <ref>] [--seeds a-b]";

export const SIZED: Record<string, Sized> = {
  "nestedPacks:negligible": nestedPacks("negligible"),
  "nestedPacks:no-capacity": nestedPacks("no-capacity"),
  makersInABox,
  makersInTheirHosts: makersInTheirHosts({ host: true }),
  gradeChangers,
  failingChanges: failingChanges(),
  replacements,
  grantChain,
  conditions: conditions(),
  "conditions:lent": conditions({ lent: true }),
};

type Made = ReturnType<Sized>;

const gear = (kind: "tight" | "roomy", seed: number): Made => {
  const { entities, ...play } = randomGear(kind, seed);
  return character(entities, play);
};

export const SEEDED: Record<string, (seed: number) => Made> = {
  "randomGear:tight": (seed) => gear("tight", seed),
  "randomGear:roomy": (seed) => gear("roomy", seed),
  randomChangers: (seed) => {
    const { entities, ...play } = randomChangers(seed);
    return character(entities, play);
  },
  randomSkills,
};

export interface Options {
  generators: string[];
  sizes: number[];
  runs: number;
  base: string | undefined;
  seeds: [number, number];
}

export type Version = readonly [name: string, build: typeof Build];

/** The options, or why the arguments are wrong. */
export function parse(argv: readonly string[]): Options | string {
  const options: Options = {
    generators: Object.keys(SIZED),
    sizes: [400, 800],
    runs: 8,
    base: undefined,
    seeds: [1, 200],
  };
  const count = (text: string): number =>
    /^[1-9]\d*$/.test(text) ? Number(text) : Number.NaN;
  let seeded = false;
  const rest = argv[Symbol.iterator]();
  for (const arg of rest) {
    if (!arg.startsWith("--")) {
      if (!Object.hasOwn(SIZED, arg))
        return `no generator ${arg}; there are ${Object.keys(SIZED).join(", ")}`;
      options.generators = [arg];
      continue;
    }
    const value = rest.next().value ?? "";
    if (arg === "--base" && value !== "") options.base = value;
    else if (arg === "--runs" && count(value) > 0) options.runs = count(value);
    else if (arg === "--n" && value.split(",").every((n) => count(n) > 0))
      options.sizes = value.split(",").map(count);
    else if (arg === "--seeds") {
      const [from = "", to = "", ...more] = value.split("-");
      if (more.length > 0 || !(count(from) <= count(to)))
        return `--seeds takes a range such as 1-200, not ${value}`;
      options.seeds = [count(from), count(to)];
      seeded = true;
    } else return `bad argument ${arg} ${value}`;
  }
  if (seeded && options.base === undefined) return "--seeds needs --base";
  return options;
}

const isObject = (v: unknown): v is object =>
  typeof v === "object" && v !== null;

const kind = (v: object): string => {
  if (v instanceof Map) return "Map";
  if (v instanceof Set) return "Set";
  return Array.isArray(v) ? "array" : "object";
};

const shown = (v: unknown): string =>
  typeof v === "string" ? JSON.stringify(v) : String(v);

/** Where `a` and `b` first differ, with both values; a missing property equals an `undefined` one. */
export function firstDifference(
  a: unknown,
  b: unknown,
  path = "",
): string | undefined {
  if (Object.is(a, b)) return undefined;
  if (!isObject(a) || !isObject(b))
    return `${path}: ${shown(a)} != ${shown(b)}`;
  if (kind(a) !== kind(b)) return `${path}: ${kind(a)} != ${kind(b)}`;
  if (a instanceof Map || a instanceof Set)
    return firstDifference([...a], [...(b as typeof a)], path);
  if (Array.isArray(a) && Array.isArray(b) && a.length !== b.length)
    return `${path === "" ? "" : `${path}.`}length: ${a.length} != ${b.length}`;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const at = Array.isArray(a)
      ? `${path}[${key}]`
      : `${path === "" ? "" : `${path}.`}${key}`;
    const found = firstDifference(
      (a as Record<string, unknown>)[key],
      (b as Record<string, unknown>)[key],
      at,
    );
    if (found !== undefined) return found;
  }
  return undefined;
}

/**
 * Prints each version's best time for each size of each generator, the versions taking turns, or the error that a build
 * threw. Returns whether every build ran.
 */
function time(versions: readonly Version[], options: Options): boolean {
  let ran = true;
  for (const [name, sized] of Object.entries(SIZED)) {
    if (!options.generators.includes(name)) continue;
    const last = new Map<string, number>();
    for (const n of options.sizes) {
      const { file, ruleset } = sized(n);
      const best = new Map<string, number>();
      const failed = new Set<string>();
      // Round 0 warms up and isn't timed.
      for (let i = 0; i <= options.runs; i++) {
        for (const [version, run] of versions) {
          if (failed.has(version)) continue;
          try {
            const start = performance.now();
            run(file, ruleset);
            const ms = performance.now() - start;
            if (i > 0) best.set(version, Math.min(ms, best.get(version) ?? ms));
          } catch (error) {
            ran = false;
            failed.add(version);
            best.delete(version);
            last.delete(version);
            console.log(`${name} n=${n} ${version} failed: ${String(error)}`);
          }
        }
      }
      for (const [version, ms] of best) {
        const before = last.get(version);
        const growth =
          before === undefined ? "" : ` x${(ms / before).toFixed(2)}`;
        console.log(`${name} n=${n} ${version} ${ms.toFixed(2)} ms${growth}`);
        last.set(version, ms);
      }
    }
  }
  return ran;
}

/** Prints how many seeds the two versions build differently, and returns whether any does. */
function compare(
  [, base]: Version,
  [, head]: Version,
  [from, to]: [number, number],
): boolean {
  const built = (run: typeof Build, { file, ruleset }: Made): unknown => {
    try {
      return run(file, ruleset);
    } catch (error) {
      return { thrown: String(error) };
    }
  };
  let differing = 0;
  let first: string | undefined;
  for (let seed = from; seed <= to; seed++) {
    let differs = false;
    for (const [name, make] of Object.entries(SEEDED)) {
      const made = make(seed);
      const found = firstDifference(built(base, made), built(head, made));
      if (found === undefined) continue;
      differs = true;
      first ??= `${name} seed ${seed} at ${found}`;
    }
    if (differs) differing++;
  }
  console.log(`${differing} of ${to - from + 1} seeds differ`);
  if (first !== undefined) console.log(`first difference: ${first}`);
  return differing > 0;
}

/** Times the versions, compares two of them, and returns the exit status: 1 only when their results differ. */
export function bench(versions: readonly Version[], options: Options): number {
  const status = time(versions, options) ? 0 : 2;
  const [base, head] = versions;
  if (base === undefined || head === undefined) return status;
  return compare(base, head, options.seeds) ? 1 : status;
}

/** Why the arguments or the base cannot be benched; thrown, so that the temporary directory is still removed. */
class Refused extends Error {}

const fail = (why: string): never => {
  throw new Refused(why);
};

// The children's environments are built by name (RELEASE-017); an unset name is left out.
const toolEnv = () => ({ PATH: Bun.env["PATH"], HOME: Bun.env["HOME"] });
const bunEnv = () => ({
  ...toolEnv(),
  BUN_INSTALL: Bun.env["BUN_INSTALL"],
  DO_NOT_TRACK: Bun.env["DO_NOT_TRACK"],
});

const output = (cmd: string[], cwd: string): string => {
  const res = Bun.spawnSync(cmd, { cwd, env: toolEnv() });
  if (res.exitCode !== 0) fail(res.stderr.toString().trim());
  return res.stdout.toString().trim();
};

/** The child's status for results that differ, so that a crash, which exits 1, isn't taken for one. */
const DIFFERS = 3;

/**
 * Exports the packages of `ref` to a temporary directory and benches its builder against this one, on this tree's
 * generators and dependencies. Returns the exit status.
 */
async function againstBase(ref: string, options: Options): Promise<number> {
  const here = `${import.meta.dir}/..`;
  const top = output(["git", "rev-parse", "--show-toplevel"], here);
  const sha = output(
    ["git", "rev-parse", "--verify", "--end-of-options", `${ref}^{commit}`],
    here,
  );
  const dir = output(
    ["mktemp", "-d", `${Bun.env["TMPDIR"] ?? "/tmp"}/bench.XXXXXX`],
    here,
  );
  let stop: (signal: "SIGINT" | "SIGTERM") => void = () => {};
  let stopped: "SIGINT" | "SIGTERM" | undefined;
  // Handled, so that the directory is removed; a signal before the child starts is delivered once it has.
  for (const signal of ["SIGINT", "SIGTERM"] as const)
    process.on(signal, () => {
      stopped = signal;
      stop(signal);
    });
  try {
    const archive = `${dir}/base.tar`;
    output(["git", "archive", "-o", archive, sha, "packages"], top);
    output(["tar", "-xf", archive], dir);
    const builder = `${dir}/packages/builder`;
    output(
      ["ln", "-s", `${here}/node_modules`, `${builder}/node_modules`],
      dir,
    );
    const source = [
      `import { build as base } from ${JSON.stringify(`${builder}/src/build.ts`)};`,
      `import { build as head } from ${JSON.stringify(`${here}/src/build.ts`)};`,
      `import { bench } from ${JSON.stringify(`${here}/tools/bench.ts`)};`,
      `const status = bench([["base", base], ["head", head]], ${JSON.stringify(options)});`,
      `process.exit(status === 1 ? ${DIFFERS} : status);`,
    ].join("\n");
    const child = Bun.spawn([process.execPath, "run", "-"], {
      cwd: here,
      env: bunEnv(),
      stdin: new TextEncoder().encode(source),
      stdout: "inherit",
      stderr: "inherit",
    });
    stop = (signal) => child.kill(signal);
    const status = await child.exited;
    const signal = stopped ?? child.signalCode;
    if (signal !== null) {
      console.error(`the comparison was ended by ${signal}`);
      // `status` is already 128 + the number of a signal that ended the child.
      return child.signalCode === null ? 2 : status;
    }
    if (status === DIFFERS) return 1;
    return status === 0 ? 0 : 2;
  } finally {
    Bun.spawnSync(["rm", "-rf", dir], { env: toolEnv() });
  }
}

if (import.meta.main) {
  try {
    const options = parse(Bun.argv.slice(2));
    if (typeof options === "string") fail(options);
    else
      process.exit(
        options.base === undefined
          ? bench([["head", build]], options)
          : await againstBase(options.base, options),
      );
  } catch (error) {
    console.error(
      error instanceof Refused ? `${error.message}\n${USAGE}` : error,
    );
    process.exit(2);
  }
}
