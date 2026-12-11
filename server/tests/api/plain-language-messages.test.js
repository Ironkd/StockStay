import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import request from "supertest";
import { getApp } from "../helpers/app.js";
import { resetDatabase } from "../helpers/db.js";
import {
  createOwnerContext,
  createStockScenario,
  createProperty,
  createTeamMember,
  createSupplyItem,
  createSku,
  ensureSkuAtLocation,
  authHeader,
} from "../helpers/factories.js";

/**
 * The error `message` text is shown to customers as-is, so it must be plain language.
 * Error `code`s and status codes are what the app logic keys on and must not change.
 */

let app;

beforeAll(async () => {
  app = await getApp();
});

beforeEach(async () => {
  await resetDatabase();
});

const DEVELOPER_WORDS = /baseQty|packSize|parQuantity|ledger|unreverted|StockOnHand|replenish|supply item|catalogue|Inventory/i;

describe("plain-language API messages", () => {
  it("adjusting below zero says there isn't enough in stock", async () => {
    const scenario = await createStockScenario();
    const res = await request(app)
      .post(`/api/skus/${scenario.sku.id}/adjust`)
      .set(authHeader(scenario.token))
      .send({ stockLocationId: scenario.stockLocation.id, quantityDelta: -5 });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("INSUFFICIENT_STOCK");
    expect(res.body.message).toBe("There isn't enough in stock for that.");
  });

  it("sending stock to a property that isn't connected says to connect it", async () => {
    const scenario = await createStockScenario();
    const unconnected = await createProperty(scenario.team.id, {
      clientId: scenario.client.id,
      name: "Not connected",
    });
    const res = await request(app)
      .post("/api/replenishments")
      .set(authHeader(scenario.token))
      .send({
        stockLocationId: scenario.stockLocation.id,
        propertyId: unconnected.id,
        lines: [{ skuId: scenario.sku.id, baseQty: 1 }],
      });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("NOT_LINKED");
    expect(res.body.message).toBe(
      "This property isn't connected to that location yet. Connect it in the property's Settings."
    );
    expect(res.body.message).not.toMatch(DEVELOPER_WORDS);
  });

  it("sending a zero quantity asks for a quantity above zero", async () => {
    const scenario = await createStockScenario();
    const res = await request(app)
      .post("/api/replenishments")
      .set(authHeader(scenario.token))
      .send({
        stockLocationId: scenario.stockLocation.id,
        propertyId: scenario.property.id,
        lines: [{ skuId: scenario.sku.id, baseQty: 0 }],
      });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Enter a quantity greater than zero.");
  });

  it("moving more than a property has says it doesn't have that many", async () => {
    const scenario = await createStockScenario();
    const other = await createProperty(scenario.team.id, {
      clientId: scenario.client.id,
      name: "Second place",
    });
    await request(app)
      .post(`/api/stock-locations/${scenario.stockLocation.id}/properties`)
      .set(authHeader(scenario.token))
      .send({ propertyId: other.id });

    const res = await request(app)
      .post("/api/replenishments/transfers")
      .set(authHeader(scenario.token))
      .send({
        stockLocationId: scenario.stockLocation.id,
        fromPropertyId: scenario.property.id,
        toPropertyId: other.id,
        skuId: scenario.sku.id,
        baseQty: 5,
      });
    expect(res.status).toBe(409);
    expect(res.body.message).toBe("That property doesn't have that many to move or return.");
  });

  it("moving between the same property asks for two different ones", async () => {
    const scenario = await createStockScenario();
    const res = await request(app)
      .post("/api/replenishments/transfers")
      .set(authHeader(scenario.token))
      .send({
        stockLocationId: scenario.stockLocation.id,
        fromPropertyId: scenario.property.id,
        toPropertyId: scenario.property.id,
        skuId: scenario.sku.id,
        baseQty: 1,
      });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Choose two different properties.");
  });

  it("returning an unknown delivery line says it couldn't find that item", async () => {
    const scenario = await createStockScenario();
    const res = await request(app)
      .post("/api/replenishments/returns")
      .set(authHeader(scenario.token))
      .send({ reversesLineId: "00000000-0000-4000-8000-000000000000", baseQty: 1 });
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("We couldn't find that item.");
  });

  it("receiving into an unknown location says it couldn't find that location", async () => {
    const scenario = await createStockScenario();
    const res = await request(app)
      .post(`/api/skus/${scenario.sku.id}/receive`)
      .set(authHeader(scenario.token))
      .send({ stockLocationId: "00000000-0000-4000-8000-000000000000", quantity: 1 });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("We couldn't find that location.");
  });

  it("the free plan's property limit is explained without jargon", async () => {
    const owner = await createOwnerContext({ plan: "free" });
    await createProperty(owner.team.id);
    const res = await request(app)
      .post("/api/properties")
      .set(authHeader(owner.token))
      .send({ name: "One too many" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PLAN_LIMIT");
    expect(res.body.message).toBe("You've reached your plan's limit for properties. Upgrade to add more.");
  });

  it("item-type plan limit says 'item types', not 'supply items'", async () => {
    const owner = await createOwnerContext({ plan: "free" });
    for (let i = 0; i < 10; i += 1) {
      await createSupplyItem(owner.team.id, { name: `Thing ${i}` });
    }
    const res = await request(app)
      .post("/api/supply-items")
      .set(authHeader(owner.token))
      .send({ name: "Eleventh", baseUnitId: "uom_ea" });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PLAN_LIMIT");
    expect(res.body.message).toBe("You've reached your plan's limit of 10 item types. Upgrade to add more.");
  });

  it("an invalid sign-in token tells the person to sign in again", async () => {
    const res = await request(app).get("/api/properties").set("Authorization", "Bearer not-a-real-token");
    expect(res.status).toBe(403);
    expect(res.body.message).toBe("Your session has expired. Please sign in again.");
  });

  it("a viewer is told they can look but not change anything", async () => {
    const scenario = await createStockScenario();
    const viewer = await createTeamMember(scenario.team.id, { teamRole: "viewer" });
    const res = await request(app)
      .post(`/api/skus/${scenario.sku.id}/adjust`)
      .set(authHeader(viewer.token))
      .send({ stockLocationId: scenario.stockLocation.id, quantityDelta: 1 });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("VIEWER_READ_ONLY");
    expect(res.body.message).toBe("Your role is view only, so you can look but not make changes.");
  });

  it("a negative price is explained in plain words", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const item = await createSupplyItem(owner.team.id);
    const sku = await createSku(owner.team.id, item.id, { packSize: 4, purchasePrice: 4 });
    await ensureSkuAtLocation(sku.id, owner.stockLocation.id);
    const res = await request(app)
      .post(`/api/skus/${sku.id}/receive`)
      .set(authHeader(owner.token))
      .send({ stockLocationId: owner.stockLocation.id, quantity: 1, purchasePrice: -1 });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Price can't be negative.");
  });
});
