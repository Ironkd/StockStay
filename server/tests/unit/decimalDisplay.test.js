import { describe, it, expect } from "vitest";
import { trimQty, money2, unitRateStr } from "../../decimalUtil.js";
import { buildInvoicesCsv } from "../../clientBilling.js";
import { buildInvoicePdf } from "../../invoicePdf.js";

describe("display helpers (sparing decimals)", () => {
  it("trimQty keeps whole numbers whole and caps other quantities at 2 dp", () => {
    expect(trimQty("2.000000")).toBe("2");
    expect(trimQty("2.500000")).toBe("2.5");
    expect(trimQty("0.333333")).toBe("0.33");
    expect(trimQty(1500)).toBe("1500");
    expect(trimQty("-0.5")).toBe("-0.5");
  });

  it("trimQty never shows a tiny non-zero amount as 0", () => {
    expect(trimQty("0.003333")).toBe("<0.01");
    expect(trimQty("-0.003")).toBe(">-0.01");
    expect(trimQty(0)).toBe("0");
  });

  it("money2 is always exactly 2 dp", () => {
    expect(money2("12.3456")).toBe("12.35");
    expect(money2(9)).toBe("9.00");
    expect(money2("garbage")).toBe("0.00");
  });

  it("unitRateStr shows up to 4 dp for rates under 1, 2 dp otherwise", () => {
    expect(unitRateStr("0.004000")).toBe("0.004");
    expect(unitRateStr("0.0044")).toBe("0.0044");
    expect(unitRateStr("0.5")).toBe("0.50");
    expect(unitRateStr("2.4")).toBe("2.40");
    expect(unitRateStr("12")).toBe("12.00");
  });
});

describe("invoice outputs use the same policy", () => {
  const invoice = {
    invoiceNumber: "INV-1",
    clientName: "Acme",
    status: "sent",
    date: "2026-09-01",
    dueDate: "2026-09-15",
    subtotal: 120,
    tax: 0,
    total: 120,
    lines: [
      {
        description: "Jug cleaner",
        quantity: "0.333333",
        unitPrice: "0.004000",
        amount: "1.3333",
        property: { name: "Cabin 1" },
      },
    ],
  };

  it("CSV: trimmed quantity, readable unit price, 2 dp amount", () => {
    const csv = buildInvoicesCsv([invoice]);
    const row = csv.split("\n")[1];
    expect(row).toContain(",0.33,0.004,1.33,");
    expect(row).not.toContain("0.333333");
    expect(row).not.toContain("1.3333");
  });

  it("PDF: quantity is trimmed and a tiny per-unit rate is not printed as 0.00", async () => {
    const buffer = await buildInvoicePdf({
      ...invoice,
      items: [{ name: "Jug cleaner", quantity: "0.333333", unitPrice: 0.004, total: 1.33 }],
      lines: undefined,
    });
    const raw = buffer.toString("latin1");
    const text = Array.from(raw.matchAll(/<([0-9A-Fa-f]+)>/g), ([, hex]) =>
      Buffer.from(hex, "hex").toString("latin1").replace(/\u00a0/g, " ")
    ).join("\n");
    expect(text).toContain("USD 0.004");
    expect(text).toContain("0.33");
    expect(text).not.toContain("0.333333");
  });
});
