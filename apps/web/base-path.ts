import { escapeForLog } from "../../scripts/cli.mjs";

/**
 * The app's base path from `BASE_PATH`: empty, or `/` and a name with no trailing `/`. A rejected
 * value is printed through escapeForLog (RELEASE-009).
 */
export function basePath(value: string | undefined): string {
  const base = value ?? "";
  if (base !== "" && !/^\/[^/].*[^/]$|^\/[^/]$/.test(base)) {
    throw new Error(
      `BASE_PATH must start with "/" and not end with "/", got ${escapeForLog(base)}`,
    );
  }
  return base;
}
