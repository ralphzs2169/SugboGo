import { useState } from "react";

type OpenFields<Field extends string> = {
  source: unknown;
  open: Field[];
  /** Errors that no longer apply, ignored until they clear. */
  staleErrors: Field[];
};

/**
 * Decides which address fields are open inside the address summary.
 *
 * Only a missing or rejected detail opens, and it then stays open, so a field
 * never closes while it is being typed in. Everything else is edited in the
 * address sheet.
 */
export default function useOpenAddressFields<Field extends string>({
  source,
  missingFields,
  invalidFields,
}: {
  /** Changes when a different address is loaded, which starts over. */
  source: unknown;
  /** Fields the loaded address leaves incomplete. */
  missingFields: Field[];
  /** Fields that currently show an error. */
  invalidFields: Field[];
}) {
  const [state, setState] = useState<OpenFields<Field>>({
    source,
    open: missingFields,
    staleErrors: [],
  });

  let current = state;
  if (state.source !== source) {
    current = { source, open: missingFields, staleErrors: invalidFields };
  }
  if (current.staleErrors.some((field) => !invalidFields.includes(field))) {
    current = {
      ...current,
      staleErrors: current.staleErrors.filter((field) =>
        invalidFields.includes(field),
      ),
    };
  }
  const newlyInvalid = invalidFields.filter(
    (field) =>
      !current.open.includes(field) && !current.staleErrors.includes(field),
  );
  if (newlyInvalid.length > 0) {
    current = { ...current, open: [...current.open, ...newlyInvalid] };
  }
  if (current !== state) {
    setState(current);
  }

  return {
    openFields: current.open,
    /** Closes the fields after a complete address was saved in the sheet. */
    closeCompleted: (changedFields: Field[]) =>
      setState({
        ...current,
        // An unchanged value that was rejected still needs attention.
        open: current.open.filter(
          (field) =>
            invalidFields.includes(field) && !changedFields.includes(field),
        ),
        staleErrors: invalidFields.filter((field) =>
          changedFields.includes(field),
        ),
      }),
  };
}
