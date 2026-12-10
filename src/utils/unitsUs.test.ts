import { describe, expect, it } from "vitest";
import {
  COUNTING_OPTIONS,
  countingModeForCode,
  defaultUnitCode,
  describePack,
  isMeasured,
  packNoun,
  packSizeHelp,
  packSizeLabel,
  packSizeShort,
  unitChoiceLabel,
  unitCodesFor,
  unitNameLong,
  unitShort,
  unitWord,
} from "./units";

describe("US units", () => {
  it("count as measured, in the right counting mode", () => {
    for (const code of ["fl_oz", "gal", "oz", "lb"]) expect(isMeasured(code)).toBe(true);
    expect(countingModeForCode("fl_oz")).toBe("volume");
    expect(countingModeForCode("gal")).toBe("volume");
    expect(countingModeForCode("oz")).toBe("weight");
    expect(countingModeForCode("lb")).toBe("weight");
  });

  it("read as people say them, never as the stored code", () => {
    expect(unitShort("fl_oz")).toBe("fl oz");
    expect(unitShort("ml")).toBe("ml");
    expect(unitWord("fl_oz", 12)).toBe("fl oz");
    expect(unitWord("gal", 1)).toBe("gallon");
    expect(unitWord("gal", 2)).toBe("gallons");
    expect(unitWord("lb", 3)).toBe("lb");
    expect(unitNameLong("fl_oz")).toBe("fluid ounces");
    expect(unitNameLong("gal")).toBe("gallons");
    expect(unitNameLong("oz")).toBe("ounces");
    expect(unitNameLong("lb")).toBe("pounds");
    expect(unitChoiceLabel("fl_oz")).toBe("Fluid ounces (fl oz)");
    expect(unitChoiceLabel("lb")).toBe("Pounds (lb)");
  });

  it("describe packs without the raw code", () => {
    expect(describePack(25, "fl_oz")).toBe("25 fl oz pack");
    expect(describePack(10, "lb")).toBe("10 lb pack");
    expect(packNoun(25, "fl_oz")).toBe("25 fl oz packs");
    expect(packSizeLabel("fl_oz")).toBe("Fluid ounces (fl oz) in each pack");
    expect(packSizeLabel("lb")).toBe("Pounds (lb) in each pack");
    expect(packSizeShort("fl_oz")).toBe("fl oz per pack");
    expect(packSizeShort("gal")).toBe("Gallons per pack");
  });

  it("give examples in a believable size for the unit", () => {
    expect(packSizeHelp("ml")).toContain("3 bottles of 750 ml, enter 3 × 750");
    expect(packSizeHelp("fl_oz")).toContain("3 bottles of 25 fl oz, enter 3 × 25");
    expect(packSizeHelp("oz")).toContain("3 bottles of 16 oz, enter 3 × 16");
  });
});

describe("which units a team is offered", () => {
  it("metric teams see metric, US teams see US, 'both' sees everything", () => {
    expect(unitCodesFor("volume", "metric")).toEqual(["ml", "l"]);
    expect(unitCodesFor("volume", "us")).toEqual(["fl_oz", "gal"]);
    expect(unitCodesFor("volume", "both")).toEqual(["ml", "l", "fl_oz", "gal"]);
    expect(unitCodesFor("weight", "metric")).toEqual(["g", "kg"]);
    expect(unitCodesFor("weight", "us")).toEqual(["oz", "lb"]);
    expect(unitCodesFor("weight", "both")).toEqual(["g", "kg", "oz", "lb"]);
    expect(unitCodesFor("each", "us")).toEqual(["ea"]);
  });

  it("always still includes an item's current unit, even from the other system", () => {
    expect(unitCodesFor("volume", "us", "ml")).toEqual(["fl_oz", "gal", "ml"]);
    expect(unitCodesFor("weight", "metric", "lb")).toEqual(["g", "kg", "lb"]);
    // a unit from a different mode is never mixed in
    expect(unitCodesFor("volume", "us", "kg")).toEqual(["fl_oz", "gal"]);
  });

  it("start new items in the team's own system ('both' starts metric, as before)", () => {
    expect(defaultUnitCode("volume", "us")).toBe("fl_oz");
    expect(defaultUnitCode("weight", "us")).toBe("oz");
    expect(defaultUnitCode("volume", "metric")).toBe("ml");
    expect(defaultUnitCode("volume", "both")).toBe("ml");
    expect(defaultUnitCode("each", "us")).toBe("ea");
  });

  it("lists every code in exactly one system", () => {
    for (const opt of COUNTING_OPTIONS) {
      const union = [...opt.systems.metric, ...opt.systems.us].filter((c, i, all) => all.indexOf(c) === i);
      if (opt.mode === "each") continue;
      expect(union.sort()).toEqual([...opt.codes].sort());
      expect(opt.systems.metric.some((c) => opt.systems.us.includes(c))).toBe(false);
    }
  });
});
