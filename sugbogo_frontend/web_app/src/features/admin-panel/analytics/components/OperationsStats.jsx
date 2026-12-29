import InfoTooltip from "../../components/InfoTooltip";
import MetricCard from "../../components/MetricCard";

/** Gives operational values prominence in a compact two-column grid. */
export default function OperationsStats({ items }) {
  return (
    <div className="grid min-w-0 grid-cols-2 gap-3">
      {items.map((item) => (
        <MetricCard
          key={item.label}
          title={item.label}
          value={item.value === "Unavailable" ? (
            <span className="text-lg">Unavailable</span>
          ) : item.value}
          footerValue={item.footerValue}
          measurementLabel={item.context}
          compact
          dense
          wrapTitle
          headerAction={item.help && (
            <InfoTooltip title={item.label} text={item.help} />
          )}
        />
      ))}
    </div>
  );
}
