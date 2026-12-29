import reference from "../constants/registration/cebuCityBarangays.json";

export const CEBU_CITY_BARANGAYS = reference.barangays;
const names = new Set(CEBU_CITY_BARANGAYS.map((barangay) => barangay.name));

/** Checks the exact official name used in the existing address contract. */
export function isCebuCityBarangay(value: string): boolean {
  return names.has(value);
}

/** Filters the local reference without accepting free-text values. */
export function searchCebuCityBarangays(query: string) {
  const normalized = query.trim().toLocaleLowerCase();
  return CEBU_CITY_BARANGAYS.filter((barangay) =>
    barangay.name.toLocaleLowerCase().includes(normalized),
  );
}
