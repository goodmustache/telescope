import { basePath } from "./base-path.ts";
import { cspDirectives, parseDataUrl } from "./csp.ts";
import { issuesUrl } from "./repository.ts";

/** The build's inputs, as read from the environment by name. */
export interface BuildEnv {
  BASE_PATH?: string | undefined;
  SF2E_DATA_URL?: string | undefined;
  GITHUB_REPOSITORY?: string | undefined;
}

/**
 * The app's base path, CSP directives and issues link from the build's inputs. Every input is
 * validated before any value is returned, so an invalid one fails the build with its own message.
 */
export function buildSettings({ BASE_PATH, SF2E_DATA_URL, GITHUB_REPOSITORY }: BuildEnv) {
  const base = basePath(BASE_PATH);
  const directives = cspDirectives(parseDataUrl(SF2E_DATA_URL));
  const issues = issuesUrl(GITHUB_REPOSITORY);
  return { base, directives, issuesUrl: issues };
}
