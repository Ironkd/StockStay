import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { DateTime } from "luxon";
import { getApp } from "../helpers/app.js";
import { resetDatabase, prisma } from "../helpers/db.js";
import {
  authHeader,
  createClient,
  createOwnerContext,
  createProperty,
  createStockScenario,
  createTeamMember,
  linkLocationToProperty,
} from "../helpers/factories.js";

let app;
const YEAR = new Date().getFullYear();

beforeAll(async () => {
  app = await getApp();
});

beforeEach(async () => {
  vi.clearAllMocks();
  await resetDatabase();
});

const as = (scenario) => authHeader(scenario.token);

/** Receive stock once, then send it to a property as separate deliveries (each makes one charge). */
async function sendStock(scenario, count = 1, { propertyId = scenario.property.id } = {}) {
  const received = await request(app)
    .post(`/api/skus/${scenario.sku.id}/receive`)
    .set(as(scenario))
    .send({ stockLocationId: scenario.stockLocation.id, quantity: 50 });
  expect(received.status).toBeLessThan(300);
  for (let i = 0; i < count; i += 1) {
    const rep = await request(app)
      .post("/api/replenishments")
      .set(as(scenario))
      .send({
        stockLocationId: scenario.stockLocation.id,
        propertyId,
        lines: [{ skuId: scenario.sku.id, baseQty: 10 }],
      });
    expect(rep.status).toBe(201);
  }
}

const invoiceNow = (scenario, body = {}) =>
  request(app)
    .post("/api/billing/invoices")
    .set(as(scenario))
    .send({ clientId: scenario.client.id, ...body });

const waiting = async (scenario) => (await request(app).get("/api/unbilled-lines").set(as(scenario))).body;
const readyGroups = async (token) =>
  (await request(app).get("/api/billing/ready-to-invoice").set(authHeader(token))).body.groups;

describe("Invoice now: numbering", () => {
  it("suggests the next number and doesn't refill a gap left by a deleted invoice", async () => {
    const scenario = await createStockScenario();
    const first = await request(app).get("/api/invoices/next-number").set(as(scenario));
    expect(first.status).toBe(200);
    expect(first.body.invoiceNumber).toBe(`INV-${YEAR}-0001`);

    await sendStock(scenario, 2);
    const lines = await waiting(scenario);
    const a = await invoiceNow(scenario, { replenishmentLineIds: [lines[0].id] });
    const b = await invoiceNow(scenario, { replenishmentLineIds: [lines[1].id] });
    expect(a.body.invoiceNumber).toBe(`INV-${YEAR}-0001`);
    expect(b.body.invoiceNumber).toBe(`INV-${YEAR}-0002`);

    await request(app).delete(`/api/invoices/${a.body.id}`).set(as(scenario));
    const next = await request(app).get("/api/invoices/next-number").set(as(scenario));
    expect(next.body.invoiceNumber).toBe(`INV-${YEAR}-0003`);
  });
});

