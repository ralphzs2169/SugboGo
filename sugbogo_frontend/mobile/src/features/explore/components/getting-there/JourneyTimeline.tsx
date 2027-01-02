import { useRef, useState, type ReactNode } from "react";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { Linking, Pressable, View, type LayoutChangeEvent } from "react-native";
import AppText from "@/shared/components/AppText";
import { theme } from "@/constants/theme";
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
  ItineraryWalk,
} from "../../types/experimentalItinerary.types";
import {
  cornerLandmark,
  rideHeading,
  rideLandmarks,
  spotContext,
  spotDestination,
  spotLandmark,
  spotPhrase,
} from "../../utils/itinerarySpot.utils";
import {
  FOOTPATH_NOTE,
  formatWalk,
  isLinkedWalk,
  journeyWalks,
  walkLength,
  type WalkingPath,
} from "../../utils/walkingPath.utils";
import ArrivalLandmarkGuidance from "./ArrivalLandmarkGuidance";
import type { JourneyMapStep } from "./ExperimentalItineraryMap";
import LandmarkIcon from "./LandmarkIcon";

/** Beyond this, tell the passenger to walk even when both spots share a corner. */
const SAME_CORNER_GAP_METERS = 30;
/** Shorter gaps are within the accuracy of a suggested spot. */
const SAME_SPOT_GAP_METERS = 5;

export const OPENSTREETMAP_COPYRIGHT =
  "https://www.openstreetmap.org/copyright";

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
  const text = facts.filter(Boolean).join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** Name the landmark by a corner, which the step's title leaves out. */
function nearLandmark(access: ItineraryAccess) {
  const name = cornerLandmark(access);
  return name ? `Near ${name}` : "";
}

/** Put the map's landmark pin beside the text that names the landmark. */
function LandmarkLine({ children }: { children: ReactNode }) {
  return (
    <View className="mt-1 flex-row gap-1.5">
      <LandmarkIcon size={20} />
      <View className="min-w-0 flex-1">{children}</View>
    </View>
  );
}

/** Describe a stop, starting with the landmark beside it. */
function StopFacts({
  access,
  facts,
}: {
  access: ItineraryAccess;
  facts: string;
}) {
  if (!facts) return null;
  const hasPin = Boolean(cornerLandmark(access) && spotLandmark(access));
  const text = (
    <AppText
      className={`text-xs leading-5 text-text-secondary ${hasPin ? "" : "mt-1"}`}
    >
      {facts}
    </AppText>
  );
  return hasPin ? <LandmarkLine>{text}</LandmarkLine> : text;
}

/** List every route a passenger can take for a ride, starting with the suggested one. */
function rideCodes(ride: ItineraryRide) {
  return [ride.route_code, ...(ride.alternative_route_codes ?? [])];
}

/** Prepare the passenger for a route that leaves the line on the map. */
function otherStreetsNote(ride: ItineraryRide) {
  const codes = ride.other_street_route_codes ?? [];
  if (!codes.length) return null;
  const names =
    codes.length === 1
      ? codes[0]
      : `${codes.slice(0, -1).join(", ")} and ${codes[codes.length - 1]}`;
  return `${names} ${codes.length === 1 ? "takes" : "take"} other streets to the same stop`;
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

/** Credit the map data behind spot names and the walking paths sent with the trip. */
function OpenStreetMapCredit({
  rides,
  walks,
}: {
  rides: ItineraryRide[];
  walks: ItineraryWalk[];
}) {
  const uses = [
    rides.some(
      (ride) =>
        ride.boarding.spot_name ||
        ride.alighting.spot_name ||
        ride.heading_landmark ||
        rideLandmarks(ride).length,
    ) && "place names",
    walks.some((walk) => walk.path) && "walking paths",
  ].filter((use) => typeof use === "string");
  if (!uses.length) return null;
  const label = uses.join(" and ");
  return (
    <AppText
      className="mt-1 text-[10px] text-text-secondary"
      accessibilityRole="link"
      onPress={() => {
        void Linking.openURL(OPENSTREETMAP_COPYRIGHT).catch(() => {});
      }}
    >
      {label[0].toUpperCase() + label.slice(1)} © OpenStreetMap contributors
    </AppText>
  );
}

/** A step is a button only where something responds to it, such as the map. */
function StepButton({
  onPress,
  label,
  selected,
  children,
}: {
  onPress?: () => void;
  label?: string;
  selected: boolean;
  children: ReactNode;
}) {
  if (!onPress) return <View>{children}</View>;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ selected }}
      onPress={onPress}
    >
      {children}
    </Pressable>
  );
}

