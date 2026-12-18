import { basePath } from "./base-path.ts";
import {
  cspDirectives,
  dataBaseUrl,
  parseChannel,
  parseDataUrl,
} from "./csp.ts";
import { issuesUrl } from "./repository.ts";

/** The build's inputs, as read from the environment by name. */
export interface BuildEnv {
  BASE_PATH?: string | undefined;
  SF2E_DATA_URL?: string | undefined;
  GITHUB_REPOSITORY?: string | undefined;
  TELESCOPE_CHANNEL?: string | undefined;
}

/**
 * The app's base path, CSP directives, issues link, channel and data base URL from the build's
 * inputs. Every input is validated before any value is returned, so an invalid one fails the build
 * with its own message.
 */
export function buildSettings({
  BASE_PATH,
  SF2E_DATA_URL,
  GITHUB_REPOSITORY,
  TELESCOPE_CHANNEL,
}: BuildEnv) {
  const base = basePath(BASE_PATH);
  const directives = cspDirectives(parseDataUrl(SF2E_DATA_URL));
  const issues = issuesUrl(GITHUB_REPOSITORY);
  const channel = parseChannel(TELESCOPE_CHANNEL);
  const dataBase = dataBaseUrl(SF2E_DATA_URL, channel);
  return { base, directives, issuesUrl: issues, channel, dataBase };
}
