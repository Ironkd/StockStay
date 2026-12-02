/** Parsing of Google address components into the shape the app's forms use. */

export type AddressResult = {
  streetAddress: string;
  city: string;
  province: string;
  postalCode: string;
  country?: string;
};

/** Normalised address component (the legacy Places API shape). */
export type AddressComponent = {
  long_name: string;
  short_name: string;
  types: string[];
};

/** Address component as returned by Places API (New) `Place.addressComponents`. */
export type NewAddressComponent = {
  longText?: string | null;
  shortText?: string | null;
  types?: string[];
};

/** Convert Places API (New) components to the legacy shape so one parser serves both. */
export function normalizeNewComponents(components: NewAddressComponent[] | null | undefined): AddressComponent[] {
  return (components ?? []).map((c) => ({
    long_name: c.longText ?? "",
    short_name: c.shortText ?? c.longText ?? "",
    types: c.types ?? [],
  }));
}

function getComponent(components: AddressComponent[], type: string, useShort = false): string {
  const c = components.find((r) => r.types.includes(type));
  return useShort ? (c?.short_name ?? "") : (c?.long_name ?? "");
}

export function parseAddressComponents(components: AddressComponent[] | undefined): AddressResult {
  if (!components?.length) {
    return { streetAddress: "", city: "", province: "", postalCode: "" };
  }
  const streetNumber = getComponent(components, "street_number");
  const route = getComponent(components, "route");
  const streetAddress = [streetNumber, route].filter(Boolean).join(" ").trim();
  const city =
    getComponent(components, "locality") ||
    getComponent(components, "sublocality") ||
    getComponent(components, "sublocality_level_1") ||
    getComponent(components, "administrative_area_level_2");
  // Use short_name for province so it matches province codes (e.g. ON, BC); fall back to long_name
  const province =
    getComponent(components, "administrative_area_level_1", true) ||
    getComponent(components, "administrative_area_level_1");
  const postalCode = getComponent(components, "postal_code");
  const country = getComponent(components, "country");
  return { streetAddress, city, province, postalCode, country: country || undefined };
}
