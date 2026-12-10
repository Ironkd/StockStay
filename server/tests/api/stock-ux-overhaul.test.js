import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import request from "supertest";
import { getApp } from "../helpers/app.js";
import { resetDatabase, prisma } from "../helpers/db.js";
import {
  createOwnerContext,
  createTeamMember,
  createStockScenario,
  createSupplyItem,
  createSku,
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

describe("SKU price is optional until first receipt", () => {
  it("creates a SKU without a price", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(owner.team.id, { name: "Pods" });
    const res = await post(owner, "/api/skus", {
      name: "Pods x50",
      supplyItemId: item.id,
      packSize: 50,
    });
    expect(res.status).toBe(201);
    expect(res.body.purchasePrice).toBeNull();
    expect(res.body.unitRate).toBeNull();
  });

  it("still rejects an invalid pack size or negative price", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(owner.team.id, { name: "Pods" });
    const zero = await post(owner, "/api/skus", {
      name: "A",
      supplyItemId: item.id,
      packSize: 0,
    });
    expect(zero.status).toBe(400);
    const missing = await post(owner, "/api/skus", { name: "B", supplyItemId: item.id });
    expect(missing.status).toBe(400);
    const negative = await post(owner, "/api/skus", {
      name: "C",
      supplyItemId: item.id,
      packSize: 10,
      purchasePrice: -1,
    });
    expect(negative.status).toBe(400);
  });

  it("still computes unit rate when a price is supplied", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(owner.team.id, { name: "Pods" });
    const res = await post(owner, "/api/skus", {
      name: "Pods x50",
      supplyItemId: item.id,
      packSize: 50,
      purchasePrice: 25,
    });
    expect(res.status).toBe(201);
    expect(Number(res.body.unitRate)).toBeCloseTo(0.5);
  });

  it("receiving a never-priced SKU needs a price, then prices it", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(owner.team.id, { name: "Pods" });
    const sku = (
      await post(owner, "/api/skus", { name: "Pods x50", supplyItemId: item.id, packSize: 50 })
    ).body;

    const noPrice = await post(owner, `/api/skus/${sku.id}/receive`, {
      stockLocationId: owner.stockLocation.id,
      quantity: 2,
    });
    expect(noPrice.status).toBe(400);
    expect(noPrice.body.message).toMatch(/price/i);
    // Nothing was written.
    expect(await prisma.stockTransaction.count()).toBe(0);

    const ok = await post(owner, `/api/skus/${sku.id}/receive`, {
      stockLocationId: owner.stockLocation.id,
      quantity: 2,
      purchasePrice: 25,
    });
    expect(ok.status).toBe(201);
    const after = await request(app).get(`/api/skus/${sku.id}`).set(authHeader(owner.token));
    expect(Number(after.body.purchasePrice)).toBe(25);
    expect(Number(after.body.unitRate)).toBeCloseTo(0.5);

    // Next receive can reuse the last price.
    const again = await post(owner, `/api/skus/${sku.id}/receive`, {
      stockLocationId: owner.stockLocation.id,
      quantity: 1,
    });
    expect(again.status).toBe(201);
  });

  it("refuses to bill a replenishment from a SKU that has no price", async () => {
    const scenario = await createStockScenario();
    const item = await createSupplyItem(scenario.team.id, { name: "Unpriced" });
    const sku = await prisma.sku.create({
      data: {
        teamId: scenario.team.id,
        supplyItemId: item.id,
        name: "Unpriced pack",
        packSize: 10,
      },
    });
    const soh = await prisma.stockOnHand.create({
      data: { skuId: sku.id, stockLocationId: scenario.stockLocation.id, quantity: 0 },
    });
    // Put stock in via a manual adjustment (no price involved).
    const adj = await post(scenario, `/api/skus/${sku.id}/adjust`, {
      stockLocationId: scenario.stockLocation.id,
      quantityDelta: 5,
    });
    expect(adj.status).toBe(200);

    const res = await post(scenario, "/api/replenishments", {
      stockLocationId: scenario.stockLocation.id,
      propertyId: scenario.property.id,
      lines: [{ skuId: sku.id, baseQty: 5 }],
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("PRICE_MISSING");
    expect(res.body.message).toMatch(/price/i);
    const refreshed = await prisma.stockOnHand.findUnique({ where: { id: soh.id } });
    expect(Number(refreshed.quantity)).toBe(5);
  });
});

