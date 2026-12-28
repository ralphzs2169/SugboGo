import useDocumentTitle from "@/shared/hooks/useDocumentTitle";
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
            label: "Review Work",
          },
          {
            label: "Merchant Applications",
          },
        ]}
        title="Merchant Application Management"
      />

      <PageLoadScope>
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
          <MetricCardsSkeleton count={4} />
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

        {/* Application management */}
        <BusinessApplicationManagementTable tableState={tableState} />
      </PageLoadScope>
    </>
  );
}
