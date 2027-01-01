import type { ItineraryCoordinate } from "../types/experimentalItinerary.types";

/** Keep a projection usable for trips that are almost a single point. */
const MIN_CORNER_SPAN_DEGREES = 0.002;
const LINE_SAMPLE_PIXELS = 8;
/**
 * Where a landmark's name can go, best first. The anchor is the point of the
 * label that faces the landmark, so a label can also slide away from an edge.
 */
const LANDMARK_ANCHORS = [
  { x: 0.5, y: 1 },
  { x: 0, y: 0.5 },
  { x: 1, y: 0.5 },
  { x: 0.5, y: 0 },
  { x: 0.1, y: 1 },
  { x: 0.9, y: 1 },
  { x: 0.1, y: 0 },
  { x: 0.9, y: 0 },
];
/** The landmark's round icon and the stand that points at its exact place. */
export const LANDMARK_PIN = { size: 28, stand: 6 };
const LANDMARK_GAP = 2;
/** Keeps names off the full width of a route line. */
const LINE_CLEARANCE = 6;
const LANDMARK_LINE_LENGTH = 14;
/** Space between a stop and its bubble, which holds the pointer. */
export const BUBBLE_GAP = 14;
const BUBBLE_SIDES = ["above", "right", "left", "below"] as const;
/** What a bubble's position costs. A line costs one for each sampled point it hides. */
const BUBBLE_COST = {
  /** For each pixel cut off, so that a small overhang beats a hidden bubble. */
  outsidePixel: 2,
  coveredDot: 60,
  leftOut: 120,
  coveredPicture: 150,
  coveredBubble: 1_000,
};

export type BubbleSide = (typeof BUBBLE_SIDES)[number];
export type ScreenPoint = { x: number; y: number };
export type ScreenBox = {
  left: number;
  right: number;
  top: number;
  bottom: number;
};

export function validCoordinate({ latitude, longitude }: ItineraryCoordinate) {
  return (
    Number.isFinite(latitude) &&
    Math.abs(latitude) <= 90 &&
    Number.isFinite(longitude) &&
    Math.abs(longitude) <= 180
  );
}

/** Choose three corners around a trip: south-west, south-east, and north-west. */
export function journeyCorners(points: ItineraryCoordinate[]) {
  const latitudes = points.map((point) => point.latitude);
  const longitudes = points.map((point) => point.longitude);
  const south = Math.min(...latitudes);
  const west = Math.min(...longitudes);
  const north = Math.max(...latitudes, south + MIN_CORNER_SPAN_DEGREES);
  const east = Math.max(...longitudes, west + MIN_CORNER_SPAN_DEGREES);
  return [
    { latitude: south, longitude: west },
    { latitude: south, longitude: east },
    { latitude: north, longitude: west },
  ];
}

/** Place any coordinate on screen from three projected corners, without asking the map for each. */
export function screenProjector(
  corners: ItineraryCoordinate[],
  [origin, east, north]: ScreenPoint[],
) {
  const [start, eastCorner, northCorner] = corners;
  return ({ latitude, longitude }: ItineraryCoordinate): ScreenPoint => {
    const across =
      (longitude - start.longitude) / (eastCorner.longitude - start.longitude);
    const up =
      (latitude - start.latitude) / (northCorner.latitude - start.latitude);
    return {
      x: origin.x + across * (east.x - origin.x) + up * (north.x - origin.x),
      y: origin.y + across * (east.y - origin.y) + up * (north.y - origin.y),
    };
  };
}

/** Add points along a line on screen so that long straight parts are not missed. */
export function sampleLine(line: ScreenPoint[]) {
  return line.flatMap((point, index) => {
    const next = line[index + 1];
    if (!next) return [point];
    const steps = Math.max(
      1,
      Math.ceil(
        Math.hypot(next.x - point.x, next.y - point.y) / LINE_SAMPLE_PIXELS,
      ),
    );
    return Array.from({ length: steps }, (_, step) => ({
      x: point.x + ((next.x - point.x) * step) / steps,
      y: point.y + ((next.y - point.y) * step) / steps,
    }));
  });
}

