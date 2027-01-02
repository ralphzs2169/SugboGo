import { act, fireEvent, render } from "@testing-library/react-native";
import { router } from "expo-router";
import MerchantPlusReturnRoute from "@/app/(merchant)/merchant-plus/return";
import MerchantPlusBackButton from "../../../components/merchant-plus/MerchantPlusBackButton";
import { parseMerchantPlusReturnOutcome } from "../../../utils/merchantPlusReturn";
import { plusStatus } from "../../../__tests__/merchantPlusAnalytics.fixtures";

let mockOutcome: unknown;
let mockStatus = {
  ...plusStatus(false),
  unresolved_payment_id: 1,
  checkout_outcome: "pending",
};
const mockCheck = jest.fn();
const mockStartOver = jest.fn();
const mockCanGoBack = jest.fn();
const mockGoBack = jest.fn();
let mockError: unknown = null;
let mockExhausted = false;
jest.mock("expo-router", () => ({
  router: { replace: jest.fn() },
  useNavigation: () => ({
    canGoBack: mockCanGoBack,
    goBack: mockGoBack,
  }),
  useLocalSearchParams: () => ({ outcome: mockOutcome }),
}));
jest.mock("../../../hooks/payments/useMerchantPlusPaymentStatus", () => ({
  __esModule: true,
  default: () => ({
    status: mockStatus,
    allowed: mockStatus.has_plus_access,
    error: mockError,
    exhausted: mockExhausted,
    checkAgain: mockCheck,
  }),
}));
jest.mock("../../../hooks/payments/useMerchantPlusCheckout", () => ({
  __esModule: true,
  default: () => ({ startOver: mockStartOver, busy: false }),
}));
beforeEach(() => {
  jest.clearAllMocks();
  mockCanGoBack.mockReturnValue(false);
  mockError = null;
  mockExhausted = false;
  mockStatus = {
    ...plusStatus(false),
    unresolved_payment_id: 1,
    checkout_outcome: "pending",
  };
});

it("replaces a root deep-link return with Merchant Plus without dispatching GO_BACK", async () => {
  mockOutcome = "cancel";
  const screen = await render(
    <>
      <MerchantPlusBackButton fallback="/(merchant)/merchant-plus" />
      <MerchantPlusReturnRoute />
    </>,
  );
  expect(screen.getByText("Checking your payment")).toBeTruthy();
  await fireEvent.press(screen.getByRole("button", { name: "Go back" }));
  expect(router.replace).toHaveBeenCalledWith("/(merchant)/merchant-plus");
  expect(mockGoBack).not.toHaveBeenCalled();
});

it("uses the current navigation history at tap time", async () => {
  const screen = await render(
    <MerchantPlusBackButton fallback="/(merchant)/(tabs)/analytics" />,
  );
  expect(mockCanGoBack).not.toHaveBeenCalled();
  mockCanGoBack.mockReturnValue(true);
  await fireEvent.press(screen.getByRole("button", { name: "Go back" }));
  expect(mockGoBack).toHaveBeenCalledTimes(1);
  expect(router.replace).not.toHaveBeenCalled();
  mockCanGoBack.mockReturnValue(false);
  await fireEvent.press(screen.getByRole("button", { name: "Go back" }));
  expect(mockGoBack).toHaveBeenCalledTimes(1);
  expect(router.replace).toHaveBeenCalledWith("/(merchant)/(tabs)/analytics");
});

it("offers recoverable backend status errors without creating checkout", async () => {
  mockError = new Error("offline");
  const screen = await render(<MerchantPlusReturnRoute />);
  expect(screen.getByText("Unable to check payment status")).toBeTruthy();
  expect(screen.queryByText("Payment failed")).toBeNull();
  await fireEvent.press(screen.getByRole("button", { name: "Try again" }));
  expect(mockCheck).toHaveBeenCalledTimes(1);
  await fireEvent.press(screen.getByRole("button", { name: "Go back" }));
  expect(router.replace).toHaveBeenCalledWith("/(merchant)/merchant-plus");
});

it("offers manual recovery and Analytics after bounded polling ends", async () => {
  mockExhausted = true;
  const screen = await render(<MerchantPlusReturnRoute />);
  expect(screen.getByText("Payment not confirmed")).toBeTruthy();
  expect(screen.queryByText("Payment pending")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Check status again" }),
  ).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Return to Analytics" }),
  ).toBeTruthy();
});

