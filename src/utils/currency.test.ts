import { afterEach, describe, expect, it } from "vitest";
import { formatCurrency, formatUnitRate, getDisplayCurrency, setDisplayCurrency } from "./format";
import { normalizeCurrency, normalizeUnitSystem } from "./regional";

afterEach(() => setDisplayCurrency("USD"));

describe("display currency", () => {
  it("shows a plain $ for both US and Canadian dollars (never 'US$' or 'CA$')", () => {
    expect(formatCurrency(1234.5)).toBe("$1,234.50");
    setDisplayCurrency("CAD");
    expect(getDisplayCurrency()).toBe("CAD");
    expect(formatCurrency(1234.5)).toBe("$1,234.50");
    expect(formatCurrency(1234.5)).not.toMatch(/US|CA/);
  });

  it("an explicit currency still wins", () => {
    setDisplayCurrency("CAD");
    expect(formatCurrency(10, "USD")).toBe("$10.00");
    expect(formatCurrency(10, "EUR")).toContain("€");
  });

  it("falls back to US dollars for anything unexpected, and when signed out", () => {
    setDisplayCurrency("CAD");
    setDisplayCurrency(undefined);
    expect(getDisplayCurrency()).toBe("USD");
    setDisplayCurrency("not a currency");
    expect(getDisplayCurrency()).toBe("USD");
  });

  it("per-unit rates keep their extra decimals under either currency", () => {
    setDisplayCurrency("CAD");
    expect(formatUnitRate(0.004)).toBe("$0.004");
    expect(formatUnitRate(2.4)).toBe("$2.40");
  });
});

describe("team regional choices", () => {
  it("fall back to today's behaviour (both unit systems, US dollars)", () => {
    expect(normalizeUnitSystem(undefined)).toBe("both");
    expect(normalizeUnitSystem("imperial")).toBe("both");
    expect(normalizeUnitSystem("us")).toBe("us");
    expect(normalizeCurrency(undefined)).toBe("USD");
    expect(normalizeCurrency("EUR")).toBe("USD");
    expect(normalizeCurrency("CAD")).toBe("CAD");
  });
});
