// Tests for docs/specs/builder.md: the probe and bench tools (BUILD-051).
import { afterAll, describe, expect, it, vi } from "vitest";
import { testEnv } from "../../../tests/helpers/env.ts";
import * as speed from "../test/fixtures/speed.ts";
import { firstDifference, parse, SEEDED, SIZED } from "./bench.ts";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const BUILDER = `${import.meta.dirname}/..`;
const temps: string[] = [];

function run(
  cmd: string[],
  cwd: string,
  stdin = "",
  extra: Record<string, string> = {},
) {
  const env = testEnv({ TMPDIR: process.env["TMPDIR"], ...extra });
  const res = Bun.spawnSync(cmd, {
    cwd,
    env,
    stdin: new TextEncoder().encode(stdin),
  });
  return {
    status: res.exitCode,
    stdout: res.stdout.toString(),
    stderr: res.stderr.toString(),
  };
}
const script = (
  name: string,
  args: string[],
  stdin = "",
  cwd = BUILDER,
  extra: Record<string, string> = {},
) => run([process.execPath, "run", name, ...args], cwd, stdin, extra);
const sh = (cmd: string[], cwd: string) => {
  const res = run(cmd, cwd);
  if (res.status !== 0) throw new Error(`${cmd.join(" ")}: ${res.stderr}`);
  return res.stdout;
};
const tempDir = () => {
  const dir = sh(["mktemp", "-d"], BUILDER).trim();
  temps.push(dir);
  return dir;
};
const files = () =>
  [...new Bun.Glob("**/*").scanSync({ cwd: BUILDER, dot: true })]
    .filter((f) => !f.startsWith("node_modules/"))
    .toSorted((a, b) => a.localeCompare(b));

afterAll(() => {
  for (const dir of temps) sh(["rm", "-rf", dir], BUILDER);
});

const SNIPPET = `
import { activate, build, owned, speed } from "#probe";
import { build as relative } from "./src/build.ts";
const { file, ruleset } = activate.character([]);
const n: number = build(file, ruleset).items.length;
console.log("items", n, typeof speed.randomSkills, relative === build);
console.log("owned", typeof owned.item);
`;

/** A copy of the builder in a new git repository, with an empty commit and then its sources committed. */
function tempRepo() {
  const top = tempDir();
  const copy = `${top}/packages/builder`;
  sh(["mkdir", "-p", copy], BUILDER);
  for (const f of ["src", "test", "tools", "package.json", "bunfig.toml"])
    sh(["cp", "-R", `${BUILDER}/${f}`, `${copy}/${f}`], BUILDER);
  sh(["ln", "-s", `${BUILDER}/node_modules`, `${copy}/node_modules`], BUILDER);
  // The fixtures import the sibling engines by relative path.
  for (const f of ["character", "ruleset"])
    sh(["ln", "-s", `${BUILDER}/../${f}`, `${top}/packages/${f}`], BUILDER);
  sh(["cp", `${BUILDER}/src/build.ts`, `${copy}/src/real.ts`], BUILDER);
  const git = (...args: string[]) =>
    sh(
      [
        "git",
        ...["-c", "core.hooksPath=/dev/null", "-c", "commit.gpgsign=false"],
        ...["-c", "user.name=t", "-c", "user.email=t@example.invalid"],
        ...args,
      ],
      top,
    );
  const commit = (message: string) => {
    git("add", "packages/builder/src", "packages/builder/package.json");
    git("commit", "-q", "-m", message);
  };
  git("init", "-q");
  git("commit", "-q", "--allow-empty", "-m", "empty");
  commit("base");
  /** Replaces the copy's builder with one that runs `lines` in `build`, where `real` is this tree's. */
  const wrap = (...lines: string[]) =>
    sh(
      [
        "sh",
        "-c",
        'printf "%s\\n" "$1" > src/build.ts',
        "sh",
        [
          'import { build as real } from "./real.ts";',
          "export const build: typeof real = (file, ruleset) => {",
          ...lines,
          "};",
        ].join("\n"),
      ],
      copy,
    );
  return { copy, commit, wrap };
}

const SMALL = ["gradeChangers", "--n", "2", "--runs", "1"];
const AGAINST = [...SMALL, "--base", "HEAD", "--seeds", "1-3"];
const KILL = 'process.kill(process.pid, "SIGKILL");';
const THROW = '  throw new Error("boom");';

