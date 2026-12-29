import InfoTooltip from "../../../components/InfoTooltip";

/** Matches the Dashboard's section titles, with the explanation in an info icon. */
export default function UserDetailHeading({ icon: Icon, title, information }) {
  return (
    <header className="mb-3 flex items-center gap-1">
      <h2 className="flex items-center gap-2 text-base font-semibold text-text-primary">
        <Icon aria-hidden="true" className="h-4 w-4 shrink-0" />
        {title}
      </h2>
      {information && <InfoTooltip title={title} text={information} />}
    </header>
  );
}