describe("categories", () => {
  it("reuses the existing spelling of a category regardless of case", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const first = await post(owner, "/api/supply-items", {
      name: "Sponges",
      category: "Cleaning",
      baseUnitId: "uom_ea",
    });
    expect(first.body.category).toBe("Cleaning");
    const second = await post(owner, "/api/supply-items", {
      name: "Bleach",
      category: "  cleaning ",
      baseUnitId: "uom_ea",
    });
    expect(second.body.category).toBe("Cleaning");
    const patched = await request(app)
      .patch(`/api/supply-items/${second.body.id}`)
      .set(authHeader(owner.token))
      .send({ category: "CLEANING" });
    expect(patched.body.category).toBe("Cleaning");
  });
});

describe("POST /api/supply-items/bulk", () => {
  const items = (...names) =>
    names.map((name) => ({ name, category: "Kitchen", baseUnitId: "uom_ea" }));

  it("creates items, skips existing names (any case), and normalises categories", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    await createSupplyItem(owner.team.id, { name: "Coffee pods", category: "Kitchen" });
    const res = await post(owner, "/api/supply-items/bulk", {
      items: [
        ...items("coffee PODS", "Tea bags"),
        { name: "Salt", category: "kitchen", baseUnitId: "uom_ea" },
        { name: "Pepper", category: "Pantry", baseUnitId: "uom_ea" },
        { name: "Cumin", category: "pantry", baseUnitId: "uom_ea" },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.created.map((i) => i.name).sort()).toEqual(
      ["Cumin", "Pepper", "Salt", "Tea bags"].sort()
    );
    expect(res.body.skipped).toEqual([{ name: "coffee PODS", reason: "exists" }]);
    const byName = Object.fromEntries(res.body.created.map((i) => [i.name, i.category]));
    expect(byName.Salt).toBe("Kitchen");
    expect(byName.Cumin).toBe("Pantry");
  });

  it("enforces the plan limit for the whole selection, creating nothing", async () => {
    const owner = await createOwnerContext(); // free: 10 supply items
    for (let i = 0; i < 8; i += 1) {
      await createSupplyItem(owner.team.id, { name: `Existing ${i}` });
    }
    const res = await post(owner, "/api/supply-items/bulk", {
      items: items("A", "B", "C"),
    });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PLAN_LIMIT");
    expect(res.body.remaining).toBe(2);
    expect(await prisma.supplyItem.count()).toBe(8);

    const fits = await post(owner, "/api/supply-items/bulk", { items: items("A", "B") });
    expect(fits.status).toBe(201);
  });

  it("validates input and blocks viewers", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    expect((await post(owner, "/api/supply-items/bulk", { items: [] })).status).toBe(400);
    expect(
      (
        await post(owner, "/api/supply-items/bulk", {
          items: [{ name: "X", baseUnitId: "nope" }],
        })
      ).status
    ).toBe(400);
    const viewer = await createTeamMember(owner.team.id, {
      teamRole: "viewer",
      allowedPages: ["inventory"],
    });
    const res = await post(viewer, "/api/supply-items/bulk", { items: items("Z") });
    expect(res.status).toBe(403);
  });
});

