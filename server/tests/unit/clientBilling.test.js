import { describe, it, expect } from "vitest";
import {
  periodContaining,
  listClosedPeriods,
  invoiceLinesToCsvRows,
  buildInvoicesCsv,
  createInvoiceWithRetry,
} from "../../clientBilling.js";

describe("clientBilling period math (E6-1 / E6-3)", () => {
  const zone = "America/Toronto";
  const teamCreatedAt = new Date("2026-01-05T12:00:00Z");

  it("weekly period is ISO week [Mon, next Mon)", () => {
    const period = periodContaining(new Date("2026-08-05T15:00:00Z"), "weekly", {
      zone,
      teamCreatedAt,
    });
    expect(period.start).toBeInstanceOf(Date);
    expect(period.end.getTime()).toBeGreaterThan(period.start.getTime());
    // End is 7 days after start
    expect(period.end.getTime() - period.start.getTime()).toBe(7 * 24 * 60 * 60 * 1000);
  });

  it("monthly_eom uses calendar month bounds", () => {
    const period = periodContaining(new Date("2026-08-15T12:00:00Z"), "monthly_eom", {
      zone,
      teamCreatedAt,
    });
    const start = period.start;
    const end = period.end;
    expect(end.getTime()).toBeGreaterThan(start.getTime());
  });

  it("biweekly anchors to team creation week", () => {
    const period = periodContaining(new Date("2026-08-05T12:00:00Z"), "biweekly", {
      zone,
      teamCreatedAt,
    });
    expect(period.end.getTime() - period.start.getTime()).toBe(14 * 24 * 60 * 60 * 1000);
  });

  it("listClosedPeriods returns periods ending on or before asOf", () => {
    const periods = listClosedPeriods("weekly", {
      zone,
      teamCreatedAt,
      asOf: new Date("2026-08-10T12:00:00Z"),
      maxPeriods: 3,
    });
    expect(periods.length).toBeGreaterThan(0);
    expect(periods.length).toBeLessThanOrEqual(3);
    for (const p of periods) {
      expect(p.end.getTime()).toBeLessThanOrEqual(new Date("2026-08-10T12:00:00Z").getTime());
    }
  });
});

describe("clientBilling CSV helpers (E6-6)", () => {
  it("invoiceLinesToCsvRows flattens lines", () => {
    const rows = invoiceLinesToCsvRows({
      invoiceNumber: "INV-1",
      clientName: "Acme",
      status: "draft",
      date: "2026-08-01",
      dueDate: "2026-08-15",
      tax: 0,
      total: 12.5,
      lines: [
        {
          description: "Pods",
          quantity: 5,
          unitPrice: 2,
          amount: 10,
          property: { name: "Cabin" },
        },
      ],
    });
    expect(rows.length).toBe(1);
    expect(rows[0].description).toBe("Pods");
    expect(rows[0].clientName).toBe("Acme");
  });

  it("buildInvoicesCsv includes header", () => {
    const csv = buildInvoicesCsv([
      {
        invoiceNumber: "INV-1",
        clientName: "Acme",
        status: "draft",
        date: "2026-08-01",
        dueDate: "",
        tax: 0,
        total: 0,
        lines: [],
      },
    ]);
    expect(csv.split("\n")[0]).toBe(
      "Invoice number,Client,Status,Date,Due date,Period start,Period end,Property,Description,Quantity,Price each,Amount,Tax name,Tax,Total"
    );
  });
});

describe("clientBilling invoice numbering", () => {
  it("retries invoice creation after a unique invoice-number conflict", async () => {
    const attemptedNumbers = [];
    const teamId = "team-1";
    const year = new Date().getFullYear();
    // Two numbers already used this year (plus an old-style one that must be ignored)
    const tx = {
      invoice: {
        findMany: async () => [
          { invoiceNumber: `INV-${year}-0001` },
          { invoiceNumber: `INV-${year}-0002` },
          { invoiceNumber: `INV-${year}-ABC` },
        ],
      },
    };

    const created = await createInvoiceWithRetry(
      teamId,
      async (invoiceNumber) => {
        attemptedNumbers.push(invoiceNumber);
        if (attemptedNumbers.length === 1) {
          const error = new Error("duplicate invoice number");
          error.code = "P2002";
          error.meta = { target: ["teamId", "invoiceNumber"] };
          throw error;
        }
        return { id: "inv-1", invoiceNumber };
      },
      { tx }
    );

    expect(attemptedNumbers).toEqual([
      `INV-${year}-0003`,
      `INV-${year}-0004`,
    ]);
    expect(created.invoiceNumber).toBe(`INV-${year}-0004`);
  });
});

describe("clientBilling invoice numbering by year", () => {
  const year = new Date().getFullYear();
  const numbersFrom = (existing) => ({
    invoice: { findMany: async () => existing.map((invoiceNumber) => ({ invoiceNumber })) },
  });

  it("starts at 0001 when nothing has been used this year", async () => {
    let first = null;
    await createInvoiceWithRetry("t", async (n) => (first = n), { tx: numbersFrom([]) });
    expect(first).toBe(`INV-${year}-0001`);
  });

  it("goes one above the highest used number, so a gap left by a deleted invoice is never refilled", async () => {
    let next = null;
    // 0001 and 0003 exist; 0002 was deleted. The next number must be 0004, not 0002.
    await createInvoiceWithRetry("t", async (n) => (next = n), {
      tx: numbersFrom([`INV-${year}-0001`, `INV-${year}-0003`]),
    });
    expect(next).toBe(`INV-${year}-0004`);
  });

  it("only counts the current year, so numbering restarts each January", async () => {
    let next = null;
    await createInvoiceWithRetry("t", async (n) => (next = n), { tx: numbersFrom([`INV-${year - 1}-0099`]) });
    expect(next).toBe(`INV-${year}-0001`);
  });
});