/** Describe the area around a map point that a marker covers. */
export function markerBox(
  { x, y }: ScreenPoint,
  { width, above, below = 0 }: { width: number; above: number; below?: number },
): ScreenBox {
  return {
    left: x - width / 2,
    right: x + width / 2,
    top: y - above,
    bottom: y + below,
  };
}

export function boxesOverlap(first: ScreenBox, second: ScreenBox) {
  return (
    first.left < second.right &&
    second.left < first.right &&
    first.top < second.bottom &&
    second.top < first.bottom
  );
}

type Label = { point: ScreenPoint; width: number; height: number };
type Bubble = Label & {
  /** Show it even when it has no free space. */
  required?: boolean;
};

/** Find the area that a label covers beside its point. */
export function labelBox(
  { point, width, height }: Label,
  side: BubbleSide,
): ScreenBox {
  const x = {
    above: point.x - width / 2,
    below: point.x - width / 2,
    left: point.x - BUBBLE_GAP - width,
    right: point.x + BUBBLE_GAP,
  }[side];
  const y = {
    above: point.y - BUBBLE_GAP - height,
    below: point.y + BUBBLE_GAP,
    left: point.y - height / 2,
    right: point.y - height / 2,
  }[side];
  return { left: x, right: x + width, top: y, bottom: y + height };
}

/**
 * Put each bubble on the side of its stop that covers the least.
 *
 * A trip has at most four bubbles, so every combination is compared. A bubble
 * without good space is left out: its result is null and its stop keeps the dot.
 */
export function arrangeBubbles(
  bubbles: Bubble[],
  {
    dots,
    pictures,
    line,
    visible,
  }: {
    dots: ScreenBox[];
    /** Places that must stay readable, such as the destination's picture. */
    pictures: ScreenBox[];
    line: ScreenPoint[];
    visible: ScreenBox;
  },
): (BubbleSide | null)[] {
  const choices = bubbles.map((bubble) => {
    const sides = BUBBLE_SIDES.map((side) => {
      const box = labelBox(bubble, side);
      const count = (boxes: ScreenBox[]) =>
        boxes.filter((other) => boxesOverlap(box, other)).length;
      const outside =
        Math.max(0, visible.left - box.left) +
        Math.max(0, box.right - visible.right) +
        Math.max(0, visible.top - box.top) +
        Math.max(0, box.bottom - visible.bottom);
      const cost =
        count(dots) * BUBBLE_COST.coveredDot +
        count(pictures) * BUBBLE_COST.coveredPicture +
        outside * BUBBLE_COST.outsidePixel +
        line.filter(
          ({ x, y }) =>
            x > box.left && x < box.right && y > box.top && y < box.bottom,
        ).length;
      return { side, box, cost };
    });
    return bubble.required
      ? sides
      : [...sides, { side: null, box: null, cost: BUBBLE_COST.leftOut }];
  });
  let best: { cost: number; sides: (BubbleSide | null)[] } = {
    cost: Infinity,
    sides: [],
  };
  const compare = (
    cost: number,
    sides: (BubbleSide | null)[],
    boxes: ScreenBox[],
  ) => {
    if (cost >= best.cost) return;
    if (sides.length === bubbles.length) {
      best = { cost, sides };
      return;
    }
    for (const { side, box, cost: added } of choices[sides.length]) {
      const covered = box
        ? boxes.filter((other) => boxesOverlap(box, other)).length
        : 0;
      compare(
        cost + added + covered * BUBBLE_COST.coveredBubble,
        [...sides, side],
        box ? [...boxes, box] : boxes,
      );
    }
  };
  compare(0, [], []);
  return best.sides;
}

/** Split a long landmark name into two lines of similar length. */
export function landmarkLines(name: string): string[] {
  const words = name.split(" ");
  if (name.length <= LANDMARK_LINE_LENGTH || words.length < 2) return [name];
  const splits = words
    .slice(1)
    .map((_, index) => [
      words.slice(0, index + 1).join(" "),
      words.slice(index + 1).join(" "),
    ]);
  const longest = (lines: string[]) =>
    Math.max(...lines.map((line) => line.length));
  return splits.reduce((best, lines) =>
    longest(lines) < longest(best) ? lines : best,
  );
}

