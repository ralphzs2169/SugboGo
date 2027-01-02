import {
  arrangeBubbles,
  boxesOverlap,
  journeyCorners,
  landmarkLines,
  landmarkNameSpace,
  landmarkPinBox,
  markerBox,
  PASSING_PIN,
  placeLandmark,
  placeLandmarks,
  regionWithLandmarks,
  ROUTE_ARROWS,
  routeArrows,
  sampleLine,
  screenProjector,
  screenUnprojector,
} from "../journeyMap.utils";

const start = { latitude: 10.3, longitude: 123.9 };
const move = (north: number, east: number) => ({
  latitude: start.latitude + north,
  longitude: start.longitude + east,
});

describe("journey map geometry", () => {
  it("projects a coordinate from three corners, even on a rotated map", () => {
    const corners = journeyCorners([start, move(0.02, 0.04)]);
    const project = screenProjector(corners, [
      { x: 100, y: 500 },
      { x: 100, y: 100 },
      { x: 300, y: 500 },
    ]);
    const point = project(move(0.01, 0.01));
    expect(point.x).toBeCloseTo(200);
    expect(point.y).toBeCloseTo(400);
    // A trip at a single point still has a usable area.
    const [southWest, southEast, northWest] = journeyCorners([start]);
    expect(southEast.longitude).toBeGreaterThan(southWest.longitude);
    expect(northWest.latitude).toBeGreaterThan(southWest.latitude);
  });

  describe("bubble placement", () => {
    const space = {
      dots: [],
      pictures: [],
      line: [],
      visible: { left: 0, right: 400, top: 0, bottom: 600 },
    };
    const point = { x: 200, y: 300 };
    const bubble = { point, width: 100, height: 26 };
    const line = sampleLine([point, { x: 200, y: 0 }]);

    it("keeps off the route", () => {
      expect(arrangeBubbles([bubble], space)).toEqual(["above"]);
      expect(arrangeBubbles([bubble], { ...space, line })).toEqual(["right"]);
    });

    it("keeps off pictures and inside the visible map", () => {
      const picture = markerBox({ x: 260, y: 320 }, { width: 36, above: 50 });
      expect(
        arrangeBubbles([bubble], { ...space, line, pictures: [picture] }),
      ).toEqual(["left"]);
      expect(
        arrangeBubbles([{ ...bubble, point: { x: 390, y: 20 } }], space),
      ).toEqual(["left"]);
    });

    it("covers a stop before the pin of a landmark, but is not left out", () => {
      const pin = landmarkPinBox({ point: { x: 200, y: 285 } });
      const surround = {
        ...space,
        // Every side is taken: the landmark is above, and a stop is below.
        landmarks: [pin],
        dots: [
          markerBox({ x: 200, y: 330 }, { width: 16, above: 8, below: 8 }),
        ],
        pictures: [
          markerBox({ x: 100, y: 320 }, { width: 36, above: 50 }),
          markerBox({ x: 300, y: 320 }, { width: 36, above: 50 }),
        ],
      };
      expect(arrangeBubbles([bubble], surround)).toEqual(["below"]);
      expect(
        arrangeBubbles([bubble], {
          ...surround,
          pictures: [
            ...surround.pictures,
            markerBox({ x: 200, y: 350 }, { width: 36, above: 20 }),
          ],
        }),
      ).toEqual(["above"]);
    });

    it("prefers covering a little of the route to running off the screen", () => {
      const nearEdge = { x: 345, y: 300 };
      const picture = markerBox({ x: 270, y: 320 }, { width: 36, above: 50 });
      const [side] = arrangeBubbles([{ ...bubble, point: nearEdge }], {
        ...space,
        pictures: [picture],
        line: sampleLine([nearEdge, { x: 345, y: 0 }]),
      });
      expect(side).toBe("below");
      const [covering] = arrangeBubbles([{ ...bubble, point: nearEdge }], {
        ...space,
        pictures: [picture],
        line: sampleLine([
          { x: 345, y: 0 },
          { x: 345, y: 600 },
        ]),
      });
      expect(covering).toBe("above");
    });

    it("moves one bubble to make room for another", () => {
      // The second bubble only fits on the left, where the first would be above.
      const first = { ...bubble, point: { x: 230, y: 335 } };
      const second = { ...bubble, point: { x: 350, y: 300 } };
      const route = sampleLine([
        { x: 350, y: 0 },
        { x: 350, y: 600 },
      ]);
      const [firstSide, secondSide] = arrangeBubbles([first, second], {
        ...space,
        line: route,
      });
      expect(secondSide).toBe("left");
      expect(firstSide).not.toBe("above");
    });

    it("leaves out a bubble without space unless it is open", () => {
      const crowd = Array.from({ length: 5 }, () => bubble);
      const sides = arrangeBubbles(crowd, space);
      expect(sides.filter((side) => side === null)).toHaveLength(1);
      expect(new Set(sides).size).toBe(5);
      const covered = {
        ...space,
        pictures: [markerBox(point, { width: 400, above: 300, below: 300 })],
      };
      expect(arrangeBubbles([bubble], covered)).toEqual([null]);
      expect(
        arrangeBubbles([{ ...bubble, required: true }], covered),
      ).not.toEqual([null]);
    });
  });

  describe("landmark names", () => {
    const visible = { left: 0, right: 400, top: 0, bottom: 600 };
    const landmark = { point: { x: 200, y: 300 }, width: 80, height: 18 };
    const above = markerBox({ x: 200, y: 255 }, { width: 100, above: 30 });
    const space = { covers: [], line: [], visible };

    it("gives way to a stop bubble and to the route", () => {
      expect(placeLandmark(landmark, space)).toEqual({ x: 0.5, y: 1 });
      expect(placeLandmark(landmark, { ...space, covers: [above] })).toEqual({
        x: 0,
        y: 0.5,
      });
      expect(
        placeLandmark(landmark, {
          ...space,
          covers: [above],
          line: sampleLine([
            { x: 200, y: 280 },
            { x: 400, y: 280 },
          ]),
        }),
      ).toEqual({ x: 1, y: 0.5 });
    });

    it("slides away from the screen edge", () => {
      const left = markerBox({ x: 300, y: 340 }, { width: 100, above: 80 });
      expect(
        placeLandmark(
          { ...landmark, point: { x: 365, y: 300 } },
          { ...space, covers: [left] },
        ),
      ).toBeNull();
      expect(
        placeLandmark({ ...landmark, point: { x: 365, y: 300 } }, space),
      ).toEqual({ x: 1, y: 0.5 });
    });

    it("leaves out a name without free space", () => {
      const covers = [
        markerBox(landmark.point, { width: 300, above: 100, below: 100 }),
      ];
      expect(placeLandmark(landmark, { ...space, covers })).toBeNull();
    });

    it("keeps the names of several landmarks off each other", () => {
      const beside = { ...landmark, point: { x: 210, y: 300 } };
      const [first, second] = placeLandmarks([landmark, beside], {
        covers: [],
        visible,
      });
      expect(first).toEqual({ x: 0.5, y: 1 });
      expect(second).toEqual({ x: 0, y: 0.5 });
      expect(
        placeLandmarks(Array(6).fill(landmark), { covers: [], visible }),
      ).toContain(null);
    });

    it("keeps a name off the icon of a place that is not named", () => {
      const passed = {
        ...landmark,
        point: { x: 200, y: 250 },
        pin: PASSING_PIN,
        isUnnamed: true,
      };
      expect(
        placeLandmarks([landmark, passed], { covers: [], visible }),
      ).toEqual([{ x: 0, y: 0.5 }, null]);
    });

    it("raises a name that would touch the small icon next to its own pin", () => {
      // The business covers the left, a bubble the space below, a passed place the right.
      const business = markerBox({ x: 175, y: 305 }, { width: 36, above: 50 });
      const passed = {
        ...landmark,
        point: { x: 246, y: 280 },
        pin: PASSING_PIN,
        isUnnamed: true,
      };
      const below = markerBox(landmark.point, {
        width: 300,
        above: 0,
        below: 60,
      });
      const [anchor] = placeLandmarks([landmark, passed], {
        covers: [business, below],
        visible,
      });
      expect(anchor).toEqual({ x: 0.5, y: 1, lift: 14 });
      expect(landmarkNameSpace(anchor!).bottom).toBe(
        landmarkNameSpace({ x: 0.5, y: 1 }).bottom + 14,
      );
      // Above the business, it would read as the name of the business.
      expect(
        placeLandmarks([landmark], {
          covers: [markerBox(landmark.point, { width: 36, above: 50 }), below],
          visible,
        })[0]?.lift,
      ).toBeUndefined();
    });

    it("covers the route line only when allowed and nothing else is free", () => {
      const line = sampleLine([
        { x: 20, y: 300 },
        { x: 380, y: 300 },
      ]);
      const covered = [-60, -45, -30, -15, 0, 15, 30, 45, 60].flatMap(
        (offset) =>
          sampleLine([
            { x: 0, y: 300 + offset },
            { x: 400, y: 300 + offset },
          ]),
      );
      const space = { covers: [], visible };
      expect(placeLandmarks([landmark], { ...space, line: covered })).toEqual([
        null,
      ]);
      expect(
        placeLandmarks([{ ...landmark, canCoverRide: true }], {
          ...space,
          line: covered,
        }),
      ).toEqual([{ x: 0.5, y: 1 }]);
      // Free space beside the line still comes first.
      expect(
        placeLandmarks([{ ...landmark, canCoverRide: true }], {
          ...space,
          line,
        }),
      ).toEqual(placeLandmarks([landmark], { ...space, line }));
    });

    it("places a name level with the small icon of a passed landmark", () => {
      const passed = { ...landmark, pin: PASSING_PIN };
      expect(landmarkPinBox(passed)).toEqual({
        left: 190,
        right: 210,
        top: 290,
        bottom: 310,
      });
      // The icon's middle is on the place, so a name beside it needs no raising.
      expect(landmarkNameSpace({ x: 0, y: 0.5 }, PASSING_PIN)).toEqual({
        left: 12,
        right: 0,
        top: 0,
        bottom: 0,
      });
      expect(landmarkNameSpace({ x: 0.5, y: 0 }, PASSING_PIN).top).toBe(12);
      expect(landmarkNameSpace({ x: 0.5, y: 1 }, PASSING_PIN).bottom).toBe(12);
    });

    it("lets the name to get ready cover a passed place, but not the other way", () => {
      const passed = [170, 200, 230].flatMap((x) =>
        [255, 280, 310].map((y) => ({
          point: { x, y },
          width: 80,
          height: 18,
          pin: PASSING_PIN,
        })),
      );
      const space = {
        covers: [],
        visible: { ...visible, left: 120, right: 280 },
      };
      const ready = { ...landmark, canCoverRide: true };
      expect(placeLandmarks([landmark, ...passed], space)[0]).toBeNull();
      expect(placeLandmarks([ready, ...passed], space)[0]).toEqual({
        x: 0.5,
        y: 1,
      });
    });

    it("covers a passed place before it covers the route", () => {
      const ready = { ...landmark, canCoverRide: true };
      // The route leaves only the space above free, where a passed place is.
      const line = sampleLine([
        { x: 0, y: 290 },
        { x: 400, y: 290 },
      ]);
      const passed = {
        ...landmark,
        point: { x: 200, y: 250 },
        pin: PASSING_PIN,
      };
      const below = markerBox(landmark.point, {
        width: 300,
        above: 0,
        below: 60,
      });
      const [anchor] = placeLandmarks([ready, passed], {
        covers: [below],
        line,
        visible,
      });
      expect(anchor).toEqual({ x: 0.5, y: 1 });
    });

    it("zooms out only for landmarks outside the usual view", () => {
      const place = { latitude: 10.3, longitude: 123.9 };
      const near = { latitude: 10.3005, longitude: 123.9005 };
      const far = { latitude: 10.304, longitude: 123.9 };
      expect(regionWithLandmarks(place, [near]).latitudeDelta).toBe(0.006);
      const region = regionWithLandmarks(place, [near, far]);
      expect(region).toMatchObject(place);
      expect(region.latitudeDelta).toBeCloseTo(0.02);
    });

    it("splits long names into two even lines", () => {
      expect(landmarkLines("Town Market")).toEqual(["Town Market"]);
      expect(landmarkLines("Kamputhaw Barangay Hall")).toEqual([
        "Kamputhaw",
        "Barangay Hall",
      ]);
      expect(landmarkLines("Marketmarketmarket")).toHaveLength(1);
    });
  });

  it("turns screen positions back into coordinates", () => {
    const corners = journeyCorners([start, move(0.02, 0.04)]);
    const points = [
      { x: 100, y: 500 },
      { x: 100, y: 100 },
      { x: 300, y: 500 },
    ];
    const place = move(0.013, 0.007);
    const result = screenUnprojector(corners, points)!(
      screenProjector(corners, points)(place),
    );
    expect(result.latitude).toBeCloseTo(place.latitude, 8);
    expect(result.longitude).toBeCloseTo(place.longitude, 8);
    const unsized = points.map(() => ({ x: 0, y: 0 }));
    expect(screenUnprojector(corners, unsized)).toBeNull();
  });

  describe("route arrows", () => {
    const visible = { left: 0, right: 400, top: 0, bottom: 800 };
    const arrowsOn = (
      line: { x: number; y: number }[],
      avoid: { x: number; y: number }[] = [],
    ) => routeArrows(line, { visible, avoid });

    it("point the way the line is traveled", () => {
      const line = [
        { x: 20, y: 300 },
        { x: 380, y: 300 },
      ];
      const east = arrowsOn(line);
      expect(east.length).toBeGreaterThan(4);
      for (const [left, tip, right] of east) {
        expect(tip.x).toBeGreaterThan(left.x);
        expect(tip.y).toBeCloseTo(300);
        expect(left.y - 300).toBeCloseTo(300 - right.y);
      }
      for (const [left, tip] of arrowsOn([...line].reverse()))
        expect(tip.x).toBeLessThan(left.x);
    });

    it("stay on the visible line, off the stops, and within the limit", () => {
      const long = arrowsOn([
        { x: 200, y: -4000 },
        { x: 200, y: 4000 },
      ]);
      expect(long.length).toBeLessThanOrEqual(ROUTE_ARROWS.perRide);
      for (const [, tip] of long) {
        expect(tip.y).toBeGreaterThan(-5);
        expect(tip.y).toBeLessThan(805);
      }
      const stop = { x: 50, y: 300 };
      for (const [, tip] of arrowsOn([stop, { x: 380, y: 300 }], [stop]))
        expect(tip.x - stop.x).toBeGreaterThan(ROUTE_ARROWS.clearance - 5);
    });

    it("do not cross where a route returns on the same street", () => {
      const tips = arrowsOn([
        { x: 20, y: 300 },
        { x: 380, y: 300 },
        { x: 380, y: 302 },
        { x: 20, y: 302 },
      ]).map(([, tip]) => tip);
      tips.forEach((tip, index) =>
        tips
          .slice(index + 1)
          .forEach((other) =>
            expect(
              Math.hypot(tip.x - other.x, tip.y - other.y),
            ).toBeGreaterThan(10),
          ),
      );
    });

    it("leave out lines too short for an arrow", () => {
      expect(arrowsOn([{ x: 20, y: 300 }])).toEqual([]);
      expect(
        arrowsOn([
          { x: 20, y: 300 },
          { x: 30, y: 300 },
        ]),
      ).toEqual([]);
    });
  });

  it("detects a label covering a nearby pin", () => {
    const label = markerBox({ x: 100, y: 100 }, { width: 160, above: 86 });
    const pin = { width: 36, above: 50 };
    expect(boxesOverlap(label, markerBox({ x: 100, y: 120 }, pin))).toBe(true);
    expect(boxesOverlap(label, markerBox({ x: 100, y: 160 }, pin))).toBe(false);
    expect(boxesOverlap(label, markerBox({ x: 210, y: 100 }, pin))).toBe(false);
  });
});
