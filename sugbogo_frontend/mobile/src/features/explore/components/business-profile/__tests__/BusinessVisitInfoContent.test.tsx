import { act, fireEvent, render } from "@testing-library/react-native";

import BusinessVisitInfoContent from "../BusinessVisitInfoContent";
import useUserLocation from "@/shared/hooks/useUserLocation";
import useDirectJourneys from "../../../hooks/useDirectJourneys";
import { Linking } from "react-native";
import Toast from "react-native-toast-message";

jest.mock("react-native-toast-message", () => ({ show: jest.fn() }));

jest.mock("@/shared/hooks/useUserLocation");
jest.mock("../BusinessVisitMapPreview", () => () => null);
jest.mock("../LandmarksSheet", () => () => null);
jest.mock("@/shared/utils/presentBottomSheet.utils", () => ({
  presentBottomSheet: jest.fn(),
}));
jest.mock("../../../hooks/useDirectJourneys");
jest.mock("expo-router", () => ({
  useIsFocused: () => true,
  useNavigation: () => ({ isFocused: () => true }),
}));
jest.mock("../../../assets/getting-there-icons/jeep-route-option.svg", () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { View } = require("react-native");

  return function MockJeepneyIcon() {
    return <View />;
  };
});
jest.mock(
  "../../../assets/getting-there-icons/route-map-option.svg",
  () => () => null,
);
jest.mock(
  "../../../assets/getting-there-icons/book-ride-option.svg",
  () => () => null,
);

const defaultProps = {
  location: {
    address: "123 Colon Street",
    city: "Cebu City",
    province: "Cebu",
    latitude: 10.3,
    longitude: 123.9,
  },
  operatingHours: [],
  contactNumber: "09171234567",
  email: null,
  website: null,
  onViewRoute: jest.fn(),
  onJeepneyGuide: jest.fn(),
  onRide: jest.fn(),
  isOwnBusiness: false,
};

