import { Edit3, Map, Plus, Route, Trash2 } from "lucide-react";

import Button from "@/shared/components/Button";

/**
 * Shows browse-mode route or variant details and exposes explicit authoring
 * actions without making selection itself editable.
 */
export default function RouteInspector({
  route,
  variant,
  writesBlocked,
  isLoading,
  onEditRoute,
  onAddVariant,
  onEditVariant,
  onDeleteRoute,
  onDeleteVariant,
}) {
  if (isLoading) {
    return <div className="h-64 animate-pulse rounded-xl bg-skeleton" />;
  }

  if (!route) {
    return (
      <div className="rounded-xl border border-dashed border-stroke-strong bg-surface p-5 text-center">
        <Route className="mx-auto h-8 w-8 text-text-secondary" />
        <p className="mt-3 text-sm font-semibold text-text-primary">
          Select a route
        </p>
        <p className="mt-1 text-xs leading-relaxed text-text-secondary">
          Choose a route code to inspect its travel directions on the map.
        </p>
      </div>
    );
  }

  if (variant) {
    const stops = variant.transit_points ?? [];

    return (
      <section className="rounded-xl border border-stroke bg-background p-4">
        {/* Variant identity */}
        <p className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
          Route {route.code}
        </p>
        <h2 className="mt-1 text-lg font-semibold text-text-primary">
          {variant.origin.name} → {variant.destination.name}
        </h2>
        <dl className="mt-5 space-y-3 text-sm">
          <InspectorField
            label="Path drawing points"
            value={`${variant.geometry?.length ?? 0}`}
          />
        </dl>

        {/* Variant action */}
        <Button className="mt-5 w-full" icon={Map} onClick={onEditVariant} disabled={writesBlocked}>
          Edit Direction
        </Button>

        <h3
          id="direction-stop-order"
          className="mb-2 mt-5 text-xs font-bold uppercase tracking-wider text-text-secondary"
        >
          Stops in travel order
        </h3>
        {stops.length > 0 ? (
          <ol
            aria-labelledby="direction-stop-order"
            className="list-decimal space-y-1 pl-6 marker:text-text-secondary"
          >
            {stops.map(({ transit_point: point }, index) => (
              <li
                key={point.id}
                className="break-words rounded-lg bg-surface px-3 py-2 text-sm font-medium text-text-primary"
              >
                <span>{point.name}</span>
                {index === 0 && (
                  <span className="block text-xs text-text-secondary">
                    Starting stop
                  </span>
                )}
                {index === stops.length - 1 && (
                  <span className="block text-xs text-text-secondary">
                    Last stop
                  </span>
                )}
              </li>
            ))}
          </ol>
        ) : (
          <p className="rounded-lg border border-dashed border-stroke-strong px-3 py-4 text-center text-xs text-text-secondary">
            The stop sequence is unavailable for this direction.
          </p>
        )}
        <Button className="mt-4" variant="danger-outline" icon={Trash2} onClick={onDeleteVariant} disabled={writesBlocked}>
          Delete Direction
        </Button>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-stroke bg-background p-4">
      {/* Route summary */}
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-text-secondary">
            Selected route
          </p>
          <h2 className="mt-1 text-2xl font-bold text-text-primary">
            {route.code}
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            {route.variant_count ?? route.variants?.length ?? 0} travel
            {(route.variant_count ?? route.variants?.length ?? 0) === 1
              ? " direction"
              : " directions"}
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          icon={Edit3}
          onClick={onEditRoute}
          disabled={writesBlocked}
        >
          Edit
        </Button>
      </div>

      {/* Route actions */}
      <Button className="mt-5 w-full" icon={Plus} onClick={onAddVariant} disabled={writesBlocked}>
        {route.variants?.length ? "Add Direction" : "Add First Direction"}
      </Button>
      {!route.variants?.length && (
        <p className="mt-3 rounded-lg border border-dashed border-stroke-strong px-3 py-4 text-center text-xs text-text-secondary">
          Next, add the starting stop, last stop, and road path for this route’s
          first direction.
        </p>
      )}
      <Button className="mt-4" variant="danger-outline" icon={Trash2} onClick={onDeleteRoute} disabled={writesBlocked}>
        Delete Route
      </Button>
    </section>
  );
}

/** Displays one compact route or variant attribute. */
function InspectorField({ label, value }) {
  return (
    <div className="rounded-lg bg-surface px-3 py-2.5">
      <dt className="text-xs text-text-secondary">{label}</dt>
      <dd className="mt-1 font-medium text-text-primary">{value}</dd>
    </div>
  );
}
