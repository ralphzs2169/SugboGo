import LegacyTaxonomyRedirect from "../taxonomy/components/LegacyTaxonomyRedirect";

/** Send the former Explore Configuration address to its Business Taxonomy tab. */
export default function ExploreConfigurationPage() {
  return <LegacyTaxonomyRedirect tab="discovery-shortcuts" />;
}