describe("BusinessVisitInfoContent", () => {
  it.each(["success", "failure"])(
    "guards overlapping website presses and releases after %s",
    async (outcome) => {
      let succeed!: () => void;
      let fail!: (error: Error) => void;
      const firstHandoff = new Promise<void>((resolve, reject) => {
        succeed = resolve;
        fail = reject;
      });
      const open = jest
        .spyOn(Linking, "openURL")
        .mockImplementationOnce(() => firstHandoff)
        .mockResolvedValue(undefined);
      try {
        const screen = await render(
          <BusinessVisitInfoContent {...defaultProps} website="example.com" />,
        );
        const link = screen.getByRole("link", {
          name: "Open website: example.com",
        });
        await fireEvent.press(link);
        await fireEvent.press(link);
        expect(open).toHaveBeenCalledTimes(1);
        await act(async () => {
          if (outcome === "success") {
            succeed();
          } else {
            fail(new Error("Browser unavailable"));
          }
          await firstHandoff.catch(() => undefined);
        });
        expect(Toast.show).toHaveBeenCalledTimes(outcome === "failure" ? 1 : 0);
        await fireEvent.press(link);
        expect(open).toHaveBeenCalledTimes(2);
        expect(open).toHaveBeenLastCalledWith("https://example.com/");
      } finally {
        open.mockRestore();
      }
    },
  );

  it("opens a normalized merchant website and rejects unsupported schemes", async () => {
    const open = jest.spyOn(Linking, "openURL").mockResolvedValue(undefined);
    const screen = await render(
      <BusinessVisitInfoContent
        {...defaultProps}
        website="https://example.com/menu/"
      />,
    );
    await fireEvent.press(
      screen.getByRole("link", {
        name: "Open website: https://example.com/menu/",
      }),
    );
    // The row leaves out what people do not need to read.
    expect(screen.getByText("example.com/menu")).toBeTruthy();
    expect(open).toHaveBeenCalledWith("https://example.com/menu/");
    await screen.rerender(
      <BusinessVisitInfoContent
        {...defaultProps}
        website="javascript:alert(1)"
      />,
    );
    expect(screen.queryByRole("link")).toBeNull();
    expect(open).toHaveBeenCalledTimes(1);
    open.mockRestore();
  });

  it("calls and emails the business, and shows only the contacts it has", async () => {
    const open = jest
      .spyOn(Linking, "openURL")
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("No email app"));
    const screen = await render(
      <BusinessVisitInfoContent
        {...defaultProps}
        contactNumber="(032) 123-4567"
        email="hello@example.com"
      />,
    );
    await fireEvent.press(
      screen.getByRole("button", { name: "Call (032) 123-4567" }),
    );
    expect(open).toHaveBeenLastCalledWith("tel:0321234567");
    await fireEvent.press(
      screen.getByRole("button", { name: "Email hello@example.com" }),
    );
    expect(open).toHaveBeenLastCalledWith("mailto:hello@example.com");
    // The address stays readable when no app can open it.
    expect(Toast.show).toHaveBeenCalledWith(
      expect.objectContaining({ text2: "hello@example.com" }),
    );
    expect(screen.getByText("(032) 123-4567")).toBeTruthy();
    expect(screen.getByText("hello@example.com")).toBeTruthy();
    expect(screen.queryByRole("link")).toBeNull();
    await screen.rerender(
      <BusinessVisitInfoContent {...defaultProps} contactNumber="" />,
    );
    expect(screen.queryByText("Contact")).toBeNull();
    open.mockRestore();
  });

  it("puts the hours first and the barangay beside the city", async () => {
    const screen = await render(
      <BusinessVisitInfoContent
        {...defaultProps}
        location={{ ...defaultProps.location, barangay: "Lahug" }}
      />,
    );
    expect(screen.getByText("Lahug, Cebu City, Cebu")).toBeTruthy();
    const content = JSON.stringify(screen.toJSON());
    expect(content.indexOf("Hours unavailable")).toBeLessThan(
      content.indexOf("123 Colon Street"),
    );
  });

  it("announces the hours expansion state", async () => {
    const screen = await render(<BusinessVisitInfoContent {...defaultProps} />);
    const toggle = screen.getByRole("button", {
      name: "Show full business hours",
    });
    expect(toggle.props.accessibilityState.expanded).toBe(false);
    await fireEvent.press(toggle);
    expect(
      screen.getByRole("button", { name: "Hide full business hours" }).props
        .accessibilityState.expanded,
    ).toBe(true);
  });
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("shows contextual Route, Jeepney, and Ride actions", async () => {
    const screen = await render(<BusinessVisitInfoContent {...defaultProps} />);

    expect(screen.getByText("Road Route")).toBeTruthy();
    expect(screen.getByText("Jeepney")).toBeTruthy();
    expect(screen.getByText("Book a ride")).toBeTruthy();
    expect(useUserLocation).not.toHaveBeenCalled();
    expect(useDirectJourneys).not.toHaveBeenCalled();

    await fireEvent.press(screen.getByLabelText("View road route"));
    await fireEvent.press(screen.getByLabelText("Open jeepney guide"));
    await fireEvent.press(screen.getByLabelText("Choose a ride provider"));

    expect(defaultProps.onViewRoute).toHaveBeenCalled();
    expect(defaultProps.onJeepneyGuide).toHaveBeenCalled();
    expect(defaultProps.onRide).toHaveBeenCalled();
  });

  it("hides Explorer transportation actions for the business owner", async () => {
    const screen = await render(
      <BusinessVisitInfoContent {...defaultProps} isOwnBusiness />,
    );

    expect(screen.queryByLabelText("View road route")).toBeNull();
    expect(screen.queryByLabelText("Open jeepney guide")).toBeNull();
    expect(screen.queryByLabelText("Choose a ride provider")).toBeNull();
  });

  it("shows missing hours without claiming the business is closed", async () => {
    const screen = await render(<BusinessVisitInfoContent {...defaultProps} />);

    expect(screen.getByText("Hours unavailable")).toBeTruthy();
    expect(screen.queryByText("Closed")).toBeNull();
    expect(screen.queryByText("Open")).toBeNull();
  });

  it("places access context after location and before the three transport options", async () => {
    const screen = await render(
      <BusinessVisitInfoContent
        {...defaultProps}
        accessDirections="Use the blue gate."
      />,
    );
    expect(screen.getByRole("header", { name: "Access notes" })).toBeTruthy();
    expect(screen.getByText("Merchant-provided")).toBeTruthy();
    expect(screen.getByText("Use the blue gate.")).toBeTruthy();
    expect(screen.queryByText("How to reach us")).toBeNull();
    expect(
      screen.getAllByRole("button", {
        name: /View road route|Open jeepney guide|Choose a ride provider/,
      }),
    ).toHaveLength(3);
    expect(screen.queryByRole("button", { name: "Access notes" })).toBeNull();
    const content = JSON.stringify(screen.toJSON());
    expect(content.indexOf("123 Colon Street")).toBeLessThan(
      content.indexOf("Access notes"),
    );
    expect(content.indexOf("Access notes")).toBeLessThan(
      content.indexOf("How to get there"),
    );
  });

  it.each([undefined, "", " \n "])(
    "hides blank access context (%s)",
    async (directions) => {
      const screen = await render(
        <BusinessVisitInfoContent
          {...defaultProps}
          accessDirections={directions}
        />,
      );
      expect(screen.queryByText("Access notes")).toBeNull();
      expect(
        screen.getAllByRole("button", {
          name: /View road route|Open jeepney guide|Choose a ride provider/,
        }),
      ).toHaveLength(3);
    },
  );

  it("offers Read more only when access notes exceed the line preview", async () => {
    const directions = "Walk behind the chapel.\nUse the side gate.";
    const screen = await render(
      <BusinessVisitInfoContent
        {...defaultProps}
        accessDirections={directions}
      />,
    );
    expect(screen.queryByText("Read more")).toBeNull();
    await fireEvent(screen.getByText(directions), "textLayout", {
      nativeEvent: { lines: Array(5).fill({ text: "A rendered line" }) },
    });
    await fireEvent.press(screen.getByText("Read more"));
    expect(screen.getByText(directions).props.numberOfLines).toBeUndefined();
  });

  it("keeps merchant notes readable in saved visit details without transport", async () => {
    const screen = await render(
      <BusinessVisitInfoContent
        {...defaultProps}
        readOnly
        accessDirections="Walk behind the chapel."
      />,
    );
    expect(screen.getByText("Walk behind the chapel.")).toBeTruthy();
    expect(screen.getByText("Merchant-provided")).toBeTruthy();
    expect(screen.queryByLabelText("Open jeepney guide")).toBeNull();
    expect(screen.queryByText("How to get there")).toBeNull();
    expect(useDirectJourneys).not.toHaveBeenCalled();
  });

  it("keeps saved visit information without a status claim once the business is unlisted", async () => {
    const screen = await render(
      <BusinessVisitInfoContent
        {...defaultProps}
        readOnly
        isUnavailable
        operatingHours={[
          {
            id: 1,
            day: "monday",
            is_open: true,
            is_24_hours: false,
            open_time: null,
            close_time: null,
          },
        ]}
      />,
    );
    expect(screen.getByText("123 Colon Street")).toBeTruthy();
    expect(screen.getByText("Saved hours")).toBeTruthy();
    expect(screen.queryByText("Open")).toBeNull();
    expect(screen.queryByText("Closed")).toBeNull();
    expect(screen.queryByText("How to get there")).toBeNull();
    await fireEvent.press(screen.getByLabelText("Show full business hours"));
    expect(screen.getByText("Hours not provided")).toBeTruthy();
  });

  it("keeps calling and the saved opening status available offline", async () => {
    const screen = await render(
      <BusinessVisitInfoContent
        {...defaultProps}
        readOnly
        contactNumber="0322345678"
        operatingHours={[
          "monday",
          "tuesday",
          "wednesday",
          "thursday",
          "friday",
          "saturday",
          "sunday",
        ].map((day, id) => ({
          id,
          day: day as "monday",
          is_open: true,
          is_24_hours: true,
          open_time: null,
          close_time: null,
        }))}
      />,
    );
    expect(screen.getByText("Open")).toBeTruthy();
    expect(screen.getByLabelText("Call 0322345678")).toBeEnabled();
  });
});
