import { describe, expect, it } from "vitest";
import { normalizeNewComponents, parseAddressComponents } from "./addressParsing";

describe("addressParsing", () => {
  it("parses Places API (New) components into the form shape", () => {
    const result = parseAddressComponents(
      normalizeNewComponents([
        { longText: "55", shortText: "55", types: ["street_number"] },
        { longText: "Rue Sainte-Catherine", shortText: "Rue Sainte-Catherine", types: ["route"] },
        { longText: "Montréal", shortText: "Montréal", types: ["locality"] },
        { longText: "Quebec", shortText: "QC", types: ["administrative_area_level_1"] },
        { longText: "H3B 1A1", shortText: "H3B 1A1", types: ["postal_code"] },
        { longText: "Canada", shortText: "CA", types: ["country"] },
      ])
    );
    expect(result).toEqual({
      streetAddress: "55 Rue Sainte-Catherine",
      city: "Montréal",
      province: "QC",
      postalCode: "H3B 1A1",
      country: "Canada",
    });
  });

  it("parses legacy components the same way", () => {
    const result = parseAddressComponents([
      { long_name: "10", short_name: "10", types: ["street_number"] },
      { long_name: "King St", short_name: "King St", types: ["route"] },
      { long_name: "Ottawa", short_name: "Ottawa", types: ["sublocality"] },
      { long_name: "Ontario", short_name: "ON", types: ["administrative_area_level_1"] },
    ]);
    expect(result).toMatchObject({ streetAddress: "10 King St", city: "Ottawa", province: "ON", postalCode: "" });
  });

  it("returns empty fields when there are no components", () => {
    expect(parseAddressComponents(undefined)).toEqual({ streetAddress: "", city: "", province: "", postalCode: "" });
    expect(normalizeNewComponents(null)).toEqual([]);
  });
});
