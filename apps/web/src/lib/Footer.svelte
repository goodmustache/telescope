<script lang="ts">
  import { resolve } from "$app/paths";
</script>

<footer class="site-footer">
  <!-- Paizo Community Use Policy notice: must match LEGAL.md verbatim (LEGAL-001). -->
  <p class="cup-notice" data-testid="cup-notice">
    Telescope uses trademarks and/or copyrights owned by Paizo Inc., used under
    Paizo's Community Use Policy (paizo.com/licenses/communityuse). We are
    expressly prohibited from charging you to use or access this content.
    Telescope is not published, endorsed, or specifically approved by Paizo. For
    more information about Paizo Inc. and Paizo products, visit paizo.com.
  </p>
  <p>
    Game mechanics used under the ORC License — see <a href={resolve("/legal")}
      >Legal</a
    >.
  </p>
  <p>Not affiliated with Paizo Inc.</p>
  <p>
    <!-- eslint-disable svelte/no-navigation-without-resolve -- external GitHub issues URL, not an app route -->
    <a
      href={__TELESCOPE_ISSUES_URL__}
      rel="noopener noreferrer"
      target="_blank"
    >
      Contact / report an issue
    </a>
    <!-- eslint-enable svelte/no-navigation-without-resolve -->
  </p>
</footer>
