import { useId } from "react";
import { Info, LoaderCircle } from "lucide-react";
import Button from "@/shared/components/Button";
import Tooltip from "@/shared/components/actions/Tooltip";
import DataErrorState from "@/shared/components/errors/DataErrorState";
import InfoTooltip from "../../components/InfoTooltip";
import AnalyticsDataNotice from "./AnalyticsDataNotice";
import AnalyticsReportSkeleton from "./AnalyticsReportSkeleton";
import AnalyticsDisclosure from "./AnalyticsDisclosure";

/** Frames an independent report with explicit data states and retained refresh content.
 * The description shows in the info icon; `onAbout` also opens the full explanation.
 * Fetching and notifications remain owned by the consuming hook and page.
 */
export default function AnalyticsSection({
  title,
  description,
  controls,
  action,
  children,
  footer,
  information,
  onAbout,
  aboutDisabled = false,
  isLoading = false,
  isFetching = false,
  hasData = false,
  refreshErrorHandled = false,
  pageLoadHandled = false,
  error,
  onRetry,
  detectOffline = false,
  errorMessage = "Unable to load this report. Please try again.",
  isEmpty = false,
  emptyMessage = "No records were found for this selection.",
  unavailable = false,
  unavailableMessage = "This report's data source is currently unavailable.",
  partialNotice,
  skeleton = <AnalyticsReportSkeleton />,
  framed = true,
  compactHeader = false,
  compact = false,
  titleIcon: TitleIcon,
}) {
  const headingId = useId();
  const descriptionId = useId();
  let content;

  if (isLoading && !hasData) {
    content = skeleton;
  } else if (pageLoadHandled && !hasData) {
    content = (
      <p className="px-4 py-8 text-center text-sm text-text-secondary">
        Report data unavailable
      </p>
    );
  } else if (error && !hasData) {
    content = (
      <DataErrorState
        compact
        detectOffline={detectOffline}
        title="Unable to load report"
        message={errorMessage}
        onRetry={onRetry}
        retrying={isFetching}
        retryLabel="Retry"
      />
    );
  } else if (unavailable) {
    content = (
      <div className="space-y-3 py-6">
        <AnalyticsDataNotice kind="unavailable">{unavailableMessage}</AnalyticsDataNotice>
        {onRetry && <Button variant="secondary" loading={isFetching} onClick={onRetry}>Retry</Button>}
      </div>
    );
  } else if (isEmpty) {
    content = <p className="py-10 text-center text-sm text-text-secondary">{emptyMessage}</p>;
  } else {
    content = children;
  }

  let frameClass = "min-w-0";
  if (framed) {
    frameClass += " rounded-xl border border-stroke bg-background";
    frameClass += compact ? " flex flex-col p-3 sm:p-4" : " p-4 sm:p-5";
  }

  const aboutButton = onAbout && (
    <button
      type="button"
      aria-label={`About ${title}`}
      aria-haspopup="dialog"
      disabled={aboutDisabled}
      onClick={onAbout}
      className="inline-flex h-8 w-8 shrink-0 cursor-pointer items-center justify-center rounded text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-info disabled:cursor-not-allowed disabled:opacity-50"
    >
      <Info aria-hidden="true" className="h-4 w-4" />
    </button>
  );

  return (
    <section
      aria-labelledby={headingId}
      aria-describedby={description ? descriptionId : undefined}
      aria-busy={isLoading || isFetching}
      className={frameClass}
    >
      {/* Report heading and independent controls */}
      <header className={`${compact || compactHeader ? "mb-2" : "mb-3"} flex flex-wrap items-start justify-between gap-3`}>
        <div className="min-w-0 flex-1 basis-36">
          <div className="flex items-center gap-1">
            <h2 id={headingId} className="text-base font-semibold text-text-primary">{TitleIcon ? <span className="flex items-center gap-2"><TitleIcon aria-hidden="true" className="h-4 w-4 shrink-0" />{title}</span> : title}</h2>
            {information}
            {!aboutButton && description && <InfoTooltip title={title} text={description} />}
            {description && aboutButton ? (
              <Tooltip
                content={`${description} Select for more details.`}
                place="top"
                asChild
                className="!z-50 max-w-[min(20rem,calc(100vw-2rem))] whitespace-normal !px-3 !py-2 leading-relaxed"
              >
                {aboutButton}
              </Tooltip>
            ) : aboutButton}
          </div>
          {description && <p id={descriptionId} className="sr-only">{description}</p>}
        </div>
        <div className="flex max-w-full flex-wrap items-end gap-2">
          {controls}
          {action}
          {isFetching && hasData && (
            <span role="status" className="inline-flex items-center gap-1.5 text-xs text-text-secondary">
              <LoaderCircle aria-hidden="true" className="h-4 w-4 motion-safe:animate-spin" />
              Refreshing
            </span>
          )}
        </div>
      </header>

      {/* Source limitations and recoverable refresh errors */}
      {error && hasData && !refreshErrorHandled && !pageLoadHandled && (
        <DataErrorState retainedData onRetry={onRetry} retrying={isFetching} retryLabel="Retry" />
      )}
      {partialNotice && !unavailable && !isLoading && !(error && !hasData) && (
        <div className="mb-2 flex justify-end"><AnalyticsDisclosure label="Partial coverage" inline>{partialNotice}</AnalyticsDisclosure></div>
      )}

      {/* Report body and optional context */}
      <div className={compact && framed ? "min-w-0 flex-1" : "min-w-0"}>{content}</div>
      {footer && <footer className="mt-3 text-sm text-text-secondary">{footer}</footer>}
    </section>
  );
}
