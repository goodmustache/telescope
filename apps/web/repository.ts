import { checkRepository, escapeForLog } from "../../scripts/cli.mjs";

/** The repository whose issues page the footer links to when `GITHUB_REPOSITORY` is empty or unset. */
export const DEFAULT_REPOSITORY = "goodmustache/telescope";

/**
 * The issues page of `GITHUB_REPOSITORY`, an `owner/name`; empty or unset means DEFAULT_REPOSITORY.
 * A rejected value is printed through escapeForLog (RELEASE-009).
 */
export function issuesUrl(repository: string | undefined): string {
  const repo = repository || DEFAULT_REPOSITORY;
  try {
    checkRepository(repo);
  } catch {
    throw new Error(
      `GITHUB_REPOSITORY must be owner/name, got ${escapeForLog(repository)}`,
    );
  }
  return `https://github.com/${repo}/issues`;
}
