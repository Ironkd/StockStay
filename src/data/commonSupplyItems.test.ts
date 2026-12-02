import { describe, expect, it } from "vitest";
import { COMMON_SUPPLY_ITEMS, DEFAULT_CATEGORIES } from "./commonSupplyItems";

describe("common supply items", () => {
  it("has a healthy starter list", () => {
    expect(COMMON_SUPPLY_ITEMS.length).toBeGreaterThanOrEqual(30);
  });

  it("has unique names (case-insensitive), because the server enforces unique item names", () => {
    const names = COMMON_SUPPLY_ITEMS.map((i) => i.name.trim().toLowerCase());
    expect(new Set(names).size).toBe(names.length);
  });

  it("only uses the default categories and supported units", () => {
    for (const item of COMMON_SUPPLY_ITEMS) {
      expect(item.name.trim()).toBe(item.name);
      expect(item.name.length).toBeGreaterThan(0);
      expect(DEFAULT_CATEGORIES as readonly string[]).toContain(item.category);
      expect(["ea", "ml", "g"]).toContain(item.unit);
    }
  });

  it("uses every default category at least once", () => {
    for (const category of DEFAULT_CATEGORIES) {
      expect(COMMON_SUPPLY_ITEMS.some((i) => i.category === category)).toBe(true);
    }
  });

  it("carries no pack sizes or prices (those are captured on first receive)", () => {
    for (const item of COMMON_SUPPLY_ITEMS) {
      expect(Object.keys(item).sort()).toEqual(["category", "name", "unit"]);
    }
  });

  it("counts every starter item as individual items, so new users never meet ml or grams", () => {
    expect(COMMON_SUPPLY_ITEMS.every((i) => i.unit === "ea")).toBe(true);
  });
});
