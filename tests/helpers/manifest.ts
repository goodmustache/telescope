// SPDX-License-Identifier: Apache-2.0
// The dependency rule of REPO-005: what a package.json may say about typescript and oxlint-tsgolint.

const SECTIONS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
  "overrides",
  "resolutions",
  "catalog",
  "catalogs",
];

const TS6 = /^6\.\d+\.\d+$/;

/** Package names a dependency key addresses: `a>b@^1` and `a/b@^1` address `a` and `b`. */
function names(key: string): string[] {
  return key
    .split(/>|(?<!^@[^/]*)\//)
    .map((part) => part.replace(/(?<=.)@[^/]*$/, ""));
}

function walk(path: string, key: string, value: unknown, out: string[]): void {
  const addressed = names(key);
  if (addressed.includes("oxlint-tsgolint"))
    out.push(`${path}: oxlint-tsgolint`);
  if (
    addressed.includes("typescript") &&
    !(typeof value === "string" && TS6.test(value))
  ) {
    out.push(`${path}: typescript is not an exact 6.x.y version`);
  }
  if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) walk(`${path}.${k}`, k, v, out);
    return;
  }
  if (typeof value !== "string") return;
  if (/^npm:(@[^/]+\/)?oxlint-tsgolint(@|$)/.test(value))
    out.push(`${path}: oxlint-tsgolint`);
  if (/^npm:typescript(@|$)/.test(value))
    out.push(`${path}: npm:typescript alias`);
}

/** Every place a parsed package.json names oxlint-tsgolint, or typescript other than as an exact 6.x.y. */
export function manifestViolations(
  manifest: Record<string, unknown>,
): string[] {
  const out: string[] = [];
  const workspaces = manifest["workspaces"];
  const nested =
    workspaces !== null &&
    typeof workspaces === "object" &&
    !Array.isArray(workspaces)
      ? (workspaces as Record<string, unknown>)
      : {};
  for (const section of SECTIONS) {
    walk(section, section, manifest[section], out);
    walk(`workspaces.${section}`, section, nested[section], out);
  }
  return out;
}
