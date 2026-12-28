import type { ReactNode } from "react";
import {
  Linking,
  Pressable,
  View,
  type LayoutChangeEvent,
} from "react-native";
import AppText from "@/shared/components/AppText";
import DottedTimelineConnector from "@/shared/components/DottedTimelineConnector";
import { RouteBadge, RIDE_COLORS } from "./ItineraryPresentation";
import {
  formatJourneyDistance,
  formatRouteChoices,
} from "../../utils/directJourney.utils";
import type {
  ItineraryAccess,
  ItineraryDetail,
  ItineraryRide,
} from "../../types/experimentalItinerary.types";
import {
  spotContext,
  spotDestination,
  spotPhrase,
} from "../../utils/itinerarySpot.utils";
import ArrivalLandmarkGuidance from "./ArrivalLandmarkGuidance";
import type { JourneyMapStep } from "./ExperimentalItineraryMap";

/** Beyond this, tell the passenger to walk even when both spots share a corner. */
const SAME_CORNER_GAP_METERS = 30;
/** Shorter gaps are within the accuracy of a suggested spot. */
const SAME_SPOT_GAP_METERS = 5;

const OPENSTREETMAP_COPYRIGHT = "https://www.openstreetmap.org/copyright";

/** Group presentation only when the supplied points and landmark context agree. */
export function sharesTransferArea(
  alighting: ItineraryAccess,
  boarding: ItineraryAccess,
  gapMeters: number,
) {
  const from = alighting.access_coordinate ?? alighting.route_position;
  const to = boarding.access_coordinate ?? boarding.route_position;
  return (
    gapMeters < 1 &&
    alighting.coordinate_status !== "invalid" &&
    boarding.coordinate_status !== "invalid" &&
    from.latitude === to.latitude &&
    from.longitude === to.longitude &&
    (!alighting.landmark ||
      !boarding.landmark ||
      alighting.landmark.place_id === boarding.landmark.place_id)
  );
}

/** Decide whether a transfer reads as one place or as a walk between two places. */
function isSameTransferSpot(
  alighting: ItineraryAccess,
  boarding: ItineraryAccess,
  gapMeters: number,
) {
  if (sharesTransferArea(alighting, boarding, gapMeters)) return true;
  if (
    alighting.coordinate_status === "invalid" ||
    boarding.coordinate_status === "invalid"
  )
    return false;
  const corner = alighting.spot_name?.corner;
  return (
    gapMeters < SAME_SPOT_GAP_METERS ||
    (Boolean(corner) &&
      corner === boarding.spot_name?.corner &&
      gapMeters < SAME_CORNER_GAP_METERS)
  );
}

/** Separate the parts that apply to a step. */
function joinFacts(...facts: string[]) {
  return facts.filter(Boolean).join(" · ");
}

/** List every route a passenger can take for a ride, starting with the suggested one. */
function rideCodes(ride: ItineraryRide) {
  return [ride.route_code, ...(ride.alternative_route_codes ?? [])];
}

