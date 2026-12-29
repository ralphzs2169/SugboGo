import { PageLoadScope } from "../components/PageLoadFeedback";
import { Layers, List } from "lucide-react";

import useDocumentTitle from "@/shared/hooks/useDocumentTitle";
import PageHeader from "../components/PageHeader";
import SectionHeading from "../components/SectionHeading";
import TaxonomyManagementWorkspace from "../taxonomy/components/TaxonomyManagementWorkspace";
import TaxonomyOverview from "../taxonomy/components/TaxonomyOverview";

/** Manage the shared taxonomy without coupling inventory cards to table state. */
export default function BusinessTaxonomyPage() {
  useDocumentTitle("Business Taxonomy Management | SugboGo Admin");

  return (
    <>
      <PageHeader
        breadcrumbs={[
          { label: "SugboGo Admin" },
          { label: "Configuration" },
          { label: "Business Taxonomy" },
        ]}
        title="Business Taxonomy Management"
        information="The business clusters, categories, and specialty tags used across SugboGo, and the discovery shortcuts shown to Explorers."
      />

      <PageLoadScope>
        <section className="mb-6" aria-labelledby="taxonomy-overview-heading">
          <SectionHeading
            id="taxonomy-overview-heading"
            icon={Layers}
            title="Taxonomy Overview"
          />
          <TaxonomyOverview />
        </section>

        <section aria-labelledby="taxonomy-management-heading">
          <SectionHeading
            id="taxonomy-management-heading"
            icon={List}
            title="Taxonomy Management"
          />
          <TaxonomyManagementWorkspace />
        </section>
      </PageLoadScope>
    </>
  );
}
