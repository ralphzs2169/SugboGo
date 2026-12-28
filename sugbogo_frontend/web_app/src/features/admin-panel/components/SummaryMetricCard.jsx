import MetricCard from "./MetricCard";

/**
 * Shows one count with a short caption below it. Pages that use this card share
 * the same number size and position, so callers pass plain values and never
 * restyle the number.
 */
export default function SummaryMetricCard({
  title,
  icon,
  value,
  unit,
  tone,
  caption,
}) {
  return (
    <MetricCard
      short
      title={title}
      icon={icon}
      value={
        value == null ? undefined : (
          <>
            {tone ? <span className={tone}>{value}</span> : value}
            {unit && (
              <span className="text-sm font-medium tracking-normal"> {unit}</span>
            )}
          </>
        )
      }
      footerValue={caption}
    />
  );
}
