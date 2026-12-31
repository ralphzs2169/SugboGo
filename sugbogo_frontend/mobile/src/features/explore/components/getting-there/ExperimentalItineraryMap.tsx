import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import { Platform, View } from "react-native";
import MapView, {
  Polyline,
  PROVIDER_GOOGLE,
  type MapStyleElement,
} from "react-native-maps";
import { ANDROID_LIGHT_MAP_STYLE } from "@/shared/constants/androidLightMapStyle";
import { useAuthStore } from "@/features/auth/store/auth.store";
import MapMarker from "@/shared/components/MapMarker";
import AppText from "@/shared/components/AppText";
import SnapshotMapMarker from "@/shared/components/map-related/SnapshotMapMarker";
import { RIDE_COLORS, RouteBadge } from "./ItineraryPresentation";
import LandmarkIcon from "./LandmarkIcon";
import {
  arrangeBubbles,
  boxesOverlap,
  journeyCorners,
  LANDMARK_PIN,
  labelBox,
  landmarkLines,
  landmarkNameSpace,
  markerBox,
  placeLandmark,
  sampleLine,
  screenProjector,
  type BubbleSide,
} from "../../utils/journeyMap.utils";
import { spotLandmark } from "../../utils/itinerarySpot.utils";
import { journeyWalks, type WalkingPath } from "../../utils/walkingPath.utils";
import type {
  ItineraryAccess,
  ItineraryCoordinate,
  ItineraryDetail,
} from "../../types/experimentalItinerary.types";

export type JourneyMapStep = {
  kind: "ride" | "transfer" | "access" | "egress";
  index: number;
};
const DOT_SIZE = 16;
const DOT_BOX = { width: DOT_SIZE, above: DOT_SIZE / 2, below: DOT_SIZE / 2 };
/** The avatar or business photo with its stand, which rises above the coordinate. */
const PIN_BOX = { width: 36, above: 50 };
/** The "Show whole journey" button below the destination card. */
const OVERVIEW_BUTTON = { margin: 12, size: 48 };
const SCREEN_MARGIN = 8;
/**
 * Android applies new map padding by moving the camera to where it already is,
 * which cancels a camera animation that has just started. So a fit waits this
 * long after the padding changes, such as when a tapped step opens the sheet.
 */
export const PADDING_SETTLE_MS = 200;
/**
 * Every layer keeps its place, and everything drawn stays mounted. On Android,
 * react-native-maps 1.27 loses track of lines and markers when one is inserted
 * or moved below others, which leaves old lines over the route. So selecting a
 * step may only change how something looks. Fixed in react-native-maps 1.28.1.
 */
const LINE_LAYER = { edge: 1, walk: 2, ride: 3 };
const MARKER_LAYER = { dot: 4, tripEnd: 5, landmark: 6, bubble: 7 };
// White edges keep a route readable over the streets below it.
const ROUTE_LINE = { width: 7, selectedWidth: 8, edge: 2 };
/** Added to a color to fade the rides that are not selected. */
const FADED_ALPHA = "59";
const LANDMARK_LINE_HEIGHT = 15;
/** Where the white copies behind a name go, which together form its outline. */
const TEXT_OUTLINE = [-1.5, 0, 1.5].flatMap((x) =>
  [-1.5, 0, 1.5].filter((y) => x || y).map((y) => [x, y]),
);
/**
 * Both platforms hide Google's place names, so that only this trip's landmarks
 * show. Street names are darker than on other maps because they cross the route.
 */
export const JOURNEY_MAP_STYLE: MapStyleElement[] = [
  ...ANDROID_LIGHT_MAP_STYLE,
  {
    featureType: "road",
    elementType: "labels.text.fill",
    stylers: [{ color: "#5f6b73" }],
  },
];
/** Lay out a bubble so that its pointer meets the stop on any side. */
const BUBBLE_LAYOUT = {
  above: {
    anchor: { x: 0.5, y: 1 },
    container: { flexDirection: "column", paddingBottom: 11 },
    pointer: { marginTop: -5, transform: [{ rotate: "45deg" }] },
  },
  below: {
    anchor: { x: 0.5, y: 0 },
    container: { flexDirection: "column-reverse", paddingTop: 11 },
    pointer: { marginBottom: -5, transform: [{ rotate: "225deg" }] },
  },
  left: {
    anchor: { x: 1, y: 0.5 },
    container: { flexDirection: "row", paddingRight: 11 },
    pointer: { marginLeft: -5, transform: [{ rotate: "-45deg" }] },
  },
  right: {
    anchor: { x: 0, y: 0.5 },
    container: { flexDirection: "row-reverse", paddingLeft: 11 },
    pointer: { marginRight: -5, transform: [{ rotate: "135deg" }] },
  },
} as const;

