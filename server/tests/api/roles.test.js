import { beforeAll, beforeEach, describe, it, expect } from "vitest";
import request from "supertest";
import { getApp } from "../helpers/app.js";
import { resetDatabase, prisma } from "../helpers/db.js";
import {
  authHeader,
  createProperty,
  createStockScenario,
  createTeamMember,
  linkLocationToProperty,
} from "../helpers/factories.js";

/**
 * Preset roles (server/roles.js): what each role can open, change and see.
 * One scenario, every role, so a change to a role shows up as one clear failure here.
 */

let app;

beforeAll(async () => {
  app = await getApp();
});

beforeEach(async () => {
  await resetDatabase();
});

const ROLES = ["admin", "property_manager", "stock_manager", "housekeeper", "viewer"];

/** An owner with stock sent to a property (so there are prices and charges), plus one person per role. */
async function scenarioWithEveryRole() {
  const s = await createStockScenario();
  const sent = await request(app)
    .post(`/api/skus/${s.sku.id}/receive`)
    .set(authHeader(s.token))
    .send({ stockLocationId: s.stockLocation.id, quantity: 20 });
  expect(sent.status).toBeLessThan(300);
  const rep = await request(app)
    .post("/api/replenishments")
    .set(authHeader(s.token))
    .send({
      stockLocationId: s.stockLocation.id,
      propertyId: s.property.id,
      lines: [{ skuId: s.sku.id, baseQty: 10 }],
    });
  expect(rep.status).toBe(201);

  const people = {};
  for (const role of ROLES) {
    people[role] = await createTeamMember(s.team.id, { teamRole: role });
  }
  return { ...s, people };
}

const get = (who, path) => request(app).get(path).set(authHeader(who.token));
const send = (method, who, path, body) =>
  request(app)[method](path).set(authHeader(who.token)).send(body);

describe("What each role can open", () => {
  it("tells the app which pages and abilities each role has", async () => {
    const s = await scenarioWithEveryRole();
    const me = async (who) => (await get(who, "/api/auth/me")).body;

    const owner = await me(s);
    expect(owner.allowedPages).toEqual(
      expect.arrayContaining(["home", "inventory", "shopping-list", "clients", "invoices", "reports", "settings"])
    );

    expect((await me(s.people.admin)).allowedPages).toContain("settings");
    expect((await me(s.people.property_manager)).allowedPages).toEqual([
      "home", "inventory", "shopping-list", "clients", "invoices", "reports",
    ]);
    expect((await me(s.people.stock_manager)).allowedPages).toEqual(["home", "inventory", "shopping-list", "reports"]);
    expect((await me(s.people.housekeeper)).allowedPages).toEqual(["home", "inventory"]);
    expect((await me(s.people.viewer)).allowedPages).not.toContain("settings");

    const housekeeper = await me(s.people.housekeeper);
    expect(housekeeper.permissions).toMatchObject({ canWrite: true, canSeeMoney: false, canManageStock: false });
    expect((await me(s.people.viewer)).permissions).toMatchObject({ canWrite: false, canSeeMoney: true });
  });

  it.each([
    // [route, who can open it]
    ["/api/invoices", ["admin", "property_manager", "viewer"]],
    ["/api/team", ["admin"]], // Settings
  ])("%s is open to the right roles", async (path, allowed) => {
    const s = await scenarioWithEveryRole();
    for (const role of ROLES) {
      const res = await get(s.people[role], path);
      expect(res.status, `${role} on ${path}`).toBe(allowed.includes(role) ? 200 : 403);
    }
    expect((await get(s, path)).status).toBe(200); // owner
  });

  it("clients: the Clients page sees full details, other roles only see names", async () => {
    const s = await scenarioWithEveryRole();
    const full = await get(s.people.property_manager, "/api/clients");
    expect(full.status).toBe(200);
    expect(full.body[0].email).toBeTruthy();
    for (const role of ["stock_manager", "housekeeper"]) {
      const res = await get(s.people[role], "/api/clients");
      expect(res.status, role).toBe(200);
      expect(Object.keys(res.body[0]).sort(), role).toEqual(["id", "name"]);
    }
  });

  it("everyone can open Stock and Properties", async () => {
    const s = await scenarioWithEveryRole();
    for (const role of ROLES) {
      expect((await get(s.people[role], "/api/properties")).status, role).toBe(200);
      expect((await get(s.people[role], "/api/stock-locations")).status, role).toBe(200);
    }
  });

  it("a stored role the app doesn't recognise gets no access (and 'member' still works as Property Manager)", async () => {
    const s = await createStockScenario();
    const unknown = await createTeamMember(s.team.id, { teamRole: "bogus" });
    const legacy = await createTeamMember(s.team.id, { teamRole: "member" });

    expect((await get(unknown, "/api/clients")).status).toBe(403);
    expect((await send("post", unknown, "/api/properties", { name: "X" })).status).toBe(403);

    const me = (await get(legacy, "/api/auth/me")).body;
    expect(me.teamRole).toBe("property_manager");
    expect((await get(legacy, "/api/clients")).status).toBe(200);
  });
});

