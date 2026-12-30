import { fireEvent, render } from "@testing-library/react-native";

import LandmarksNearby from "../LandmarksNearby";

jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));

const church = {
  name: "Church",
  latitude: 10.31,
  longitude: 123.9,
  is_arrival_point: false,
  access_directions: "Take the alley on the left.",
};
const market = {
  ...church,
  name: "Market",
  is_arrival_point: true,
  access_directions: "Enter the green gate.",
};
const school = { ...church, name: "School", access_directions: "" };

describe("landmarks nearby", () => {
  it("lists the arrival landmark first and shows names without notes plainly", async () => {
    const screen = await render(
      <LandmarksNearby landmarks={[church, market, school]} />,
    );
    expect(
      screen.getAllByText(/^(Church|Market|School)$/).map((node) => node.props.children),
    ).toEqual(["Market", "Church", "School"]);
    expect(screen.getAllByText("Jeepney arrival")).toHaveLength(1);
    expect(screen.getByText("Take the alley on the left.")).toBeTruthy();
    expect(screen.getByText("Enter the green gate.")).toBeTruthy();
    expect(screen.queryByText(/not provided/i)).toBeNull();
  });

  it.each([undefined, []])("hides the section without landmarks", async (value) => {
    const screen = await render(<LandmarksNearby landmarks={value} />);
    expect(screen.queryByText("Landmarks nearby")).toBeNull();
  });

  it("shortens a long note behind Read more", async () => {
    const screen = await render(<LandmarksNearby landmarks={[church]} />);
    const note = screen.getByText(church.access_directions);
    expect(screen.queryByText("Read more")).toBeNull();
    await fireEvent(note, "textLayout", {
      nativeEvent: { lines: [1, 2, 3, 4] },
    });
    expect(screen.getByText(church.access_directions)).toHaveProp(
      "numberOfLines",
      3,
    );
    await fireEvent.press(
      screen.getByRole("button", { name: "Read more directions from Church" }),
    );
    expect(screen.getByText("Show less")).toBeTruthy();
    expect(
      screen.getByText(church.access_directions).props.numberOfLines,
    ).toBeUndefined();
  });
});
