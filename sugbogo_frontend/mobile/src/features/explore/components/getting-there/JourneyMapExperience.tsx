import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  BackHandler,
  Pressable,
  View,
  useWindowDimensions,
} from "react-native";
import { useIsFocused } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import BottomSheet, {
  BottomSheetScrollView,
  type BottomSheetScrollViewMethods,
} from "@gorhom/bottom-sheet";
import AppText from "@/shared/components/AppText";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { router } from "expo-router";
import ExperimentalItineraryMap, {
  type JourneyMapStep,
} from "./ExperimentalItineraryMap";
import SaveOfflineJourneyButton from "@/features/offline-routes/components/SaveOfflineJourneyButton";
import { JourneyTimeline } from "./JourneyTimeline";
import JourneySheetSummary from "./JourneySheetSummary";
import JeepneyRouteContextCard from "./jeepney-guidance/jeep-guide-map/JeepneyRouteContextCard";
import useWalkingPaths from "../../hooks/useWalkingPaths";
import { totalsWithPaths } from "../../utils/walkingPath.utils";
import { openGoogleMapsWalkingDirections } from "../../services/googleMapsHandoff.service";
import type {
  ItineraryDetail,
  ItineraryWalk,
} from "../../types/experimentalItinerary.types";

const SHEET_HANDLE_HEIGHT = 24;
const STEPS_TOP_PADDING = 16;
/** Used until the summary and first step are measured. */
const INITIAL_SUMMARY_HEIGHT = 116;
const INITIAL_FIRST_STEP_HEIGHT = 68;

function stepKey({ kind, index }: JourneyMapStep) {
  return `${kind}:${index}`;
}

/** Explain what the map shows for the selected walk. */
function WalkingPathNote({
  walk,
  path,
  isLoading,
  isUnavailable,
}: ReturnType<typeof useWalkingPaths>[number]) {
  if (walk.status === "prohibited_access")
    return (
      <AppText className="mt-1 text-xs text-text-error">
        Passenger access is prohibited here.
      </AppText>
    );
  const notes = isLoading
    ? ["Finding the walking path…"]
    : isUnavailable
      ? ["Exact path unavailable. Line shows direction only."]
      : (path?.warnings ?? []);
  // The notes sit over the tap area of the Google Maps link above them.
  return (
    <View pointerEvents="none">
      {notes.map((note) => (
        <AppText
          key={note}
          accessibilityLiveRegion="polite"
          className="mt-1 text-xs leading-5 text-text-secondary"
        >
          {note}
        </AppText>
      ))}
    </View>
  );
}

