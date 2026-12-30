import reference from "../constants/registration/cebuCityBarangays.json";

export const CEBU_CITY_BARANGAYS = reference.barangays;
const names = new Set(CEBU_CITY_BARANGAYS.map((barangay) => barangay.name));

/** Checks the exact official name used in the existing address contract. */
export function isCebuCityBarangay(value: string): boolean {
  return names.has(value);
}

/** Common local names, used only for searching. The official name is always saved. */
const LOCAL_NAMES: Record<string, string> = {
  "Budla-an": "Budlaan",
  "Buot-Taup Pardo": "Buot",
  Camputhaw: "Kamputhaw",
  Central: "Santo Ni\u00f1o",
  Duljo: "Duljo Fatima",
  Hippodromo: "Hipodromo",
  Lorega: "Lorega San Miguel",
  Pardo: "Poblacion Pardo",
  "San Nicolas Central": "San Nicolas Proper",
  Tagbao: "Tagba-o",
  Tejero: "Villa Gonzalo",
  "To-ong Pardo": "Toong",
};

/** Returns the common local name of an official barangay, when it has one. */
export function getBarangayLocalName(name: string): string | undefined {
  return LOCAL_NAMES[name];
}

/** Ignores capital letters, accents, spaces, punctuation, and short forms. */
function normalizeForSearch(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim()
    .replace(/\bsto\b/g, "santo")
    .replace(/\bsta\b/g, "santa")
    .replace(/\s+\(?pob\.?\)?$/, "")
    .replace(/[^a-z0-9]/g, "");
}

/** Official names, looked up by their normalized official or local name. */
const OFFICIAL_BY_LABEL = new Map(
  CEBU_CITY_BARANGAYS.flatMap(({ name }) =>
    [name, LOCAL_NAMES[name] ?? name].map(
      (label) => [normalizeForSearch(label), name] as const,
    ),
  ),
);

/** Returns the official barangay a detected name refers to, or "" if none does. */
export function toOfficialBarangay(detected: string): string {
  const label = detected.trim().replace(/^(barangay|brgy\.?)\s+/i, "");
  return OFFICIAL_BY_LABEL.get(normalizeForSearch(label)) ?? "";
}

/**
 * Swaps the barangay written inside an address for the newly selected one.
 * Only a whole comma-separated part is replaced, so street names are kept.
 */
export function replaceAddressBarangay(
  address: string,
  barangay: string,
): string {
  const parts = address.split(",");
  const index = parts.findLastIndex((part) => toOfficialBarangay(part) !== "");
  if (index === -1) {
    return address;
  }

  parts[index] = `${index > 0 ? " " : ""}${barangay}`;
  return parts.join(",");
}

/** Filters by official or local name without accepting free-text values. */
export function searchCebuCityBarangays(query: string) {
  const normalized = normalizeForSearch(query);
  if (!normalized) {
    return query.trim() ? [] : CEBU_CITY_BARANGAYS;
  }

  return CEBU_CITY_BARANGAYS.filter(({ name }) =>
    [name, LOCAL_NAMES[name] ?? ""].some((label) =>
      normalizeForSearch(label).includes(normalized),
    ),
  );
}