describe("POST /api/stock-intake (bulk receive)", () => {
  it("receives into an existing SKU and auto-creates SKUs for new pack sizes", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const tp = await createSupplyItem(owner.team.id, { name: "Toilet paper" });
    const soap = await createSupplyItem(owner.team.id, { name: "Soap" });
    const existing = await createSku(owner.team.id, tp.id, {
      name: "TP 24",
      packSize: 24,
      purchasePrice: 12,
    });

    const res = await post(owner, "/api/stock-intake", {
      stockLocationId: owner.stockLocation.id,
      rows: [
        { skuId: existing.id, quantity: 2 }, // price falls back to SKU price
        { supplyItemId: tp.id, packSize: 24, quantity: 1, purchasePrice: 13 }, // reuses TP 24
        { supplyItemId: soap.id, packSize: 6, quantity: 3, purchasePrice: 9 }, // new SKU
        { supplyItemId: soap.id, packSize: 6, quantity: 1, purchasePrice: 9 }, // same new SKU
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.received).toBe(4);
    expect(res.body.createdSkus).toBe(1);

    const skus = await prisma.sku.findMany({ where: { teamId: owner.team.id } });
    expect(skus).toHaveLength(2);
    const created = skus.find((s) => s.supplyItemId === soap.id);
    expect(created.name).toBe("Soap (pack of 6)");
    expect(Number(created.unitRate)).toBeCloseTo(1.5);

    const tpSoh = await prisma.stockOnHand.findFirst({ where: { skuId: existing.id } });
    expect(Number(tpSoh.quantity)).toBe(3);
    const soapSoh = await prisma.stockOnHand.findFirst({ where: { skuId: created.id } });
    expect(Number(soapSoh.quantity)).toBe(4);

    const txns = await prisma.stockTransaction.findMany({ where: { teamId: owner.team.id } });
    expect(txns).toHaveLength(4);
    expect(new Set(txns.map((t) => t.postingId)).size).toBe(1);
    expect(txns.every((t) => t.transactionType === "receipt")).toBe(true);
  });

  it("names single-item packs sensibly and avoids name clashes", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(owner.team.id, { name: "Sponge" });
    await prisma.sku.create({
      data: {
        teamId: owner.team.id,
        supplyItemId: item.id,
        name: "Sponge (single)",
        packSize: 2, // clashing name, different pack size
        purchasePrice: 1,
        unitRate: 0.5,
      },
    });
    const res = await post(owner, "/api/stock-intake", {
      stockLocationId: owner.stockLocation.id,
      rows: [{ supplyItemId: item.id, packSize: 1, quantity: 5, purchasePrice: 2 }],
    });
    expect(res.status).toBe(201);
    const names = (await prisma.sku.findMany({ where: { teamId: owner.team.id } }))
      .map((s) => s.name)
      .sort();
    expect(names).toEqual(["Sponge (single)", "Sponge (single) (2)"]);
  });

  it("is all-or-nothing and reports every bad row", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(owner.team.id, { name: "Soap" });
    const priced = await createSku(owner.team.id, item.id, { packSize: 6, purchasePrice: 9 });
    const unpriced = await prisma.sku.create({
      data: { teamId: owner.team.id, supplyItemId: item.id, name: "Soap big", packSize: 12 },
    });

    const res = await post(owner, "/api/stock-intake", {
      stockLocationId: owner.stockLocation.id,
      rows: [
        { skuId: priced.id, quantity: 1 }, // fine
        { skuId: unpriced.id, quantity: 1 }, // needs a price
        { supplyItemId: item.id, packSize: 24, quantity: 0, purchasePrice: 5 }, // bad qty
        { supplyItemId: item.id, quantity: 1, purchasePrice: 5 }, // missing pack size
        {}, // no item
      ],
    });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("INTAKE_INVALID");
    const flagged = res.body.rows.map((r) => `${r.index}:${r.field}`).sort();
    expect(flagged).toEqual([
      "1:purchasePrice",
      "2:quantity",
      "3:packSize",
      "4:quantity",
      "4:supplyItemId",
    ]);

    // Nothing persisted: no stock, no ledger rows, no new SKUs.
    expect(await prisma.stockTransaction.count()).toBe(0);
    expect(await prisma.stockOnHand.count()).toBe(0);
    expect(await prisma.sku.count({ where: { teamId: owner.team.id } })).toBe(2);
  });

  it("rolls back earlier rows if a later receive fails", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(owner.team.id, { name: "Soap" });
    const res = await post(owner, "/api/stock-intake", {
      stockLocationId: owner.stockLocation.id,
      purchasedAt: "2999-01-01",
      rows: [{ supplyItemId: item.id, packSize: 6, quantity: 1, purchasePrice: 9 }],
    });
    expect(res.status).toBe(400);
    expect(await prisma.sku.count({ where: { teamId: owner.team.id } })).toBe(0);
  });

  it("enforces the SKU plan limit for new SKUs without creating any", async () => {
    const owner = await createOwnerContext(); // free: 15 SKUs
    const item = await createSupplyItem(owner.team.id, { name: "Soap" });
    for (let i = 0; i < 14; i += 1) {
      await createSku(owner.team.id, item.id, { name: `Existing ${i}`, packSize: 100 + i });
    }
    const res = await post(owner, "/api/stock-intake", {
      stockLocationId: owner.stockLocation.id,
      rows: [
        { supplyItemId: item.id, packSize: 1, quantity: 1, purchasePrice: 1 },
        { supplyItemId: item.id, packSize: 2, quantity: 1, purchasePrice: 1 },
      ],
    });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PLAN_LIMIT");
    // Plain words for a non-technical owner: "brands & sizes", never "SKUs" or "pack types".
    expect(res.body.message).toBe(
      "You've reached your plan's limit of 15 brands & sizes. Upgrade to add more."
    );
    expect(res.body.message).not.toMatch(/pack types/i);
    expect(res.body.message).not.toMatch(/sku/i);
    expect(await prisma.sku.count({ where: { teamId: owner.team.id } })).toBe(14);

    // One new SKU still fits.
    const ok = await post(owner, "/api/stock-intake", {
      stockLocationId: owner.stockLocation.id,
      rows: [{ supplyItemId: item.id, packSize: 1, quantity: 1, purchasePrice: 1 }],
    });
    expect(ok.status).toBe(201);
  });

  it("validates the request, caps rows, and enforces roles and tenancy", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const other = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(owner.team.id, { name: "Soap" });
    const otherItem = await createSupplyItem(other.team.id, { name: "Foreign" });

    expect((await post(owner, "/api/stock-intake", { rows: [] })).status).toBe(400);
    expect(
      (await post(owner, "/api/stock-intake", { stockLocationId: owner.stockLocation.id, rows: [] }))
        .status
    ).toBe(400);

    const tooMany = Array.from({ length: 201 }, () => ({
      supplyItemId: item.id,
      packSize: 1,
      quantity: 1,
      purchasePrice: 1,
    }));
    expect(
      (await post(owner, "/api/stock-intake", { stockLocationId: owner.stockLocation.id, rows: tooMany }))
        .status
    ).toBe(400);

    // Another team's item or location is not visible.
    const foreignItem = await post(owner, "/api/stock-intake", {
      stockLocationId: owner.stockLocation.id,
      rows: [{ supplyItemId: otherItem.id, packSize: 1, quantity: 1, purchasePrice: 1 }],
    });
    expect(foreignItem.status).toBe(400);
    const foreignLocation = await post(owner, "/api/stock-intake", {
      stockLocationId: other.stockLocation.id,
      rows: [{ supplyItemId: item.id, packSize: 1, quantity: 1, purchasePrice: 1 }],
    });
    expect(foreignLocation.status).toBe(400);

    const viewer = await createTeamMember(owner.team.id, {
      teamRole: "viewer",
      allowedPages: ["inventory"],
    });
    const asViewer = await post(viewer, "/api/stock-intake", {
      stockLocationId: owner.stockLocation.id,
      rows: [{ supplyItemId: item.id, packSize: 1, quantity: 1, purchasePrice: 1 }],
    });
    expect(asViewer.status).toBe(403);
    expect(await prisma.stockTransaction.count()).toBe(0);
  });
});

