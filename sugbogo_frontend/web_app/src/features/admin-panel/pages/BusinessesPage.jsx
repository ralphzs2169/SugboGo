import { PageLoadScope } from "../components/PageLoadFeedback";
import useDocumentTitle from "@/shared/hooks/useDocumentTitle";
import { Building2, List } from "lucide-react";

import PageHeader from "../components/PageHeader";
import SectionHeading from "../components/SectionHeading";
import BusinessManagementTable from "../businesses/components/BusinessManagementTable";
import BusinessMetrics from "../businesses/components/BusinessMetrics";

export default function BusinessesPage() {
  useDocumentTitle("Businesses | SugboGo Admin");

  return (
    <>
      {/* Page header */}
      <PageHeader
        breadcrumbs={[
          {
            label: "SugboGo Admin",
            href: "/admin-panel/dashboard",
          },
          {
            label: "Management",
          },
          {
            label: "Businesses",
          },
        ]}
        title="Business Management"
      />

      {/* Business overview */}
      <PageLoadScope>
        <section className="mb-8">
          <SectionHeading
            icon={Building2}
            title="Business Overview"
            information="Current business counts. New Businesses counts this month so far and compares it with the same part of last month. Times are in PHT."
          />
          <BusinessMetrics />
        </section>

        {/* Business directory */}
        <section>
          <SectionHeading icon={List} title="Business Directory" />

          <BusinessManagementTable />
        </section>
      </PageLoadScope>
    </>
  );
}