describe("What each role can change", () => {
  it("only owners, admins and property managers manage properties", async () => {
    const s = await scenarioWithEveryRole();
    const allowed = ["admin", "property_manager"];
    for (const role of ROLES) {
      const res = await send("post", s.people[role], "/api/properties", { name: `By ${role}` });
      expect(res.status, role).toBe(allowed.includes(role) ? 201 : 403);
    }
  });

  it("stock managers and up receive stock; housekeepers can't; view only can't change anything", async () => {
    const s = await scenarioWithEveryRole();
    const allowed = ["admin", "property_manager", "stock_manager"];
    for (const role of ROLES) {
      const res = await send("post", s.people[role], `/api/skus/${s.sku.id}/receive`, {
        stockLocationId: s.stockLocation.id,
        quantity: 1,
      });
      expect(res.status, role).toBe(allowed.includes(role) ? 201 : 403);
      if (role === "housekeeper") expect(res.body.code).toBe("ROLE_CANNOT_MANAGE_STOCK");
      if (role === "viewer") expect(res.body.code).toBe("VIEWER_READ_ONLY");
    }
  });

  it("everyone except view only can send stock to a property", async () => {
    const s = await scenarioWithEveryRole();
    for (const role of ROLES) {
      const res = await send("post", s.people[role], "/api/replenishments", {
        stockLocationId: s.stockLocation.id,
        propertyId: s.property.id,
        lines: [{ skuId: s.sku.id, baseQty: 1 }],
      });
      expect(res.status, role).toBe(role === "viewer" ? 403 : 201);
    }
  });

  it("stock alerts are set by stock managers and up, not housekeepers", async () => {
    const s = await scenarioWithEveryRole();
    const put = (who) =>
      send("put", who, `/api/stock-locations/${s.stockLocation.id}/supply-thresholds`, {
        supplyItemId: s.supplyItem.id,
        reorderPoint: 5,
        reorderQuantity: 10,
      });
    expect((await put(s.people.stock_manager)).status).toBe(200);
    expect((await put(s.people.housekeeper)).status).toBe(403);
    expect((await put(s.people.viewer)).status).toBe(403);
  });

  it("clients can be added by admins and property managers only", async () => {
    const s = await scenarioWithEveryRole();
    for (const role of ROLES) {
      const res = await send("post", s.people[role], "/api/clients", {
        name: `Client ${role}`,
        email: `${role}@example.com`,
      });
      expect(res.status, role).toBe(["admin", "property_manager"].includes(role) ? 201 : 403);
    }
  });
});