describe("packs are identified by item + brand + pack size", () => {
  const intake = (ctx, rows, extra = {}) =>
    post(ctx, "/api/stock-intake", { stockLocationId: ctx.stockLocation.id, rows, ...extra });

  it("keeps different brands of the same size as separate SKUs with separate stock", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(owner.team.id, { name: "Toilet paper" });

    const res = await intake(owner, [
      { supplyItemId: item.id, brand: "Kirkland", packSize: 40, quantity: 2, purchasePrice: 25 },
      { supplyItemId: item.id, brand: "Cashmere", packSize: 40, quantity: 3, purchasePrice: 30 },
      { supplyItemId: item.id, packSize: 40, quantity: 1, purchasePrice: 20 }, // no brand
    ]);
    expect(res.status).toBe(201);
    expect(res.body.createdSkus).toBe(3);

    const skus = await prisma.sku.findMany({ where: { teamId: owner.team.id } });
    expect(skus.map((s) => s.name).sort()).toEqual([
      "Toilet paper (Cashmere, pack of 40)",
      "Toilet paper (Kirkland, pack of 40)",
      "Toilet paper (pack of 40)",
    ]);
    const kirkland = skus.find((s) => s.brand === "Kirkland");
    const soh = await prisma.stockOnHand.findFirst({ where: { skuId: kirkland.id } });
    expect(Number(soh.quantity)).toBe(2);
  });

  it("reuses a SKU when item, brand (any case/spacing) and size all match", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(owner.team.id, { name: "Toilet paper" });
    await intake(owner, [
      { supplyItemId: item.id, brand: "Kirkland", packSize: 40, quantity: 2, purchasePrice: 25 },
    ]);
    const again = await intake(owner, [
      { supplyItemId: item.id, brand: "  kirkland ", packSize: 40, quantity: 1, purchasePrice: 26 },
    ]);
    expect(again.status).toBe(201);
    expect(again.body.createdSkus).toBe(0);
    expect(await prisma.sku.count({ where: { teamId: owner.team.id } })).toBe(1);
    const soh = await prisma.stockOnHand.findFirst();
    expect(Number(soh.quantity)).toBe(3);
  });

  it("records where each receipt was bought from, without tying the SKU to a supplier", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(owner.team.id, { name: "Toilet paper" });
    await intake(
      owner,
      [{ supplyItemId: item.id, brand: "Kirkland", packSize: 40, quantity: 2, purchasePrice: 25 }],
      { supplier: "Costco" }
    );
    const sku = await prisma.sku.findFirst({ where: { teamId: owner.team.id } });
    await intake(
      owner,
      [
        { skuId: sku.id, quantity: 1, purchasePrice: 27 },
        { skuId: sku.id, quantity: 1, purchasePrice: 27, supplier: "Amazon" },
      ],
      { supplier: "Costco" }
    );

    const txns = await prisma.stockTransaction.findMany({ orderBy: { createdAt: "asc" } });
    expect(txns.map((t) => t.supplier)).toEqual(["Costco", "Costco", "Amazon"]);
    expect(sku.supplier).toBeNull();

    const feed = await request(app)
      .get(`/api/stock-transactions?stockLocationId=${owner.stockLocation.id}`)
      .set(authHeader(owner.token));
    expect(feed.body.map((t) => t.supplier).sort()).toEqual(["Amazon", "Costco", "Costco"]);
  });

  it("POST /api/skus names packs automatically and refuses duplicates", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(owner.team.id, { name: "Toilet paper" });
    const first = await post(owner, "/api/skus", {
      supplyItemId: item.id,
      brand: "Kirkland",
      packSize: 40,
    });
    expect(first.status).toBe(201);
    expect(first.body.name).toBe("Toilet paper (Kirkland, pack of 40)");
    expect(first.body.brand).toBe("Kirkland");

    const dup = await post(owner, "/api/skus", {
      supplyItemId: item.id,
      brand: "KIRKLAND",
      packSize: 40,
    });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe("DUPLICATE_PACK");

    const otherBrand = await post(owner, "/api/skus", {
      supplyItemId: item.id,
      brand: "Cashmere",
      packSize: 40,
    });
    expect(otherBrand.status).toBe(201);
  });

  it("PATCH renames an auto-named pack when brand changes, and blocks collisions", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(owner.team.id, { name: "Toilet paper" });
    const a = (
      await post(owner, "/api/skus", { supplyItemId: item.id, brand: "Kirkland", packSize: 40 })
    ).body;
    const b = (
      await post(owner, "/api/skus", { supplyItemId: item.id, brand: "Cashmere", packSize: 40 })
    ).body;

    const renamed = await request(app)
      .patch(`/api/skus/${a.id}`)
      .set(authHeader(owner.token))
      .send({ brand: "Charmin" });
    expect(renamed.status).toBe(200);
    expect(renamed.body.name).toBe("Toilet paper (Charmin, pack of 40)");

    const clash = await request(app)
      .patch(`/api/skus/${b.id}`)
      .set(authHeader(owner.token))
      .send({ brand: "charmin" });
    expect(clash.status).toBe(409);
    expect(clash.body.code).toBe("DUPLICATE_PACK");

    // A hand-typed name is left alone.
    const custom = await request(app)
      .patch(`/api/skus/${b.id}`)
      .set(authHeader(owner.token))
      .send({ name: "Bulk buy" });
    expect(custom.body.name).toBe("Bulk buy");
    const kept = await request(app)
      .patch(`/api/skus/${b.id}`)
      .set(authHeader(owner.token))
      .send({ brand: "Quilted" });
    expect(kept.body.name).toBe("Bulk buy");
  });

  it("names packs of liquids and weights by total contents, e.g. 3 x 750 ml = '2250 ml pack'", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const cleaner = await createSupplyItem(owner.team.id, { name: "Cleaner", baseUnitId: "uom_ml" });
    const res = await intake(owner, [
      { supplyItemId: cleaner.id, brand: "Method", packSize: 2250, quantity: 2, purchasePrice: 9 },
    ]);
    expect(res.status).toBe(201);
    const sku = await prisma.sku.findFirst({ where: { teamId: owner.team.id } });
    expect(sku.name).toBe("Cleaner (Method, 2250 ml pack)");
    expect(Number(sku.unitRate)).toBeCloseTo(0.004);

    const viaApi = await post(owner, "/api/skus", { supplyItemId: cleaner.id, packSize: 750 });
    expect(viaApi.body.name).toBe("Cleaner (750 ml pack)");
  });
});