/** Pair a persistent, initially collapsed sheet with the selected geographic journey. */
export default function JourneyMapExperience({
  detail,
  destinationName,
  destinationPhotoUrl,
  startsAtCurrentLocation,
  originLabel = "Current location",
  accessDirections,
}: {
  detail: ItineraryDetail;
  destinationName: string;
  destinationPhotoUrl?: string | null;
  startsAtCurrentLocation?: boolean;
  /** Names the starting point in a saved copy of the trip. */
  originLabel?: string;
  /** The merchant's own directions to the entrance, for a saved copy of the trip. */
  accessDirections?: string | null;
}) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const focused = useIsFocused();
  const sheet = useRef<BottomSheet>(null);
  const steps = useRef<BottomSheetScrollViewMethods>(null);
  const [headerHeight, setHeaderHeight] = useState(112);
  const headerBottom = insets.top + 12 + headerHeight;
  const [summaryHeight, setSummaryHeight] = useState(INITIAL_SUMMARY_HEIGHT);
  const [firstStepHeight, setFirstStepHeight] = useState(
    INITIAL_FIRST_STEP_HEIGHT,
  );
  // The collapsed sheet ends after the first step, whatever its length or text size.
  const collapsedHeight =
    SHEET_HANDLE_HEIGHT +
    summaryHeight +
    STEPS_TOP_PADDING +
    firstStepHeight +
    Math.max(insets.bottom, 12);
  const snaps = useMemo(() => {
    const available = height - headerBottom;
    // The open sheet leaves half the screen for the step shown on the map.
    return [
      Math.min(collapsedHeight, available * 0.5),
      Math.min(height * 0.5, available * 0.65),
    ];
  }, [height, headerBottom, collapsedHeight]);
  const [index, setIndex] = useState(0);
  const [step, setStep] = useState<JourneyMapStep | null>(null);
  const [overview, setOverview] = useState(0);
  const isOpening = useRef(false);
  const [failedDirections, setFailedDirections] =
    useState<ItineraryWalk | null>(null);
  const stepPositions = useRef<Record<string, number>>({});
  /** A stop or ride chosen on the map, waiting for the sheet to open before scrolling. */
  const pendingStep = useRef<JourneyMapStep | null>(null);
  const selectedWalk =
    step?.kind === "access"
      ? 0
      : step?.kind === "transfer"
        ? step.index + 1
        : step?.kind === "egress" || step?.kind === "arrival"
          ? detail.transfers.length + 1
          : null;
  const walks = useWalkingPaths(detail, selectedWalk);
  const walkingPaths = walks.map(({ path }) => path);
  const scrollToPending = useCallback(() => {
    const target = pendingStep.current;
    pendingStep.current = null;
    if (!target) return;
    const y =
      target.kind === "access" ? 0 : stepPositions.current[stepKey(target)];
    if (y !== undefined) steps.current?.scrollTo({ y, animated: true });
  }, []);
  const changeSheet = useCallback(
    (next: number) => {
      setIndex(next);
      if (next === 0) {
        pendingStep.current = null;
        steps.current?.scrollTo({ y: 0, animated: false });
        setStep(null);
        setOverview((v) => v + 1);
      } else scrollToPending();
    },
    [scrollToPending],
  );
  const select = useCallback((value: JourneyMapStep) => {
    setStep(value);
    sheet.current?.snapToIndex(1);
    setIndex(1);
    setFailedDirections(null);
  }, []);
  const selectOnMap = useCallback(
    (value: JourneyMapStep) => {
      pendingStep.current = value;
      // The sheet can only scroll once it is open.
      if (index > 0) scrollToPending();
      select(value);
    },
    [index, scrollToPending, select],
  );
  const openDirections = useCallback(async (walk: ItineraryWalk) => {
    if (!walk.from || !walk.to || isOpening.current) return;
    isOpening.current = true;
    try {
      const result = await openGoogleMapsWalkingDirections(walk.from, walk.to);
      setFailedDirections(result === "opened" ? null : walk);
    } finally {
      isOpening.current = false;
    }
  }, []);
  useEffect(() => {
    if (!focused) return;
    const subscription = BackHandler.addEventListener(
      "hardwareBackPress",
      () => {
        if (step) {
          setStep(null);
          return true;
        }
        if (index > 0) {
          sheet.current?.snapToIndex(0);
          changeSheet(0);
          return true;
        }
        return false;
      },
    );
    return () => subscription.remove();
  }, [focused, step, index, changeSheet]);
  const current = selectedWalk === null ? null : walks[selectedWalk];
  return (
    <View className="flex-1 bg-white">
      <ExperimentalItineraryMap
        itinerary={detail}
        destinationName={destinationName}
        destinationPhotoUrl={destinationPhotoUrl}
        sheetHeight={snaps[index]}
        headerBottom={headerBottom}
        selectedStep={step}
        onSelectStep={selectOnMap}
        walkingPaths={walkingPaths}
        loadingWalks={walks.map(({ isLoading }) => isLoading)}
        overviewVersion={overview}
        showLabels={index === 0}
        startsAtCurrentLocation={startsAtCurrentLocation}
      />
      {/* Reuse the working guide's destination context, with one back action. */}
      <View
        pointerEvents="box-none"
        className="absolute left-0 right-0 px-screen-x"
        style={{ top: insets.top + 12 }}
        onLayout={(event) => setHeaderHeight(event.nativeEvent.layout.height)}
      >
        <JeepneyRouteContextCard
          businessName={destinationName}
          businessCoverPhotoUrl={destinationPhotoUrl}
          backLabel="Back to journeys"
          onBack={() => router.back()}
        />
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Show whole journey"
        onPress={() => {
          setStep(null);
          setOverview((v) => v + 1);
        }}
        className="absolute right-4 h-11 w-11 cursor-pointer items-center justify-center rounded-full border border-border-primary bg-white"
        style={{ top: headerBottom + 12 }}
      >
        <MaterialCommunityIcons
          name="map-marker-path"
          size={22}
          color="#6B7280"
        />
      </Pressable>
      <BottomSheet
        ref={sheet}
        index={0}
        snapPoints={snaps}
        enableDynamicSizing={false}
        enablePanDownToClose={false}
        topInset={headerBottom + 8}
        onChange={changeSheet}
        handleIndicatorStyle={{ width: 40, backgroundColor: "#D1D5DB" }}
        backgroundStyle={{ backgroundColor: "white", borderRadius: 24 }}
      >
        <JourneySheetSummary
          detail={detail}
          totals={totalsWithPaths(detail, walkingPaths)}
          expanded={index > 0}
          action={
            <SaveOfflineJourneyButton
              businessId={detail.business_id}
              businessName={destinationName}
              accessDirections={accessDirections}
              trip={detail}
              origin={{ ...detail.origin, label: originLabel }}
              compact={index > 0}
            />
          }
          onLayout={(event) => {
            // The open summary is shorter, so it must not resize the collapsed sheet.
            if (index === 0) setSummaryHeight(event.nativeEvent.layout.height);
          }}
          onToggle={() => {
            const next = index === 0 ? 1 : 0;
            sheet.current?.snapToIndex(next);
            changeSheet(next);
          }}
        />
        <BottomSheetScrollView
          ref={steps}
          contentContainerStyle={{
            paddingHorizontal: 20,
            paddingTop: STEPS_TOP_PADDING,
            paddingBottom: Math.max(insets.bottom, 24),
          }}
          testID="journey-sheet"
        >
          <JourneyTimeline
            detail={detail}
            destinationName={destinationName}
            onFirstStepLayout={(event) =>
              setFirstStepHeight(event.nativeEvent.layout.height)
            }
            onSelectRide={(i) => select({ kind: "ride", index: i })}
            onSelectAccess={select}
            selectedStep={step}
            onOpenDirections={openDirections}
            failedDirections={failedDirections}
            onStepPosition={(target, y) => {
              stepPositions.current[stepKey(target)] = y;
            }}
            walkingPaths={walkingPaths}
            renderAccessDetails={() =>
              current && <WalkingPathNote {...current} />
            }
          />
        </BottomSheetScrollView>
      </BottomSheet>
    </View>
  );
}
