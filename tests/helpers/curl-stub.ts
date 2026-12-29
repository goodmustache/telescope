// SPDX-License-Identifier: Apache-2.0
// The stub `curl` that answers build-site.mjs's data check (RELEASE-008) in place of the network.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { PREVIOUS_LINE } from "../../packages/ruleset/src/schema-lines.ts";
import { BUN_RUNTIME_VARIABLES, writeBunStub } from "./bun-stub.ts";
import { UNRECORDED_ENV } from "./gh.ts";

/**
 * A stub `curl`, written by `writeBunStub`, that logs each call's argv, its env (without `UNRECORDED_ENV` and
 * the `STUB_` copies `writeBunStub` saves) and the Bun runtime variables its caller set, then answers as its `curl.json` file
 * says: it kills itself with `signal`, or writes `stderr` and exits with `exit`, or prints `body`, a newline
 * and `status`, as `--write-out '\n%{http_code}'` would.
 */
const CURL = `const fs = require("node:fs");
const path = require("node:path");
const saved = ${JSON.stringify(BUN_RUNTIME_VARIABLES.map((v) => `STUB_${v}`))};
const env = {};
for (const [k, v] of Object.entries(process.env)) {
  if (!${JSON.stringify(UNRECORDED_ENV)}.includes(k) && !saved.includes(k)) env[k] = v;
}
const runtime = saved.filter((k) => k in process.env).map((k) => k.slice("STUB_".length));
fs.appendFileSync(path.join(__dirname, "curl.log"), JSON.stringify({ argv: process.argv.slice(2), env, runtime }) + "\\n");
const answer = JSON.parse(fs.readFileSync(path.join(__dirname, "curl.json"), "utf8"));
if (answer.signal !== undefined) process.kill(process.pid, answer.signal);
if (answer.stderr !== undefined) fs.writeSync(2, answer.stderr);
if (answer.body !== undefined) fs.writeSync(1, answer.body + "\\n" + answer.status);
if (answer.exit !== undefined) process.exit(answer.exit);
`;

/** What the stub `curl` does: see `CURL`. */
export interface CurlAnswer {
  body?: string;
  status?: string;
  stderr?: string;
  exit?: number;
  signal?: string;
}

/** One call the stub `curl` logged. */
export interface CurlCall {
  argv: string[];
  env: Record<string, string>;
  runtime: string[];
}

/**
 * The data's `version.json` on its semver channel, which the stub `curl` serves by default. Its schema is on
 * `PREVIOUS_LINE`, which is supported whatever schema the build under test installs.
 */
export const SEMVER_DATA = JSON.stringify({
  channel: "semver",
  version: "0.1.0",
  upstreams: { "sf2e-schema": { ref: `v${PREVIOUS_LINE.join(".")}.0` } },
});

/** The arguments build-site.mjs gives `curl` before the URL. */
export const CURL_ARGS = [
  "-q",
  "--silent",
  "--show-error",
  "--proto",
  "=https",
  "--max-time",
  "30",
  "--max-filesize",
  "65536",
  "--write-out",
  "\n%{http_code}",
];

/** The `version.json` URL of the default data site, which build-site.mjs checks when `SF2E_DATA_URL` is unset or empty. */
export const DEFAULT_DATA =
  "https://goodmustache.github.io/sf2e-data/version.json";

/** Writes the stub `curl` into `dir`, giving `answer` to every call. */
export function writeCurlStub(
  dir: string,
  answer: CurlAnswer = { body: SEMVER_DATA, status: "200" },
): void {
  writeBunStub(dir, "curl", CURL);
  writeFileSync(join(dir, "curl.json"), JSON.stringify(answer));
}

/** The calls the stub `curl` in `dir` logged, in order. */
export function curlCalls(dir: string): CurlCall[] {
  const log = join(dir, "curl.log");
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as CurlCall);
}
