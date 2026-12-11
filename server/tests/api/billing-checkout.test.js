import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { prisma, resetDatabase } from "../helpers/db.js";
import { authHeader, createOwnerContext, createTeamMember } from "../helpers/factories.js";

const PRICE_ENV = {
  STRIPE_STARTER_PRICE_ID: "price_starter_m",
  STRIPE_STARTER_ANNUAL_PRICE_ID: "price_starter_y",
  STRIPE_PRO_PRICE_ID: "price_pro_m",
  STRIPE_PRO_ANNUAL_PRICE_ID: "price_pro_y",
  STRIPE_EXTRA_USER_PRICE_ID: "price_extra",
};
const MANAGED_ENV = ["APP_ENV", "CORS_ORIGIN", "STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET", ...Object.keys(PRICE_ENV)];

let stripeMock;
let exitSpy;
const savedEnv = {};

function makeStripeMock() {
  return {
    customers: { create: vi.fn(async () => ({ id: "cus_new" })) },
    checkout: { sessions: { create: vi.fn(async () => ({ url: "https://checkout.stripe.test/session" })) } },
    subscriptions: { retrieve: vi.fn(), update: vi.fn(async () => ({})) },
    billingPortal: { sessions: { create: vi.fn(async () => ({ url: "https://portal.stripe.test" })) } },
    webhooks: { constructEvent: vi.fn() },
  };
}

/** Fresh server + billing modules with the given env and a mocked Stripe SDK. */
async function loadApp(env) {
  vi.resetModules();
  for (const key of MANAGED_ENV) delete process.env[key];
  Object.assign(process.env, env);
  stripeMock = makeStripeMock();
  vi.doMock("stripe", () => ({
    default: class StripeMock {
      constructor() {
        return stripeMock;
      }
    },
  }));
  const server = await import("../../server.js");
  return server.app;
}

// CORS_ORIGIN is required by server.js on staging/production (CI has no server/.env to supply it).
const STAGING = { APP_ENV: "staging", CORS_ORIGIN: "https://staging.example.com", STRIPE_SECRET_KEY: "sk_test_123", STRIPE_WEBHOOK_SECRET: "whsec_1", ...PRICE_ENV };

beforeEach(async () => {
  await resetDatabase();
  await prisma.processedWebhookEvent.deleteMany();
  for (const key of MANAGED_ENV) savedEnv[key] = process.env[key];
  exitSpy = vi.spyOn(process, "exit").mockImplementation(() => undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "log").mockImplementation(() => {});
});

afterEach(() => {
  vi.doUnmock("stripe");
  for (const key of MANAGED_ENV) {
    if (savedEnv[key] === undefined) delete process.env[key];
    else process.env[key] = savedEnv[key];
  }
  vi.restoreAllMocks();
});

function checkout(app, token, body) {
  return request(app).post("/api/billing/create-checkout-session").set(authHeader(token)).send(body);
}

describe("GET /api/billing/config", () => {
  it("staging (test key): configured, test mode, every option available, trial length from plan config", async () => {
    const app = await loadApp(STAGING);
    const res = await request(app).get("/api/billing/config");
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      configured: true,
      testMode: true,
      trialDays: 14,
      prices: { starter: { monthly: true, annual: true }, pro: { monthly: true, annual: true } },
      extraUsers: true,
    });
    expect(JSON.stringify(res.body)).not.toContain("sk_test");
  });

  it("production (live key): configured, NOT test mode", async () => {
    const app = await loadApp({ ...STAGING, APP_ENV: "production", STRIPE_SECRET_KEY: "sk_live_123" });
    const res = await request(app).get("/api/billing/config");
    expect(res.body.configured).toBe(true);
    expect(res.body.testMode).toBe(false);
  });

  it("no Stripe key: billing off", async () => {
    const app = await loadApp({ APP_ENV: "staging", CORS_ORIGIN: "https://staging.example.com" });
    const res = await request(app).get("/api/billing/config");
    expect(res.body).toMatchObject({ configured: false, testMode: false });
  });
});

