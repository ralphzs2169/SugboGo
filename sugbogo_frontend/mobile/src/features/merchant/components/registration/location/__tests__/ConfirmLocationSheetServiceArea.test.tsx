import { fireEvent, render } from "@testing-library/react-native";
import React from "react";

import ConfirmLocationSheet, { type PinStatus } from "../ConfirmLocationSheet";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

async function renderSheet(status: PinStatus, isMoving = false) {
  const onCheck = jest.fn();
  const onConfirm = jest.fn();
  const screen = await render(
    <ConfirmLocationSheet
      status={status}
      address="Gorordo Avenue"
      isMoving={isMoving}
      isConfirming={false}
      onCheck={onCheck}
      onConfirm={onConfirm}
    />,
  );
  return { screen, onCheck, onConfirm };
}

describe("ConfirmLocationSheet", () => {
  it("does not mislabel a failed lookup as outside the service area", async () => {
    const { screen, onCheck, onConfirm } = await renderSheet("unavailable");

    expect(
      screen.getByText(/couldn't verify this location's service area/),
    ).toBeTruthy();
    expect(
      screen.queryByText(/outside SugboGo's current business service area/),
    ).toBeNull();
    expect(screen.queryByText("Confirm business location")).toBeNull();

    await fireEvent.press(screen.getByLabelText("Try again"));
    expect(onCheck).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("keeps the outside-area message for an authoritative outside result", async () => {
    const { screen } = await renderSheet("outside");

    expect(
      screen.getByText(/outside SugboGo's current business service area/),
    ).toBeTruthy();
    expect(
      screen.queryByText(/couldn't verify this location's service area/),
    ).toBeNull();
  });

  it.each(["none", "checking", "outside"] as const)(
    "blocks confirmation while the pin is %s",
    async (status) => {
      const { screen } = await renderSheet(status);

      expect(
        screen.getByLabelText("Confirm business location").props
          .accessibilityState.disabled,
      ).toBe(true);
    },
  );

  it("confirms a checked spot only after the map stops", async () => {
    const moving = await renderSheet("ready", true);
    expect(
      moving.screen.getByLabelText("Confirm business location").props
        .accessibilityState.disabled,
    ).toBe(true);
    moving.screen.unmount();

    const { screen, onConfirm } = await renderSheet("ready");
    expect(screen.getByText("Gorordo Avenue")).toBeTruthy();
    await fireEvent.press(screen.getByLabelText("Confirm business location"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });
});
