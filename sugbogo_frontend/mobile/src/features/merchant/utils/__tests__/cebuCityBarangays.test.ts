import reference from "../../constants/registration/cebuCityBarangays.json";
import {
  isCebuCityBarangay,
  searchCebuCityBarangays,
} from "../cebuCityBarangays";
import {
  buildLocationChangePayload,
  selectedLocationProposal,
} from "../locationChange.utils";
import { merchantRegistrationSchema } from "../../validation/merchantRegistration.schema";

describe("Cebu City PSA barangay reference", () => {
  it("contains exactly 80 unique official names and string codes in alphabetical order", () => {
    const all = searchCebuCityBarangays("");
    expect(all).toHaveLength(80);
    expect(new Set(all.map((row) => row.name)).size).toBe(80);
    expect(new Set(all.map((row) => row.psgc_code)).size).toBe(80);
    expect(all.map((row) => row.name)).toEqual(
      all.map((row) => row.name).sort(),
    );
    for (const row of all) {
      expect(row.psgc_code).toMatch(/^0730600\d{3}$/);
      expect(row.correspondence_code).toMatch(/^072217\d{3}$/);
    }
    expect(reference.source).toContain("psa.gov.ph");
    expect(all.find((row) => row.name === "Lahug")?.psgc_code).toBe(
      "0730600041",
    );
  });

  it("searches by trimmed case-insensitive substring and accepts only official values", () => {
    expect(searchCebuCityBarangays("  sAmBaG ").map((row) => row.name)).toEqual(
      ["Kasambagan", "Sambag I", "Sambag II"],
    );
    expect(isCebuCityBarangay("Lahug")).toBe(true);
    for (const invalid of [
      "",
      "lahug",
      "Mandaue",
      "Lapu-Lapu",
      "Talisay",
      "0730600041",
    ]) {
      expect(isCebuCityBarangay(invalid)).toBe(false);
      expect(
        merchantRegistrationSchema.shape.barangay.safeParse(invalid).success,
      ).toBe(false);
    }
  });

  it("preserves the pin in payloads and clears the barangay after map confirmation", () => {
    const location = {
      latitude: 10.31,
      longitude: 123.89,
      address: "Street",
      barangay: "Lahug",
      city: "Cebu City",
      province: "Cebu",
      postal_code: null,
    };
    const payload = buildLocationChangePayload(location, []);
    expect(payload.proposed_location).toMatchObject({
      latitude: 10.31,
      longitude: 123.89,
      barangay: "Lahug",
    });
    const selected = {
      ...location,
      formattedAddress: "New street",
      streetAddress: "New street",
      isWithinServiceArea: true,
    };
    expect(selectedLocationProposal(selected, location).barangay).toBe("");
    expect(location.barangay).toBe("Lahug");
  });
});
