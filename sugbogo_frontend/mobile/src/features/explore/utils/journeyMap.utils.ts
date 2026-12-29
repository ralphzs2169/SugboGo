import type { ItineraryCoordinate } from "../types/experimentalItinerary.types";

const METERS_PER_DEGREE = 111_320;
/** Read the direction across this distance so that a small bend does not turn an arrow. */
const DIRECTION_SPAN_METERS = 30;
const ARROW_COUNT = 4;
/** Keep a projection usable for trips that are almost a single point. */
const MIN_CORNER_SPAN_DEGREES = 0.002;
const LINE_SAMPLE_PIXELS = 8;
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

/** Measure from one point to another in meters east and north, for short distances. */
function offsetMeters(from: ItineraryCoordinate, to: ItineraryCoordinate) {
  const latitude = ((from.latitude + to.latitude) / 2) * (Math.PI / 180);
  return {
    east:
      (to.longitude - from.longitude) * METERS_PER_DEGREE * Math.cos(latitude),
    north: (to.latitude - from.latitude) * METERS_PER_DEGREE,
  };
}

/** Prepare a path for lookups by distance traveled. */
function measurePath(path: ItineraryCoordinate[]) {
  const distances = [0];
  for (let index = 1; index < path.length; index += 1) {
    const { east, north } = offsetMeters(path[index - 1], path[index]);
    distances.push(distances[index - 1] + Math.hypot(east, north));
  }
  const length = distances[distances.length - 1];
  const at = (meters: number): ItineraryCoordinate => {
    const target = Math.min(Math.max(meters, 0), length);
    const end = Math.max(
      1,
      distances.findIndex((distance) => distance >= target),
    );
    const span = distances[end] - distances[end - 1];
    const share = span > 0 ? (target - distances[end - 1]) / span : 0;
    const [from, to] = [path[end - 1], path[end]];
    return {
      latitude: from.latitude + (to.latitude - from.latitude) * share,
      longitude: from.longitude + (to.longitude - from.longitude) * share,
    };
  };
  return { length, at };
}

/** Space arrows evenly along a ride, pointing the way the jeepney travels. */
export function rideDirectionArrows(path: ItineraryCoordinate[]) {
  const { length, at } = measurePath(path);
  if (!length) return [];
  return Array.from({ length: ARROW_COUNT }, (_, index) => {
    const meters = (length * (index + 0.5)) / ARROW_COUNT;
    const { east, north } = offsetMeters(
      at(meters - DIRECTION_SPAN_METERS / 2),
      at(meters + DIRECTION_SPAN_METERS / 2),
    );
    return {
      coordinate: at(meters),
      /** Clockwise degrees from north. */
      bearing: ((Math.atan2(east, north) * 180) / Math.PI + 360) % 360,
    };
  });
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

type Bubble = {
  point: ScreenPoint;
  width: number;
  height: number;
  /** Show it even when it has no free space. */
  required?: boolean;
};

function bubbleBox({ point, width, height }: Bubble, side: BubbleSide) {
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
      const box = bubbleBox(bubble, side);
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
