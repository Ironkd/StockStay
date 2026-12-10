import { describe, expect, it } from "vitest";
import { addDaysIso, formatCalendarDate, getChargesCoveredLabel, taxHeading, todayIso } from "./billingFormat";
import type { Invoice } from "../../types";

describe("billing format helpers", () => {
  it("names the tax the same way the PDF and email do", () => {
    expect(taxHeading({ taxLabel: "HST", taxRate: 13 })).toBe("HST (13%)");
    expect(taxHeading({ taxLabel: " QST ", taxRate: 9.975 })).toBe("QST (9.975%)");
    expect(taxHeading({ taxRate: 5 })).toBe("Tax (5%)");
    expect(taxHeading({ taxLabel: "GST", taxRate: 0 })).toBe("GST");
    expect(taxHeading({})).toBe("Tax");
  });

  it("adds days to a plain date across month and year ends", () => {
    expect(addDaysIso("2026-03-01", 14)).toBe("2026-03-15");
    expect(addDaysIso("2026-12-25", 14)).toBe("2027-01-08");
    expect(addDaysIso("2028-02-20", 14)).toBe("2028-03-05");
    expect(addDaysIso("not a date", 14)).toBe("not a date");
  });

  it("writes today as a date input expects", () => {
    expect(todayIso(new Date(2026, 2, 5, 23, 59))).toBe("2026-03-05");
  });

  it("doesn't let the time zone move a plain date to the day before", () => {
    const text = formatCalendarDate("2026-03-01");
    expect(text).toMatch(/1/);
    expect(text).not.toMatch(/28|29/);
    expect(formatCalendarDate(null)).toBe("—");
    expect(formatCalendarDate("garbage")).toBe("—");
  });

  it("describes which dates an invoice's charges cover, and nothing for typed-only invoices", () => {
    const base = { billingPeriodStart: null, billingPeriodEnd: null } as Invoice;
    expect(getChargesCoveredLabel(base)).toBe("");
    const one = { ...base, billingPeriodStart: "2026-03-01T10:00:00.000Z", billingPeriodEnd: "2026-03-01T15:00:00.000Z" } as Invoice;
    expect(getChargesCoveredLabel(one)).toMatch(/^Charges from [^–]+$/);
    const range = { ...base, billingPeriodStart: "2026-03-01T10:00:00.000Z", billingPeriodEnd: "2026-03-09T10:00:00.000Z" } as Invoice;
    expect(getChargesCoveredLabel(range)).toMatch(/^Charges from .+ – .+$/);
  });
});
