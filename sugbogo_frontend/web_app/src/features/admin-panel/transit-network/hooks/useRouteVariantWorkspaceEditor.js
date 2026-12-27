import { useRef, useState } from "react";
import toast from "react-hot-toast";

import { useTransitPublication } from "./transitPublicationContext";
import useTransitMutations from "./useTransitMutations";
import { getApiFieldErrors } from "../utils/transitFormatters";
import {
  buildVariantPayload,
  createVariantSnapshot,
  getInitialVariantEditorState,
  moveListItem,
  validateVariantEditor,
} from "../utils/variantEditorUtils";

const EMPTY_EDITOR_STATE = {
  routeId: "",
  originId: "",
  destinationId: "",
  intermediatePointIds: [],
  geometry: [],
};

function hasTransitPoint(state, pointId) {
  return (
    pointId === state.originId ||
    pointId === state.destinationId ||
    state.intermediatePointIds.includes(pointId)
  );
}

/**
 * Owns coordinated route geometry and ordered Transit Point edits for the
 * shared map while preserving the existing payload and validation rules.
 */
export default function useRouteVariantWorkspaceEditor() {
  const publication = useTransitPublication();
  const reviewRef = useRef(null);
  const [editorState, setEditorState] = useState(EMPTY_EDITOR_STATE);
  const [savedSnapshot, setSavedSnapshot] = useState(
    createVariantSnapshot(EMPTY_EDITOR_STATE),
  );
  const [geometryHistory, setGeometryHistory] = useState([]);
  const [errors, setErrors] = useState({});
  const [isSelectingTransitPoint, setIsSelectingTransitPoint] =
    useState(false);
  const {
    createVariant,
    updateVariant,
    isCreatingVariant,
    isUpdatingVariant,
  } = useTransitMutations();
  const isSaving = isCreatingVariant || isUpdatingVariant;
  const isDirty = createVariantSnapshot(editorState) !== savedSnapshot;

  function begin(route, variant = null) {
    const initialState = getInitialVariantEditorState(route.id, variant);

    reviewRef.current = publication?.review();
    setEditorState(initialState);
    setSavedSnapshot(createVariantSnapshot(initialState));
    setGeometryHistory([]);
    setErrors({});
    setIsSelectingTransitPoint(false);
  }

  function reset() {
    reviewRef.current = null;
    setGeometryHistory([]);
    setErrors({});
    setIsSelectingTransitPoint(false);
  }

  function updateEditorState(updater, clearedErrorFields = []) {
    if (isSaving) return;
    setEditorState(updater);

    if (clearedErrorFields.length) {
      setErrors((previous) => {
        const next = { ...previous };

        clearedErrorFields.forEach((field) => {
          delete next[field];
        });

        return next;
      });
    }
  }

  function commitGeometry(nextGeometry) {
    if (isSaving) return;
    setGeometryHistory((previous) => [
      ...previous,
      { geometry: editorState.geometry },
    ]);
    updateEditorState(
      (previous) => ({ ...previous, geometry: nextGeometry }),
      ["geometry"],
    );
  }

  function addGeometryVertex(coordinate) {
    commitGeometry([...editorState.geometry, coordinate]);
  }

  function updateGeometryVertex(index, coordinate) {
    commitGeometry(
      editorState.geometry.map((item, itemIndex) =>
        itemIndex === index ? coordinate : item,
      ),
    );
  }

  function removeGeometryVertex(index) {
    commitGeometry(
      editorState.geometry.filter((_, itemIndex) => itemIndex !== index),
    );
  }

  function undoGeometry() {
    if (isSaving) return;
    const previousEdit = geometryHistory.at(-1);

    if (!previousEdit) {
      return;
    }

    setEditorState((previous) => ({
      ...previous,
      ...previousEdit,
    }));
    setGeometryHistory((previous) => previous.slice(0, -1));
    setErrors((previous) => ({ ...previous, geometry: undefined }));
  }

  function reverseDirection() {
    if (isSaving) return;
    const { geometry, originId, destinationId, intermediatePointIds } = editorState;
    setGeometryHistory((previous) => [...previous, { geometry, originId, destinationId, intermediatePointIds }]);
    updateEditorState((previous) => ({
      ...previous,
      geometry: geometry.toReversed(),
      originId: destinationId,
      destinationId: originId,
      intermediatePointIds: intermediatePointIds.toReversed(),
    }), ["geometry", "origin_transit_point_id", "destination_transit_point_id", "transit_point_ids"]);
  }

  function changeRoute(routeId) {
    updateEditorState((previous) => ({ ...previous, routeId }), ["route_id"]);
  }

  function clearGeometry() {
    commitGeometry([]);
  }

  function changeOrigin(originId) {
    if (originId && originId === editorState.destinationId) {
      setErrors((previous) => ({
        ...previous,
        origin_transit_point_id:
          "The origin must differ from the destination.",
      }));
      return;
    }

    updateEditorState(
      (previous) => ({
        ...previous,
        originId,
        intermediatePointIds: previous.intermediatePointIds.filter(
          (pointId) => pointId !== originId,
        ),
      }),
      ["origin_transit_point_id", "transit_point_ids"],
    );
  }

  function changeDestination(destinationId) {
    if (destinationId && destinationId === editorState.originId) {
      setErrors((previous) => ({
        ...previous,
        destination_transit_point_id:
          "The destination must differ from the origin.",
      }));
      return;
    }

    updateEditorState(
      (previous) => ({
        ...previous,
        destinationId,
        intermediatePointIds: previous.intermediatePointIds.filter(
          (pointId) => pointId !== destinationId,
        ),
      }),
      ["destination_transit_point_id", "transit_point_ids"],
    );
  }

  function addIntermediate(pointId) {
    updateEditorState(
      (previous) => {
        if (hasTransitPoint(previous, pointId)) {
          return previous;
        }

        return {
          ...previous,
          intermediatePointIds: [...previous.intermediatePointIds, pointId],
        };
      },
      ["transit_point_ids"],
    );
  }

  function selectTransitPoint(pointId, { keepOpen = false } = {}) {
    if (!isSelectingTransitPoint) {
      return;
    }
    if (hasTransitPoint(editorState, pointId)) {
      toast("This Transit Point is already in the route.");
      return;
    }

    addIntermediate(pointId);
    if (!keepOpen) {
      cancelTransitPointSelection();
    }
    toast.success("Transit Point added to the traversal order.");
  }

  function beginTransitPointSelection() {
    if (!editorState.originId || !editorState.destinationId) {
      return;
    }

    setIsSelectingTransitPoint(true);
  }

  function cancelTransitPointSelection() {
    setIsSelectingTransitPoint(false);
  }

  function attachCreatedTransitPoint(pointId, role) {
    const normalizedPointId = String(pointId);

    if (role === "origin") {
      changeOrigin(normalizedPointId);
    } else if (role === "destination") {
      changeDestination(normalizedPointId);
    } else {
      addIntermediate(normalizedPointId);
    }

    setIsSelectingTransitPoint(false);
  }

  function moveIntermediate(index, direction) {
    updateEditorState(
      (previous) => ({
        ...previous,
        intermediatePointIds: moveListItem(
          previous.intermediatePointIds,
          index,
          direction,
        ),
      }),
      ["transit_point_ids"],
    );
  }

  function removeIntermediate(index) {
    updateEditorState(
      (previous) => ({
        ...previous,
        intermediatePointIds: previous.intermediatePointIds.filter(
          (_, itemIndex) => itemIndex !== index,
        ),
      }),
      ["transit_point_ids"],
    );
  }

  async function save(variant) {
    if (isSaving || publication?.writesBlocked) {
      return null;
    }

    const validationErrors = validateVariantEditor(editorState);

    if (Object.keys(validationErrors).length) {
      setErrors(validationErrors);
      toast.error("Complete the required route information before saving.");
      return null;
    }

    const review = reviewRef.current;
    try {
      const payload = buildVariantPayload(editorState);
      const savedVariant = variant
        ? await updateVariant({ variantId: variant.id, data: payload, review })
        : await createVariant(payload, review);
      if (review !== reviewRef.current) return null;
      const savedState = getInitialVariantEditorState(
        savedVariant.route_id,
        savedVariant,
      );

      setEditorState(savedState);
      setSavedSnapshot(createVariantSnapshot(savedState));
      setGeometryHistory([]);
      setIsSelectingTransitPoint(false);
      toast.success(
        variant
          ? "Route variant updated successfully."
          : "Route variant created successfully.",
      );
      return savedVariant;
    } catch (error) {
      if (review !== reviewRef.current) return null;
      setErrors(getApiFieldErrors(error));
      toast.error(
        error.response?.data?.message ||
          `The route variant could not be ${variant ? "updated" : "created"}.`,
      );
      return null;
    }
  }

  function advanceAfterStopPublication(job) {
    if (job && reviewRef.current?.revision === job.base_revision_id) {
      reviewRef.current.revision = job.target_revision_id;
    }
  }

  return {
    editorState,
    errors,
    isDirty,
    isSaving,
    canLeavePending: publication?.canDismissPending,
    writesBlocked: publication?.writesBlocked,
    isSelectingTransitPoint,
    canUndo: geometryHistory.length > 0,
    begin,
    reset,
    advanceAfterStopPublication,
    addGeometryVertex,
    updateGeometryVertex,
    removeGeometryVertex,
    undoGeometry,
    reverseDirection,
    changeRoute,
    clearGeometry,
    changeOrigin,
    changeDestination,
    addIntermediate,
    selectTransitPoint,
    beginTransitPointSelection,
    cancelTransitPointSelection,
    attachCreatedTransitPoint,
    moveIntermediate,
    removeIntermediate,
    save,
  };
}