describe("key mode must match APP_ENV", () => {
  it("staging with a LIVE key: billing is refused, Stripe is never called, and the problem is logged loudly", async () => {
    const app = await loadApp({ ...STAGING, STRIPE_SECRET_KEY: "sk_live_123" });
    // server.js asks the process to exit at startup (mocked here so the route can still be exercised)
    expect(exitSpy).toHaveBeenCalledWith(1);
    const owner = await createOwnerContext();
    const res = await checkout(app, owner.token, { plan: "pro", billingPeriod: "monthly" });
    expect(res.status).toBe(503);
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
    expect(stripeMock.customers.create).not.toHaveBeenCalled();
    const logged = console.error.mock.calls.map((c) => c.join(" ")).join("\n");
    expect(logged).toMatch(/FATAL/);
    expect(logged).toMatch(/never use live keys/);
    expect(logged).not.toContain("sk_live_123");
    const config = await request(app).get("/api/billing/config");
    expect(config.body).toMatchObject({ configured: false, testMode: false });
  });

  it("production with a TEST key: billing is refused", async () => {
    const app = await loadApp({ ...STAGING, APP_ENV: "production", STRIPE_SECRET_KEY: "sk_test_123" });
    expect(exitSpy).toHaveBeenCalledWith(1);
    const owner = await createOwnerContext();
    const res = await checkout(app, owner.token, { plan: "pro", billingPeriod: "monthly" });
    expect(res.status).toBe(503);
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
    const portal = await request(app).post("/api/billing/customer-portal").set(authHeader(owner.token)).send({});
    expect(portal.status).toBe(503);
    expect(stripeMock.billingPortal.sessions.create).not.toHaveBeenCalled();
  });

  it("a matching key does not exit the process", async () => {
    await loadApp(STAGING);
    expect(exitSpy).not.toHaveBeenCalled();
  });

  it("the server process really refuses to start on a mismatch (exit code 1, FATAL, key not printed)", () => {
    const serverDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
    let failure;
    try {
      execFileSync(process.execPath, ["--input-type=module", "-e", 'await import("./server.js")'], {
        cwd: serverDir,
        env: {
          ...process.env,
          APP_ENV: "staging",
          NODE_ENV: "production",
          JWT_SECRET: "test-secret-for-child",
          CORS_ORIGIN: "https://staging.example.com",
          STRIPE_SECRET_KEY: "sk_live_SHOULD_NOT_APPEAR",
        },
        stdio: "pipe",
        timeout: 60_000,
      });
    } catch (err) {
      failure = err;
    }
    expect(failure).toBeTruthy();
    expect(failure.status).toBe(1);
    const output = `${failure.stderr}${failure.stdout}`;
    expect(output).toMatch(/FATAL: STRIPE_SECRET_KEY is a LIVE-mode key but APP_ENV=staging requires Stripe TEST mode/);
    expect(output).not.toContain("SHOULD_NOT_APPEAR");
  });
});