describe("starting over", () => {
  const reference = "87654321-4321-4321-8321-876543218765";

  async function confirmStartOver() {
    mockExhausted = true;
    mockStatus = {
      ...mockStatus,
      checkout_start_over_reference: reference,
    } as typeof mockStatus;
    const screen = await render(<MerchantPlusReturnRoute />);
    await fireEvent.press(screen.getByRole("button", { name: "Start over" }));
    expect(screen.getByText("Start a new checkout?")).toBeTruthy();
    expect(mockStartOver).not.toHaveBeenCalled();
    const confirm = screen.getAllByText("Start over").at(-1)!;
    await fireEvent.press(confirm);
    expect(mockStartOver).toHaveBeenCalledWith(reference, expect.any(Function));
    const finish = mockStartOver.mock.calls[0][1];
    return { screen, finish: (result: string) => act(async () => finish(result)) };
  }

  it("is offered only when the server can cancel and checking has finished", async () => {
    mockExhausted = true;
    const screen = await render(<MerchantPlusReturnRoute />);
    expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
    mockStatus = {
      ...mockStatus,
      checkout_start_over_reference: reference,
    } as typeof mockStatus;
    mockExhausted = false;
    await screen.rerender(<MerchantPlusReturnRoute />);
    expect(screen.queryByRole("button", { name: "Start over" })).toBeNull();
  });

  it("returns to Merchant Plus after the new checkout opens", async () => {
    const { finish } = await confirmStartOver();
    await finish("opened");
    expect(router.replace).toHaveBeenCalledWith("/(merchant)/merchant-plus");
  });

  it("warns against paying again when Maya has not closed the old checkout", async () => {
    const { screen, finish } = await confirmStartOver();
    await finish("blocked");
    expect(screen.getByText("You can’t start over yet")).toBeTruthy();
    expect(screen.getByText(/Please don’t pay again/)).toBeTruthy();
    expect(screen.queryByText("Payment not confirmed")).toBeNull();
    await fireEvent.press(
      screen.getByRole("button", { name: "Return to Merchant Plus" }),
    );
    expect(router.replace).toHaveBeenCalledWith("/(merchant)/merchant-plus");
    await fireEvent.press(
      screen.getByRole("button", { name: "Check status again" }),
    );
    expect(mockCheck).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("You can’t start over yet")).toBeNull();
  });

  it("never lets the blocked message hide a confirmed payment", async () => {
    const { screen, finish } = await confirmStartOver();
    await finish("blocked");
    mockStatus = {
      ...mockStatus,
      unresolved_payment_status: "paid",
      unresolved_fulfilment_status: "pending",
    } as typeof mockStatus;
    await screen.rerender(<MerchantPlusReturnRoute />);
    expect(screen.getByText("Payment confirmed")).toBeTruthy();
  });

  it("checks activation when the old checkout was already paid", async () => {
    const { finish } = await confirmStartOver();
    await finish("checking");
    expect(mockCheck).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("sends a failed request back to the payment status", async () => {
    const { screen, finish } = await confirmStartOver();
    await finish("failed");
    expect(screen.getByText("Unable to start over")).toBeTruthy();
    await fireEvent.press(
      screen.getByRole("button", { name: "Check payment status" }),
    );
    expect(mockCheck).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Unable to start over")).toBeNull();
  });
});

it("keeps paid and activating visible even after polling ends", async () => {
  mockExhausted = true;
  mockStatus = {
    ...mockStatus,
    unresolved_payment_status: "paid",
    unresolved_fulfilment_status: "pending",
  } as typeof mockStatus;
  const screen = await render(<MerchantPlusReturnRoute />);
  expect(screen.getByText("Payment confirmed")).toBeTruthy();
  expect(screen.getByText("Activation pending")).toBeTruthy();
  expect(screen.queryByText("Active until")).toBeNull();
  expect(
    screen.getByRole("button", { name: "Check status again" }),
  ).toBeTruthy();
});
it.each(["success", "failure", "cancel"])(
  "does not infer paid access from %s",
  async (outcome) => {
    mockOutcome = outcome;
    const screen = await render(<MerchantPlusReturnRoute />);
    expect(screen.getByText("Checking your payment")).toBeTruthy();
    expect(screen.queryByText("Merchant Plus is active")).toBeNull();
  },
);
it.each(["failure", "cancel"])(
  "does not override backend activation with %s",
  async (outcome) => {
    mockOutcome = outcome;
    mockStatus = {
      ...mockStatus,
      has_plus_access: true,
      access_source: "maya_test",
      paid_payment_id: 7,
      entitlement_expires_at: "2026-12-15T04:00:00Z",
    } as typeof mockStatus;
    const screen = await render(<MerchantPlusReturnRoute />);
    expect(screen.getByText("Merchant Plus is active")).toBeTruthy();
  },
);
it("does not mistake analytics preview for payment confirmation on return", async () => {
  mockOutcome = "success";
  mockStatus = {
    ...mockStatus,
    has_plus_access: true,
    access_source: "preview",
  };
  const screen = await render(<MerchantPlusReturnRoute />);
  expect(screen.getByText("Checking your payment")).toBeTruthy();
  expect(screen.queryByText("Merchant Plus is active")).toBeNull();
});
it.each([undefined, "paid", ["success", "cancel"], "https://attacker.invalid"])(
  "drops malformed hints %p",
  (outcome) => {
    expect(parseMerchantPlusReturnOutcome(outcome)).toBeNull();
  },
);
