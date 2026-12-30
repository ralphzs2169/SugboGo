import reference from "../../constants/registration/cebuCityBarangays.json";
import {
  isCebuCityBarangay,
  replaceAddressBarangay,
  searchCebuCityBarangays,
  toOfficialBarangay,
} from "../cebuCityBarangays";
import {
  buildLocationChangePayload,
  selectedLocationProposal,
} from "../locationChange.utils";
import { merchantRegistrationSchema } from "../../validation/merchantRegistration.schema";

// Checked against the PSA list so a missing or renamed barangay fails the test.
const OFFICIAL_NAMES = [
  "Adlaon",
  "Agsungot",
  "Apas",
  "Babag",
  "Basak Pardo",
  "Bacayan",
  "Banilad",
  "Basak San Nicolas",
  "Binaliw",
  "Bonbon",
  "Budla-an",
  "Buhisan",
  "Bulacao",
  "Buot-Taup Pardo",
  "Busay",
  "Calamba",
  "Cambinocot",
  "Capitol Site",
  "Carreta",
  "Central",
  "Cogon Ramos",
  "Cogon Pardo",
  "Day-as",
  "Duljo",
  "Ermita",
  "Guadalupe",
  "Guba",
  "Hippodromo",
  "Inayawan",
  "Kalubihan",
  "Kalunasan",
  "Kamagayan",
  "Camputhaw",
  "Kasambagan",
  "Kinasang-an Pardo",
  "Labangon",
  "Lahug",
  "Lorega",
  "Lusaran",
  "Luz",
  "Mabini",
  "Mabolo",
  "Malubog",
  "Mambaling",
  "Pahina Central",
  "Pahina San Nicolas",
  "Pamutan",
  "Pardo",
  "Pari-an",
  "Paril",
  "Pasil",
  "Pit-os",
  "Pulangbato",
  "Pung-ol-Sibugay",
  "Punta Princesa",
  "Quiot Pardo",
  "Sambag I",
  "Sambag II",
  "San Antonio",
  "San Jose",
  "San Nicolas Central",
  "San Roque",
  "Santa Cruz",
  "Sawang Calero",
  "Sinsin",
  "Sirao",
  "Suba Pob.",
  "Sudlon I",
  "Sapangdaku",
  "T. Padilla",
  "Tabunan",
  "Tagbao",
  "Talamban",
  "Taptap",
  "Tejero",
  "Tinago",
  "Tisa",
  "To-ong Pardo",
  "Zapatera",
  "Sudlon II",
];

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

  it("offers every official barangay exactly once", () => {
    expect(OFFICIAL_NAMES).toHaveLength(80);
    expect(searchCebuCityBarangays("").map((row) => row.name)).toEqual(
      [...OFFICIAL_NAMES].sort(),
    );
  });

  it.each([
    ["Kamputhaw", "Camputhaw"],
    ["hipodromo", "Hippodromo"],
    ["Budlaan", "Budla-an"],
    ["Tagba-o", "Tagbao"],
    ["Duljo Fatima", "Duljo"],
    ["Lorega San Miguel", "Lorega"],
    ["San Nicolas Proper", "San Nicolas Central"],
    ["Poblacion Pardo", "Pardo"],
    ["Villa Gonzalo", "Tejero"],
    ["Santo Ni\u00f1o", "Central"],
    ["Sto. Nino", "Central"],
    ["STO NI\u00d1O", "Central"],
    ["Toong", "To-ong Pardo"],
    ["Buot", "Buot-Taup Pardo"],
    ["pit os", "Pit-os"],
    ["Parian", "Pari-an"],
    ["Sta. Cruz", "Santa Cruz"],
    ["Suba (Pob.)", "Suba Pob."],
    ["T Padilla", "T. Padilla"],
  ])("finds %s as the official %s", (query, official) => {
    expect(searchCebuCityBarangays(query).map((row) => row.name)).toEqual([
      official,
    ]);
  });

  it.each([
    ["Gorordo Ave, Lahug", "Gorordo Ave, Mabolo"],
    ["Gorordo Ave, Unit 2, brgy. lahug", "Gorordo Ave, Unit 2, Mabolo"],
    ["Escario St, Kamputhaw", "Escario St, Mabolo"],
    [
      "Gorordo Ave, Lahug, Cebu City, Cebu",
      "Gorordo Ave, Mabolo, Cebu City, Cebu",
    ],
    ["Lahug Road", "Lahug Road"],
    ["", ""],
  ])("updates the barangay inside the address %s", (address, expected) => {
    expect(replaceAddressBarangay(address, "Mabolo")).toBe(expected);
  });

  it.each([
    ["Lahug", "Lahug"],
    ["Barangay Lahug", "Lahug"],
    ["Kamputhaw", "Camputhaw"],
    ["Sto. Ni\u00f1o", "Central"],
    ["Pit-Os", "Pit-os"],
    ["Subangdaku", ""],
    ["", ""],
  ])("matches the detected barangay %s to %s", (detected, official) => {
    expect(toOfficialBarangay(detected)).toBe(official);
  });

  it("does not accept a local name as the saved value", () => {
    expect(isCebuCityBarangay("Kamputhaw")).toBe(false);
    expect(searchCebuCityBarangays("...")).toEqual([]);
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

  it("preserves the pin in payloads and fills in the barangay detected for the new pin", () => {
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
    expect(
      selectedLocationProposal(
        {
          ...selected,
          barangay: "Kamputhaw",
          formattedAddress: "Escario St, Kamputhaw, Cebu City",
        },
        location,
      ),
    ).toMatchObject({
      barangay: "Camputhaw",
      address: "Escario St, Camputhaw, Cebu City",
    });
    for (const undetected of ["", "Subangdaku"]) {
      expect(
        selectedLocationProposal(
          { ...selected, barangay: undetected },
          location,
        ).barangay,
      ).toBe("");
    }
    expect(location.barangay).toBe("Lahug");
  });
});
