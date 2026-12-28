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
import Button from "@/shared/components/Button";
import InfoBanner from "@/shared/components/InfoBanner";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { router } from "expo-router";
import ExperimentalItineraryMap, {
  type JourneyMapStep,
} from "./ExperimentalItineraryMap";
import { JourneyTimeline } from "./JourneyTimeline";
import { ItineraryCoverageNotice } from "./ItineraryPresentation";
import JourneySheetSummary from "./JourneySheetSummary";
import JeepneyRouteContextCard from "./jeepney-guidance/jeep-guide-map/JeepneyRouteContextCard";
import { openGoogleMapsWalkingDirections } from "../../services/googleMapsHandoff.service";
import type {
  ItineraryDetail,
  ItinerarySearchResult,
} from "../../types/experimentalItinerary.types";

const SHEET_HANDLE_HEIGHT = 24;
const STEPS_TOP_PADDING = 16;
/** Used until the summary and first step are measured. */
const INITIAL_SUMMARY_HEIGHT = 96;
const INITIAL_FIRST_STEP_HEIGHT = 48;

/** Pair a persistent, initially collapsed sheet with the selected geographic journey. */
export default function JourneyMapExperience({
  detail,
  search,
  destinationName,
  destinationPhotoUrl,
}: {
  detail: ItineraryDetail;
  search: ItinerarySearchResult;
  destinationName: string;
  destinationPhotoUrl?: string | null;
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
    return [Math.min(collapsedHeight, available * 0.5), available * 0.65];
  }, [height, headerBottom, collapsedHeight]);
  const [index, setIndex] = useState(0);
  const [step, setStep] = useState<JourneyMapStep | null>(null);
  const [overview, setOverview] = useState(0);
  const [opening, setOpening] = useState(false);
  const [handoffError, setHandoffError] = useState(false);
  const changeSheet = useCallback((next: number) => {
    setIndex(next);
    if (next === 0) {
      steps.current?.scrollTo({ y: 0, animated: false });
      setStep(null);
      setOverview((v) => v + 1);
    }
  }, []);
  const select = useCallback((value: JourneyMapStep) => {
    setStep(value);
    sheet.current?.snapToIndex(1);
    setIndex(1);
    setHandoffError(false);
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
  const walk =
    step?.kind === "access"
      ? detail.access_walk
      : step?.kind === "egress"
        ? detail.egress_walk
        : step?.kind === "transfer"
          ? detail.transfers[step.index]?.walk
          : null;
  return (
    <View className="flex-1 bg-white">
      <ExperimentalItineraryMap
        itinerary={detail}
        destinationName={destinationName}
        destinationPhotoUrl={destinationPhotoUrl}
        sheetHeight={snaps[index]}
        headerBottom={headerBottom}
        selectedStep={step}
        onSelectStep={select}
        overviewVersion={overview}
        showLabels={index === 0}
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
          name="navigation-variant-outline"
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
          expanded={index > 0}
          onLayout={(event) => setSummaryHeight(event.nativeEvent.layout.height)}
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
            renderAccessDetails={() =>
              walk && (
                <View className="mt-2 gap-2">
                  {walk.status === "prohibited_access" ? (
                    <AppText className="text-xs text-text-error">
                      Passenger access is prohibited here.
                    </AppText>
                  ) : (
                    walk.from &&
                    walk.to &&
                    walk.straight_line_distance_meters >= 1 && (
                      <Button
                        title="Walking directions in Google Maps"
                        variant="outline"
                        loading={opening}
                        disabled={opening}
                        onPress={async () => {
                          if (!walk.from || !walk.to) return;
                          setOpening(true);
                          try {
                            setHandoffError(
                              (await openGoogleMapsWalkingDirections(
                                walk.from,
                                walk.to,
                              )) !== "opened",
                            );
                          } finally {
                            setOpening(false);
                          }
                        }}
                      />
                    )
                  )}
                  {handoffError && (
                    <AppText
                      accessibilityLiveRegion="polite"
                      className="text-xs"
                    >
                      Could not open Google Maps. Try again.
                    </AppText>
                  )}
                </View>
              )
            }
          />
          <View className="mt-4">
            <InfoBanner title="Before you ride">
              <AppText className="text-sm leading-5 text-text-secondary">
                Spots, walking distances and times are approximate. Make sure a
                spot is safe before you wait or cross.
              </AppText>
              <ItineraryCoverageNotice result={search} compact />
            </InfoBanner>
          </View>
        </BottomSheetScrollView>
      </BottomSheet>
    </View>
  );
}
