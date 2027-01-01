import { fireEvent, render } from "@testing-library/react-native";

import ArrivalLandmarkGuidance from "../ArrivalLandmarkGuidance";

const landmark = (access_directions: string) => ({
  id: 12,
  name: "Roadside reference",
  latitude: 10.3,
  longitude: 123.9,
  access_directions,
});
const LONG =
  "Walk toward the chapel.\nLook for the bakery.\nOur entrance is green.";

/** Report how many lines the text takes on this phone. */
const layout = (count: number) => ({
  nativeEvent: { lines: Array(count).fill({ text: "A rendered line" }) },
});

it("shows short directions in full with their starting point", async () => {
  const screen = await render(
    <ArrivalLandmarkGuidance
      landmark={landmark("Follow the lane to the green gate.")}
    />,
  );
  const text = screen.getByText("Follow the lane to the green gate.");
  await fireEvent(text, "textLayout", layout(2));
  expect(screen.getByText("Directions from the merchant")).toBeTruthy();
  expect(screen.getByText("From Roadside reference")).toBeTruthy();
  expect(screen.queryByText("Read more")).toBeNull();
  expect(screen.queryByText("Access notes")).toBeNull();
});

it("previews long directions and opens them as the merchant wrote them", async () => {
  const screen = await render(
    <ArrivalLandmarkGuidance landmark={landmark(LONG)} />,
  );
  await fireEvent(screen.getByText(LONG), "textLayout", layout(3));
  expect(screen.getByText(LONG).props.numberOfLines).toBe(2);
  // The shortened text reports fewer lines, which must not open it again.
  await fireEvent(screen.getByText(LONG), "textLayout", layout(2));
  expect(screen.getByText(LONG).props.numberOfLines).toBe(2);
  expect(screen.queryByText("From Roadside reference")).toBeNull();

  await fireEvent.press(
    screen.getByRole("button", {
      name: "Read more of the merchant's directions",
    }),
  );
  for (const line of LONG.split("\n"))
    expect(screen.getByText(line).props.numberOfLines).toBeUndefined();
  expect(screen.getByText("From Roadside reference")).toBeTruthy();
  const less = screen.getByRole("button", {
    name: "Show less of the merchant's directions",
  });
  expect(less.props.accessibilityState.expanded).toBe(true);
  await fireEvent.press(less);
  expect(screen.getByText(LONG).props.numberOfLines).toBe(2);
});

it("starts closed again when the directions change", async () => {
  const screen = await render(
    <ArrivalLandmarkGuidance landmark={landmark(LONG)} />,
  );
  await fireEvent(screen.getByText(LONG), "textLayout", layout(3));
  await fireEvent.press(screen.getByText("Read more"));
  await screen.rerender(
    <ArrivalLandmarkGuidance landmark={landmark("Use the gate.")} />,
  );
  expect(screen.getByText("Use the gate.").props.numberOfLines).toBeUndefined();
  expect(screen.queryByText("Show less")).toBeNull();
});

it.each([
  ["Walking directions:\nUse the gate.", "Use the gate."],
  ["DIRECTIONS\n\n  Use the gate.  ", "Use the gate."],
  // These words are all the merchant wrote, or part of a real instruction.
  ["Walking directions", "Walking directions"],
  ["Directions: use the gate.", "Directions: use the gate."],
])("leaves out only a repeated label (%j)", async (directions, shown) => {
  const screen = await render(
    <ArrivalLandmarkGuidance landmark={landmark(directions)} />,
  );
  expect(screen.getByText(shown)).toBeTruthy();
});

it.each(["", " \n \t "])("hides blank directions (%j)", async (directions) => {
  const screen = await render(
    <ArrivalLandmarkGuidance landmark={landmark(directions)} />,
  );
  expect(screen.toJSON()).toBeNull();
});
