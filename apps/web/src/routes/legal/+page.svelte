<script lang="ts">
  import Markdown from "#lib/Markdown.svelte";
  import { LEGAL_BLOCKS } from "#lib/legal.ts";
</script>

<svelte:head>
  <title>Legal · Telescope</title>
</svelte:head>

<article class="legal">
  <Markdown blocks={LEGAL_BLOCKS} />
</article>

<style>
  .legal :global(h1) {
    margin-top: 0;
  }

  .legal :global(li) {
    margin-bottom: 0.5rem;
  }
</style>