describe("probe", () => {
  it("[BUILD-051] runs a snippet from stdin and from a file with the fixtures and build, adding no file", () => {
    const file = `${tempDir()}/snippet.ts`;
    sh(["sh", "-c", 'printf %s "$1" > "$2"', "sh", SNIPPET, file], BUILDER);
    const before = files();
    for (const res of [
      script("probe", ["-"], SNIPPET),
      script("probe", [file]),
    ]) {
      expect(res.status, res.stderr).toBe(0);
      expect(res.stdout).toContain("items 0 function true\nowned function");
    }
    expect(files()).toEqual(before);
  });

  it("[BUILD-051] exits with the snippet's status, and 2 without a file", () => {
    expect(script("probe", ["-"], "process.exit(3);").status).toBe(3);
    const none = script("probe", []);
    expect(none.status).toBe(2);
    expect(none.stderr).toContain("usage");
  });

  it("[BUILD-051] exits 128 + the number of the signal that ends the snippet, and says so", () => {
    const res = script("probe", ["-"], KILL);
    expect(res.status).toBe(137);
    expect(res.stderr).toContain("the snippet was ended by SIGKILL\n");
  });

  it("[BUILD-051] [RELEASE-017] runs the snippet with an environment built by name", () => {
    const res = script(
      "probe",
      ["-"],
      "console.log(`secret ${Bun.env.SECRET} path ${Bun.env.PATH !== undefined}`);",
      BUILDER,
      { SECRET: "s" },
    );
    expect(res.stdout, res.stderr).toBe("secret undefined path true\n");
  });

  it("[BUILD-051] exits 2 for a snippet file that can't be read", () => {
    const res = script("probe", [`${tempDir()}/none.ts`]);
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("none.ts");
  });

  it("[BUILD-051] exports every fixtures file", async () => {
    const prelude = await Bun.file(`${BUILDER}/tools/probe-prelude.ts`).text();
    const fixtures = [
      ...new Bun.Glob("*.ts").scanSync({ cwd: `${BUILDER}/test/fixtures` }),
    ];
    expect(fixtures.length).toBeGreaterThan(5);
    for (const f of fixtures)
      expect(prelude).toContain(`from "../test/fixtures/${f}";`);
  });
});

