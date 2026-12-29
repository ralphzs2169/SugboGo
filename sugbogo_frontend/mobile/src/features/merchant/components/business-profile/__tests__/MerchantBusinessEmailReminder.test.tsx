import React from "react";
import { fireEvent, render } from "@testing-library/react-native";

import type { MerchantBusinessProfileResponse } from "../../../types/merchantBusinessProfile.types";
import MerchantBusinessDetails from "../MerchantBusinessDetails";

jest.mock("@expo/vector-icons", () => ({ MaterialCommunityIcons: () => null }));
jest.mock("@/features/explore/hooks/useBusinessHours", () => ({
  __esModule: true,
  default: () => ({
    currentDay: "monday",
    status: "unavailable",
    isOpen: false,
  }),
}));
jest.mock("../../registration/location/LocationPickerMap", () => ({
  __esModule: true,
  default: () => null,
}));
jest.mock("@/shared/components/modals/FullScreenPhotoViewer", () => ({
  __esModule: true,
  default: () => null,
}));

const business = {
  id: 7,
  business_name: "Cafe Sugbo",
  contact_number: "09171234567",
  business_email: "hello@example.com",
  website: null,
  status: "active",
  location: { address: "Lahug", city: "Cebu City", province: "Cebu", landmarks: [] },
  operating_hours: [],
  photos: [],
  verification: null,
} as unknown as MerchantBusinessProfileResponse;

async function openContacts(verified: boolean) {
  const onEditInformation = jest.fn();
  const screen = await render(
    <MerchantBusinessDetails
      business={{ ...business, business_email_verified: verified }}
      onEditInformation={onEditInformation}
    />,
  );
  await fireEvent.press(screen.getByText("Contact details"));
  return { screen, onEditInformation };
}

it("reminds the merchant to verify and opens the editor", async () => {
  const { screen, onEditInformation } = await openContacts(false);
  expect(screen.getByText("Email · Not verified")).toBeTruthy();
  await fireEvent.press(
    screen.getByLabelText("Verify business email: hello@example.com"),
  );
  expect(onEditInformation).toHaveBeenCalledTimes(1);
});

it("shows no reminder for a verified email", async () => {
  const { screen } = await openContacts(true);
  expect(screen.queryByText("Email · Not verified")).toBeNull();
  expect(screen.getByLabelText("Open email: hello@example.com")).toBeTruthy();
});