function TimelineRow({
  color,
  solid,
  connector = true,
  selected,
  testID,
  onLayout,
  children,
}: {
  color: string;
  solid?: boolean;
  connector?: boolean;
  selected?: boolean;
  testID?: string;
  onLayout?: (event: LayoutChangeEvent) => void;
  children: ReactNode;
}) {
  return (
    <View className="flex-row" onLayout={onLayout}>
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
            <View testID={testID} className="w-full flex-1">
              {/* The dots keep their measured height, so they must not hold the row open. */}
              <View className="absolute inset-0 items-center">
                <DottedTimelineConnector className="w-0.5 flex-1" />
              </View>
            </View>
          ))}
      </View>
      <View className="min-w-0 flex-1 pb-4 pl-2">
        {/* The highlight sits behind the step, so selecting it moves nothing. */}
        {selected && (
          <View
            testID="selected-step"
            className="absolute -right-2 -top-2 bottom-1.5 left-0 rounded-lg bg-brand/10"
          />
        )}
        {children}
      </View>
    </View>
  );
}

/** Say which places a ride passes, and list them only when the passenger asks. */
function PassingLandmarks({ ride }: { ride: ItineraryRide }) {
  const [isOpen, setIsOpen] = useState(false);
  const passing = ride.passing_landmarks ?? [];
  if (!passing.length) return null;
  if (passing.length === 1)
    return (
      <AppText className="mt-1 text-xs leading-5 text-text-secondary">
        Passes {passing[0].name}
      </AppText>
    );
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: isOpen }}
        onPress={() => setIsOpen((open) => !open)}
        hitSlop={{ left: 8, right: 12 }}
        // The padding makes a 44 px tap area without adding space around the text.
        className="-mb-3 -mt-2 cursor-pointer flex-row items-center gap-1 self-start py-3"
      >
        <AppText className="text-xs leading-5 text-text-secondary">
          Passes {passing.length} landmarks
        </AppText>
        <MaterialCommunityIcons
          name={isOpen ? "chevron-up" : "chevron-down"}
          size={16}
          color={theme.extends.colors.text.secondary}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
      </Pressable>
      {isOpen && (
        <View className="mt-1 gap-1">
          {passing.map(({ name }) => (
            <View key={name} className="flex-row items-center gap-1.5">
              <LandmarkIcon size={20} quiet />
              <AppText className="min-w-0 flex-1 text-xs leading-5 text-text-primary">
                {name}
              </AppText>
            </View>
          ))}
        </View>
      )}
    </>
  );
}

/** Offer Google's own directions for a walk, and prepare the passenger for a different route. */
export function GoogleMapsLink({
  usesFootpaths = false,
  hasFailed,
  onPress,
}: {
  usesFootpaths?: boolean;
  hasFailed: boolean;
  onPress: () => void;
}) {
  return (
    <>
      {usesFootpaths && (
        <AppText className="text-xs leading-5 text-text-secondary">
          {FOOTPATH_NOTE}
        </AppText>
      )}
      <Pressable
        accessibilityRole="link"
        accessibilityLabel="Walking directions in Google Maps"
        hitSlop={{ left: 8, right: 12 }}
        onPress={onPress}
        // The padding makes a 44 px tap area without adding space around the text.
        className="-mb-3 -mt-2 cursor-pointer flex-row items-center gap-1 self-start py-3"
      >
        <AppText weight="bold" className="text-xs leading-5 text-brand">
          Directions in Google Maps
        </AppText>
        <MaterialCommunityIcons
          name="arrow-top-right"
          size={14}
          color={theme.extends.colors.brand}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
      </Pressable>
      {hasFailed && (
        // The message sits over the link's tap area, so it must let taps through.
        <View pointerEvents="none">
          <AppText
            accessibilityLiveRegion="polite"
            className="mt-1 text-xs leading-5 text-text-error"
          >
            Could not open Google Maps. Try again.
          </AppText>
        </View>
      )}
    </>
  );
}