describe("bench", () => {
  it("[BUILD-051] defaults to sizes 400 and 800, 8 runs and seeds 1 to 200 of every generator, without a base", () => {
    expect(parse([])).toEqual({
      generators: Object.keys(SIZED),
      sizes: [400, 800],
      runs: 8,
      base: undefined,
      seeds: [1, 200],
    });
  });

  it("[BUILD-051] benches or compares every generator of speed.ts", () => {
    // The rest of its functions are what the generators are made of, and the bound of the speed tests.
    const parts = ["growth", "maker", "random", "shuffled"];
    const generators = Object.entries(speed)
      .filter(([name, v]) => typeof v === "function" && !parts.includes(name))
      .map(([name]) => name);
    const covered = [...Object.keys(SIZED), ...Object.keys(SEEDED)].map(
      (key) => key.split(":")[0]!,
    );
    expect(
      [...new Set(covered)].toSorted((a, b) => a.localeCompare(b)),
    ).toEqual(generators.toSorted((a, b) => a.localeCompare(b)));
  });

  it("[BUILD-051] [RELEASE-017] --base runs git and the comparison with environments built by name", () => {
    const { copy, wrap } = tempRepo();
    wrap("  return real(file, ruleset);");
    sh(
      [
        "sh",
        "-c",
        `echo 'if (Bun.env.SECRET !== undefined) console.log("saw");' >> test/fixtures/speed.ts`,
      ],
      copy,
    );
    // A `GIT_DIR` that reached git would hide the repository, and this process alone may see the secret.
    const res = script("bench", AGAINST, "", copy, {
      GIT_DIR: "/nonexistent",
      SECRET: "s",
    });
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout.match(/^saw$/gm)).toHaveLength(1);
  });

  it("[BUILD-051] prints the best time of each size and the growth ratio", () => {
    const res = script("bench", ["gradeChangers", "--n", "2,4", "--runs", "2"]);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toMatch(/^gradeChangers n=2 head \d+\.\d\d ms$/m);
    expect(res.stdout).toMatch(
      /^gradeChangers n=4 head \d+\.\d\d ms x\d+\.\d\d$/m,
    );
  });

  it.each([
    [["nothing"]],
    [["--n", "0"]],
    [["--runs", "x"]],
    [["--seeds", "1-2"]],
    [["--base", "no-such-ref"]],
    [["--base", "HEAD", "--seeds", "2-1"]],
    [["--unknown"]],
  ])("[BUILD-051] exits 2 for %j", (args) => {
    expect(script("bench", args).status).toBe(2);
  });

  it("[BUILD-051] --base compares the results over the seeds, and exits 1 on a difference", () => {
    const { copy, wrap } = tempRepo();
    const same = script("bench", AGAINST, "", copy);
    expect(same.status, same.stderr).toBe(0);
    expect(same.stdout).toMatch(/^gradeChangers n=2 base \d+\.\d\d ms$/m);
    expect(same.stdout).toContain("0 of 3 seeds differ");

    // A commit that cannot be exported leaves no temporary directory behind.
    const scratch = tempDir();
    vi.stubEnv("TMPDIR", scratch);
    const none = script("bench", ["--base", "HEAD~1"], "", copy);
    vi.unstubAllEnvs();
    expect(none.status, none.stderr).toBe(2);
    expect(sh(["ls", "-A", scratch], BUILDER)).toBe("");

    wrap(
      "  const result = real(file, ruleset);",
      "  return { ...result, problems: [...result.problems, 1 as never] };",
    );
    const differs = script("bench", AGAINST, "", copy);
    expect(differs.status, differs.stderr).toBe(1);
    expect(differs.stdout).toContain("3 of 3 seeds differ");
    expect(differs.stdout).toMatch(
      /first difference: [\w:]+ seed 1 at problems\.length: \d+ != \d+/,
    );
  });

  it("[BUILD-051] exits 128 + the number of the signal that ends the comparison, and says so", () => {
    const { copy, wrap } = tempRepo();
    wrap(KILL, "  return real(file, ruleset);");
    const res = script("bench", AGAINST, "", copy);
    expect(res.status, res.stderr).toBe(137);
    expect(res.stderr).toContain("the comparison was ended by SIGKILL\n");
  });

  it.each([
    ["SIGINT", 130],
    ["SIGTERM", 143],
  ] as const)(
    "[BUILD-051] removes the exported base when %s ends it",
    async (signal, status) => {
      const { copy, wrap } = tempRepo();
      wrap(
        '  console.log("building");',
        "  Bun.sleepSync(1000);",
        "  return real(file, ruleset);",
      );
      const scratch = tempDir();
      const child = Bun.spawn(
        [process.execPath, "tools/bench.ts", ...AGAINST],
        {
          cwd: copy,
          env: testEnv({ TMPDIR: scratch }),
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const reader = child.stdout.getReader();
      expect((await reader.read()).done).toBe(false);
      child.kill(signal);
      expect(await child.exited).toBe(status);
      expect(await new Response(child.stderr).text()).toContain(
        `ended by ${signal}\n`,
      );
      expect(sh(["ls", "-A", scratch], BUILDER)).toBe("");
    },
  );

  it("[BUILD-051] reports a build that throws while timed, compares all the same, and exits 2 without a difference", () => {
    const { copy, commit, wrap } = tempRepo();
    wrap(THROW);
    const alone = script("bench", SMALL, "", copy);
    expect(alone.status, alone.stderr).toBe(2);
    expect(alone.stdout).toContain(
      "gradeChangers n=2 head failed: Error: boom",
    );

    const differs = script("bench", AGAINST, "", copy);
    expect(differs.status, differs.stderr).toBe(1);
    expect(differs.stdout).toContain(
      "gradeChangers n=2 head failed: Error: boom",
    );
    expect(differs.stdout).toMatch(/^gradeChangers n=2 base \d+\.\d\d ms$/m);
    expect(differs.stdout).toContain("3 of 3 seeds differ");

    commit("throws");
    const same = script("bench", AGAINST, "", copy);
    expect(same.status, same.stderr).toBe(2);
    expect(same.stdout).toContain("gradeChangers n=2 base failed: Error: boom");
    expect(same.stdout).toContain("0 of 3 seeds differ");
  });

  it("[BUILD-051] exits 2 for a base whose builder can't be loaded", () => {
    const { copy, commit, wrap } = tempRepo();
    sh(["sh", "-c", "echo 'export const build = (' > src/build.ts"], copy);
    commit("broken");
    wrap("  return real(file, ruleset);");
    const res = script("bench", AGAINST, "", copy);
    expect(res.status, res.stderr).toBe(2);
    expect(res.stderr).toContain("build.ts");
  });

  it.each([
    [{ a: [] }, { a: {} }, "a: array != object"],
    [{ a: {} }, { a: new Map([["k", 1]]) }, "a: object != Map"],
    [{ a: [] }, { a: new Map([["k", 1]]) }, "a: array != Map"],
    [{ a: new Set([["k", 1]]) }, { a: new Map([["k", 1]]) }, "a: Set != Map"],
    [new Set([1]), new Set([2]), "[0]: 1 != 2"],
    [{ a: [1, { b: 2 }] }, { a: [1, { b: 3 }] }, "a[1].b: 2 != 3"],
    [{ a: [1] }, { a: [1, 2] }, "a.length: 1 != 2"],
    [{ a: 1 }, { a: 1, b: "x" }, 'b: undefined != "x"'],
    [new Map([["k", 1]]), new Map([["k", 2]]), "[0][1]: 1 != 2"],
    [{ a: 1, b: undefined }, { a: 1 }, undefined],
  ])("[BUILD-051] the first difference of %j and %j", (a, b, expected) => {
    expect(firstDifference(a, b)).toBe(expected);
  });
});
