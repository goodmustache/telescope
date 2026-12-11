// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
  namespace App {}

  /** The GitHub issues URL of the repository the app was built from, set by the Vite config's `define`. */
  const __TELESCOPE_ISSUES_URL__: string;

  /** The channel the app was built for (`TELESCOPE_CHANNEL`), set by the Vite config's `define`. */
  const __TELESCOPE_CHANNEL__: "delta" | "semver" | "local";

  /** The URL the app loads game data from on its channel, without a trailing `/`, set by the Vite config's `define`. */
  const __SF2E_DATA_BASE__: string;

  /** The URL of the bundled packages' licence file the build emits, set by the Vite config's `define`. */
  const __TELESCOPE_LICENSES_URL__: string;
}

export {};
