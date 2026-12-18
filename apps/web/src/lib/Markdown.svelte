<script lang="ts">
  import type { Block, Inline } from "./markdown.ts";

  let { blocks }: { blocks: Block[] } = $props();
</script>

<!-- Links come only from parsed markdown and are restricted to http(s) URLs in markdown.ts. -->
<!-- eslint-disable svelte/no-navigation-without-resolve -->
<!-- Inline content must not gain whitespace inside elements, so keep this compact. -->
<!-- prettier-ignore -->
{#snippet inline(nodes: Inline[])}{#each nodes as node, i (i)}{#if node.type === "text"}{node.text}{:else if node.type === "code"}<code>{node.text}</code>{:else if node.type === "strong"}<strong>{@render inline(node.children)}</strong>{:else if node.type === "link"}<a href={node.href} rel="noopener noreferrer" target="_blank">{@render inline(node.children)}</a>{/if}{/each}{/snippet}
<!-- eslint-enable svelte/no-navigation-without-resolve -->

{#each blocks as block, i (i)}
  {#if block.type === "heading"}
    <svelte:element this={`h${block.level}`}
      >{@render inline(block.children)}</svelte:element
    >
  {:else if block.type === "paragraph"}
    <p>{@render inline(block.children)}</p>
  {:else if block.type === "list"}
    <ul>
      {#each block.items as item, j (j)}
        <li>{@render inline(item)}</li>
      {/each}
    </ul>
  {/if}
{/each}
