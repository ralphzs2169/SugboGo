import Breadcrumbs from "./Breadcrumbs";
import InfoTooltip from "./InfoTooltip";

/**
 * Displays a consistent Admin page heading.
 *
 * Supports optional navigation between the breadcrumbs and title
 * without changing the layout of standard Admin pages. `information` explains
 * the page in an info icon beside the title.
 */
export default function PageHeader({
  title,
  description,
  information,
  breadcrumbs = [],
  backAction,
  actions,
}) {
  const heading = (
    <h1 className="min-w-0 text-2xl font-semibold tracking-tight text-text-primary">
      {title}
    </h1>
  );
  const titleRow = information ? (
    <div className="flex min-w-0 items-center gap-1">
      {heading}
      <InfoTooltip title={title} text={information} />
    </div>
  ) : (
    heading
  );

  return (
    <div className="mb-4">
      {/* Breadcrumb navigation */}
      {breadcrumbs.length > 0 && (
        <div className="mb-6">
          <Breadcrumbs items={breadcrumbs} />
        </div>
      )}

      {/* Optional back navigation */}
      {backAction && <div className="mb-4">{backAction}</div>}

      {/* Page heading */}
      {actions ? (
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          {titleRow}
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            {actions}
          </div>
        </div>
      ) : (
        titleRow
      )}
    </div>
  );
}
