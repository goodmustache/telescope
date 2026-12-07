import { escapeForLog } from "../../scripts/cli.mjs";

/**
 * Whether `base` is a valid base path: empty, or `/name` segments of URL-unreserved characters,
 * none `.` or `..` (ARCH-002). Narrows to the type Kit's `paths.base` accepts.
 */
export function isBasePath(base: string): base is "" | `/${string}` {
  return (
    base === "" ||
    (/^(?:\/[A-Za-z0-9._~-]+)+$/.test(base) &&
      !base.split("/").some((segment) => segment === "." || segment === ".."))
  );
}

/**
 * The app's base path from `BASE_PATH` (empty when unset), checked by isBasePath. A rejected value
 * is printed through escapeForLog (RELEASE-006).
 */
export function basePath(value: string | undefined): "" | `/${string}` {
  const base = value ?? "";
  if (!isBasePath(base)) {
    throw new Error(
      `BASE_PATH must be empty or /name segments of letters, digits, ".", "_", "~" and "-", none "." or "..", got ${escapeForLog(base)}`,
    );
  }
  return base;
}
