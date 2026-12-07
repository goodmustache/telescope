// See https://svelte.dev/docs/kit/types#app.d.ts
declare global {
  namespace App {}

  /** The GitHub issues URL of the repository the app was built from, set by the Vite config's `define`. */
  const __TELESCOPE_ISSUES_URL__: string;
}

export {};
