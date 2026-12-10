import { describe, it, expect } from "vitest";
import { buildLineDescription, buildInvoicesCsv } from "../../clientBilling.js";
import { planLimitErrorBody } from "../../planConfig.js";
import { computePackQtyFromBase, LedgerValidationError, parsePurchasedAt } from "../../stockLedger.js";

/**
 * Wording that customers read (invoices, CSV headings, plan limits, validation errors).
 * Property managers are non-technical: no developer words, no field names.
 */

const delivery = (direction) => ({ replenishment: { direction } });

describe("invoice line description (buildLineDescription)", () => {
  it("says what was delivered without repeating the item name", () => {
    const text = buildLineDescription({
      supplyItem: { name: "Toilet paper" },
      sku: { name: "Toilet paper (Kirkland, pack of 40)" },
      ...delivery("replenish"),
    });
    expect(text).toBe("Supplies delivered: Toilet paper (Kirkland, pack of 40)");
    expect(text.match(/Toilet paper/g)).toHaveLength(1);
  });

  it("describes a return as a credit", () => {
    const text = buildLineDescription({
      supplyItem: { name: "Toilet paper" },
      sku: { name: "Toilet paper (Kirkland, pack of 40)" },
      ...delivery("return"),
    });
    expect(text).toBe("Credit for returned supplies: Toilet paper (Kirkland, pack of 40)");
  });

  it("adds the pack name in brackets when it does not start with the item name", () => {
    expect(
      buildLineDescription({
        supplyItem: { name: "Dish soap" },
        sku: { name: "Fairy 500 ml" },
        ...delivery("replenish"),
      })
    ).toBe("Supplies delivered: Dish soap (Fairy 500 ml)");
  });

  it("uses just the item name when the pack has the same name", () => {
    expect(
      buildLineDescription({
        supplyItem: { name: "Sponges" },
        sku: { name: "Sponges" },
        ...delivery("replenish"),
      })
    ).toBe("Supplies delivered: Sponges");
  });

  it("falls back to a plain word, never 'Supply', when there is no name", () => {
    const text = buildLineDescription({ ...delivery("replenish") });
    expect(text).toBe("Supplies delivered: Item");
  });
});

describe("invoice CSV headings", () => {
  const invoice = {
    invoiceNumber: "INV-1",
    clientName: "Acme",
    status: "draft",
    date: "2026-08-01",
    dueDate: "2026-08-15",
    billingPeriodStart: "2026-07-01",
    billingPeriodEnd: "2026-07-31",
    tax: 0,
    total: 5,
    lines: [
      {
        property: { name: "Lake house" },
        description: "Supplies delivered: Sponges",
        baseQtyDeployed: "2",
        unitRate: "2.5",
        billBackAmount: "5",
      },
    ],
  };

  it("uses plain column headings, not code names", () => {
    const header = buildInvoicesCsv([invoice]).split("\n")[0];
    expect(header).toBe(
      "Invoice number,Client,Status,Date,Due date,Period start,Period end,Property,Description,Quantity,Price each,Amount,Tax name,Tax,Total"
    );
    for (const codeName of ["invoiceNumber", "clientName", "billingPeriodStart", "unitPrice", "dueDate"]) {
      expect(header).not.toContain(codeName);
    }
  });

  it("still writes one row per line under those headings", () => {
    const rows = buildInvoicesCsv([invoice]).split("\n");
    expect(rows.length).toBeGreaterThan(1);
    expect(rows[1].startsWith("INV-1,Acme,draft,")).toBe(true);
  });
});

describe("plan limit messages", () => {
  it("names brands & sizes, never 'pack types' or SKUs", () => {
    const body = planLimitErrorBody({ plan: "free", resource: "skus", used: 15, max: 15 });
    expect(body.code).toBe("PLAN_LIMIT");
    expect(body.message).toBe("You've reached your plan's limit of 15 brands & sizes. Upgrade to add more.");
    expect(body.message).not.toMatch(/pack types|sku/i);
  });

  it("says storage locations and uses the singular for 1", () => {
    expect(planLimitErrorBody({ plan: "free", resource: "stockLocations", used: 1, max: 1 }).message).toBe(
      "You've reached your plan's limit of 1 storage location. Upgrade to add more."
    );
    expect(planLimitErrorBody({ plan: "starter", resource: "stockLocations", used: 3, max: 3 }).message).toBe(
      "You've reached your plan's limit of 3 storage locations. Upgrade to add more."
    );
  });

  it("covers properties, item types and people", () => {
    expect(planLimitErrorBody({ plan: "free", resource: "properties", used: 1, max: 1 }).message).toContain(
      "limit of 1 property"
    );
    expect(planLimitErrorBody({ plan: "free", resource: "supplyItems", used: 10, max: 10 }).message).toContain(
      "10 item types"
    );
    expect(planLimitErrorBody({ plan: "free", resource: "users", used: 1, max: 1 }).message).toContain(
      "1 person"
    );
  });

  it("keeps a custom message when one is given", () => {
    expect(
      planLimitErrorBody({ plan: "free", resource: "skus", used: 1, max: 1, message: "Custom text." }).message
    ).toBe("Custom text.");
  });
});

describe("validation messages", () => {
  const messageOf = (fn) => {
    try {
      fn();
    } catch (err) {
      expect(err).toBeInstanceOf(LedgerValidationError);
      return err.message;
    }
    throw new Error("expected an error");
  };

  it("asks for a pack size in plain words", () => {
    expect(messageOf(() => computePackQtyFromBase(5, 0))).toBe("Enter how many are in each pack.");
  });

  it("explains a negative quantity without field names", () => {
    expect(messageOf(() => computePackQtyFromBase(-1, 10))).toBe("Quantity can't be negative.");
  });

  it("explains a non-numeric quantity with a friendly label", () => {
    expect(messageOf(() => computePackQtyFromBase("abc", 10))).toBe("Quantity must be a number.");
    expect(messageOf(() => computePackQtyFromBase(5, "abc"))).toBe("Pack size must be a number.");
  });

  it("explains a bad or far-future date", () => {
    expect(messageOf(() => parsePurchasedAt("not-a-date"))).toBe("Enter a valid date.");
    const far = new Date();
    far.setFullYear(far.getFullYear() + 1);
    expect(messageOf(() => parsePurchasedAt(far.toISOString()))).toBe(
      "The date can't be more than a day in the future."
    );
  });
});