/** Link a step's walk to Google Maps when it is long enough to need it. */
function DirectionsLink({
  walk,
  path,
  hasFailed,
  onOpen,
}: {
  walk: ItineraryWalk;
  path?: WalkingPath | null;
  hasFailed: boolean;
  onOpen?: (walk: ItineraryWalk) => void;
}) {
  if (!onOpen || !isLinkedWalk(walk, path)) return null;
  return (
    <GoogleMapsLink
      usesFootpaths={path?.usesFootpaths}
      hasFailed={hasFailed}
      onPress={() => onOpen(walk)}
    />
  );
}

/** Ordered walk, ride and transfer steps for every supported journey depth. */
export function JourneyTimeline({
  detail,
  destinationName,
  onFirstStepLayout,
  onSelectRide,
  onSelectAccess,
  onOpenDirections,
  failedDirections,
  onStepPosition,
  selectedStep,
  walkingPaths = [],
  renderAccessDetails,
}: {
  detail: ItineraryDetail;
  destinationName: string;
  onFirstStepLayout?: (event: LayoutChangeEvent) => void;
  onSelectRide?: (index: number) => void;
  onSelectAccess?: (step: JourneyMapStep) => void;
  onOpenDirections?: (walk: ItineraryWalk) => void;
  /** The walk whose directions could not be opened. */
  failedDirections?: ItineraryWalk | null;
  /** Report where each step after the first starts, so that the sheet can scroll to it. */
  onStepPosition?: (step: JourneyMapStep, y: number) => void;
  selectedStep?: JourneyMapStep | null;
  /** Mapped paths in the order of the trip's walks. */
  walkingPaths?: (WalkingPath | null)[];
  renderAccessDetails?: () => ReactNode;
}) {
  const first = detail.ride_legs[0];
  const walks = journeyWalks(detail);
  // A stop's row is measured inside its ride's group, so its position needs both.
  const groupTops = useRef<number[]>([]);
  const rowTops = useRef<number[]>([]);
  const isSelected = (kind: JourneyMapStep["kind"], index = 0) =>
    selectedStep?.kind === kind && selectedStep.index === index;
  const accesses = detail.ride_legs.flatMap((ride) => [
    ride.boarding,
    ride.alighting,
  ]);
  return (
    <View>
      <TimelineRow color="#9CA3AF" selected={isSelected("access")}>
        <View onLayout={onFirstStepLayout}>
          <StepButton
            selected={isSelected("access")}
            onPress={
              onSelectAccess &&
              (() => onSelectAccess({ kind: "access", index: 0 }))
            }
          >
            <AppText weight="bold" className="text-sm">
              Walk to {spotDestination(first.boarding, "the boarding spot")}
            </AppText>
            <StopFacts
              access={first.boarding}
              facts={joinFacts(
                nearLandmark(first.boarding),
                walkLength(detail.access_walk, walkingPaths[0]),
                spotContext(first.boarding),
              )}
            />
          </StepButton>
          <DirectionsLink
            walk={detail.access_walk}
            path={walkingPaths[0]}
            hasFailed={failedDirections === detail.access_walk}
            onOpen={onOpenDirections}
          />
        </View>
        {isSelected("access") && renderAccessDetails?.()}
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
        const walk = walks[index + 1];
        const walkText = formatWalk(walk, walkingPaths[index + 1]);
        const step: JourneyMapStep = {
          kind: next ? "transfer" : "egress",
          index: next ? index : 0,
        };
        const reportPosition = () =>
          onStepPosition?.(
            step,
            (groupTops.current[index] ?? 0) + (rowTops.current[index] ?? 0),
          );
        // The next ride's row already names its routes, so a shared spot needs no more.
        let afterRide = walkText;
        if (next)
          afterRide = sameSpot
            ? ""
            : `${walkText} to ${spotDestination(next.boarding, "the next boarding spot")} for ${formatRouteChoices(rideCodes(next))}`;
        const facts = joinFacts(
          nearLandmark(transferArea),
          spotContext(transferArea),
          afterRide,
        );
        const heading = rideHeading(ride);
        const otherStreets = otherStreetsNote(ride);
        // The summary above the steps already shows the distance of a single ride.
        const rideFacts = joinFacts(
          detail.ride_legs.length > 1
            ? formatJourneyDistance(ride.ride_distance_meters)
            : "",
          codes.length > 1 ? "Take whichever comes first" : "",
        );
        return (
          <View
            key={ride.variant_id}
            onLayout={(event) => {
              groupTops.current[index] = event.nativeEvent.layout.y;
              // A ride is the first row of its group.
              onStepPosition?.(
                { kind: "ride", index },
                groupTops.current[index],
              );
              reportPosition();
            }}
          >
            <TimelineRow
              color={RIDE_COLORS[index]}
              solid
              selected={isSelected("ride", index)}
              testID={`solid-ride-${index}`}
            >
              <StepButton
                label={`Ride ${formatRouteChoices(codes)}${heading ? ` toward ${heading}` : ""}.${otherStreets ? ` ${otherStreets}.` : ""} Show this ride on the map`}
                selected={isSelected("ride", index)}
                onPress={onSelectRide && (() => onSelectRide(index))}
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
                {heading && (
                  <AppText
                    weight="semibold"
                    className="mt-1 text-xs leading-5 text-text-primary"
                  >
                    Toward {heading}
                  </AppText>
                )}
                {rideFacts !== "" && (
                  <AppText className="mt-1 text-xs leading-5 text-text-secondary">
                    {rideFacts}
                  </AppText>
                )}
                {otherStreets && (
                  <AppText className="mt-1 text-xs leading-5 text-text-secondary">
                    {otherStreets}
                  </AppText>
                )}
              </StepButton>
              {/* Kept apart from the ride's button so that screen readers can open it. */}
              <PassingLandmarks ride={ride} />
              {/* Passengers look for it during the ride, when the map shows its pin. */}
              {ride.get_ready_landmark && (
                <StepButton
                  selected={isSelected("ride", index)}
                  onPress={onSelectRide && (() => onSelectRide(index))}
                >
                  <LandmarkLine>
                    <AppText className="text-xs leading-5 text-text-primary">
                      Get ready after{" "}
                      <AppText
                        weight="semibold"
                        className="text-xs leading-5 text-text-primary"
                      >
                        {ride.get_ready_landmark.name}
                      </AppText>
                    </AppText>
                  </LandmarkLine>
                </StepButton>
              )}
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
              selected={isSelected(step.kind, step.index)}
              testID={next ? `dotted-transfer-${index}` : undefined}
              onLayout={(event) => {
                rowTops.current[index] = event.nativeEvent.layout.y;
                reportPosition();
              }}
            >
              <StepButton
                selected={isSelected(step.kind, step.index)}
                onPress={onSelectAccess && (() => onSelectAccess(step))}
              >
                <AppText weight="bold" className="text-sm">
                  {sameSpot ? "Transfer" : "Get off"}{" "}
                  {spotPhrase(transferArea, "at the suggested spot")}
                </AppText>
                <StopFacts access={transferArea} facts={facts} />
              </StepButton>
              <DirectionsLink
                walk={walk}
                path={walkingPaths[index + 1]}
                hasFailed={failedDirections === walk}
                onOpen={onOpenDirections}
              />
              {isSelected(step.kind, step.index) && renderAccessDetails?.()}
            </TimelineRow>
          </View>
        );
      })}
      <TimelineRow
        color="#15803D"
        solid
        connector={false}
        selected={isSelected("arrival")}
      >
        <StepButton
          selected={isSelected("arrival")}
          onPress={
            onSelectAccess &&
            (() => onSelectAccess({ kind: "arrival", index: 0 }))
          }
        >
          <AppText weight="bold" className="text-sm">
            Arrive at {destinationName}
          </AppText>
        </StepButton>
        {detail.arrival_landmark && (
          <View className="mt-2">
            <ArrivalLandmarkGuidance landmark={detail.arrival_landmark} />
          </View>
        )}
      </TimelineRow>
      <AppText className="mb-2 text-xs leading-5 text-text-secondary">
        Wait and cross only where it is safe.
      </AppText>
      <LandmarkCredit accesses={accesses} />
      <OpenStreetMapCredit rides={detail.ride_legs} walks={walks} />
    </View>
  );
}
