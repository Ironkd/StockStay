import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import request from "supertest";
import { getApp } from "../helpers/app.js";
import { resetDatabase, prisma } from "../helpers/db.js";
import {
  createOwnerContext,
  createSupplyItem,
  createSku,
  ensureSkuAtLocation,
  authHeader,
} from "../helpers/factories.js";

/**
 * Low-stock alerts (Home "Items running low", Shopping list, Stock "Low" tag).
 *
 * The alert is set in single items (rolls, bottles, ...) but stock is received in packs, so
 * "TP 24" x 2 packs is 48 rolls. These tests pin that arithmetic, the boundary, and the cases where
 * an alert must NOT fire, so a regression shows up here instead of as "Home never warns me".
 */

let app;

beforeAll(async () => {
  app = await getApp();
});

beforeEach(async () => {
  await resetDatabase();
});

const setAlert = (owner, supplyItemId, reorderPoint, reorderQuantity, locationId = owner.stockLocation.id) =>
  request(app)
    .put(`/api/stock-locations/${locationId}/supply-thresholds`)
    .set(authHeader(owner.token))
    .send({ supplyItemId, reorderPoint, reorderQuantity });

const receive = async (owner, sku, packs, locationId = owner.stockLocation.id) => {
  await ensureSkuAtLocation(sku.id, locationId);
  const res = await request(app)
    .post(`/api/skus/${sku.id}/receive`)
    .set(authHeader(owner.token))
    .send({ stockLocationId: locationId, quantity: packs });
  expect(res.status).toBe(201);
};

const lowStock = async (owner) => {
  const res = await request(app).get("/api/location-low-stock").set(authHeader(owner.token));
  expect(res.status).toBe(200);
  return res.body;
};

const toiletPaper = async (owner) => {
  const item = await createSupplyItem(owner.team.id, { name: "Toilet paper", defaultReorderPoint: 0 });
  const tp24 = await createSku(owner.team.id, item.id, { name: "TP 24", packSize: 24, purchasePrice: 20 });
  return { item, tp24 };
};

describe("Low stock: counted in single items, not packs", () => {
  it("flags TP 24 when the packs on hand (x24) are at or under the alert", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const { item, tp24 } = await toiletPaper(owner);
    await receive(owner, tp24, 2); // 2 packs = 48 rolls
    await setAlert(owner, item.id, 60, 48);

    const rows = await lowStock(owner);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      supplyItemId: item.id,
      reorderPoint: "60.000000",
      onHandBase: "48.000000",
      suggestedBuyBase: "48.000000",
    });
    expect(rows[0].supplyItem.name).toBe("Toilet paper");
    expect(rows[0].stockLocation.id).toBe(owner.stockLocation.id);
  });

  it("does not flag it when the alert was typed as packs (5) but stock is 2 packs = 48 rolls", async () => {
    // The trap: "tell me at 5" meant 5 packs, but the alert is in rolls, so 48 is not low.
    const owner = await createOwnerContext({ plan: "pro" });
    const { item, tp24 } = await toiletPaper(owner);
    await receive(owner, tp24, 2);
    await setAlert(owner, item.id, 5);
    expect(await lowStock(owner)).toEqual([]);
  });

  it("adds up different pack sizes of the same item", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const { item, tp24 } = await toiletPaper(owner);
    const tp12 = await createSku(owner.team.id, item.id, { name: "TP 12", packSize: 12, purchasePrice: 10 });
    await receive(owner, tp24, 1); // 24
    await receive(owner, tp12, 2); // 24
    await setAlert(owner, item.id, 47);
    expect(await lowStock(owner)).toEqual([]); // 48 on hand > 47
    await setAlert(owner, item.id, 48);
    const rows = await lowStock(owner);
    expect(rows).toHaveLength(1);
    expect(rows[0].onHandBase).toBe("48.000000");
  });

  it("flags at exactly the alert level and clears once stock is received above it", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const { item, tp24 } = await toiletPaper(owner);
    await receive(owner, tp24, 1); // 24
    await setAlert(owner, item.id, 24);
    expect(await lowStock(owner)).toHaveLength(1);
    await receive(owner, tp24, 1); // 48
    expect(await lowStock(owner)).toEqual([]);
  });

  it("flags an item with nothing in stock at all", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const { item } = await toiletPaper(owner);
    await setAlert(owner, item.id, 10, 0);
    const rows = await lowStock(owner);
    expect(rows).toHaveLength(1);
    expect(rows[0].onHandBase).toBe("0.000000");
    // No "usually buy" amount: suggest the shortfall.
    expect(rows[0].suggestedBuyBase).toBe("10.000000");
  });
});

