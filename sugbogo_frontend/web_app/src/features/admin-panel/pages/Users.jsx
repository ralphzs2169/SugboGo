import { PageLoadScope } from "../components/PageLoadFeedback";
import useDocumentTitle from "@/shared/hooks/useDocumentTitle";

import PageHeader from "../components/PageHeader";
import UserManagementTable from "../users/components/UserManagementTable";
import UserOverview from "../users/components/UserOverview";

export default function Users() {
  useDocumentTitle("Users | SugboGo Admin");

  return (
    <>
      <PageHeader
        breadcrumbs={[
          {
            label: "SugboGo Admin",
            href: "/admin-panel/dashboard",
          },
          {
            label: "Records",
          },
          {
            label: "Users",
          },
        ]}
        title="Users"
      />

      <PageLoadScope>
        <section aria-label="User overview" className="mb-6">
          <UserOverview />
        </section>

        <UserManagementTable />
      </PageLoadScope>
    </>
  );
}
