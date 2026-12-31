import { fireEvent, render, within } from "@testing-library/react-native";

import LandmarksNearby from "../LandmarksNearby";

const mockPresent = jest.fn();
jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, right: 0, bottom: 0, left: 0 }),
}));
jest.mock("@/shared/utils/presentBottomSheet.utils", () => ({
  presentBottomSheet: () => mockPresent(),
}));
jest.mock("@gorhom/bottom-sheet", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require("react-native");
  return {
    BottomSheetBackdrop: View,
    BottomSheetModal: ({ children }: { children: React.ReactNode }) => (
      <View testID="landmarks-sheet">{children}</View>
    ),
    BottomSheetScrollView: View,
  };
});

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
  beforeEach(() => jest.clearAllMocks());

  it("names the arrival landmark in one line and opens the full list", async () => {
    const screen = await render(
      <LandmarksNearby landmarks={[church, market, school]} />,
    );
    await fireEvent.press(
      screen.getByRole("button", { name: "Near Market and 2 more" }),
    );
    expect(mockPresent).toHaveBeenCalledTimes(1);
    const sheet = within(screen.getByTestId("landmarks-sheet"));
    expect(
      sheet
        .getAllByText(/^(Church|Market|School)$/)
        .map((node) => node.props.children),
    ).toEqual(["Market", "Church", "School"]);
    expect(sheet.getAllByText("Jeepney arrival")).toHaveLength(1);
    expect(sheet.getByText("Take the alley on the left.")).toBeTruthy();
    expect(sheet.getByText("Enter the green gate.")).toBeTruthy();
  });

  it("opens the directions of a single landmark", async () => {
    const screen = await render(<LandmarksNearby landmarks={[church]} />);
    expect(screen.queryByText(/more$/)).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Near Church" }));
    expect(mockPresent).toHaveBeenCalledTimes(1);
  });

  it("offers nothing to open for a single landmark without directions", async () => {
    const screen = await render(<LandmarksNearby landmarks={[school]} />);
    expect(screen.getByLabelText("Near School")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByTestId("landmarks-sheet")).toBeNull();
  });

  it.each([undefined, []])("shows nothing without landmarks", async (value) => {
    const screen = await render(<LandmarksNearby landmarks={value} />);
    expect(screen.toJSON()).toBeNull();
  });
});
