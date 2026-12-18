<script lang="ts">
  const modes = [
    { name: "Build", blurb: "Create a character from the sources you choose." },
    {
      name: "Play",
      blurb: "Every value computed, with a breakdown of each bonus.",
    },
    { name: "Society", blurb: "Log chronicles and apply boons." },
    { name: "Upgrade", blurb: "Move a character to newer rules releases." },
  ];
</script>

<svelte:head>
  <title>Telescope</title>
</svelte:head>

<h1>Telescope</h1>
<p class="lede">
  Telescope — a Starfinder Second Edition character companion. Coming soon.
</p>

<ul class="modes">
  {#each modes as mode (mode.name)}
    <li>
      <button type="button" disabled aria-describedby="soon-{mode.name}"
        >{mode.name}</button
      >
      <span>{mode.blurb}</span>
      <span class="soon" id="soon-{mode.name}">Coming soon</span>
    </li>
  {/each}
</ul>

<style>
  .lede {
    color: var(--muted);
  }

  .modes {
    list-style: none;
    padding: 0;
    display: grid;
    gap: 0.75rem;
    grid-template-columns: repeat(auto-fit, minmax(13rem, 1fr));
  }

  .modes li {
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding: 1rem;
    border: 1px solid var(--border);
    border-radius: 0.5rem;
    background: var(--surface);
  }

  button {
    align-self: flex-start;
    font: inherit;
    font-weight: 600;
    padding: 0.25rem 0.75rem;
    border-radius: 0.375rem;
    border: 1px solid var(--border);
    background: transparent;
    color: var(--muted);
    cursor: not-allowed;
  }

  .soon {
    font-size: 0.75rem;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    color: var(--muted);
  }
</style>
