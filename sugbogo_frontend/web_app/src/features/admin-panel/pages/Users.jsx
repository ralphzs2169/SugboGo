import { PageLoadScope } from "../components/PageLoadFeedback";
import { List, UsersRound } from "lucide-react";
import useDocumentTitle from "@/shared/hooks/useDocumentTitle";

import InfoTooltip from "../components/InfoTooltip";
import PageHeader from "../components/PageHeader";
import UserManagementTable from "../users/components/UserManagementTable";
import UserOverview from "../users/components/UserOverview";

export default function Users() {
  useDocumentTitle("User Management | SugboGo Admin");

  return (
    <>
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
            label: "Users",
          },
        ]}
        title="User Management"
      />

      <PageLoadScope>
        <section className="mb-6">
          <div className="mb-3 flex items-center gap-1">
            <h2 className="flex items-center gap-2 text-base font-semibold text-text-primary">
              <UsersRound aria-hidden="true" className="h-4 w-4 shrink-0" />
              User Overview
            </h2>
            <InfoTooltip
              title="User Overview"
              text="Current account status and assigned roles."
            />
          </div>
          <UserOverview />
        </section>

        <section>
          <div className="mb-3 flex items-center gap-1">
            <h2 className="flex items-center gap-2 text-base font-semibold text-text-primary">
              <List aria-hidden="true" className="h-4 w-4 shrink-0" />
              All Users
            </h2>
            <InfoTooltip
              title="All Users"
              text="Every registered account: Explorers, Merchants, Admins, and Super Admins. The newest accounts are shown first."
            />
          </div>
          <UserManagementTable />
        </section>
      </PageLoadScope>
    </>
  );
}
