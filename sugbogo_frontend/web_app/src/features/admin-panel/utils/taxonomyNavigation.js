const TAXONOMY_TABS = ["clusters", "categories", "specialty-tags", "discovery-shortcuts"];

/** Resolve an existing combined-page tab to its new management destination. */
export function getLegacyTaxonomyDestination(search, tab) {
  const searchParams = new URLSearchParams(search);
  const selectedTab = tab ?? searchParams.get("tab") ?? "clusters";

  searchParams.set(
    "tab",
    TAXONOMY_TABS.includes(selectedTab) ? selectedTab : "clusters",
  );
  return {
    pathname: "/admin-panel/business-taxonomy",
    search: `?${searchParams.toString()}`,
  };
}
