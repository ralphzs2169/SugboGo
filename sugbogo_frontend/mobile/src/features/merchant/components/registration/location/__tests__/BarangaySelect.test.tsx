import React from "react";
import { act, fireEvent, render } from "@testing-library/react-native";
import BarangaySelect from "../BarangaySelect";

jest.mock("react-native-safe-area-context", () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0 }),
}));
jest.mock("@/shared/hooks/useBottomSheetBackHandler", () => () => ({
  onChange: jest.fn(),
  onDismiss: jest.fn(),
}));
jest.mock("@gorhom/bottom-sheet", () => {
  const React = require("react");
  const { View, FlatList, TextInput } = require("react-native");
  return {
    BottomSheetModal: React.forwardRef(
      function MockBottomSheetModal(
        { children }: { children: React.ReactNode },
        ref: React.Ref<unknown>,
      ) {
        React.useImperativeHandle(ref, () => ({
          present: jest.fn(),
          dismiss: jest.fn(),
        }));
        return <View>{children}</View>;
      },
    ),
    BottomSheetFlatList: FlatList,
    BottomSheetTextInput: TextInput,
    BottomSheetBackdrop: () => null,
  };
});

describe("Official barangay selection", () => {
  it("filters case-insensitively, selects, and changes the selected barangay", async () => {
    const onChange = jest.fn();
    const screen = await render(
      <BarangaySelect value="" onChange={onChange} />,
    );
    await act(async () => {
      fireEvent.changeText(
        screen.getByLabelText("Search Cebu City barangays"),
        "lAhUg",
      );
    });
    expect(screen.getAllByRole("radio")).toHaveLength(1);
    await act(async () => {
      fireEvent.press(screen.getByRole("radio", { name: "Lahug" }));
    });
    expect(onChange).toHaveBeenLastCalledWith("Lahug");
    await screen.rerender(<BarangaySelect value="Lahug" onChange={onChange} />);
    expect(
      screen.getByRole("radio", { name: "Lahug" }).props.accessibilityState
        .checked,
    ).toBe(true);
    await act(async () => {
      fireEvent.changeText(
        screen.getByLabelText("Search Cebu City barangays"),
        "Mabolo",
      );
    });
    await act(async () => {
      fireEvent.press(screen.getByRole("radio", { name: "Mabolo" }));
    });
    expect(onChange).toHaveBeenLastCalledWith("Mabolo");
  });

  it("shows no-results feedback and never submits typed arbitrary values", async () => {
    const onChange = jest.fn();
    const screen = await render(
      <BarangaySelect
        value=""
        onChange={onChange}
        error="Select a valid Cebu City barangay."
      />,
    );
    await act(async () => {
      fireEvent.changeText(
        screen.getByLabelText("Search Cebu City barangays"),
        "Unknown barangay",
      );
    });
    expect(screen.queryAllByRole("radio")).toHaveLength(0);
    expect(
      screen.getByText("No matching barangays. Try another name."),
    ).toBeTruthy();
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByText("Select a valid Cebu City barangay.")).toBeTruthy();
  });

  it("prevents selection while disabled", async () => {
    const onChange = jest.fn();
    const screen = await render(
      <BarangaySelect value="" onChange={onChange} disabled />,
    );
    await act(async () => {
      fireEvent.press(screen.getByRole("radio", { name: "Adlaon" }));
    });
    expect(onChange).not.toHaveBeenCalled();
  });
});