/** Keep required source credits with their location instead of repeating a landmark list. */
function LandmarkCredit({ accesses }: { accesses: ItineraryAccess[] }) {
  const landmarks = accesses.flatMap((access) =>
    access.landmark ? [access.landmark] : [],
  );
  if (!landmarks.length) return null;
  return (
    <View className="mt-1">
      <AppText className="text-[10px] text-text-secondary">Google Maps</AppText>
      {landmarks
        .flatMap((landmark) => landmark.attributions)
        .filter(
          (credit, index, all) =>
            all.findIndex(
              (other) => other.name === credit.name && other.url === credit.url,
            ) === index,
        )
        .map((credit, index) => (
          <AppText
            key={index}
            className="text-[10px] text-text-secondary"
            accessibilityRole={
              /^https?:\/\//i.test(credit.url) ? "link" : undefined
            }
            onPress={() => {
              if (/^https?:\/\//i.test(credit.url))
                void Linking.openURL(credit.url).catch(() => {});
            }}
          >
            {credit.name}
          </AppText>
        ))}
    </View>
  );
}

/** Credit the map data behind street corner and landmark names. */
function SpotNameCredit({ accesses }: { accesses: ItineraryAccess[] }) {
  if (!accesses.some((access) => access.spot_name)) return null;
  return (
    <AppText
      className="mt-1 text-[10px] text-text-secondary"
      accessibilityRole="link"
      onPress={() => {
        void Linking.openURL(OPENSTREETMAP_COPYRIGHT).catch(() => {});
      }}
    >
      Place names © OpenStreetMap contributors
    </AppText>
  );
}

function TimelineRow({
  color,
  solid,
  connector = true,
  testID,
  children,
}: {
  color: string;
  solid?: boolean;
  connector?: boolean;
  testID?: string;
  children: ReactNode;
}) {
  return (
    <View className="flex-row">
      <View className="w-5 items-center">
        <View
          style={{
            borderColor: color,
            backgroundColor: solid ? color : "white",
          }}
          className="h-3 w-3 rounded-full border-2"
        />
        {connector &&
          (solid ? (
            <View
              testID={testID}
              style={{ backgroundColor: color }}
              className="w-0.5 flex-1"
            />
          ) : (
            <View testID={testID} className="flex-1">
              <DottedTimelineConnector className="w-0.5 flex-1" />
            </View>
          ))}
      </View>
      <View className="min-w-0 flex-1 pb-4 pl-2">{children}</View>
    </View>
  );
}

/** Ordered walk, ride and transfer steps for every supported journey depth. */
export function JourneyTimeline({
  detail,
  destinationName,
  onFirstStepLayout,
  onSelectRide,
  onSelectAccess,
  selectedStep,
  renderAccessDetails,
}: {
  detail: ItineraryDetail;
  destinationName: string;
  onFirstStepLayout?: (event: LayoutChangeEvent) => void;
  onSelectRide?: (index: number) => void;
  onSelectAccess?: (step: JourneyMapStep) => void;
  selectedStep?: JourneyMapStep | null;
  renderAccessDetails?: () => ReactNode;
}) {
  const first = detail.ride_legs[0];
  const accesses = detail.ride_legs.flatMap((ride) => [
    ride.boarding,
    ride.alighting,
  ]);
  return (
    <View>
      <TimelineRow color="#9CA3AF">
        <Pressable
          accessibilityRole="button"
          onLayout={onFirstStepLayout}
          onPress={() => onSelectAccess?.({ kind: "access", index: 0 })}
        >
          <AppText weight="bold" className="text-sm">
            Walk to {spotDestination(first.boarding, "the boarding spot")}
          </AppText>
          <AppText className="mt-1 text-xs leading-5 text-text-secondary">
            {joinFacts(
              `~${formatJourneyDistance(detail.access_walk.straight_line_distance_meters)}`,
              spotContext(first.boarding),
            )}
          </AppText>
        </Pressable>
        {selectedStep?.kind === "access" && renderAccessDetails?.()}
      </TimelineRow>
      {detail.ride_legs.map((ride, index) => {
        const next = detail.ride_legs[index + 1];
        const gap =
          detail.transfers[index]?.walk.straight_line_distance_meters ?? 0;
        const sameSpot = Boolean(
          next && isSameTransferSpot(ride.alighting, next.boarding, gap),
        );
        const transferArea =
          !sameSpot || ride.alighting.landmark || ride.alighting.spot_name
            ? ride.alighting
            : next.boarding;
        const codes = rideCodes(ride);
        const nextCodes = next ? formatRouteChoices(rideCodes(next)) : "";
        let afterRide = `Walk ~${formatJourneyDistance(detail.egress_walk.straight_line_distance_meters)}`;
        if (next)
          afterRide = sameSpot
            ? `Get off and catch ${nextCodes} nearby`
            : `Walk ~${formatJourneyDistance(gap)} to ${spotDestination(next.boarding, "the next boarding spot")} for ${nextCodes}`;
        return (
          <View key={ride.variant_id}>
            <TimelineRow
              color={RIDE_COLORS[index]}
              solid
              testID={`solid-ride-${index}`}
            >
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Ride ${formatRouteChoices(codes)}. Show this ride on the map`}
                onPress={() => onSelectRide?.(index)}
              >
                <View className="flex-row flex-wrap items-center gap-2">
                  <AppText weight="bold" className="text-sm">
                    Ride
                  </AppText>
                  {codes.map((code, choice) => (
                    <View key={code} className="flex-row items-center gap-2">
                      {choice > 0 && (
                        <AppText className="text-xs text-text-secondary">
                          or
                        </AppText>
                      )}
                      <RouteBadge code={code} index={index} compact />
                    </View>
                  ))}
                </View>
                {ride.route_alignment_status === "reviewed" &&
                  ride.direction.toward.trim() &&
                  !/source path endpoint|endpoint-/i.test(
                    ride.direction.toward,
                  ) && (
                    <AppText className="mt-1 text-xs text-text-secondary">
                      Toward {ride.direction.toward}
                    </AppText>
                  )}
                <AppText className="mt-1 text-xs leading-5 text-text-secondary">
                  {formatJourneyDistance(ride.ride_distance_meters)}
                  {codes.length > 1 && " · Take whichever comes first"}
                </AppText>
              </Pressable>
              {(ride.boarding.permission === "prohibited" ||
                ride.alighting.permission === "prohibited") && (
                <AppText className="mt-1 text-xs text-text-error">
                  Passenger access is prohibited here.
                </AppText>
              )}
              {ride.route_alignment_status === "disputed" && (
                <AppText className="mt-1 text-xs text-text-error">
                  This route direction is disputed.
                </AppText>
              )}
            </TimelineRow>
            <TimelineRow
              color={RIDE_COLORS[index]}
              testID={next ? `dotted-transfer-${index}` : undefined}
            >
              <Pressable
                accessibilityRole="button"
                onPress={() =>
                  onSelectAccess?.({
                    kind: next ? "transfer" : "egress",
                    index: next ? index : 0,
                  })
                }
              >
                <AppText weight="bold" className="text-sm">
                  {sameSpot ? "Transfer" : "Get off"}{" "}
                  {spotPhrase(transferArea, "at the suggested spot")}
                </AppText>
                <AppText className="mt-1 text-xs leading-5 text-text-secondary">
                  {joinFacts(spotContext(transferArea), afterRide)}
                </AppText>
              </Pressable>
              {((selectedStep?.kind === "transfer" &&
                selectedStep.index === index) ||
                (!next && selectedStep?.kind === "egress")) &&
                renderAccessDetails?.()}
            </TimelineRow>
          </View>
        );
      })}
      <TimelineRow color="#15803D" solid connector={false}>
        <AppText weight="bold" className="text-sm">
          Arrive at {destinationName}
        </AppText>
        {detail.arrival_landmark && (
          <View className="mt-2">
            <ArrivalLandmarkGuidance landmark={detail.arrival_landmark} />
          </View>
        )}
      </TimelineRow>
      <LandmarkCredit accesses={accesses} />
      <SpotNameCredit accesses={accesses} />
    </View>
  );
}
