<script lang="ts">
  import Markdown from "#lib/Markdown.svelte";
  import { LEGAL_BLOCKS } from "#lib/legal.ts";
</script>

<svelte:head>
  <title>Legal · Telescope</title>
</svelte:head>

<article class="legal">
  <Markdown blocks={LEGAL_BLOCKS} />
  <!-- A file the build emits beside index.html: rel="external" keeps the hash router from handling it. -->
  <p>
    Telescope includes open-source software; see its
    <a href={__TELESCOPE_LICENSES_URL__} rel="external">third-party licences</a
    >.
  </p>
</article>

<style>
  .legal :global(h1) {
    margin-top: 0;
  }

  .legal :global(li) {
    margin-bottom: 0.5rem;
  }
</style>
