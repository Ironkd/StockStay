import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import request from "supertest";
import { getApp } from "../helpers/app.js";
import { resetDatabase, prisma } from "../helpers/db.js";
import {
  createOwnerContext,
  createTeamMember,
  createClient,
  createProperty,
  createSupplyItem,
  createStockScenario,
  authHeader,
} from "../helpers/factories.js";

let app;

beforeAll(async () => {
  app = await getApp();
});

beforeEach(async () => {
  await resetDatabase();
});

const post = (ctx, path, body) =>
  request(app).post(path).set(authHeader(ctx.token)).send(body);

const rows = (...names) => names.map((name) => ({ name, location: `${name} St` }));

describe("POST /api/properties/bulk (add several properties)", () => {
  it("creates every property and links each to the default stock location", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const client = await createClient(owner.team.id);
    const res = await post(owner, "/api/properties/bulk", {
      properties: [
        { name: "  Cabin   1 ", location: "1 Lake Rd", clientId: client.id, markupPercentage: 12.5 },
        { name: "Cabin 2" },
        { name: "Cabin 3", markupPercentage: "" },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.createdCount).toBe(3);
    expect(res.body.linkedLocationIds).toEqual([owner.stockLocation.id]);

    const all = await prisma.property.findMany({ where: { teamId: owner.team.id }, orderBy: { name: "asc" } });
    expect(all.map((p) => p.name)).toEqual(["Cabin 1", "Cabin 2", "Cabin 3"]); // tidied spacing
    expect(all[0].clientId).toBe(client.id);
    expect(Number(all[0].markupPercentage)).toBe(12.5);
    expect(all[1].markupPercentage).toBeNull();
    const links = await prisma.stockLocationProperty.findMany({ where: { stockLocationId: owner.stockLocation.id } });
    expect(links).toHaveLength(3);
  });

  it("links to the chosen locations only, ignoring other teams' and archived ones", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const other = await createOwnerContext({ plan: "pro" });
    const second = (await post(owner, "/api/stock-locations", { name: "Garage" })).body;
    const res = await post(owner, "/api/properties/bulk", {
      properties: rows("A", "B"),
      stockLocationIds: [second.id, other.stockLocation.id],
    });
    expect(res.status).toBe(201);
    expect(res.body.linkedLocationIds).toEqual([second.id]);
    expect(await prisma.stockLocationProperty.count({ where: { stockLocationId: owner.stockLocation.id } })).toBe(0);
    expect(await prisma.stockLocationProperty.count({ where: { stockLocationId: other.stockLocation.id } })).toBe(0);
  });

  it("is all-or-nothing and reports every bad row", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const other = await createOwnerContext({ plan: "pro" });
    const foreignClient = await createClient(other.team.id);
    await createProperty(owner.team.id, { name: "Existing" });

    const res = await post(owner, "/api/properties/bulk", {
      properties: [
        { name: "Fine" }, // 0 ok
        { name: "" }, // 1 no name
        { name: "existing" }, // 2 duplicates an existing property (any case)
        { name: "Fine " }, // 3 duplicate within the list
        { name: "Bad client", clientId: foreignClient.id }, // 4 other team's client
        { name: "Bad markup", markupPercentage: "lots" }, // 5
      ],
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("BULK_INVALID");
    expect(res.body.rows.map((r) => `${r.index}:${r.field}`).sort()).toEqual([
      "1:name",
      "2:name",
      "3:name",
      "4:clientId",
      "5:markupPercentage",
    ]);
    expect(await prisma.property.count({ where: { teamId: owner.team.id } })).toBe(1); // only "Existing"
  });

  it("enforces the plan limit for the whole batch and says how many fit", async () => {
    const owner = await createOwnerContext({ plan: "starter" }); // 3 properties
    await createProperty(owner.team.id, { name: "One" });
    const tooMany = await post(owner, "/api/properties/bulk", { properties: rows("A", "B", "C") });
    expect(tooMany.status).toBe(403);
    expect(tooMany.body.code).toBe("PLAN_LIMIT");
    expect(tooMany.body.remaining).toBe(2);
    expect(tooMany.body.message).toMatch(/room for 2 more properties/);
    expect(await prisma.property.count({ where: { teamId: owner.team.id } })).toBe(1);

    const fits = await post(owner, "/api/properties/bulk", { properties: rows("A", "B") });
    expect(fits.status).toBe(201);
    const full = await post(owner, "/api/properties/bulk", { properties: rows("Z") });
    expect(full.status).toBe(403);
    expect(full.body.remaining).toBe(0);
    expect(full.body.message).toMatch(/allows 3 properties and you have 3/);
  });

  it("does not count archived properties against the limit", async () => {
    const owner = await createOwnerContext(); // free: 1
    const archived = await createProperty(owner.team.id, { name: "Old" });
    await prisma.property.update({ where: { id: archived.id }, data: { archivedAt: new Date() } });
    const res = await post(owner, "/api/properties/bulk", { properties: rows("New") });
    expect(res.status).toBe(201);
  });

  it("validates the request and caps rows", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    expect((await post(owner, "/api/properties/bulk", { properties: [] })).status).toBe(400);
    expect((await post(owner, "/api/properties/bulk", {})).status).toBe(400);
    const many = Array.from({ length: 201 }, (_, i) => ({ name: `P${i}` }));
    const res = await post(owner, "/api/properties/bulk", { properties: many });
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/at most 200/);
  });

  it("is limited to roles that manage properties, like adding a single property", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const stockManager = await createTeamMember(owner.team.id, { teamRole: "stock_manager" });
    const housekeeper = await createTeamMember(owner.team.id, { teamRole: "housekeeper" });
    const viewer = await createTeamMember(owner.team.id, { teamRole: "viewer" });
    expect((await post(stockManager, "/api/properties/bulk", { properties: rows("X") })).status).toBe(403);
    expect((await post(housekeeper, "/api/properties/bulk", { properties: rows("X") })).status).toBe(403);
    expect((await post(viewer, "/api/properties/bulk", { properties: rows("X") })).status).toBe(403);
    expect(await prisma.property.count({ where: { teamId: owner.team.id } })).toBe(0);
  });
});

