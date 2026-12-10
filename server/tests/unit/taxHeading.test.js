import { describe, it, expect } from "vitest";
import { taxHeading } from "../../decimalUtil.js";
import { buildInvoicePdf } from "../../invoicePdf.js";
import { parseTaxLabel, parseTaxRate, normalizeClientTax } from "../../clientBilling.js";

function pdfText(buffer) {
  const raw = buffer.toString("latin1");
  const decodedHex = Array.from(raw.matchAll(/<([0-9A-Fa-f]+)>/g), ([, hex]) =>
    Buffer.from(hex, "hex").toString("latin1").replace(/ /g, " ")
  ).join("\n");
  return `${raw}\n${decodedHex}`;
}

describe("tax name on invoices", () => {
  it("reads 'HST (13%)' when there is a name and a rate", () => {
    expect(taxHeading({ taxLabel: "HST", taxRate: 13 })).toBe("HST (13%)");
    expect(taxHeading({ taxLabel: " QST ", taxRate: "9.975" })).toBe("QST (9.975%)");
  });

  it("falls back to 'Tax' without a name, and to just the name without a rate", () => {
    expect(taxHeading({ taxRate: 5 })).toBe("Tax (5%)");
    expect(taxHeading({ taxLabel: "GST", taxRate: 0 })).toBe("GST");
    expect(taxHeading({})).toBe("Tax");
  });

  it("appears on the PDF", async () => {
    const text = pdfText(
      await buildInvoicePdf({
        invoiceNumber: "INV-1",
        clientName: "Acme",
        date: "2026-09-01",
        dueDate: "2026-09-15",
        subtotal: 100,
        taxRate: 13,
        taxLabel: "HST",
        tax: 13,
        total: 113,
        currency: "USD",
        items: [{ name: "Supplies delivered: Soap", quantity: 1, unitPrice: 100, total: 100 }],
      })
    );
    expect(text).toContain("HST");
    expect(text).toContain("13%");
  });
});

describe("tax fields typed by a person", () => {
  it("accepts 0–100, treats blank as none", () => {
    expect(parseTaxRate("13").toString()).toBe("13");
    expect(parseTaxRate(0).toString()).toBe("0");
    expect(parseTaxRate("")).toBeNull();
    expect(parseTaxRate(undefined)).toBeNull();
    expect(() => parseTaxRate("abc")).toThrow(/Tax rate must be a number/);
    expect(() => parseTaxRate(101)).toThrow(/between 0 and 100/);
    expect(() => parseTaxRate(-0.5)).toThrow(/between 0 and 100/);
  });

  it("trims the name and limits its length", () => {
    expect(parseTaxLabel("  HST ")).toBe("HST");
    expect(parseTaxLabel("   ")).toBeNull();
    expect(() => parseTaxLabel("x".repeat(21))).toThrow(/up to 20/);
  });

  it("only touches the tax fields that were sent", () => {
    expect(normalizeClientTax({ name: "x" })).toEqual({});
    expect(normalizeClientTax({ taxRate: "", taxLabel: "" })).toEqual({ taxRate: null, taxLabel: null });
    expect(normalizeClientTax({ taxRate: 13 })).toEqual({ taxRate: "13" });
  });
});