function validCoordinate(point: ItineraryCoordinate) {
  return (
    Number.isFinite(point.latitude) &&
    Math.abs(point.latitude) <= 90 &&
    Number.isFinite(point.longitude) &&
    Math.abs(point.longitude) <= 180
  );
}
export function validItineraryPath(path: ItineraryCoordinate[]) {
  return (
    path.length >= 2 &&
    path.every(validCoordinate) &&
    path.some(
      (p) =>
        p.latitude !== path[0].latitude || p.longitude !== path[0].longitude,
    )
  );
}
export function accessPoint(access: ItineraryAccess) {
  return access.access_coordinate ?? access.route_position;
}
/** Keep labels anchored to access coordinates, never to the nearby landmark pin. */
export function journeyLabels(detail: ItineraryDetail) {
  const first = detail.ride_legs[0];
  const last = detail.ride_legs[detail.ride_legs.length - 1];
  return [
    {
      id: "access:0",
      access: first.boarding,
      color: RIDE_COLORS[0],
      action: "Board",
      rideIndex: 0,
      /** The rides that start or end here. */
      rides: [0],
      step: { kind: "access", index: 0 } as JourneyMapStep,
    },
    ...detail.transfers.map((_, index) => {
      const access = detail.ride_legs[index].alighting;
      return {
        id: `transfer:${index}`,
        access,
        color: RIDE_COLORS[index],
        action: "Transfer to",
        rideIndex: index + 1,
        rides: [index, index + 1],
        step: { kind: "transfer", index } as JourneyMapStep,
      };
    }),
    {
      id: "egress:0",
      access: last.alighting,
      color: RIDE_COLORS[detail.ride_legs.length - 1],
      action: "Get off",
      rideIndex: null,
      rides: [detail.ride_legs.length - 1],
      step: { kind: "egress", index: 0 } as JourneyMapStep,
    },
  ]
    .map((label) => ({
      ...label,
      routeCode:
        label.rideIndex === null
          ? null
          : detail.ride_legs[label.rideIndex].route_code,
    }))
    .filter(
      (label) =>
        label.access.coordinate_status !== "invalid" &&
        validCoordinate(accessPoint(label.access)),
    );
}
type JourneyLabel = ReturnType<typeof journeyLabels>[number];

/** List the landmark by each stop. */
export function journeyLandmarks(labels: JourneyLabel[]) {
  return labels.flatMap(({ id, step, access }) => {
    const landmark = spotLandmark(access);
    return landmark && validCoordinate(landmark.location)
      ? [{ id, step, ...landmark }]
      : [];
  });
}

