import { describe, expect, it } from "vitest";
import {
  COMMON_SUPPLY_ITEMS,
  DEFAULT_CATEGORIES,
  STARTER_DEFAULT_NAMES,
  defaultStarterSelection,
} from "./commonSupplyItems";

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

describe("starter defaults for the setup wizard", () => {
  it("only names items that are in the catalogue, once each", () => {
    const names = new Set(COMMON_SUPPLY_ITEMS.map((i) => i.name));
    for (const name of STARTER_DEFAULT_NAMES) expect(names.has(name), name).toBe(true);
    expect(new Set(STARTER_DEFAULT_NAMES).size).toBe(STARTER_DEFAULT_NAMES.length);
  });

  it("covers the Free plan's ten item types with the essentials", () => {
    expect(STARTER_DEFAULT_NAMES.length).toBeGreaterThanOrEqual(10);
    expect(STARTER_DEFAULT_NAMES.slice(0, 3)).toEqual(["Toilet paper", "Paper towels", "Trash bags"]);
  });

  it("cuts the selection to the room a plan has", () => {
    expect(defaultStarterSelection(10)).toEqual(STARTER_DEFAULT_NAMES.slice(0, 10));
    expect(defaultStarterSelection(0)).toEqual([]);
    expect(defaultStarterSelection(3)).toHaveLength(3);
    expect(defaultStarterSelection(1000)).toEqual(STARTER_DEFAULT_NAMES);
    expect(defaultStarterSelection(Number.POSITIVE_INFINITY)).toEqual(STARTER_DEFAULT_NAMES);
    expect(defaultStarterSelection(-5)).toEqual([]);
  });
});