describe("Invoice now: creating the invoice", () => {
  it("invoices everything waiting for the client when no charges are picked", async () => {
    const scenario = await createStockScenario();
    await sendStock(scenario, 3);

    const made = await invoiceNow(scenario);
    expect(made.status).toBe(201);
    expect(made.body.status).toBe("draft");
    expect(made.body.lines).toHaveLength(3);
    expect(made.body.lines[0].description).toMatch(/^Supplies delivered: /);
    expect(made.body.clientName).toBe(scenario.client.name);
    expect(made.body.currency).toBe("USD");
    expect(await waiting(scenario)).toHaveLength(0);

    const dueAfter = DateTime.fromISO(made.body.dueDate).diff(DateTime.fromISO(made.body.date), "days").days;
    expect(dueAfter).toBe(14);
  });

  it("invoices only the charges that were ticked and leaves the rest waiting", async () => {
    const scenario = await createStockScenario();
    await sendStock(scenario, 3);
    const lines = await waiting(scenario);

    const made = await invoiceNow(scenario, { replenishmentLineIds: [lines[0].id, lines[1].id] });
    expect(made.status).toBe(201);
    expect(made.body.lines).toHaveLength(2);

    const left = await waiting(scenario);
    expect(left.map((l) => l.id)).toEqual([lines[2].id]);
  });

  it("adds typed lines, with or without charges", async () => {
    const scenario = await createStockScenario();
    await sendStock(scenario, 1);
    const lines = await waiting(scenario);

    const mixed = await invoiceNow(scenario, {
      replenishmentLineIds: [lines[0].id],
      customLines: [{ description: "Cleaning fee", quantity: 2, unitPrice: 45 }],
    });
    expect(mixed.status).toBe(201);
    expect(mixed.body.lines).toHaveLength(2);
    const fee = mixed.body.lines.find((l) => l.description === "Cleaning fee");
    expect(Number(fee.amount)).toBe(90);
    expect(fee.replenishmentLineId).toBeNull();
    expect(Number(mixed.body.subtotal)).toBeCloseTo(Number(lines[0].billBackAmount) + 90, 2);

    const only = await invoiceNow(scenario, { customLines: [{ description: "Welcome basket", quantity: 1, unitPrice: 30 }] });
    // No charges are waiting any more, and the typed line alone is a valid invoice.
    expect(only.status).toBe(201);
    expect(only.body.lines).toHaveLength(1);
    expect(only.body.total).toBe(30);
  });

  it("refuses an empty invoice with a plain message", async () => {
    const scenario = await createStockScenario();
    const made = await invoiceNow(scenario);
    expect(made.status).toBe(400);
    expect(made.body.message).toMatch(/nothing to invoice/i);

    const blankLine = await invoiceNow(scenario, { customLines: [{ description: "  ", quantity: 1, unitPrice: 5 }] });
    expect(blankLine.status).toBe(400);
    expect(blankLine.body.message).toMatch(/needs a description/i);
  });

  it("needs a client from this team", async () => {
    const scenario = await createStockScenario();
    const other = await createOwnerContext();
    const strangerClient = await createClient(other.team.id);
    const made = await invoiceNow(scenario, { clientId: strangerClient.id, customLines: [{ description: "x", quantity: 1, unitPrice: 1 }] });
    expect(made.status).toBe(404);
  });

  it("starts tax from the client's rate and name, and lets this invoice differ", async () => {
    const scenario = await createStockScenario();
    await prisma.client.update({ where: { id: scenario.client.id }, data: { taxRate: "13", taxLabel: "HST" } });
    await sendStock(scenario, 2);
    const lines = await waiting(scenario);

    const usual = await invoiceNow(scenario, {
      replenishmentLineIds: [lines[0].id],
      customLines: [{ description: "Fee", quantity: 1, unitPrice: 100 }],
    });
    expect(usual.status).toBe(201);
    expect(usual.body.taxRate).toBe(13);
    expect(usual.body.taxLabel).toBe("HST");
    const subtotal = Number(usual.body.subtotal);
    expect(usual.body.tax).toBeCloseTo(subtotal * 0.13, 2);
    expect(usual.body.total).toBeCloseTo(subtotal * 1.13, 2);

    const different = await invoiceNow(scenario, {
      replenishmentLineIds: [lines[1].id],
      taxRate: 5,
      taxLabel: "GST",
    });
    expect(different.body.taxRate).toBe(5);
    expect(different.body.taxLabel).toBe("GST");

    const noTax = await invoiceNow(scenario, { customLines: [{ description: "Gift", quantity: 1, unitPrice: 10 }], taxRate: "" });
    expect(noTax.body.taxRate).toBe(0);
    expect(noTax.body.tax).toBe(0);
  });

  it("nets credits for returned supplies against charges", async () => {
    const scenario = await createStockScenario();
    await sendStock(scenario, 2);
    const lines = await waiting(scenario);
    // Turn the second delivery into a credit (a return)
    await prisma.replenishmentLine.update({
      where: { id: lines[1].id },
      data: { billBackAmount: `-${Math.abs(Number(lines[1].billBackAmount))}` },
    });
    await prisma.replenishment.update({
      where: { id: lines[1].replenishmentId },
      data: { direction: "return" },
    });

    const made = await invoiceNow(scenario);
    expect(made.status).toBe(201);
    expect(made.body.lines.some((l) => l.description.startsWith("Credit for returned supplies"))).toBe(true);
    expect(Number(made.body.subtotal)).toBeCloseTo(0, 2);
  });

  it("writes the team's currency on the invoice", async () => {
    const scenario = await createStockScenario();
    await prisma.team.update({ where: { id: scenario.team.id }, data: { currency: "CAD" } });
    const made = await invoiceNow(scenario, { customLines: [{ description: "Fee", quantity: 1, unitPrice: 10 }] });
    expect(made.body.currency).toBe("CAD");
  });
});