describe("Low stock: when it must stay quiet", () => {
  it("ignores items with no alert set (alert 0 means no alert)", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const { item } = await toiletPaper(owner);
    await setAlert(owner, item.id, 0);
    expect(await lowStock(owner)).toEqual([]);
  });

  it("ignores archived items and archived storage locations", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const { item } = await toiletPaper(owner);
    await setAlert(owner, item.id, 10);
    expect(await lowStock(owner)).toHaveLength(1);

    await prisma.supplyItem.update({ where: { id: item.id }, data: { archivedAt: new Date() } });
    expect(await lowStock(owner)).toEqual([]);

    await prisma.supplyItem.update({ where: { id: item.id }, data: { archivedAt: null } });
    await prisma.stockLocation.update({
      where: { id: owner.stockLocation.id },
      data: { archivedAt: new Date() },
    });
    expect(await lowStock(owner)).toEqual([]);
  });

  it("does not count archived packs as stock", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const { item, tp24 } = await toiletPaper(owner);
    await receive(owner, tp24, 3); // 72
    await setAlert(owner, item.id, 30);
    expect(await lowStock(owner)).toEqual([]);
    await prisma.sku.update({ where: { id: tp24.id }, data: { archivedAt: new Date() } });
    expect(await lowStock(owner)).toHaveLength(1);
  });

  it("keeps each team's alerts to itself", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const other = await createOwnerContext({ plan: "pro", email: "other-team@example.com" });
    const { item } = await toiletPaper(owner);
    await setAlert(owner, item.id, 10);
    expect(await lowStock(owner)).toHaveLength(1);
    expect(await lowStock(other)).toEqual([]);
  });
});

describe("Low stock: per storage location, most urgent first", () => {
  it("judges each location on its own stock", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const second = await prisma.stockLocation.create({
      data: { teamId: owner.team.id, name: "Garage" },
    });
    const { item, tp24 } = await toiletPaper(owner);
    await receive(owner, tp24, 5, owner.stockLocation.id); // 120 at main
    await receive(owner, tp24, 1, second.id); // 24 at garage
    await setAlert(owner, item.id, 30, 0, owner.stockLocation.id);
    await setAlert(owner, item.id, 30, 0, second.id);

    const rows = await lowStock(owner);
    expect(rows).toHaveLength(1);
    expect(rows[0].stockLocationId).toBe(second.id);
    expect(rows[0].stockLocation.name).toBe("Garage");
  });

  it("lists the emptiest items (compared with their alert) first", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const soap = await createSupplyItem(owner.team.id, { name: "Bar soap", defaultReorderPoint: 0 });
    const soapSku = await createSku(owner.team.id, soap.id, { name: "Soap 10", packSize: 10, purchasePrice: 5 });
    const { item, tp24 } = await toiletPaper(owner);
    await receive(owner, soapSku, 1); // 10 of 40 -> 25%
    await receive(owner, tp24, 1); // 24 of 30 -> 80%
    await setAlert(owner, item.id, 30);
    await setAlert(owner, soap.id, 40);

    const rows = await lowStock(owner);
    expect(rows.map((r) => r.supplyItem.name)).toEqual(["Bar soap", "Toilet paper"]);
  });
});
