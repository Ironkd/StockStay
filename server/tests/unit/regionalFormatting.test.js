import { describe, it, expect } from "vitest";
import { moneyText, rateText } from "../../decimalUtil.js";
import { buildInvoicePdf } from "../../invoicePdf.js";
import { normalizeCurrency, normalizeUnitSystem } from "../../regionalSettings.js";

function extractPdfText(buffer) {
  const raw = buffer.toString("latin1");
  const decodedHex = Array.from(raw.matchAll(/<([0-9A-Fa-f]+)>/g), ([, hex]) =>
    Buffer.from(hex, "hex").toString("latin1").replace(/\u00a0/g, " ")
  ).join("\n");
  return `${raw}\n${decodedHex}`;
}

describe("regional settings helpers", () => {
  it("fall back to today's behaviour for anything unexpected", () => {
    expect(normalizeCurrency(undefined)).toBe("USD");
    expect(normalizeCurrency("eur")).toBe("USD");
    expect(normalizeCurrency(" cad ")).toBe("CAD");
    expect(normalizeUnitSystem(undefined)).toBe("both");
    expect(normalizeUnitSystem("imperial")).toBe("both");
    expect(normalizeUnitSystem("us")).toBe("us");
  });
});

describe("money in emails", () => {
  it("is labelled in the invoice's own currency, whatever the server's locale", () => {
    expect(moneyText(1234.5, "USD")).toBe("$1,234.50");
    expect(moneyText(1234.5, "CAD")).toBe("CA$1,234.50");
    expect(moneyText("oops", "USD")).toBe("$0.00");
  });

  it("keeps up to 4 decimal places for tiny per-unit prices", () => {
    expect(rateText(0.004, "USD")).toBe("$0.004");
    expect(rateText(0.004, "CAD")).toBe("CA$0.004");
    expect(rateText(2.4, "USD")).toBe("$2.40");
    expect(rateText(0, "USD")).toBe("$0.00");
  });
});

describe("invoice PDF currency", () => {
  const invoice = (currency) => ({
    invoiceNumber: "INV-2026-0042",
    clientName: "Acme Hospitality",
    date: "2026-09-01",
    dueDate: "2026-09-15",
    subtotal: 120,
    tax: 0,
    total: 120,
    currency,
    items: [{ name: "Supplies delivered: Soap", quantity: 2, unitPrice: 60, total: 120 }],
  });

  it("shows the code of the invoice's own currency", async () => {
    const cad = extractPdfText(await buildInvoicePdf(invoice("CAD")));
    expect(cad).toContain("CAD");
    const usd = extractPdfText(await buildInvoicePdf(invoice("USD")));
    expect(usd).toContain("USD");
    expect(usd).not.toContain("CAD");
  });

  it("uses plain column headings", async () => {
    const text = extractPdfText(await buildInvoicePdf(invoice("USD")));
    // pdfkit splits multi-word strings into separate runs, so check the words rather than the phrase.
    expect(text).toContain("Quantity");
    expect(text).toContain("each");
  });
});