describe("Invoice now: the number", () => {
  it("assigns one when none is typed, and keeps one that is", async () => {
    const scenario = await createStockScenario();
    const fee = { customLines: [{ description: "Fee", quantity: 1, unitPrice: 10 }] };
    const auto = await invoiceNow(scenario, fee);
    expect(auto.body.invoiceNumber).toBe(`INV-${YEAR}-0001`);
    const typed = await invoiceNow(scenario, { ...fee, invoiceNumber: " MY-7 " });
    expect(typed.body.invoiceNumber).toBe("MY-7");
  });

  it("says so plainly when a typed number is already used, and takes nothing", async () => {
    const scenario = await createStockScenario();
    await sendStock(scenario, 1);
    await invoiceNow(scenario, {
      replenishmentLineIds: [],
      customLines: [{ description: "Fee", quantity: 1, unitPrice: 10 }],
      invoiceNumber: "A-1",
    });
    const dup = await invoiceNow(scenario, { invoiceNumber: "A-1" });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("DUPLICATE_INVOICE_NUMBER");
    expect(dup.body.message).toMatch(/A-1 is already used/);
    // The waiting charge was not taken by the failed attempt
    expect(await waiting(scenario)).toHaveLength(1);
  });
});

describe("Invoice now: a charge is only ever invoiced once", () => {
  it("rejects charges that were already invoiced", async () => {
    const scenario = await createStockScenario();
    await sendStock(scenario, 1);
    const [line] = await waiting(scenario);
    expect((await invoiceNow(scenario, { replenishmentLineIds: [line.id] })).status).toBe(201);

    const again = await invoiceNow(scenario, { replenishmentLineIds: [line.id] });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("CHARGES_ALREADY_INVOICED");
    expect(again.body.message).toMatch(/just invoiced/i);
    expect(await prisma.invoice.count({ where: { teamId: scenario.team.id } })).toBe(1);
  });

  it("lets only one of two simultaneous requests have the same charges", async () => {
    const scenario = await createStockScenario();
    await sendStock(scenario, 3);
    const ids = (await waiting(scenario)).map((l) => l.id);

    const [a, b] = await Promise.all([
      invoiceNow(scenario, { replenishmentLineIds: ids }),
      invoiceNow(scenario, { replenishmentLineIds: ids }),
    ]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(await prisma.invoiceLine.count({ where: { replenishmentLineId: { in: ids } } })).toBe(3);
    expect(await prisma.invoice.count({ where: { teamId: scenario.team.id } })).toBe(1);
  });

  it("won't invoice another client's or another team's charges", async () => {
    const scenario = await createStockScenario();
    const otherClient = await createClient(scenario.team.id, { name: "Other client" });
    const otherProperty = await createProperty(scenario.team.id, { clientId: otherClient.id });
    await linkLocationToProperty(scenario.stockLocation.id, otherProperty.id);
    await sendStock(scenario, 1, { propertyId: otherProperty.id });
    const [theirs] = await waiting(scenario);

    const crossClient = await invoiceNow(scenario, { replenishmentLineIds: [theirs.id] });
    expect(crossClient.status).toBe(409);

    const stranger = await createStockScenario();
    const crossTeam = await invoiceNow(stranger, { replenishmentLineIds: [theirs.id] });
    expect(crossTeam.status).toBe(409);
    expect(await waiting(scenario)).toHaveLength(1);
  });

  it("only offers a property-restricted member the charges at their properties", async () => {
    const scenario = await createStockScenario();
    const otherProperty = await createProperty(scenario.team.id, { clientId: scenario.client.id });
    await linkLocationToProperty(scenario.stockLocation.id, otherProperty.id);
    await sendStock(scenario, 1);
    await sendStock(scenario, 1, { propertyId: otherProperty.id });
    const member = await createTeamMember(scenario.team.id, {
      allowedPages: ["invoices"],
      allowedPropertyIds: [scenario.property.id],
    });

    const seen = await readyGroups(member.token);
    expect(seen).toHaveLength(1);
    expect(seen[0].count).toBe(1);

    const made = await request(app)
      .post("/api/billing/invoices")
      .set(authHeader(member.token))
      .send({ clientId: scenario.client.id });
    expect(made.status).toBe(201);
    expect(made.body.lines).toHaveLength(1);
    // The other property's charge is still waiting
    expect(await waiting(scenario)).toHaveLength(1);
  });
});

describe("Invoice now: charges come back when an invoice lets go of them", () => {
  it("deleting a draft puts its charges back under Ready to invoice, and they can be invoiced again", async () => {
    const scenario = await createStockScenario();
    await sendStock(scenario, 2);
    const made = await invoiceNow(scenario);
    expect(await waiting(scenario)).toHaveLength(0);

    const del = await request(app).delete(`/api/invoices/${made.body.id}`).set(as(scenario));
    expect(del.status).toBe(200);
    expect(await waiting(scenario)).toHaveLength(2);

    const again = await invoiceNow(scenario);
    expect(again.status).toBe(201);
    expect(again.body.lines).toHaveLength(2);
  });

  it("voiding a sent invoice puts its charges back, keeps the voided invoice on record, and they can be invoiced again", async () => {
    const scenario = await createStockScenario();
    await sendStock(scenario, 2);
    const made = await invoiceNow(scenario);
    await request(app).put(`/api/invoices/${made.body.id}`).set(as(scenario)).send({ status: "sent" });

    const voided = await request(app).delete(`/api/invoices/${made.body.id}`).set(as(scenario));
    expect(voided.status).toBe(200);
    expect(voided.body.invoice.status).toBe("void");
    expect(voided.body.invoice.lines).toHaveLength(2);
    expect(await waiting(scenario)).toHaveLength(2);

    const again = await invoiceNow(scenario);
    expect(again.status).toBe(201);
    expect(again.body.lines).toHaveLength(2);
  });
});

describe("Ready to invoice: grouped by client", () => {
  it("groups charges by client with totals, flags clients whose cycle has ended, and lists no-client charges last", async () => {
    const scenario = await createStockScenario();
    const second = await createClient(scenario.team.id, { name: "Aardvark Rentals", billingFrequency: "monthly_eom" });
    const secondProperty = await createProperty(scenario.team.id, { clientId: second.id });
    const orphan = await createProperty(scenario.team.id, { name: "No client yet", clientId: second.id });
    for (const p of [secondProperty, orphan]) await linkLocationToProperty(scenario.stockLocation.id, p.id);

    await sendStock(scenario, 2); // first client: weekly
    await sendStock(scenario, 1, { propertyId: secondProperty.id });
    await sendStock(scenario, 1, { propertyId: orphan.id });
    // The client was removed from this property after the delivery, so its charge has no client.
    await prisma.property.update({ where: { id: orphan.id }, data: { clientId: null } });

    // The first client's charges are from before this week, so their weekly cycle has ended.
    const lastMonth = DateTime.now().minus({ weeks: 3 }).toJSDate();
    const firstLines = await prisma.replenishmentLine.findMany({
      where: { replenishment: { propertyId: scenario.property.id } },
    });
    await prisma.replenishment.updateMany({
      where: { propertyId: scenario.property.id },
      data: { createdAt: lastMonth },
    });
    await prisma.replenishmentLine.updateMany({
      where: { id: { in: firstLines.map((l) => l.id) } },
      data: { createdAt: lastMonth },
    });

    const groups = await readyGroups(scenario.token);
    expect(groups.map((g) => g.client?.name ?? null)).toEqual([scenario.client.name, "Aardvark Rentals", null]);

    const [due, notDue, none] = groups;
    expect(due.count).toBe(2);
    expect(due.due).toBe(true);
    expect(due.dueSince).toBeTruthy();
    expect(due.charges).toBeGreaterThan(0);
    expect(due.net).toBeCloseTo(due.charges - due.credits, 2);
    expect(due.client.billingFrequency).toBe("weekly");

    expect(notDue.count).toBe(1);
    expect(notDue.due).toBe(false);
    expect(none.client).toBeNull();
    expect(none.lines[0].property.name).toBe("No client yet");
  });

  it("carries the client's tax settings so the form can fill them in", async () => {
    const scenario = await createStockScenario();
    await prisma.client.update({ where: { id: scenario.client.id }, data: { taxRate: "9.975", taxLabel: "QST" } });
    await sendStock(scenario, 1);
    const [group] = await readyGroups(scenario.token);
    expect(group.client.taxRate).toBe(9.975);
    expect(group.client.taxLabel).toBe("QST");
  });

  it("is empty when nothing is waiting", async () => {
    const scenario = await createStockScenario();
    expect(await readyGroups(scenario.token)).toEqual([]);
  });
});

describe("Client tax settings", () => {
  const save = (scenario, body) =>
    request(app).post("/api/clients").set(as(scenario)).send({ name: "Tax Client", email: "t@example.com", ...body });

  it("saves a rate and a name and reads them back as a number and text", async () => {
    const scenario = await createStockScenario();
    const created = await save(scenario, { taxRate: "13", taxLabel: "  HST " });
    expect(created.status).toBe(201);
    expect(created.body.taxRate).toBe(13);
    expect(created.body.taxLabel).toBe("HST");

    const list = await request(app).get("/api/clients").set(as(scenario));
    expect(list.body.find((c) => c.id === created.body.id).taxRate).toBe(13);
  });

  it("treats a blank rate as no tax, and lets it be cleared", async () => {
    const scenario = await createStockScenario();
    const created = await save(scenario, { taxRate: 5, taxLabel: "GST" });
    const cleared = await request(app)
      .put(`/api/clients/${created.body.id}`)
      .set(as(scenario))
      .send({ name: "Tax Client", taxRate: "", taxLabel: "" });
    expect(cleared.status).toBe(200);
    expect(cleared.body.taxRate).toBeNull();
    expect(cleared.body.taxLabel).toBeNull();
  });

  it("rejects rates that aren't a percentage, in plain words", async () => {
    const scenario = await createStockScenario();
    for (const taxRate of ["abc", -1, 101]) {
      const res = await save(scenario, { taxRate });
      expect(res.status).toBe(400);
      expect(res.body.message).toMatch(/Tax rate must be/);
    }
    const longName = await save(scenario, { taxRate: 5, taxLabel: "A very long tax name indeed" });
    expect(longName.status).toBe(400);
    expect(longName.body.message).toMatch(/Tax name can be up to 20/);
  });
});

describe("Editing a draft's tax, and the old ways in", () => {
  it("lets a draft change its tax rate and name, recalculating the total", async () => {
    const scenario = await createStockScenario();
    const made = await invoiceNow(scenario, { customLines: [{ description: "Fee", quantity: 1, unitPrice: 200 }] });
    const updated = await request(app)
      .put(`/api/invoices/${made.body.id}`)
      .set(as(scenario))
      .send({ taxRate: 13, taxLabel: "HST" });
    expect(updated.status).toBe(200);
    expect(updated.body.tax).toBe(26);
    expect(updated.body.total).toBe(226);
    expect(updated.body.taxLabel).toBe("HST");
  });

  it("no longer has a 'generate drafts' route", async () => {
    const scenario = await createStockScenario();
    const gone = await request(app).post("/api/billing/generate-drafts").set(as(scenario)).send({});
    expect(gone.status).toBe(404);
  });

  it("a hand-made invoice (old form) gets a number when none is typed, the team currency, and a clear duplicate message", async () => {
    const scenario = await createStockScenario();
    await prisma.team.update({ where: { id: scenario.team.id }, data: { currency: "CAD" } });
    const payload = {
      clientId: scenario.client.id,
      clientName: scenario.client.name,
      date: "2026-08-01",
      dueDate: "2026-08-15",
      items: [{ name: "Pods", quantity: 2, unitPrice: 5, total: 10 }],
      status: "draft",
    };
    const auto = await request(app).post("/api/invoices").set(as(scenario)).send(payload);
    expect(auto.status).toBe(201);
    expect(auto.body.invoiceNumber).toBe(`INV-${YEAR}-0001`);
    expect(auto.body.currency).toBe("CAD");

    const typed = await request(app).post("/api/invoices").set(as(scenario)).send({ ...payload, invoiceNumber: "Z-9" });
    expect(typed.status).toBe(201);
    const dup = await request(app).post("/api/invoices").set(as(scenario)).send({ ...payload, invoiceNumber: "Z-9" });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("DUPLICATE_INVOICE_NUMBER");
  });
});

describe("Tax on the invoice documents", () => {
  it("names the tax and its rate in the CSV", async () => {
    const scenario = await createStockScenario();
    const made = await invoiceNow(scenario, {
      customLines: [{ description: "Fee", quantity: 1, unitPrice: 100 }],
      taxRate: 13,
      taxLabel: "HST",
    });
    const csv = await request(app).get(`/api/invoices/${made.body.id}/export.csv`).set(as(scenario));
    expect(csv.status).toBe(200);
    expect(csv.text).toContain("Tax name");
    expect(csv.text).toContain("HST (13%)");
  });
});

describe("Invoice list: sorted by client, with a status filter", () => {
  async function seedInvoices() {
    const scenario = await createStockScenario();
    const zed = await createClient(scenario.team.id, { name: "Zed Stays" });
    const make = (clientId, clientName, invoiceNumber, status, total, date) =>
      prisma.invoice.create({
        data: {
          teamId: scenario.team.id,
          clientId,
          clientName,
          invoiceNumber,
          date,
          dueDate: "2026-12-31",
          items: "[]",
          subtotal: total,
          tax: 0,
          total,
          status,
        },
      });
    await make(zed.id, "Zed Stays", "Z-1", "sent", 50, "2026-03-01");
    await make(scenario.client.id, scenario.client.name, "A-1", "draft", 10, "2026-03-02");
    await make(scenario.client.id, scenario.client.name, "A-2", "overdue", 20, "2026-03-05");
    await make(scenario.client.id, scenario.client.name, "A-3", "paid", 30, "2026-03-09");
    await make(scenario.client.id, scenario.client.name, "A-4", "void", 40, "2026-03-10");
    return { scenario, zed };
  }
  const list = (scenario, query = "") =>
    request(app).get(`/api/invoices?paginated=true${query}`).set(as(scenario));

  it("keeps each client's invoices together, newest first", async () => {
    const { scenario } = await seedInvoices();
    const res = await list(scenario);
    expect(res.status).toBe(200);
    // Client names sort before "Zed Stays"; within a client, newest date first
    const names = res.body.list.invoices.map((i) => i.clientName);
    expect(names.slice(-1)[0]).toBe("Zed Stays");
    const mine = res.body.list.invoices.filter((i) => i.clientName !== "Zed Stays").map((i) => i.invoiceNumber);
    expect(mine).toEqual(["A-4", "A-3", "A-2", "A-1"]);
    expect(res.body.list.total).toBe(5);
  });

  it("filters by status", async () => {
    const { scenario } = await seedInvoices();
    const numbers = async (status) =>
      (await list(scenario, `&status=${status}`)).body.list.invoices.map((i) => i.invoiceNumber).sort();
    expect(await numbers("draft")).toEqual(["A-1"]);
    expect(await numbers("unpaid")).toEqual(["A-2", "Z-1"]);
    expect(await numbers("paid")).toEqual(["A-3"]);
    expect(await numbers("all")).toEqual(["A-1", "A-2", "A-3", "A-4", "Z-1"]);
  });

  it("gives each client's count and unpaid total for the group headers", async () => {
    const { scenario, zed } = await seedInvoices();
    const res = await list(scenario);
    expect(res.body.clientSummaries[scenario.client.id]).toEqual({ count: 4, unpaidCount: 1, unpaidTotal: 20 });
    expect(res.body.clientSummaries[zed.id]).toEqual({ count: 1, unpaidCount: 1, unpaidTotal: 50 });
  });

  it("pages through the list", async () => {
    const { scenario } = await seedInvoices();
    const first = await list(scenario, "&pageSize=2&page=1");
    const third = await list(scenario, "&pageSize=2&page=3");
    expect(first.body.list.invoices).toHaveLength(2);
    expect(first.body.list.totalPages).toBe(3);
    expect(third.body.list.invoices).toHaveLength(1);
  });

  it("only shows this team's invoices", async () => {
    const { scenario } = await seedInvoices();
    const stranger = await createOwnerContext();
    const res = await list(stranger);
    expect(res.body.list.total).toBe(0);
    expect(res.body.clientSummaries).toEqual({});
    void scenario;
  });
});
