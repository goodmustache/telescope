<script lang="ts">
  import "../app.css";
  import { resolve } from "$app/paths";
  import Footer from "#lib/Footer.svelte";

  let { children } = $props();
</script>

<div class="shell">
  <header>
    <a class="brand" href={resolve("/")}>Telescope</a>
    <nav aria-label="Main">
      <a href={resolve("/legal")}>Legal</a>
    </nav>
  </header>

  <main>
    {@render children()}
  </main>

  <Footer />
</div>

<style>
  .shell {
    min-height: 100vh;
    display: flex;
    flex-direction: column;
  }

  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.75rem 1rem;
    border-bottom: 1px solid var(--border);
    background: var(--surface);
  }

  .brand {
    font-weight: 700;
    letter-spacing: 0.02em;
    color: var(--fg);
    text-decoration: none;
  }

  main {
    flex: 1;
    width: 100%;
    max-width: 60rem;
    margin: 0 auto;
    padding: 1.5rem 1rem;
  }
</style>
