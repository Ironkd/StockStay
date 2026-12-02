import { describe, expect, it } from "vitest";
import {
  countingModeForCode,
  describePack,
  packLabel,
  sameBrand,
  packSizeHelp,
  packSizeLabel,
  packSizeShort,
  unitWord,
} from "./units";
import { buildCategoryOptions } from "./categories";

describe("units helpers", () => {
  it("labels the pack size field in plain language (not 'Pack size (pack)')", () => {
    expect(packSizeLabel("ea")).toBe("Items in each pack");
    expect(packSizeLabel("ml")).toBe("Millilitres (ml) in each pack");
    expect(packSizeLabel("g")).toBe("Grams (g) in each pack");
    expect(packSizeLabel(undefined)).toBe("Items in each pack");
    for (const code of ["ea", "ml", "l", "g", "kg", "pack", undefined]) {
      expect(packSizeLabel(code)).not.toMatch(/\(pack\)/i);
    }
  });

  it("has short labels for narrow cells", () => {
    expect(packSizeShort("ea")).toBe("Items per pack");
    expect(packSizeShort("ml")).toBe("ml per pack");
  });

  it("explains pack size, including the sold-individually case", () => {
    expect(packSizeHelp("ea")).toMatch(/Use 1/);
  });

  it("describes packs", () => {
    expect(describePack(1)).toBe("single");
    expect(describePack(24)).toBe("pack of 24");
    expect(describePack(1000)).toBe("pack of 1,000");
  });

  it("maps unit codes to counting modes, and does not offer 'pack'", () => {
    expect(countingModeForCode("ea")).toBe("each");
    expect(countingModeForCode("l")).toBe("volume");
    expect(countingModeForCode("kg")).toBe("weight");
    expect(countingModeForCode("pack")).toBeNull();
  });

  it("pluralises unit words", () => {
    expect(unitWord("ea", 1)).toBe("item");
    expect(unitWord("ea", 3)).toBe("items");
    expect(unitWord("ml", 500)).toBe("ml");
  });
});

describe("buildCategoryOptions", () => {
  it("merges team categories with defaults, case-insensitively, keeping the team's spelling", () => {
    const options = buildCategoryOptions(["cleaning", "Pool", "  pool ", ""]);
    expect(options).toContain("cleaning");
    expect(options).not.toContain("Cleaning");
    expect(options.filter((o) => o.toLowerCase() === "pool")).toHaveLength(1);
    expect(options).toContain("Kitchen");
  });

  it("is sorted alphabetically", () => {
    const options = buildCategoryOptions(["Zebra"]);
    expect([...options].sort((a, b) => a.localeCompare(b))).toEqual(options);
  });
});

describe("pack identity helpers", () => {
  it("labels packs with the brand first so same-sized packs can be told apart", () => {
    expect(packLabel({ brand: "Kirkland", packSize: "40" })).toBe("Kirkland · pack of 40");
    expect(packLabel({ brand: "Cashmere", packSize: 40 })).toBe("Cashmere · pack of 40");
    expect(packLabel({ brand: null, packSize: "40" })).toBe("pack of 40");
    expect(packLabel({ brand: "  ", packSize: "1" })).toBe("single");
  });

  it("compares brands ignoring case and spacing; empty equals none", () => {
    expect(sameBrand("Kirkland", " kirkland ")).toBe(true);
    expect(sameBrand("Kirkland  Signature", "kirkland signature")).toBe(true);
    expect(sameBrand("", null)).toBe(true);
    expect(sameBrand("Kirkland", "Cashmere")).toBe(false);
    expect(sameBrand("Kirkland", null)).toBe(false);
  });
});
