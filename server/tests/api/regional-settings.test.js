import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import request from "supertest";
import { DateTime } from "luxon";
import { getApp } from "../helpers/app.js";
import { resetDatabase, prisma } from "../helpers/db.js";
import {
  createOwnerContext,
  createTeamMember,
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

const patchTeam = (ctx, body) => request(app).patch("/api/team").set(authHeader(ctx.token)).send(body);
const get = (ctx, path) => request(app).get(path).set(authHeader(ctx.token));

describe("Team measurements and currency", () => {
  it("defaults to both unit systems and US dollars, so nothing changes on deploy", async () => {
    const owner = await createOwnerContext();
    const team = await get(owner, "/api/team");
    expect(team.status).toBe(200);
    expect(team.body.team.unitSystem).toBe("both");
    expect(team.body.team.currency).toBe("USD");

    const me = await get(owner, "/api/auth/me");
    expect(me.body.unitSystem).toBe("both");
    expect(me.body.currency).toBe("USD");
  });

  it("lets the team owner choose, and the whole app reads it back from /auth/me", async () => {
    const owner = await createOwnerContext();
    const res = await patchTeam(owner, { unitSystem: "us", currency: "CAD" });
    expect(res.status).toBe(200);
    expect(res.body.team.unitSystem).toBe("us");
    expect(res.body.team.currency).toBe("CAD");

    const me = await get(owner, "/api/auth/me");
    expect(me.body.unitSystem).toBe("us");
    expect(me.body.currency).toBe("CAD");
  });

  it("accepts a lower-case currency code and tidies it", async () => {
    const owner = await createOwnerContext();
    const res = await patchTeam(owner, { currency: "cad" });
    expect(res.status).toBe(200);
    expect(res.body.team.currency).toBe("CAD");
  });

  it("rejects values it doesn't offer, in plain words", async () => {
    const owner = await createOwnerContext();
    const units = await patchTeam(owner, { unitSystem: "imperial" });
    expect(units.status).toBe(400);
    expect(units.body.message).toBe("Choose metric, US or both.");
    const money = await patchTeam(owner, { currency: "EUR" });
    expect(money.status).toBe(400);
    expect(money.body.message).toBe("Choose US dollars or Canadian dollars.");
    const row = await prisma.team.findUnique({ where: { id: owner.team.id } });
    expect(row.unitSystem).toBe("both");
    expect(row.currency).toBe("USD");
  });

  it("is for team owners only", async () => {
    const owner = await createOwnerContext();
    const member = await createTeamMember(owner.team.id, { teamRole: "member" });
    const units = await patchTeam(member, { unitSystem: "metric" });
    expect(units.status).toBe(403);
    const money = await patchTeam(member, { currency: "CAD" });
    expect(money.status).toBe(403);
    const row = await prisma.team.findUnique({ where: { id: owner.team.id } });
    expect(row.unitSystem).toBe("both");
    expect(row.currency).toBe("USD");
  });
});

describe("US units", () => {
  it("are available alongside the metric ones, with the right dimension", async () => {
    const owner = await createOwnerContext();
    const res = await get(owner, "/api/units-of-measure");
    expect(res.status).toBe(200);
    const byCode = Object.fromEntries(res.body.map((u) => [u.code, u]));
    for (const code of ["ml", "l", "g", "kg", "fl_oz", "gal", "oz", "lb"]) {
      expect(byCode[code], code).toBeTruthy();
    }
    expect(byCode.fl_oz.dimension).toBe("volume");
    expect(byCode.gal.dimension).toBe("volume");
    expect(byCode.oz.dimension).toBe("mass");
    expect(byCode.lb.dimension).toBe("mass");
  });

  it("name a fluid-ounce pack the way people say it: '25 fl oz pack', not 'fl_oz'", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const cleaner = await createSupplyItem(owner.team.id, { name: "Cleaner", baseUnitId: "uom_fl_oz" });
    const res = await request(app)
      .post("/api/skus")
      .set(authHeader(owner.token))
      .send({ supplyItemId: cleaner.id, brand: "Method", packSize: 25 });
    expect(res.status).toBe(201);
    expect(res.body.name).toBe("Cleaner (Method, 25 fl oz pack)");

    const pounds = await createSupplyItem(owner.team.id, { name: "Laundry powder", baseUnitId: "uom_lb" });
    const lb = await request(app)
      .post("/api/skus")
      .set(authHeader(owner.token))
      .send({ supplyItemId: pounds.id, packSize: 10 });
    expect(lb.body.name).toBe("Laundry powder (10 lb pack)");
  });
});

describe("Invoice currency", () => {
  async function seedUnbilledCharge() {
    const scenario = await createStockScenario();
    await prisma.client.update({ where: { id: scenario.client.id }, data: { billingFrequency: "weekly" } });
    await prisma.team.update({
      where: { id: scenario.team.id },
      data: { createdAt: DateTime.now().minus({ weeks: 3 }).toJSDate() },
    });
    await request(app)
      .post(`/api/skus/${scenario.sku.id}/receive`)
      .set(authHeader(scenario.token))
      .send({ stockLocationId: scenario.stockLocation.id, quantity: 20 });
    const rep = await request(app)
      .post("/api/replenishments")
      .set(authHeader(scenario.token))
      .send({
        stockLocationId: scenario.stockLocation.id,
        propertyId: scenario.property.id,
        lines: [{ skuId: scenario.sku.id, baseQty: 10 }],
      });
    expect(rep.status).toBe(201);
    const closed = DateTime.now().minus({ weeks: 1 }).toJSDate();
    await prisma.replenishment.updateMany({ where: { teamId: scenario.team.id }, data: { createdAt: closed } });
    await prisma.replenishmentLine.updateMany({
      where: { replenishment: { teamId: scenario.team.id } },
      data: { createdAt: closed },
    });
    return scenario;
  }

  it("is written on the draft when it's created, so changing the team setting later never relabels it", async () => {
    const scenario = await seedUnbilledCharge();
    await patchTeam(scenario, { currency: "CAD" });
    const gen = await request(app)
      .post("/api/billing/generate-drafts")
      .set(authHeader(scenario.token))
      .send({});
    expect([200, 201]).toContain(gen.status);

    const before = await get(scenario, "/api/invoices");
    expect(before.body.length).toBeGreaterThan(0);
    for (const inv of before.body) expect(inv.currency).toBe("CAD");

    await patchTeam(scenario, { currency: "USD" });
    const after = await get(scenario, "/api/invoices");
    for (const inv of after.body) expect(inv.currency).toBe("CAD");
  });

  it("is US dollars for a team that never chose", async () => {
    const scenario = await seedUnbilledCharge();
    await request(app).post("/api/billing/generate-drafts").set(authHeader(scenario.token)).send({});
    const list = await get(scenario, "/api/invoices");
    expect(list.body.length).toBeGreaterThan(0);
    for (const inv of list.body) expect(inv.currency).toBe("USD");
  });

  it("describes what was delivered in plain words, without repeating the item name", async () => {
    const scenario = await seedUnbilledCharge();
    await request(app).post("/api/billing/generate-drafts").set(authHeader(scenario.token)).send({});
    const list = await get(scenario, "/api/invoices");
    const line = list.body[0].lines[0];
    expect(line.description).toMatch(/^Supplies delivered: /);
    expect(line.description).not.toMatch(/Replenishment/);
  });
});