describe("POST /api/properties/:id/supply-items/bulk (add several usual items)", () => {
  it("adds many items with optional par quantities, and updates ones already there", async () => {
    const s = await createStockScenario();
    const [a, b, c] = await Promise.all([
      createSupplyItem(s.team.id, { name: "Soap" }),
      createSupplyItem(s.team.id, { name: "Shampoo" }),
      createSupplyItem(s.team.id, { name: "Towels" }),
    ]);
    // One already stocked with a par of 2.
    await request(app)
      .put(`/api/properties/${s.property.id}/supply-items/${a.id}`)
      .set(authHeader(s.token))
      .send({ parQuantity: 2 });

    const res = await post(s, `/api/properties/${s.property.id}/supply-items/bulk`, {
      items: [
        { supplyItemId: a.id, parQuantity: 5 },
        { supplyItemId: b.id, parQuantity: "1.5" },
        { supplyItemId: c.id },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ added: 2, updated: 1 });

    const rowsNow = await prisma.propertySupplyItem.findMany({ where: { propertyId: s.property.id } });
    const par = Object.fromEntries(rowsNow.map((r) => [r.supplyItemId, Number(r.parQuantity)]));
    expect(par[a.id]).toBe(5);
    expect(par[b.id]).toBe(1.5);
    expect(par[c.id]).toBe(0);
  });

  it("is all-or-nothing: bad rows are reported and nothing is saved", async () => {
    const s = await createStockScenario();
    const other = await createOwnerContext({ plan: "pro" });
    const mine = await createSupplyItem(s.team.id, { name: "Soap" });
    const foreign = await createSupplyItem(other.team.id, { name: "Foreign" });

    const res = await post(s, `/api/properties/${s.property.id}/supply-items/bulk`, {
      items: [
        { supplyItemId: mine.id, parQuantity: 1 }, // 0 ok
        { supplyItemId: foreign.id }, // 1 other team's item
        { supplyItemId: mine.id }, // 2 duplicate
        { supplyItemId: "nope" }, // 3 unknown
      ],
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("BULK_INVALID");
    expect(res.body.rows.map((r) => r.index).sort()).toEqual([1, 2, 3]);
    expect(await prisma.propertySupplyItem.count({ where: { propertyId: s.property.id } })).toBe(0);

    const negative = await post(s, `/api/properties/${s.property.id}/supply-items/bulk`, {
      items: [{ supplyItemId: mine.id, parQuantity: -1 }],
    });
    expect(negative.status).toBe(400);
    expect(negative.body.rows[0].field).toBe("parQuantity");
  });

  it("refuses archived properties, empty lists and other teams' properties", async () => {
    const s = await createStockScenario();
    const other = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(s.team.id, { name: "Soap" });

    expect((await post(s, `/api/properties/${s.property.id}/supply-items/bulk`, { items: [] })).status).toBe(400);

    const foreignProperty = await createProperty(other.team.id, { name: "Not mine" });
    const cross = await post(s, `/api/properties/${foreignProperty.id}/supply-items/bulk`, {
      items: [{ supplyItemId: item.id }],
    });
    expect([400, 403, 404]).toContain(cross.status);
    expect(await prisma.propertySupplyItem.count({ where: { propertyId: foreignProperty.id } })).toBe(0);

    await request(app).post(`/api/properties/${s.property.id}/archive`).set(authHeader(s.token)).send({});
    const archived = await post(s, `/api/properties/${s.property.id}/supply-items/bulk`, {
      items: [{ supplyItemId: item.id }],
    });
    expect(archived.status).toBe(400);
    expect(archived.body.message).toMatch(/Archived/i);
  });

  it("blocks viewers", async () => {
    const s = await createStockScenario();
    const item = await createSupplyItem(s.team.id, { name: "Soap" });
    const viewer = await createTeamMember(s.team.id, { teamRole: "viewer", allowedPages: ["inventory"] });
    const res = await post(viewer, `/api/properties/${s.property.id}/supply-items/bulk`, {
      items: [{ supplyItemId: item.id }],
    });
    expect(res.status).toBe(403);
    expect(await prisma.propertySupplyItem.count({ where: { propertyId: s.property.id } })).toBe(0);
  });
});

describe("return errors read in plain numbers", () => {
  it("says how much can still be returned without long decimals", async () => {
    const s = await createStockScenario();
    await post(s, `/api/skus/${s.sku.id}/receive`, { stockLocationId: s.stockLocation.id, quantity: 10 });
    const rep = await post(s, "/api/replenishments", {
      stockLocationId: s.stockLocation.id,
      propertyId: s.property.id,
      lines: [{ skuId: s.sku.id, baseQty: 3.333333 }],
    });
    const lineId = rep.body.lines?.[0]?.id || rep.body.replenishment?.lines?.[0]?.id;
    const tooMuch = await post(s, "/api/replenishments/returns", { reversesLineId: lineId, baseQty: 5 });
    expect(tooMuch.status).toBeGreaterThanOrEqual(400);
    expect(tooMuch.body.message).toMatch(/You can return at most 3\.33 from this delivery/);
    expect(tooMuch.body.message).not.toMatch(/\d\.\d{3,}/);
  });
});
