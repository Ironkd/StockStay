import { describe, expect, it } from "vitest";
import { effectiveMarkup } from "./billBack";
import type { Client, Property } from "../types";

const client = { id: "c1", defaultMarkupPercentage: 10 } as unknown as Client;

describe("effectiveMarkup wording", () => {
  it("says there is no markup when there is no property", () => {
    expect(effectiveMarkup(null)).toEqual({ pct: 0, label: "none" });
  });

  it("says when the property has its own markup", () => {
    const property = { id: "p1", clientId: "c1", markupPercentage: "15" } as unknown as Property;
    expect(effectiveMarkup(property, client)).toEqual({ pct: 15, label: "Set for this property (15%)" });
  });

  it("falls back to the client's standard markup", () => {
    const property = { id: "p1", clientId: "c1", markupPercentage: null } as unknown as Property;
    expect(effectiveMarkup(property, client)).toEqual({ pct: 10, label: "Client's standard (10%)" });
  });
});
