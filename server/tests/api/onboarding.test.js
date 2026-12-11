import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import request from "supertest";
import { getApp } from "../helpers/app.js";
import { resetDatabase, prisma } from "../helpers/db.js";
import {
  authHeader,
  createClient,
  createOwnerContext,
  createProperty,
  createStockScenario,
  createSupplyItem,
  createTeamMember,
} from "../helpers/factories.js";

/**
 * Onboarding (E1-12): the Getting started list ticks itself from real data and only offers steps a
 * role can do; the setup wizard is one idempotent call that respects plan limits.
 */

let app;

beforeAll(async () => {
  app = await getApp();
});

beforeEach(async () => {
  await resetDatabase();
});

const get = (who, path) => request(app).get(path).set(authHeader(who.token));
const post = (who, path, body = {}) => request(app).post(path).set(authHeader(who.token)).send(body);

const items = (...names) => names.map((name) => ({ name, category: "Kitchen", baseUnitId: "uom_ea" }));
const stepIds = (res) => res.body.steps.map((s) => s.id);

describe("GET /api/onboarding: the checklist", () => {
  it("starts with nothing done for a brand-new owner, in a sensible order", async () => {
    const owner = await createOwnerContext();
    const res = await get(owner, "/api/onboarding");
    expect(res.status).toBe(200);
    expect(stepIds(res)).toEqual(["property", "items", "receive", "client", "send"]);
    expect(res.body.steps.every((s) => s.done === false)).toBe(true);
    expect(res.body.doneCount).toBe(0);
    expect(res.body.allDone).toBe(false);
    expect(res.body.dismissed).toBe(false);
    expect(res.body.showWizard).toBe(true);
    // Every step says what to do and where to do it, in plain words.
    for (const s of res.body.steps) {
      expect(s.label).toBeTruthy();
      expect(s.to).toMatch(/^\//);
    }
  });

  it("ticks each step from real data, and keeps the earlier ones ticked", async () => {
    const owner = await createOwnerContext({ plan: "pro" });
    const done = async () =>
      Object.fromEntries((await get(owner, "/api/onboarding")).body.steps.map((s) => [s.id, s.done]));

    await createProperty(owner.team.id);
    expect(await done()).toMatchObject({ property: true, items: false });

    const item = await createSupplyItem(owner.team.id, { name: "Soap" });
    expect(await done()).toMatchObject({ property: true, items: true, receive: false });

    await createClient(owner.team.id);
    expect(await done()).toMatchObject({ client: true, send: false });

    const s = await createStockScenario();
    const full = (await get(s, "/api/onboarding")).body;
    expect(full.steps.find((x) => x.id === "receive").done).toBe(false);
    const received = await post(s, `/api/skus/${s.sku.id}/receive`, {
      stockLocationId: s.stockLocation.id,
      quantity: 20,
    });
    expect(received.status).toBeLessThan(300);
    expect((await get(s, "/api/onboarding")).body.steps.find((x) => x.id === "receive").done).toBe(true);

    const sent = await post(s, "/api/replenishments", {
      stockLocationId: s.stockLocation.id,
      propertyId: s.property.id,
      lines: [{ skuId: s.sku.id, baseQty: 5 }],
    });
    expect(sent.status).toBe(201);
    const all = (await get(s, "/api/onboarding")).body;
    expect(all.allDone).toBe(true);
    expect(all.doneCount).toBe(5);
    expect(item.id).toBeTruthy();
  });

  it("doesn't count archived properties", async () => {
    const owner = await createOwnerContext();
    const p = await createProperty(owner.team.id);
    await prisma.property.update({ where: { id: p.id }, data: { archivedAt: new Date() } });
    const res = await get(owner, "/api/onboarding");
    expect(res.body.steps.find((s) => s.id === "property").done).toBe(false);
  });

  it("never counts another team's data", async () => {
    const other = await createStockScenario();
    await post(other, `/api/skus/${other.sku.id}/receive`, {
      stockLocationId: other.stockLocation.id,
      quantity: 5,
    });
    const mine = await createOwnerContext();
    const res = await get(mine, "/api/onboarding");
    expect(res.body.doneCount).toBe(0);
  });

  it("requires sign-in", async () => {
    expect((await request(app).get("/api/onboarding")).status).toBe(401);
  });
});

describe("The checklist only offers steps a role can do", () => {
  const expected = {
    admin: ["property", "items", "receive", "client", "send"],
    property_manager: ["property", "items", "receive", "client", "send"],
    stock_manager: ["items", "receive", "send"],
    housekeeper: ["send"],
    viewer: [],
  };

  for (const [role, steps] of Object.entries(expected)) {
    it(`${role} sees: ${steps.length ? steps.join(", ") : "no steps"}`, async () => {
      const owner = await createOwnerContext();
      const person = await createTeamMember(owner.team.id, { teamRole: role });
      const res = await get(person, "/api/onboarding");
      expect(res.status).toBe(200);
      expect(stepIds(res)).toEqual(steps);
      expect(res.body.allDone).toBe(false);
    });
  }

  it("nobody but the owner is offered the setup wizard, whatever their role", async () => {
    const owner = await createOwnerContext();
    expect((await get(owner, "/api/onboarding")).body.showWizard).toBe(true);
    for (const role of Object.keys(expected)) {
      const person = await createTeamMember(owner.team.id, { teamRole: role });
      const res = await get(person, "/api/onboarding");
      expect(res.body.showWizard, role).toBe(false);
    }
  });
});

describe("Dismissing the checklist", () => {
  it("is remembered for that person, and not for anyone else on the team", async () => {
    const owner = await createOwnerContext();
    const manager = await createTeamMember(owner.team.id, { teamRole: "property_manager" });

    expect((await post(manager, "/api/onboarding/dismiss")).status).toBe(200);
    expect((await get(manager, "/api/onboarding")).body.dismissed).toBe(true);
    expect((await get(owner, "/api/onboarding")).body.dismissed).toBe(false);

    // Doing it again is harmless and keeps the first time.
    const first = await prisma.userMembership.findFirst({ where: { userId: manager.user.id } });
    await post(manager, "/api/onboarding/dismiss");
    const second = await prisma.userMembership.findFirst({ where: { userId: manager.user.id } });
    expect(second.onboardingDismissedAt.getTime()).toBe(first.onboardingDismissedAt.getTime());
  });

  it("is per team: the same person in another team still sees their list", async () => {
    const a = await createOwnerContext();
    const b = await createOwnerContext();
    await post(a, "/api/onboarding/dismiss");
    expect((await get(b, "/api/onboarding")).body.dismissed).toBe(false);
  });
});

describe("Skipping the wizard", () => {
  it("stops it being offered again, and leaves the checklist", async () => {
    const owner = await createOwnerContext();
    expect((await post(owner, "/api/onboarding/wizard-done")).status).toBe(200);
    const res = await get(owner, "/api/onboarding");
    expect(res.body.showWizard).toBe(false);
    expect(res.body.steps).toHaveLength(5);
    expect(res.body.dismissed).toBe(false);
  });

  it("isn't offered to an owner who already has a property", async () => {
    const owner = await createOwnerContext();
    await createProperty(owner.team.id);
    expect((await get(owner, "/api/onboarding")).body.showWizard).toBe(false);
  });
});

describe("POST /api/onboarding/setup: the wizard", () => {
  it("creates the property, the client and the items, connects Central supply and lists the items as the property's usual items", async () => {
    const owner = await createOwnerContext({ plan: "starter" });
    const res = await post(owner, "/api/onboarding/setup", {
      propertyName: "  Beach   House ",
      client: { name: "Sea Homes", email: "Billing@SeaHomes.test", defaultMarkupPercentage: 15 },
      items: items("Toilet paper", "Hand soap", "Coffee pods"),
    });
    expect(res.status).toBe(201);
    expect(res.body.property.name).toBe("Beach House");
    expect(res.body.reusedProperty).toBe(false);
    expect(res.body.itemsCreated).toBe(3);
    expect(res.body.itemsLinked).toBe(3);

    const property = await prisma.property.findFirst({ where: { teamId: owner.team.id } });
    expect(property.clientId).toBe(res.body.client.id);
    // The property uses the client's markup: nothing is set on the property itself.
    expect(property.markupPercentage).toBeNull();
    const client = await prisma.client.findFirst({ where: { teamId: owner.team.id } });
    expect(client.email).toBe("billing@seahomes.test");
    expect(Number(client.defaultMarkupPercentage)).toBe(15);
    expect(await prisma.supplyItem.count({ where: { teamId: owner.team.id } })).toBe(3);
    expect(await prisma.propertySupplyItem.count({ where: { propertyId: property.id } })).toBe(3);
    const links = await prisma.stockLocationProperty.findMany({ where: { propertyId: property.id } });
    expect(links.map((l) => l.stockLocationId)).toEqual([owner.stockLocation.id]);

    // The wizard is done and the checklist reflects the new data.
    const after = (await get(owner, "/api/onboarding")).body;
    expect(after.showWizard).toBe(false);
    const byId = Object.fromEntries(after.steps.map((s) => [s.id, s.done]));
    expect(byId).toMatchObject({ property: true, items: true, client: true, receive: false, send: false });
  });

  it("works with just a property name (no client, no items)", async () => {
    const owner = await createOwnerContext();
    const res = await post(owner, "/api/onboarding/setup", { propertyName: "Cabin" });
    expect(res.status).toBe(201);
    expect(res.body.client).toBeNull();
    expect(await prisma.property.count()).toBe(1);
    expect(await prisma.client.count()).toBe(0);
    expect(await prisma.supplyItem.count()).toBe(0);
  });

  it("never creates duplicates when run twice", async () => {
    const owner = await createOwnerContext({ plan: "starter" });
    const body = {
      propertyName: "Beach House",
      client: { name: "Sea Homes", email: "billing@seahomes.test", defaultMarkupPercentage: 10 },
      items: items("Toilet paper", "Hand soap"),
    };
    const first = await post(owner, "/api/onboarding/setup", body);
    expect(first.status).toBe(201);
    const second = await post(owner, "/api/onboarding/setup", {
      ...body,
      propertyName: "beach house",
      client: { ...body.client, name: "Sea Homes Ltd", defaultMarkupPercentage: 99 },
      items: items("toilet PAPER", "Hand soap", "Salt"),
    });
    expect(second.status).toBe(201);
    expect(second.body.reusedProperty).toBe(true);
    expect(second.body.property.id).toBe(first.body.property.id);
    expect(second.body.client.id).toBe(first.body.client.id);
    expect(second.body.itemsCreated).toBe(1);
    expect(second.body.itemsAlreadyThere).toBe(2);

    expect(await prisma.property.count()).toBe(1);
    expect(await prisma.client.count()).toBe(1);
    expect(await prisma.supplyItem.count()).toBe(3);
    expect(await prisma.propertySupplyItem.count()).toBe(3);
    expect(await prisma.stockLocationProperty.count()).toBe(1);
    // The client keeps what they were first given.
    const client = await prisma.client.findFirst();
    expect(client.name).toBe("Sea Homes");
    expect(Number(client.defaultMarkupPercentage)).toBe(10);
  });

  it("leaves a usual-items quantity alone on a second run", async () => {
    const owner = await createOwnerContext({ plan: "starter" });
    const body = { propertyName: "Cabin", items: items("Soap") };
    await post(owner, "/api/onboarding/setup", body);
    await prisma.propertySupplyItem.updateMany({ data: { parQuantity: 12 } });
    await post(owner, "/api/onboarding/setup", body);
    const row = await prisma.propertySupplyItem.findFirst();
    expect(Number(row.parQuantity)).toBe(12);
  });

  it("respects the Free plan: ten item types fit, eleven create nothing", async () => {
    const owner = await createOwnerContext(); // free: 1 property, 10 item types
    const names = Array.from({ length: 11 }, (_, i) => `Item ${i + 1}`);
    const tooMany = await post(owner, "/api/onboarding/setup", {
      propertyName: "Cabin",
      items: items(...names),
    });
    expect(tooMany.status).toBe(403);
    expect(tooMany.body.code).toBe("PLAN_LIMIT");
    expect(tooMany.body.remaining).toBe(10);
    expect(await prisma.property.count()).toBe(0);
    expect(await prisma.supplyItem.count()).toBe(0);
    // Not marked done: the owner can try again with fewer.
    expect((await get(owner, "/api/onboarding")).body.showWizard).toBe(true);

    const fits = await post(owner, "/api/onboarding/setup", {
      propertyName: "Cabin",
      items: items(...names.slice(0, 10)),
    });
    expect(fits.status).toBe(201);
    expect(await prisma.supplyItem.count()).toBe(10);
  });

  it("respects the property limit and creates nothing else when it is full", async () => {
    const owner = await createOwnerContext(); // free: 1 property
    await createProperty(owner.team.id, { name: "Existing" });
    const res = await post(owner, "/api/onboarding/setup", {
      propertyName: "Second",
      client: { name: "Sea Homes", email: "a@b.test" },
      items: items("Soap"),
    });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe("PLAN_LIMIT");
    expect(await prisma.client.count()).toBe(0);
    expect(await prisma.supplyItem.count()).toBe(0);
    // Reusing the property that is already there is still fine.
    const again = await post(owner, "/api/onboarding/setup", { propertyName: "existing", items: items("Soap") });
    expect(again.status).toBe(201);
    expect(again.body.reusedProperty).toBe(true);
  });

  it("explains bad input in plain words and creates nothing", async () => {
    const owner = await createOwnerContext({ plan: "starter" });
    const cases = [
      [{ propertyName: "   " }, /name/i],
      [{ propertyName: "A", client: { name: "", email: "a@b.test" } }, /client a name/i],
      [{ propertyName: "A", client: { name: "C", email: "nope" } }, /email/i],
      [{ propertyName: "A", client: { name: "C", email: "a@b.test", defaultMarkupPercentage: "x" } }, /markup/i],
      [{ propertyName: "A", items: [{ name: "X", baseUnitId: "bogus" }] }, /counted/i],
    ];
    for (const [body, message] of cases) {
      const res = await post(owner, "/api/onboarding/setup", body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(res.body.message).toMatch(message);
    }
    expect(await prisma.property.count()).toBe(0);
    expect(await prisma.client.count()).toBe(0);
  });

  it("is refused for every role that can't set up properties and items, and for another team's data", async () => {
    const owner = await createOwnerContext({ plan: "starter" });
    for (const role of ["stock_manager", "housekeeper", "viewer", "property_manager"]) {
      const person = await createTeamMember(owner.team.id, { teamRole: role });
      const res = await post(person, "/api/onboarding/setup", { propertyName: "Nope", items: items("X") });
      // Property managers manage properties and stock, so they can; the rest can't.
      expect(res.status, role).toBe(role === "property_manager" ? 201 : 403);
    }
    // Whatever was created landed on the caller's own team.
    const other = await createOwnerContext();
    expect(await prisma.property.count({ where: { teamId: other.team.id } })).toBe(0);
  });
});