describe("People: who can invite and change roles", () => {
  it("owners and admins invite people; nobody else can", async () => {
    // A small team: the Pro plan allows 5 people, and a full team would hit that limit instead.
    const s = await createStockScenario();
    const people = {};
    for (const role of ["admin", "property_manager", "housekeeper"]) {
      people[role] = await createTeamMember(s.team.id, { teamRole: role });
    }
    for (const role of Object.keys(people)) {
      const res = await send("post", people[role], "/api/team/invitations", {
        email: `invite-${role}@example.com`,
        teamRole: "housekeeper",
      });
      // Property managers and below don't even have Settings, so they're stopped before the role check.
      expect(res.status, `${role}: ${JSON.stringify(res.body)}`).toBe(role === "admin" ? 201 : 403);
    }
    expect(
      (await send("post", s, "/api/team/invitations", { email: "owner-invite@example.com", teamRole: "viewer" })).status
    ).toBe(201);
  });

  it("only offers real roles, never owner or the old 'member'", async () => {
    const s = await scenarioWithEveryRole();
    for (const teamRole of ["owner", "member", "janitor"]) {
      const res = await send("post", s, "/api/team/invitations", { email: `x-${teamRole}@example.com`, teamRole });
      expect(res.status, teamRole).toBe(400);
      expect(res.body.message).toMatch(/Choose a role: Admin, Property Manager, Stock Manager, Housekeeper, View only/);
    }
  });

  it("an admin can change a person's role, but never the owner's", async () => {
    const s = await scenarioWithEveryRole();
    const target = s.people.stock_manager;
    const changed = await send("patch", s.people.admin, `/api/team/members/${target.user.id}`, {
      teamRole: "housekeeper",
    });
    expect(changed.status).toBe(200);
    expect(changed.body.teamRole).toBe("housekeeper");

    const ownerEdit = await send("patch", s.people.admin, `/api/team/members/${s.user.id}`, { teamRole: "viewer" });
    expect(ownerEdit.status).toBe(403);
    const ownerRemove = await request(app)
      .delete(`/api/team/members/${s.user.id}`)
      .set(authHeader(s.people.admin.token));
    expect(ownerRemove.status).toBe(403);

    const bad = await send("patch", s.people.admin, `/api/team/members/${target.user.id}`, { teamRole: "owner" });
    expect(bad.status).toBe(400);
  });

  it("plan, branding and team name stay with the owner", async () => {
    const s = await scenarioWithEveryRole();
    const admin = s.people.admin;
    expect((await send("patch", admin, "/api/team", { invoiceStyle: { accent: "#000" } })).status).toBe(403);
    expect((await send("patch", admin, "/api/team", { name: "Renamed by admin" })).status).toBe(403);
    expect((await send("patch", admin, "/api/team", { currency: "USD" })).status).toBe(403);
  });
});

describe("Optional limit to some properties", () => {
  it("is kept for roles that use it and dropped for roles that always see everything", async () => {
    const s = await createStockScenario();
    const other = await createProperty(s.team.id, { name: "Other" });
    const ids = [s.property.id];

    const housekeeper = await send("post", s, "/api/team/invitations", {
      email: "hk@example.com",
      teamRole: "housekeeper",
      allowedPropertyIds: ids,
    });
    expect(housekeeper.body.allowedPropertyIds).toEqual(ids);

    const admin = await send("post", s, "/api/team/invitations", {
      email: "adm@example.com",
      teamRole: "admin",
      allowedPropertyIds: ids,
    });
    expect(admin.body.allowedPropertyIds).toBeNull();

    // Changing a limited person to a role without a limit clears it rather than leaving it hidden.
    const limited = await createTeamMember(s.team.id, { teamRole: "housekeeper", allowedPropertyIds: [other.id] });
    const promoted = await send("patch", s, `/api/team/members/${limited.user.id}`, { teamRole: "stock_manager" });
    expect(promoted.body.allowedPropertyIds).toBeNull();
    const row = await prisma.userMembership.findUnique({ where: { id: limited.membership.id } });
    expect(row.allowedPropertyIds).toBeNull();
  });

  it("limits a housekeeper to their properties, and doesn't limit a stock manager", async () => {
    const s = await scenarioWithEveryRole();
    const other = await createProperty(s.team.id, { name: "Other place", clientId: s.client.id });
    await linkLocationToProperty(s.stockLocation.id, other.id);
    const hk = await createTeamMember(s.team.id, { teamRole: "housekeeper", allowedPropertyIds: [s.property.id] });
    // Stored limit on a role that ignores it (e.g. left over from before a role change)
    const sm = await createTeamMember(s.team.id, { teamRole: "stock_manager", allowedPropertyIds: [s.property.id] });

    const list = await get(hk, "/api/properties");
    expect(list.body.map((p) => p.id)).toEqual([s.property.id]);

    const denied = await send("post", hk, "/api/replenishments", {
      stockLocationId: s.stockLocation.id,
      propertyId: other.id,
      lines: [{ skuId: s.sku.id, baseQty: 1 }],
    });
    expect(denied.status).toBe(403);
    expect(denied.body.code).toBe("PROPERTY_ACCESS_DENIED");

    expect((await get(sm, "/api/auth/me")).body.allowedPropertyIds).toBeNull();
    expect((await get(sm, "/api/properties")).body.length).toBe(2);
  });
});