/** Leave space around a landmark's name for the pin that it sits next to. */
export function landmarkNameSpace({ x, y }: { x: number; y: number }) {
  const { size, stand } = LANDMARK_PIN;
  const beside = size / 2 + LANDMARK_GAP;
  return {
    left: x === 0 ? beside : 0,
    right: x === 1 ? beside : 0,
    top: y === 0 ? LANDMARK_GAP : 0,
    // A name beside the pin is raised to the middle of the round icon.
    bottom: y === 1 ? size + stand + LANDMARK_GAP : y ? size + stand * 2 : 0,
  };
}

/** Describe where a landmark's name goes when this point of it faces the pin. */
function landmarkNameBox(
  { point, width, height }: Label,
  anchor: { x: number; y: number },
): ScreenBox {
  const space = landmarkNameSpace(anchor);
  const left =
    point.x - (width + space.left + space.right) * anchor.x + space.left;
  const top =
    point.y - (height + space.top + space.bottom) * anchor.y + space.top;
  return { left, right: left + width, top, bottom: top + height };
}

/**
 * Choose which point of a landmark's name faces the landmark, or return null
 * when every place would cover something. The name only helps, so it gives way.
 */
export function placeLandmark(
  label: Label,
  {
    covers,
    line,
    visible,
  }: { covers: ScreenBox[]; line: ScreenPoint[]; visible: ScreenBox },
) {
  return (
    LANDMARK_ANCHORS.find((anchor) => {
      const box = landmarkNameBox(label, anchor);
      return (
        box.left >= visible.left &&
        box.right <= visible.right &&
        box.top >= visible.top &&
        box.bottom <= visible.bottom &&
        !covers.some((other) => boxesOverlap(box, other)) &&
        !line.some(
          ({ x, y }) =>
            x > box.left - LINE_CLEARANCE &&
            x < box.right + LINE_CLEARANCE &&
            y > box.top - LINE_CLEARANCE &&
            y < box.bottom + LINE_CLEARANCE,
        )
      );
    }) ?? null
  );
}

/**
 * Place the names of several landmarks, the most useful first, without overlaps.
 * With `canCoverLine`, a name without better space may go over the route line.
 */
export function placeLandmarks(
  labels: Label[],
  {
    covers,
    line = [],
    canCoverLine = false,
    visible,
  }: {
    covers: ScreenBox[];
    line?: ScreenPoint[];
    canCoverLine?: boolean;
    visible: ScreenBox;
  },
) {
  const { size, stand } = LANDMARK_PIN;
  const pins = labels.map(({ point }) =>
    markerBox(point, { width: size, above: size + stand }),
  );
  const names: ScreenBox[] = [];
  return labels.map((label, index) => {
    const space = {
      covers: [
        ...covers,
        ...pins.filter((_, other) => other !== index),
        ...names,
      ],
      visible,
    };
    const anchor =
      placeLandmark(label, { ...space, line }) ??
      (canCoverLine ? placeLandmark(label, { ...space, line: [] }) : null);
    if (anchor) names.push(landmarkNameBox(label, anchor));
    return anchor;
  });
}

/** Center a map on a place, zoomed out just enough to show its landmarks. */
export function regionWithLandmarks(
  { latitude, longitude }: ItineraryCoordinate,
  landmarks: ItineraryCoordinate[],
) {
  let latitudeDelta = 0.006;
  let longitudeDelta = 0.006;
  for (const landmark of landmarks) {
    const north = landmark.latitude - latitude;
    const east = Math.abs(landmark.longitude - longitude);
    // The destination card covers the top of the map, so the north needs more space.
    latitudeDelta = Math.max(
      latitudeDelta,
      north > 0 ? north * 5 : north * -2.5,
    );
    longitudeDelta = Math.max(longitudeDelta, east * 3);
  }
  return { latitude, longitude, latitudeDelta, longitudeDelta };
}
