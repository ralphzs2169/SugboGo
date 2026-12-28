import { cloneElement, useId } from "react";
import { Tooltip as ReactTooltip } from "react-tooltip";

/**
 * Reusable tooltip wrapper.
 *
 * Supports attaching tooltip behavior directly to the child element. Content can
 * be a string or, for short lists, rendered elements.
 */
export default function Tooltip({
  content,
  children,
  place = "right",
  asChild = false,
  className,
  openOnClick = false,
  openEvents,
  closeEvents,
  globalCloseEvents,
  opacity,
}) {
  const id = `tooltip-${useId().replaceAll(":", "")}`;

  const isText = typeof content === "string";
  const props = {
    "data-tooltip-id": id,
    ...(isText && { "data-tooltip-content": content }),
  };

  return (
    <>
      {asChild ? (
        cloneElement(children, props)
      ) : (
        <span {...props} className="inline-flex">
          {children}
        </span>
      )}

      <ReactTooltip
        id={id}
        content={isText ? undefined : content}
        place={place}
        positionStrategy="fixed"
        openOnClick={openOnClick}
        openEvents={openEvents}
        closeEvents={closeEvents}
        globalCloseEvents={globalCloseEvents}
        opacity={opacity}
        className={`!rounded-md !bg-tooltip-background !text-tooltip-text !text-xs !font-medium ${className ?? "!px-1 !py-1"}`}
      />
    </>
  );
}
