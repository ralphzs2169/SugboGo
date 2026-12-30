import InfoTooltip from "./InfoTooltip";

/** Section title with its icon, and an info icon that holds the explanation. */
export default function SectionHeading({ id, icon: Icon, title, information }) {
  return (
    <div className="mb-3 flex items-center gap-1">
      <h2
        id={id}
        className="flex items-center gap-2 text-base font-semibold text-text-primary"
      >
        {Icon && <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />}
        {title}
      </h2>
      {information && <InfoTooltip title={title} text={information} />}
    </div>
  );
}