describe("POST /api/billing/create-checkout-session: the customer picks plan and interval", () => {
  it.each([
    ["starter", "monthly", "price_starter_m"],
    ["starter", "annual", "price_starter_y"],
    ["pro", "monthly", "price_pro_m"],
    ["pro", "annual", "price_pro_y"],
  ])("%s %s goes to Stripe with %s", async (plan, billingPeriod, priceId) => {
    const app = await loadApp(STAGING);
    const owner = await createOwnerContext();
    const res = await checkout(app, owner.token, { plan, billingPeriod });
    expect(res.status).toBe(200);
    expect(res.body.url).toBe("https://checkout.stripe.test/session");
    const args = stripeMock.checkout.sessions.create.mock.calls[0][0];
    expect(args.line_items).toEqual([{ price: priceId, quantity: 1 }]);
    expect(args.metadata).toMatchObject({ organizationId: owner.organization.id, plan });
    expect(args.subscription_data.metadata.plan).toBe(plan);
    expect(args.mode).toBe("subscription");
  });

  it("success and cancel return to Settings", async () => {
    const app = await loadApp(STAGING);
    const owner = await createOwnerContext();
    await checkout(app, owner.token, { plan: "pro", billingPeriod: "monthly" });
    const args = stripeMock.checkout.sessions.create.mock.calls[0][0];
    expect(args.success_url).toContain("/settings?checkout=success");
    expect(args.cancel_url).toContain("/settings?checkout=cancelled");
  });

  it("does not guess: no plan, an unknown plan or Free is a 400", async () => {
    const app = await loadApp(STAGING);
    const owner = await createOwnerContext();
    for (const body of [{}, { plan: "free" }, { plan: "enterprise" }, { billingPeriod: "annual" }]) {
      const res = await checkout(app, owner.token, body);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("INVALID_PLAN");
    }
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("an interval with no Stripe price is refused, never silently swapped for monthly", async () => {
    const { STRIPE_PRO_ANNUAL_PRICE_ID: _omit, ...withoutProAnnual } = STAGING;
    const app = await loadApp(withoutProAnnual);
    const owner = await createOwnerContext();
    const res = await checkout(app, owner.token, { plan: "pro", billingPeriod: "annual" });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe("PRICE_NOT_CONFIGURED");
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("a new customer gets the configured trial; a browser-supplied stripeTrialDays is ignored", async () => {
    const app = await loadApp(STAGING);
    const owner = await createOwnerContext();
    await checkout(app, owner.token, { plan: "pro", billingPeriod: "monthly", stripeTrialDays: 365 });
    expect(stripeMock.checkout.sessions.create.mock.calls[0][0].subscription_data.trial_period_days).toBe(14);
  });

  it("someone who has subscribed before gets no second trial", async () => {
    const app = await loadApp(STAGING);
    const owner = await createOwnerContext();
    await prisma.organization.update({
      where: { id: owner.organization.id },
      data: { stripeCustomerId: "cus_old", stripeSubscriptionId: null, stripeSubscriptionStatus: "canceled" },
    });
    await checkout(app, owner.token, { plan: "starter", billingPeriod: "monthly" });
    const args = stripeMock.checkout.sessions.create.mock.calls[0][0];
    expect(args.subscription_data.trial_period_days).toBeUndefined();
    expect(args.customer).toBe("cus_old");
  });

  it("someone mid app-trial only gets the days they have left", async () => {
    const app = await loadApp(STAGING);
    const owner = await createOwnerContext();
    await prisma.organization.update({
      where: { id: owner.organization.id },
      data: {
        plan: "pro",
        isOnTrial: true,
        trialPlan: "pro",
        trialEndsAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000 - 60 * 1000),
      },
    });
    await checkout(app, owner.token, { plan: "pro", billingPeriod: "monthly" });
    expect(stripeMock.checkout.sessions.create.mock.calls[0][0].subscription_data.trial_period_days).toBe(3);
  });

  it("an existing subscriber is told to change plan instead (no second subscription)", async () => {
    const app = await loadApp(STAGING);
    const owner = await createOwnerContext({ plan: "starter" });
    await prisma.organization.update({
      where: { id: owner.organization.id },
      data: { stripeCustomerId: "cus_1", stripeSubscriptionId: "sub_1", stripeSubscriptionStatus: "active" },
    });
    const res = await checkout(app, owner.token, { plan: "pro", billingPeriod: "monthly" });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe("ALREADY_SUBSCRIBED");
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
  });

  it("only the account owner may start checkout", async () => {
    const app = await loadApp(STAGING);
    const owner = await createOwnerContext();
    const member = await createTeamMember(owner.team.id, { teamRole: "admin" });
    const res = await checkout(app, member.token, { plan: "pro", billingPeriod: "monthly" });
    expect(res.status).toBe(403);
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
  });
});

describe("POST /api/billing/change-plan: upgrade, downgrade, monthly <-> yearly in place", () => {
  async function subscribedOwner(overrides = {}) {
    const owner = await createOwnerContext({ plan: "starter" });
    await prisma.organization.update({
      where: { id: owner.organization.id },
      data: {
        stripeCustomerId: "cus_1",
        stripeSubscriptionId: "sub_1",
        stripeSubscriptionStatus: "active",
        billingInterval: "month",
        extraUserSlots: 0,
        ...overrides,
      },
    });
    return owner;
  }

  function subscription({ planPrice = "price_starter_m", extraQuantity = 0, status = "active" } = {}) {
    const data = [{ id: "si_plan", price: { id: planPrice }, quantity: 1 }];
    if (extraQuantity) data.push({ id: "si_extra", price: { id: "price_extra" }, quantity: extraQuantity });
    return { id: "sub_1", status, metadata: { organizationId: "x", plan: "starter" }, items: { data } };
  }

  function changePlan(app, token, body) {
    return request(app).post("/api/billing/change-plan").set(authHeader(token)).send(body);
  }

  it("upgrades Starter to Pro: swaps the plan price on the same subscription, prorated, and updates the org", async () => {
    const app = await loadApp(STAGING);
    const owner = await subscribedOwner();
    stripeMock.subscriptions.retrieve.mockResolvedValue(subscription());
    const res = await changePlan(app, owner.token, { plan: "pro", billingPeriod: "monthly" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ plan: "pro", billingPeriod: "monthly" });
    expect(stripeMock.checkout.sessions.create).not.toHaveBeenCalled();
    const [subId, update] = stripeMock.subscriptions.update.mock.calls[0];
    expect(subId).toBe("sub_1");
    expect(update.items).toEqual([{ id: "si_plan", price: "price_pro_m" }]);
    expect(update.metadata.plan).toBe("pro");
    expect(update.proration_behavior).toBe("create_prorations");
    const org = await prisma.organization.findUnique({ where: { id: owner.organization.id } });
    expect(org.plan).toBe("pro");
    expect(org.maxProperties).toBe(10);
    expect(org.billingInterval).toBe("month");
  });

  it("switches monthly to yearly on the same plan", async () => {
    const app = await loadApp(STAGING);
    const owner = await subscribedOwner();
    stripeMock.subscriptions.retrieve.mockResolvedValue(subscription());
    const res = await changePlan(app, owner.token, { plan: "starter", billingPeriod: "annual" });
    expect(res.status).toBe(200);
    expect(stripeMock.subscriptions.update.mock.calls[0][1].items).toEqual([{ id: "si_plan", price: "price_starter_y" }]);
    const org = await prisma.organization.findUnique({ where: { id: owner.organization.id } });
    expect(org.plan).toBe("starter");
    expect(org.billingInterval).toBe("year");
  });

  it("downgrades Pro to Starter and trims extra users above Starter's maximum (3 -> 2)", async () => {
    const app = await loadApp(STAGING);
    const owner = await subscribedOwner({ plan: "pro", extraUserSlots: 3 });
    stripeMock.subscriptions.retrieve.mockResolvedValue(subscription({ planPrice: "price_pro_m", extraQuantity: 3 }));
    const res = await changePlan(app, owner.token, { plan: "starter", billingPeriod: "monthly" });
    expect(res.status).toBe(200);
    expect(res.body.extraUserSlots).toBe(2);
    expect(stripeMock.subscriptions.update.mock.calls[0][1].items).toEqual([
      { id: "si_plan", price: "price_starter_m" },
      { id: "si_extra", quantity: 2 },
    ]);
    const org = await prisma.organization.findUnique({ where: { id: owner.organization.id } });
    expect(org.plan).toBe("starter");
    expect(org.extraUserSlots).toBe(2);
    expect(org.maxProperties).toBe(3);
  });

  it("refuses a no-op, a missing price, an invalid plan and an inactive subscription", async () => {
    const app = await loadApp(STAGING);
    const owner = await subscribedOwner();
    stripeMock.subscriptions.retrieve.mockResolvedValue(subscription());
    const same = await changePlan(app, owner.token, { plan: "starter", billingPeriod: "monthly" });
    expect(same.status).toBe(400);
    expect(same.body.code).toBe("NO_CHANGE");

    const free = await changePlan(app, owner.token, { plan: "free" });
    expect(free.status).toBe(400);

    stripeMock.subscriptions.retrieve.mockResolvedValue(subscription({ status: "past_due" }));
    const inactive = await changePlan(app, owner.token, { plan: "pro", billingPeriod: "monthly" });
    expect(inactive.status).toBe(409);
    expect(stripeMock.subscriptions.update).not.toHaveBeenCalled();
  });

  it("needs an existing subscription, and only the owner may do it", async () => {
    const app = await loadApp(STAGING);
    const owner = await createOwnerContext();
    const none = await changePlan(app, owner.token, { plan: "pro", billingPeriod: "monthly" });
    expect(none.status).toBe(409);
    expect(none.body.code).toBe("NO_SUBSCRIPTION");

    const member = await createTeamMember(owner.team.id, { teamRole: "admin" });
    const denied = await changePlan(app, member.token, { plan: "pro", billingPeriod: "monthly" });
    expect(denied.status).toBe(403);
  });
});

describe("webhook plan comes from the price on the subscription", () => {
  it("a plan switched in the Stripe customer portal (stale metadata) still lands on the right plan", async () => {
    const app = await loadApp(STAGING);
    const owner = await createOwnerContext();
    stripeMock.webhooks.constructEvent.mockReturnValue({
      id: "evt_portal_switch",
      type: "customer.subscription.updated",
      data: {
        object: {
          id: "sub_portal",
          customer: "cus_portal",
          status: "active",
          metadata: { organizationId: owner.organization.id, plan: "pro" },
          items: { data: [{ price: { id: "price_starter_y", recurring: { interval: "year" } }, quantity: 1 }] },
        },
      },
    });
    const res = await request(app)
      .post("/api/billing/webhook")
      .set("stripe-signature", "sig")
      .set("content-type", "application/json")
      .send("{}");
    expect(res.status).toBe(200);
    const org = await prisma.organization.findUnique({ where: { id: owner.organization.id } });
    expect(org.plan).toBe("starter");
    expect(org.maxProperties).toBe(3);
    expect(org.billingInterval).toBe("year");
  });
});
