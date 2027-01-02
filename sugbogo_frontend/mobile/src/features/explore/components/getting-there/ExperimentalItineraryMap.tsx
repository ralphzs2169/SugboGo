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
import LandmarkMarker, { landmarkSize } from "./LandmarkMarker";
import {
  arrangeBubbles,
  boxesOverlap,
  journeyCorners,
  landmarkPinBox,
  labelBox,
  markerBox,
  PASSING_PIN,
  placeLandmarks,
  ROUTE_ARROWS,
  routeArrows,
  sampleLine,
  screenProjector,
  screenUnprojector,
  validCoordinate,
  type BubbleSide,
  type LandmarkAnchor,
} from "../../utils/journeyMap.utils";
import { rideLandmarks, spotLandmark } from "../../utils/itinerarySpot.utils";
import { journeyWalks, type WalkingPath } from "../../utils/walkingPath.utils";
import type {
  ItineraryAccess,
  ItineraryCoordinate,
  ItineraryDetail,
} from "../../types/experimentalItinerary.types";

export type JourneyMapStep = {
  kind: "ride" | "transfer" | "access" | "egress" | "arrival";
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
const LINE_LAYER = { edge: 1, walk: 2, ride: 3, arrow: 4 };
/** Stops stay above every landmark, so that the trip itself is always the clearest. */
const MARKER_LAYER = {
  passing: 5,
  tripEnd: 6,
  landmark: 7,
  dot: 8,
  start: 9,
  bubble: 10,
};
// White edges keep a route readable over the streets below it.
const ROUTE_LINE = { width: 8, selectedWidth: 9, edge: 2 };
const ARROW_LINE_WIDTH = 1.75;
/** Added to a color to fade the rides that are not selected. */
const FADED_ALPHA = "59";
/**
 * Google's place and area names are hidden, because the app cannot tell where
 * they are and would draw this trip's names over them. Street names stay, as
 * passengers need them to find a corner. They are darker than on other maps
 * because they cross the route.
 */
export const JOURNEY_MAP_STYLE: MapStyleElement[] = [
  ...ANDROID_LIGHT_MAP_STYLE,
  {
    featureType: "road",
    elementType: "labels.text.fill",
    stylers: [{ color: "#5f6b73" }],
  },
  {
    featureType: "administrative",
    elementType: "labels",
    stylers: [{ visibility: "off" }],
  },
  {
    featureType: "landscape",
    elementType: "labels",
    stylers: [{ visibility: "off" }],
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

/** List the landmark by each stop, then those to look for during each ride. */
export function journeyLandmarks(
  labels: JourneyLabel[],
  rides: ItineraryDetail["ride_legs"],
) {
  const stops = labels.flatMap(({ id, step, access }) => {
    const landmark = spotLandmark(access);
    return landmark ? [{ id, step, isPassing: false, ...landmark }] : [];
  });
  const passed = rides.flatMap((ride, index) =>
    rideLandmarks(ride).map(({ name, location, isPassing }, order) => ({
      id: `ride:${index}:${order}`,
      step: { kind: "ride", index } as JourneyMapStep,
      isPassing,
      name,
      location,
    })),
  );
  return [...stops, ...passed].filter(({ location }) =>
    validCoordinate(location),
  );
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
      zIndex={MARKER_LAYER.start}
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
  /** What the last camera fit must show, until the camera has stopped. */
  const fittedPoints = useRef<ItineraryCoordinate[] | null>(null);
  const labels = useMemo(() => journeyLabels(itinerary), [itinerary]);
  /** Which side of its stop each bubble uses, or null when it has no space. */
  const [bubbleSides, setBubbleSides] = useState<
    Record<string, BubbleSide | null>
  >({});
  const landmarks = useMemo(
    () => journeyLandmarks(labels, itinerary.ride_legs),
    [labels, itinerary],
  );
  const selectedLandmarks = useMemo(
    () =>
      landmarks
        .filter(({ step }) => isSameStep(step, selectedStep))
        // The place to get ready is the most useful name, so it is placed first.
        .sort(
          (first, second) => Number(first.isPassing) - Number(second.isPassing),
        ),
    [landmarks, selectedStep],
  );
  /** Where the names of the selected step's landmarks go, once they have space. */
  const [landmarkPlaces, setLandmarkPlaces] = useState<
    Record<string, LandmarkAnchor | null>
  >({});
  /** The landmark that the passenger tapped for its name, which shows even without free space. */
  const [namedLandmark, setNamedLandmark] = useState<string | null>(null);
  /** The arrows that fit on each ride's line at the current zoom. */
  const [arrows, setArrows] = useState<ItineraryCoordinate[][][]>([]);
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
  const moveTo = useCallback(
    (points: ItineraryCoordinate[]) => {
      fittedPoints.current = points;
      map.current?.fitToCoordinates(points, {
        edgePadding: padding,
        animated: true,
      });
    },
    [padding],
  );
  const overview = useCallback(
    () =>
      moveTo([
        itinerary.origin,
        itinerary.destination,
        ...itinerary.ride_legs.flatMap((r) => [
          accessPoint(r.boarding),
          ...r.geometry,
          accessPoint(r.alighting),
        ]),
      ]),
    [itinerary, moveTo],
  );
  /**
   * Android can stop a camera animation early, which leaves the destination
   * behind the card above the map. Move once more, without an animation to stop.
   */
  const finishMove = useCallback(async () => {
    const points = fittedPoints.current;
    fittedPoints.current = null;
    if (!points || !map.current?.pointForCoordinate) return;
    const latitudes = points.map(({ latitude }) => latitude);
    const longitudes = points.map(({ longitude }) => longitude);
    try {
      const [topLeft, bottomRight] = await Promise.all([
        map.current.pointForCoordinate({
          latitude: Math.max(...latitudes),
          longitude: Math.min(...longitudes),
        }),
        map.current.pointForCoordinate({
          latitude: Math.min(...latitudes),
          longitude: Math.max(...longitudes),
        }),
      ]);
      // A newer move has its own check.
      if (fittedPoints.current) return;
      const isInView =
        topLeft.x >= PIN_BOX.width / 2 &&
        topLeft.y >= headerBottom + PIN_BOX.above &&
        bottomRight.x <= size.width - PIN_BOX.width / 2 &&
        bottomRight.y <= size.height - sheetHeight;
      if (!isInView)
        map.current?.fitToCoordinates(points, {
          edgePadding: padding,
          animated: false,
        });
    } catch {
      /* The map can close before it answers. */
    }
  }, [size, headerBottom, sheetHeight, padding]);
  useEffect(() => {
    if (!ready || !size.width || size.height - headerBottom - sheetHeight < 160)
      return;
    let points: ItineraryCoordinate[] | undefined;
    if (selectedStep?.kind === "ride")
      points = itinerary.ride_legs[selectedStep.index]?.geometry;
    else if (selectedStep?.kind === "arrival") points = [itinerary.destination];
    else if (selectedWalkLine?.length) points = selectedWalkLine;
    if (points)
      points = [
        ...points,
        ...selectedLandmarks.map(({ location }) => location),
      ];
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
        moveTo(focus);
      } else overview();
    };
    // The camera is about to move elsewhere.
    fittedPoints.current = null;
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
    selectedLandmarks,
    moveTo,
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
      const projected = await Promise.all(
        corners.map((corner) => map.current!.pointForCoordinate(corner)),
      );
      if (version !== projectionVersion.current) return;
      const project = screenProjector(corners, projected);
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
      const unproject = screenUnprojector(corners, projected);
      const stopPoints = labels.map((label) =>
        project(accessPoint(label.access)),
      );
      setArrows(
        itinerary.ride_legs.map((ride) =>
          unproject && validItineraryPath(ride.geometry)
            ? routeArrows(ride.geometry.map(project), {
                visible,
                avoid: stopPoints,
              }).map((arrow) => arrow.map(unproject))
            : [],
        ),
      );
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
      const names = selectedLandmarks.map((landmark) => ({
        point: project(landmark.location),
        ...landmarkSize(landmark.name, true),
        pin: landmark.isPassing ? PASSING_PIN : undefined,
        // The steps already name the places a ride passes.
        isUnnamed: landmark.isPassing && landmark.id !== namedLandmark,
        // The place to get ready is always near the line, and its name matters most.
        canCoverRide: selectedStep?.kind === "ride" && !landmark.isPassing,
      }));
      const sides = arrangeBubbles(bubbles, {
        dots: [...stops, ...names.filter(({ pin }) => pin).map(landmarkPinBox)],
        landmarks: names.filter(({ pin }) => !pin).map(landmarkPinBox),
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
      const places = placeLandmarks(names, {
        covers,
        line,
        visible,
      });
      setLandmarkPlaces(
        Object.fromEntries(
          selectedLandmarks.map(({ id }, index) => [id, places[index]]),
        ),
      );
    } catch {
      /* Keep labels usable if native projection is not ready. */
    }
  }, [
    labels,
    selectedLandmarks,
    namedLandmark,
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
      onRegionChangeComplete={(_, details) => {
        // Never undo the passenger's own move.
        if (details?.isGesture) fittedPoints.current = null;
        else void finishMove();
        void reduceOverlap();
      }}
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
      {itinerary.ride_legs.flatMap((ride, index) => {
        if (!validItineraryPath(ride.geometry)) return [];
        const isFaded =
          selectedStep?.kind === "ride" && selectedStep.index !== index;
        // Unused arrows wait at the start of the ride, because every line must stay mounted.
        return Array.from({ length: ROUTE_ARROWS.perRide }, (_, slot) => {
          const arrow = arrows[index]?.[slot];
          return (
            <Polyline
              key={`arrow:${index}:${slot}`}
              testID={`ride-arrow-${index}`}
              coordinates={arrow ?? [ride.geometry[0], ride.geometry[0]]}
              strokeColor={arrow && !isFaded ? "#FFFFFF" : "transparent"}
              strokeWidth={ARROW_LINE_WIDTH}
              lineCap="round"
              lineJoin="round"
              zIndex={LINE_LAYER.arrow}
            />
          );
        });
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
      {landmarks.map(({ id, step, name, location, isPassing }) => (
        <LandmarkMarker
          key={`landmark:${id}`}
          name={name}
          location={location}
          visible={isSameStep(step, selectedStep)}
          quiet={isPassing}
          hasBacking
          zIndex={isPassing ? MARKER_LAYER.passing : MARKER_LAYER.landmark}
          nameZIndex={MARKER_LAYER.landmark}
          anchor={
            isPassing && id !== namedLandmark
              ? null
              : (landmarkPlaces[id] ??
                (id === namedLandmark ? { x: 0.5, y: 1 } : null))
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