describe("Housekeepers don't see money", () => {
  const MONEY = /"(purchasePrice|unitRate|lastPurchasePrice|lastUnitRate|unitPrice|billBackAmount|markupPercentage)"/;

  it("leaves prices and charges out of stock, property and replenishment responses", async () => {
    const s = await scenarioWithEveryRole();
    const hk = s.people.housekeeper;
    const paths = [
      "/api/skus",
      "/api/supply-items",
      `/api/stock-locations/${s.stockLocation.id}`,
      "/api/stock-locations",
      "/api/properties",
      "/api/replenishments",
      "/api/stock-transactions",
    ];
    for (const path of paths) {
      const mine = await get(hk, path);
      expect(mine.status, path).toBe(200);
      expect(JSON.stringify(mine.body), `${path} for a housekeeper`).not.toMatch(MONEY);
    }
    // Owners do get them (so the filter is what removed them, not an empty response)
    const skus = JSON.stringify((await get(s, "/api/skus")).body);
    expect(skus).toMatch(/"purchasePrice"/);
    expect(JSON.stringify((await get(s, "/api/replenishments")).body)).toMatch(/"billBackAmount"|"unitRate"/);
  });

  it("keeps charges waiting to be invoiced to roles that have Billing (and prices)", async () => {
    const s = await scenarioWithEveryRole();
    for (const role of ["housekeeper", "stock_manager"]) {
      expect((await get(s.people[role], "/api/unbilled-lines")).status, role).toBe(403);
      expect((await get(s.people[role], "/api/billing/ready-to-invoice")).status, role).toBe(403);
    }
    for (const role of ["admin", "property_manager", "viewer"]) {
      expect((await get(s.people[role], "/api/unbilled-lines")).status, role).toBe(200);
    }
  });

  it("still lets a housekeeper do the job: send stock and see what's on hand", async () => {
    const s = await scenarioWithEveryRole();
    const hk = s.people.housekeeper;
    const rep = await send("post", hk, "/api/replenishments", {
      stockLocationId: s.stockLocation.id,
      propertyId: s.property.id,
      lines: [{ skuId: s.sku.id, baseQty: 1 }],
    });
    expect(rep.status).toBe(201);
    const stock = await get(hk, `/api/stock-locations/${s.stockLocation.id}`);
    expect(stock.status).toBe(200);
    expect(stock.body.id).toBe(s.stockLocation.id);
    expect((await get(hk, "/api/location-low-stock")).status).toBe(200);
  });
});

describe("The people list", () => {
  it("shows each person's role, with pages worked out from the role", async () => {
    const s = await scenarioWithEveryRole();
    const team = await get(s, "/api/team");
    const byRole = Object.fromEntries(team.body.members.map((m) => [m.teamRole, m]));
    expect(byRole.housekeeper.allowedPages).toEqual(["home", "inventory"]);
    expect(byRole.owner).toBeTruthy();
  });
});
