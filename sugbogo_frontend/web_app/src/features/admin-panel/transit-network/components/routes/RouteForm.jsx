import { useEffect, useRef, useState } from "react";
import toast from "react-hot-toast";

import InfoTooltip from "@/features/admin-panel/components/InfoTooltip";
import Button from "@/shared/components/Button";
import TextInput from "@/shared/components/forms/TextInput";

import useTransitMutations from "../../hooks/useTransitMutations";
import { useTransitPublication } from "../../hooks/transitPublicationContext";
import { getApiFieldErrors } from "../../utils/transitFormatters";

/**
 * Creates or renames a Jeepney Route inside the shared workspace inspector.
 */
export default function RouteForm({
  route,
  onDirtyChange,
  onCancel,
  onSaved,
}) {
  const [code, setCode] = useState(route?.code ?? "");
  const [errors, setErrors] = useState({});
  const publication = useTransitPublication();
  const [review] = useState(() => publication?.review());
  const mounted = useRef(false);
  const { createRoute, updateRoute, isCreatingRoute, isUpdatingRoute } =
    useTransitMutations();
  const isEditing = Boolean(route);
  const isSubmitting = isCreatingRoute || isUpdatingRoute;
  const isDirty = code !== (route?.code ?? "");

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    onDirtyChange(isDirty);
  }, [isDirty, onDirtyChange]);

  async function handleSubmit(event) {
    event.preventDefault();
    if (isSubmitting || publication?.writesBlocked) return;
    const normalizedCode = code.trim().toUpperCase();

    if (!normalizedCode) {
      setErrors({ code: "Jeepney route code is required." });
      return;
    }

    try {
      const savedRoute = isEditing
        ? await updateRoute({ routeId: route.id, data: { code: normalizedCode }, review })
        : await createRoute({ code: normalizedCode }, review);

      if (!mounted.current) return;
      toast.success(
        isEditing
          ? "Jeepney route updated successfully."
          : "Jeepney route created successfully.",
      );
      onDirtyChange(false);
      onSaved(savedRoute);
    } catch (error) {
      if (!mounted.current) return;
      setErrors(getApiFieldErrors(error));
      toast.error(
        error.response?.data?.message ||
          `The jeepney route could not be ${isEditing ? "updated" : "created"}.`,
      );
    }
  }

  return (
    <form className="rounded-xl border border-stroke bg-background p-4" onSubmit={handleSubmit}>
      {/* Route editor heading */}
      <p className="text-xs font-semibold uppercase tracking-wide text-primary">
        {isEditing ? "Edit route" : "Create route"}
      </p>
      <div className="mt-1 flex items-center gap-1">
        <h2 className="font-semibold text-text-primary">
          {isEditing ? `Route ${route.code}` : "New Jeepney Route"}
        </h2>
        <InfoTooltip
          title="Route Codes"
          text="A route code names the jeepney service. You add the path for each travel direction separately."
        />
      </div>

      {/* Route code */}
      <div className="mt-5">
        <TextInput
          id="workspace-route-code"
          name="code"
          label="Route Code"
          placeholder="e.g. 14D"
          value={code}
          onChange={(event) => {
            setCode(event.target.value);
            setErrors({});
          }}
          error={errors.code}
          required
          disabled={isSubmitting}
        />
      </div>

      {/* Form actions */}
      <div className="mt-5 flex justify-end gap-2 border-t border-stroke pt-4">
        <Button variant="secondary" onClick={onCancel} disabled={isSubmitting && !publication?.canDismissPending}>
          {isSubmitting && publication?.canDismissPending ? "Close editor" : "Cancel"}
        </Button>
        <Button type="submit" loading={isSubmitting} disabled={!isDirty || publication?.writesBlocked}>
          {isEditing ? "Save Changes" : "Create Route"}
        </Button>
      </div>
    </form>
  );
}
