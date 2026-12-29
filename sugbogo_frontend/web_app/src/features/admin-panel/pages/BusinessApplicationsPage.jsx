import { ClipboardList, List } from "lucide-react";
import useDocumentTitle from "@/shared/hooks/useDocumentTitle";
import InfoTooltip from "../components/InfoTooltip";
import PageHeader from "../components/PageHeader";
import BusinessApplicationManagementTable from "../business-applications/components/BusinessApplicationManagementTable";
import useBusinessApplicationStatistics from "../business-applications/hooks/useBusinessApplicationStatistics";
import useBusinessApplicationTableState from "../business-applications/hooks/useBusinessApplicationTableState";
import BusinessApplicationMetrics from "../business-applications/components/BusinessApplicationMetrics";
import ApplicationReviewSlaInfo from "../business-applications/components/ApplicationReviewSlaInfo";
import MetricCardsSkeleton from "@/features/admin-panel/components/MetricCardsSkeleton";
import ApplicationReviewSlaInfoSkeleton from "../business-applications/components/skeleton/ApplicationReviewSlaInfoSkeleton";
import { LoadGroupFeedback, PageLoadScope } from "../components/PageLoadFeedback";

export default function BusinessApplicationsPage() {
  useDocumentTitle("Merchant Applications | SugboGo Admin");

  const tableState = useBusinessApplicationTableState();

  const {
    statistics,
    isLoading: isStatisticsLoading,
    data: statisticsData,
    isFetching: isStatisticsFetching,
    error: statisticsError,
    refetch: refetchStatistics,
  } = useBusinessApplicationStatistics();

  const statisticsUnavailable = statisticsData == null;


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
            label: "Approvals & Moderation",
          },
          {
            label: "Merchant Applications",
          },
        ]}
        title="Merchant Application Management"
      />

      <PageLoadScope>
        {/* Application overview */}
        <div className="mb-3 flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
          <div className="flex items-center gap-1">
            <h2 className="flex items-center gap-2 text-base font-semibold text-text-primary">
              <ClipboardList aria-hidden="true" className="h-4 w-4 shrink-0" />
              Merchant Application Overview
            </h2>
            <InfoTooltip
              title="Merchant Application Overview"
              text="Applications waiting for review and how close they are to the deadline. The totals count every application submitted so far."
            />
          </div>

          {!isStatisticsLoading && (
            <p className="text-xs text-text-secondary">
              {statisticsUnavailable ? "—" : statistics.total_applications} total
              {" · "}
              <span className="text-emerald-500">
                {statisticsUnavailable ? "—" : statistics.approved} approved
              </span>
              {" · "}
              <span className="text-rose-500">
                {statisticsUnavailable ? "—" : statistics.rejected} rejected
              </span>
            </p>
          )}
        </div>

        {/* Application metrics */}
        <div className="[&:not(:empty)]:mb-3">
          <LoadGroupFeedback
            section="overview"
            label="Application metrics"
            retryLabel="Retry metrics"
            queries={[{
              data: statisticsData,
              error: statisticsError,
              isFetching: isStatisticsFetching,
              refetch: refetchStatistics,
            }]}
          />
        </div>
        {isStatisticsLoading ? (
          <MetricCardsSkeleton count={4} short />
        ) : (
          <BusinessApplicationMetrics
            pendingReview={statistics.pending_review}
            approachingSla={statistics.approaching_sla}
            overdue={statistics.overdue}
            oldestPendingBusinessDays={statistics.oldest_pending_business_days}
            onFilterQueue={statisticsUnavailable ? undefined : tableState.setReviewQueueFilter}
          />
        )}

        {/* Review SLA information */}
        {isStatisticsLoading ? (
          <ApplicationReviewSlaInfoSkeleton />
        ) : (
          <ApplicationReviewSlaInfo
            slaBusinessDays={statistics.review_sla_business_days}
            approachingBusinessDays={
              statistics.review_sla_approaching_business_days
            }
            isError={statisticsUnavailable}
          />
        )}

        <div className="mb-3 flex items-center gap-1">
          <h2 className="flex items-center gap-2 text-base font-semibold text-text-primary">
            <List aria-hidden="true" className="h-4 w-4 shrink-0" />
            All Merchant Applications
          </h2>
          <InfoTooltip
            title="All Merchant Applications"
            text="Every application submitted by merchants. Pending ones are shown first, with the oldest at the top."
          />
        </div>
        {/* Application management */}
        <BusinessApplicationManagementTable tableState={tableState} />
      </PageLoadScope>
    </>
  );
}
