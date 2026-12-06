import { describe, expect, it } from "vitest";
import { formatPercent, formatQty, formatUnitRate, toInputString } from "./format";

describe("number display policy (sparing decimals)", () => {
  it("formatQty keeps whole numbers whole and caps everything else at 2 dp", () => {
    expect(formatQty("2.000000")).toBe("2");
    expect(formatQty("2.500000")).toBe("2.5");
    expect(formatQty(0.333333)).toBe("0.33");
    expect(formatQty(1234.5)).toBe((1234.5).toLocaleString(undefined, { maximumFractionDigits: 2 }));
    expect(formatQty(null)).toBe("0");
    expect(formatQty("junk")).toBe("0");
  });

  it("formatQty never shows a tiny non-zero amount as 0", () => {
    expect(formatQty(0.003333)).toBe("<0.01");
    expect(formatQty(-0.001)).toBe(">-0.01");
    expect(formatQty(0)).toBe("0");
  });

  it("toInputString trims what goes into an edit box", () => {
    expect(toInputString("2.500000")).toBe("2.5");
    expect(toInputString("0.333333")).toBe("0.33");
    expect(toInputString("10.000000")).toBe("10");
    expect(toInputString(0)).toBe("0");
    expect(toInputString(null)).toBe("");
    expect(toInputString(undefined)).toBe("");
    expect(toInputString("")).toBe("");
    expect(toInputString("junk")).toBe("");
  });

  it("toInputString can keep more precision where it must (prices, pack sizes)", () => {
    expect(toInputString("4.166700", 4)).toBe("4.1667");
    expect(toInputString("9.0000", 4)).toBe("9");
  });

  it("formatUnitRate keeps tiny per-unit rates visible and normal prices at 2 dp", () => {
    expect(formatUnitRate(0.004)).toBe("$0.004");
    expect(formatUnitRate("0.0044")).toBe("$0.0044");
    expect(formatUnitRate(0.5)).toBe("$0.50");
    expect(formatUnitRate(2.4)).toBe("$2.40");
    expect(formatUnitRate(0)).toBe("$0.00");
  });

  it("formatPercent drops noise", () => {
    expect(formatPercent(10)).toBe("10%");
    expect(formatPercent("7.5000")).toBe("7.5%");
    expect(formatPercent(8.875)).toBe("8.88%");
    expect(formatPercent(null)).toBe("0%");
  });
});
