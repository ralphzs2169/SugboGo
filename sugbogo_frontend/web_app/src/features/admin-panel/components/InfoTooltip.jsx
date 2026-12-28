import { Info } from "lucide-react";

import Tooltip from "@/shared/components/actions/Tooltip";

const SIZES = {
  sm: { button: "h-5 w-5", icon: "h-3.5 w-3.5" },
  md: { button: "h-8 w-8", icon: "h-4 w-4" },
};

/**
 * Info icon that explains the title beside it. It opens on hover, click, tap, or
 * keyboard focus, and closes with Escape.
 *
 * `items` adds a short list of { label, text } below the explanation.
 */
export default function InfoTooltip({ title, text, items, size = "md" }) {
  return (
    <Tooltip
      asChild
      place="bottom-start"
      opacity={1}
      openEvents={{ mouseenter: true, focus: true, click: true }}
      globalCloseEvents={{ escape: true, clickOutsideAnchor: true }}
      className="!z-50 max-w-[min(20rem,calc(100vw-2rem))] whitespace-normal !p-1 text-left leading-relaxed"
      content={
        items ? (
          <>
            <p>{text}</p>
            <ul className="mt-2 space-y-1">
              {items.map((item) => (
                <li key={item.label}>
                  <strong className="font-semibold">{item.label}:</strong>{" "}
                  {item.text}
                </li>
              ))}
            </ul>
          </>
        ) : (
          text
        )
      }
    >
      <button
        type="button"
        aria-label={`About ${title}`}
        className={`inline-flex ${SIZES[size].button} shrink-0 cursor-pointer items-center justify-center rounded text-text-secondary hover:bg-surface-hover hover:text-text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-info`}
      >
        <Info aria-hidden="true" className={SIZES[size].icon} />
      </button>
    </Tooltip>
  );
}