function isSameStep(first: JourneyMapStep, second: JourneyMapStep | null) {
  return first.kind === second?.kind && first.index === second.index;
}
/** Label the selected stop, or both ends of the selected ride. */
function isLabelOfStep(label: JourneyLabel, selected?: JourneyMapStep | null) {
  return selected?.kind === "ride"
    ? label.rides.includes(selected.index)
    : isSameStep(label.step, selected ?? null);
}
/** Estimate a bubble's size, which is enough to choose its side. */
function bubbleSize({ action, routeCode }: JourneyLabel) {
  return {
    width:
      20 + action.length * 5.5 + (routeCode ? 38 + routeCode.length * 7.5 : 0),
    height: routeCode ? 38 : 30,
  };
}
function landmarkSize(name: string) {
  const lines = landmarkLines(name);
  return {
    width: 8 + Math.max(...lines.map((line) => line.length)) * 6.6,
    height: 4 + lines.length * LANDMARK_LINE_HEIGHT,
  };
}
/** Mark where the passenger boards, transfers, or gets off. */
function StopDot({
  coordinate,
  color,
  selected,
  onPress,
}: {
  coordinate: ItineraryCoordinate;
  color: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <SnapshotMapMarker
      coordinate={coordinate}
      anchor={{ x: 0.5, y: 0.5 }}
      snapshotKey={`${color}:${selected}`}
      onPress={onPress}
      zIndex={MARKER_LAYER.dot}
    >
      <View
        style={{
          width: DOT_SIZE,
          height: DOT_SIZE,
          borderRadius: DOT_SIZE / 2,
          borderWidth: selected ? 4 : 3,
          borderColor: color,
          backgroundColor: "white",
        }}
      />
    </SnapshotMapMarker>
  );
}
/** Say what to do at a stop. The sheet names its street corner. */
function StopBubble({
  label,
  side,
  visible,
  onPress,
}: {
  label: JourneyLabel;
  side: BubbleSide;
  visible: boolean;
  onPress: () => void;
}) {
  const layout = BUBBLE_LAYOUT[side];
  return (
    <SnapshotMapMarker
      testID="journey-stop-bubble"
      coordinate={accessPoint(label.access)}
      anchor={layout.anchor}
      snapshotKey={`${label.action}:${label.routeCode}:${side}`}
      onPress={onPress}
      opacity={visible ? 1 : 0}
      zIndex={MARKER_LAYER.bubble}
    >
      <View className="items-center" style={layout.container}>
        <View className="max-w-40 rounded-lg border border-border-primary bg-white px-2 py-1.5">
          <View className="flex-row items-center gap-1.5">
            <AppText
              weight="extrabold"
              className="text-xs leading-4 text-text-primary"
            >
              {label.action}
            </AppText>
            {label.rideIndex !== null && label.routeCode && (
              <RouteBadge
                code={label.routeCode}
                index={label.rideIndex}
                compact
              />
            )}
          </View>
        </View>
        {/* The pointer covers part of the border so that both read as one shape. */}
        <View
          className="h-2 w-2 border-b border-r border-border-primary bg-white"
          style={layout.pointer}
        />
      </View>
    </SnapshotMapMarker>
  );
}
/** Point out the landmark that helps the passenger recognize the selected stop. */
function LandmarkLabel({
  name,
  location,
  visible,
  anchor,
  onPress,
}: {
  name: string;
  location: ItineraryCoordinate;
  visible: boolean;
  /** The point of the name that faces the landmark, or null to hide only the name. */
  anchor: { x: number; y: number } | null;
  onPress: () => void;
}) {
  const place = anchor ?? { x: 0.5, y: 1 };
  const space = landmarkNameSpace(place);
  return (
    <>
      <SnapshotMapMarker
        testID="journey-landmark-icon"
        coordinate={location}
        anchor={{ x: 0.5, y: 1 }}
        snapshotKey="landmark"
        tappable={visible}
        onPress={onPress}
        opacity={visible ? 1 : 0}
        zIndex={MARKER_LAYER.landmark}
      >
        <View className="items-center">
          <LandmarkIcon size={LANDMARK_PIN.size} />
          <View
            className="w-0.5 bg-text-primary"
            style={{ height: LANDMARK_PIN.stand }}
          />
        </View>
      </SnapshotMapMarker>
      <SnapshotMapMarker
        testID="journey-landmark-label"
        coordinate={location}
        anchor={place}
        snapshotKey={`${name}:${place.x}:${place.y}`}
        tappable={false}
        opacity={visible && anchor ? 1 : 0}
        zIndex={MARKER_LAYER.landmark}
      >
        <View
          style={{
            paddingLeft: space.left,
            paddingRight: space.right,
            paddingTop: space.top,
            paddingBottom: space.bottom,
          }}
        >
          <OutlinedName
            name={name}
            align={place.x === 0 ? "left" : place.x === 1 ? "right" : "center"}
          />
        </View>
      </SnapshotMapMarker>
    </>
  );
}
/** Outline text in white, as the map does, so that it reads without a card. */
function OutlinedName({
  name,
  align,
}: {
  name: string;
  align: "left" | "center" | "right";
}) {
  const text = landmarkLines(name).join("\n");
  const style = { lineHeight: LANDMARK_LINE_HEIGHT, textAlign: align };
  return (
    <View className="p-0.5">
      {TEXT_OUTLINE.map(([left, top]) => (
        <AppText
          key={`${left}:${top}`}
          weight="bold"
          className="absolute text-small text-white"
          style={[style, { left: 2 + left, top: 2 + top }]}
          accessibilityElementsHidden
          importantForAccessibility="no"
        >
          {text}
        </AppText>
      ))}
      <AppText
        weight="bold"
        className="text-small text-text-primary"
        style={style}
      >
        {text}
      </AppText>
    </View>
  );
}
/** Show the avatar or business photo at an end of the trip, and redraw it once the picture loads. */
export function PictureMarker({
  coordinate,
  title,
  testID,
  visible = true,
  ...picture
}: {
  coordinate: ItineraryCoordinate;
  title: string;
  testID: string;
  visible?: boolean;
} & Pick<
  ComponentProps<typeof MapMarker>,
  "variant" | "imageUrl" | "avatarKey"
>) {
  const [displays, setDisplays] = useState(0);
  return (
    <SnapshotMapMarker
      testID={testID}
      coordinate={coordinate}
      anchor={{ x: 0.5, y: 1 }}
      title={title}
      snapshotKey={`${displays}`}
      opacity={visible ? 1 : 0}
      zIndex={MARKER_LAYER.tripEnd}
    >
      <MapMarker
        {...picture}
        onImageDisplay={() => setDisplays((count) => count + 1)}
      />
    </SnapshotMapMarker>
  );
}
/** Mark the start with a dot when the avatar would repeat the live location or cover the first stop. */
export function StartDot({
  coordinate,
  visible,
}: {
  coordinate: ItineraryCoordinate;
  visible: boolean;
}) {
  return (
    <SnapshotMapMarker
      testID="explorer-location-dot"
      coordinate={coordinate}
      anchor={{ x: 0.5, y: 0.5 }}
      title="Starting point"
      snapshotKey="start"
      opacity={visible ? 1 : 0}
      zIndex={MARKER_LAYER.tripEnd}
    >
      <View
        className="h-3.5 w-3.5 rounded-full border-2 border-white"
        style={{ backgroundColor: "#6B7280" }}
      />
    </SnapshotMapMarker>
  );
}
/** Draw the selected journey with geometric access guides and sheet-aware camera focus. */
export default function ExperimentalItineraryMap({
  itinerary,
  destinationName = "Destination",
  destinationPhotoUrl,
  sheetHeight = 170,
  headerBottom = 150,
  selectedStep = null,
  onSelectStep,
  overviewVersion = 0,
  showLabels = true,
  walkingPaths,
  loadingWalks,
  startsAtCurrentLocation = false,
}: {
  itinerary: ItineraryDetail;
  destinationName?: string;
  destinationPhotoUrl?: string | null;
  sheetHeight?: number;
  headerBottom?: number;
  selectedStep?: JourneyMapStep | null;
  onSelectStep?: (step: JourneyMapStep) => void;
  overviewVersion?: number;
  /** Turn off when little of the map is visible. The selected label always shows. */
  showLabels?: boolean;
  /** Mapped paths in the order of the trip's walks. A walk without one is a straight line. */
  walkingPaths?: (WalkingPath | null)[];
  /** Walks whose path is on its way. Their straight line would only flash, so it stays hidden. */
  loadingWalks?: boolean[];
  /** The map's live location then marks the Explorer, so the start only needs a dot. */
  startsAtCurrentLocation?: boolean;
}) {
  const avatarUrl = useAuthStore((state) => state.user?.avatar_url ?? null);
  const avatarKey = useAuthStore((state) => state.user?.avatar_key ?? null);
  const map = useRef<MapView>(null);
  const [ready, setReady] = useState(false);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const projectionVersion = useRef(0);
  /** The map padding during the last camera fit. */
  const settledPadding = useRef<string | null>(null);
  const labels = useMemo(() => journeyLabels(itinerary), [itinerary]);
  /** Which side of its stop each bubble uses, or null when it has no space. */
  const [bubbleSides, setBubbleSides] = useState<
    Record<string, BubbleSide | null>
  >({});
  const landmarks = useMemo(() => journeyLandmarks(labels), [labels]);
  const selectedLandmark = landmarks.find(({ step }) =>
    isSameStep(step, selectedStep),
  );
  /** Where the name of the selected stop's landmark goes, once it has space. */
  const [landmarkPlace, setLandmarkPlace] = useState<{
    id: string;
    anchor: { x: number; y: number } | null;
  } | null>(null);
  /** The landmark whose name the passenger asked for, even where it covers something. */
  const [namedLandmark, setNamedLandmark] = useState<string | null>(null);
  const [isStartCrowded, setIsStartCrowded] = useState(false);
  const usesStartDot = startsAtCurrentLocation || isStartCrowded;
  const padding = useMemo(
    () => ({
      // Android adds fit padding to mapPadding; do not count overlays twice.
      top: Platform.OS === "android" ? 76 : Math.round(headerBottom + 76),
      left: Math.min(88, Math.round(size.width * 0.23)),
      right: Math.min(88, Math.round(size.width * 0.23)),
      // Leaves space for a bubble below the lowest stop.
      bottom: Platform.OS === "android" ? 56 : Math.round(sheetHeight + 56),
    }),
    [sheetHeight, headerBottom, size.width],
  );
  const loadedPaths = walkingPaths
    ?.map((path) => path?.coordinates.length ?? 0)
    .join();
  const walkLines = useMemo(
    () =>
      journeyWalks(itinerary).map((walk, index) => {
        const line =
          walkingPaths?.[index]?.coordinates ??
          (walk.from && walk.to ? [walk.from, walk.to] : []);
        return line.every(validCoordinate) ? line : [];
      }),
    // The paths are a new list on every render, so follow what has loaded instead.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [itinerary, loadedPaths],
  );
  const selectedWalkLine =
    selectedStep?.kind === "access"
      ? walkLines[0]
      : selectedStep?.kind === "transfer"
        ? walkLines[selectedStep.index + 1]
        : selectedStep?.kind === "egress"
          ? walkLines[walkLines.length - 1]
          : undefined;
  const overview = useCallback(() => {
    map.current?.fitToCoordinates(
      [
        itinerary.origin,
        itinerary.destination,
        ...itinerary.ride_legs.flatMap((r) => [
          accessPoint(r.boarding),
          ...r.geometry,
          accessPoint(r.alighting),
        ]),
      ],
      { edgePadding: padding, animated: true },
    );
  }, [itinerary, padding]);
  useEffect(() => {
    if (!ready || !size.width || size.height - headerBottom - sheetHeight < 160)
      return;
    let points: ItineraryCoordinate[] | undefined;
    if (selectedStep?.kind === "ride")
      points = itinerary.ride_legs[selectedStep.index]?.geometry;
    else if (selectedWalkLine?.length)
      points = selectedLandmark
        ? [...selectedWalkLine, selectedLandmark.location]
        : selectedWalkLine;
    const mapPadding = `${headerBottom}:${sheetHeight}`;
    const fit = () => {
      settledPadding.current = mapPadding;
      if (points?.length) {
        const focus = validItineraryPath(points)
          ? points
          : [
              {
                latitude: points[0].latitude - 0.0008,
                longitude: points[0].longitude - 0.0008,
              },
              {
                latitude: points[0].latitude + 0.0008,
                longitude: points[0].longitude + 0.0008,
              },
            ];
        map.current?.fitToCoordinates(focus, {
          edgePadding: padding,
          animated: true,
        });
      } else overview();
    };
    if (settledPadding.current !== mapPadding) {
      const timer = setTimeout(fit, PADDING_SETTLE_MS);
      return () => clearTimeout(timer);
    }
    // Wait until native layout is committed, as in the existing route-map camera.
    const frame = requestAnimationFrame(fit);
    return () => cancelAnimationFrame(frame);
  }, [
    ready,
    size,
    selectedStep,
    selectedWalkLine,
    selectedLandmark,
    padding,
    overview,
    overviewVersion,
    headerBottom,
    sheetHeight,
  ]);
  const reduceOverlap = useCallback(async () => {
    if (!map.current?.pointForCoordinate || !size.width) return;
    const version = ++projectionVersion.current;
    const lines = [
      ...itinerary.ride_legs
        .map((ride) => ride.geometry)
        .filter(validItineraryPath),
      ...walkLines.filter((line) => line.length),
    ];
    const corners = journeyCorners([
      itinerary.origin,
      itinerary.destination,
      ...lines.flat(),
    ]);
    try {
      const project = screenProjector(
        corners,
        await Promise.all(
          corners.map((corner) => map.current!.pointForCoordinate(corner)),
        ),
      );
      if (version !== projectionVersion.current) return;
      const dots = [
        ...labels.map((label) => accessPoint(label.access)),
        ...itinerary.ride_legs
          .slice(1)
          .filter((ride) => ride.boarding.coordinate_status !== "invalid")
          .map((ride) => accessPoint(ride.boarding)),
      ].map((point) => markerBox(project(point), DOT_BOX));
      const start = project(itinerary.origin);
      const crowded = dots.some((dot) =>
        boxesOverlap(dot, markerBox(start, PIN_BOX)),
      );
      setIsStartCrowded(crowded);
      const startIsDot = startsAtCurrentLocation || crowded;
      const shown = labels.filter(
        (label) => showLabels || isLabelOfStep(label, selectedStep),
      );
      const visible = {
        left: SCREEN_MARGIN,
        right: size.width - SCREEN_MARGIN,
        top: headerBottom + SCREEN_MARGIN,
        bottom: size.height - sheetHeight - SCREEN_MARGIN,
      };
      const bubbles = shown.map((label) => ({
        point: project(accessPoint(label.access)),
        ...bubbleSize(label),
        required: isSameStep(label.step, selectedStep),
      }));
      const stops = startIsDot ? [...dots, markerBox(start, DOT_BOX)] : dots;
      const pictures = [
        ...(startIsDot ? [] : [markerBox(start, PIN_BOX)]),
        markerBox(project(itinerary.destination), PIN_BOX),
        {
          left: size.width - OVERVIEW_BUTTON.margin - OVERVIEW_BUTTON.size,
          right: size.width,
          top: headerBottom,
          bottom: headerBottom + OVERVIEW_BUTTON.margin + OVERVIEW_BUTTON.size,
        },
      ];
      const line = lines.flatMap((path) => sampleLine(path.map(project)));
      const landmark = selectedLandmark && {
        point: project(selectedLandmark.location),
        ...landmarkSize(selectedLandmark.name),
      };
      const sides = arrangeBubbles(bubbles, {
        dots: landmark
          ? [
              ...stops,
              markerBox(landmark.point, {
                width: LANDMARK_PIN.size,
                above: LANDMARK_PIN.size + LANDMARK_PIN.stand,
              }),
            ]
          : stops,
        pictures,
        line,
        visible,
      });
      setBubbleSides(
        Object.fromEntries(
          shown.map((label, index) => [label.id, sides[index]]),
        ),
      );
      const covers = [
        ...stops,
        ...pictures,
        ...bubbles.flatMap((bubble, index) => {
          const side = sides[index];
          return side ? [labelBox(bubble, side)] : [];
        }),
      ];
      setLandmarkPlace(
        selectedLandmark && landmark
          ? {
              id: selectedLandmark.id,
              anchor: placeLandmark(landmark, { covers, line, visible }),
            }
          : null,
      );
    } catch {
      /* Keep labels usable if native projection is not ready. */
    }
  }, [
    labels,
    selectedLandmark,
    startsAtCurrentLocation,
    selectedStep,
    showLabels,
    itinerary,
    walkLines,
    size,
    headerBottom,
    sheetHeight,
  ]);
  // Labels can change while the camera stays still.
  useEffect(() => {
    if (!ready) return;
    const frame = requestAnimationFrame(() => void reduceOverlap());
    return () => cancelAnimationFrame(frame);
  }, [ready, reduceOverlap]);
  return (
    <MapView
      ref={map}
      testID="experimental-itinerary-map"
      provider={PROVIDER_GOOGLE}
      userInterfaceStyle="light"
      mapType="standard"
      customMapStyle={JOURNEY_MAP_STYLE}
      // Appears only when the Explorer already allows location access.
      showsUserLocation
      showsMyLocationButton={false}
      toolbarEnabled={false}
      style={{ flex: 1 }}
      // Fabric can apply props after layout but before GoogleMap exists.
      // This SDK's padding setter has no map-null guard, so omit it until ready.
      mapPadding={
        ready
          ? { top: headerBottom, left: 0, right: 0, bottom: sheetHeight }
          : undefined
      }
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize((current) =>
          current.width === width && current.height === height
            ? current
            : { width, height },
        );
      }}
      initialRegion={{
        ...itinerary.origin,
        latitudeDelta: 0.025,
        longitudeDelta: 0.025,
      }}
      onMapReady={() => setReady(true)}
      onMapLoaded={() => setReady(true)}
      onRegionChangeComplete={reduceOverlap}
    >
      {walkLines.map(
        (line, index) =>
          line.length > 0 && (
            <Polyline
              key={`gap:${index}`}
              testID={`geometric-gap-${index}`}
              coordinates={line}
              strokeColor={loadingWalks?.[index] ? "transparent" : "#6B7280"}
              strokeWidth={line === selectedWalkLine ? 5 : 3}
              lineDashPattern={[2, 5]}
              zIndex={LINE_LAYER.walk}
            />
          ),
      )}
      {itinerary.ride_legs.flatMap((ride, index) => {
        if (!validItineraryPath(ride.geometry)) return [];
        const isSelected = isSameStep({ kind: "ride", index }, selectedStep);
        const isFaded = selectedStep?.kind === "ride" && !isSelected;
        const width = isSelected ? ROUTE_LINE.selectedWidth : ROUTE_LINE.width;
        return [
          <Polyline
            key={`${ride.variant_id}:edge`}
            coordinates={ride.geometry}
            strokeColor="#FFFFFF"
            strokeWidth={width + ROUTE_LINE.edge * 2}
            lineCap="round"
            lineJoin="round"
            zIndex={LINE_LAYER.edge}
          />,
          <Polyline
            key={ride.variant_id}
            testID={`itinerary-ride-${index}`}
            coordinates={ride.geometry}
            strokeColor={`${RIDE_COLORS[index]}${isFaded ? FADED_ALPHA : ""}`}
            strokeWidth={width}
            lineCap="round"
            lineJoin="round"
            tappable
            onPress={() => onSelectStep?.({ kind: "ride", index })}
            zIndex={LINE_LAYER.ride}
          />,
        ];
      })}
      <PictureMarker
        testID="explorer-location-marker"
        coordinate={itinerary.origin}
        title="Starting point"
        visible={!usesStartDot}
        variant="explorer"
        imageUrl={avatarUrl}
        avatarKey={avatarKey}
      />
      <StartDot coordinate={itinerary.origin} visible={usesStartDot} />
      <PictureMarker
        testID="business-destination-marker"
        coordinate={itinerary.destination}
        title={destinationName}
        variant="destination"
        imageUrl={destinationPhotoUrl}
      />
      {landmarks.map(({ id, name, location }) => (
        <LandmarkLabel
          key={`landmark:${id}`}
          name={name}
          location={location}
          visible={id === selectedLandmark?.id}
          anchor={
            (id === landmarkPlace?.id ? landmarkPlace.anchor : null) ??
            (id === namedLandmark ? { x: 0.5, y: 1 } : null)
          }
          onPress={() =>
            setNamedLandmark((current) => (current === id ? null : id))
          }
        />
      ))}
      {itinerary.ride_legs
        .slice(1)
        .map(
          (ride, index) =>
            ride.boarding.coordinate_status !== "invalid" && (
              <StopDot
                key={`next:${index}`}
                coordinate={accessPoint(ride.boarding)}
                color={RIDE_COLORS[index + 1]}
                selected={false}
                onPress={() => onSelectStep?.({ kind: "transfer", index })}
              />
            ),
        )}
      {labels.map((label) => (
        <StopDot
          key={`dot:${label.id}`}
          coordinate={accessPoint(label.access)}
          color={label.color}
          selected={isSameStep(label.step, selectedStep)}
          onPress={() => onSelectStep?.(label.step)}
        />
      ))}
      {labels.map((label) => {
        const side = bubbleSides[label.id];
        return (
          <StopBubble
            key={`bubble:${label.id}`}
            label={label}
            side={side ?? "above"}
            visible={
              isSameStep(label.step, selectedStep) ||
              ((showLabels || isLabelOfStep(label, selectedStep)) &&
                side !== null)
            }
            onPress={() => onSelectStep?.(label.step)}
          />
        );
      })}
    </MapView>
  );
}
