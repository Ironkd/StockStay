import { describe, expect, it } from "vitest";
import {
  assertStripeKeyMode,
  checkStripeKeyMode,
  detectKeyMode,
  expectedStripeMode,
  getBillingConfig,
  getPriceIdForPlan,
  planFromPriceId,
  resolveAppEnv,
} from "../../stripeConfig.js";

const PRICES = {
  STRIPE_STARTER_PRICE_ID: "price_starter_m",
  STRIPE_STARTER_ANNUAL_PRICE_ID: "price_starter_y",
  STRIPE_PRO_PRICE_ID: "price_pro_m",
  STRIPE_PRO_ANNUAL_PRICE_ID: "price_pro_y",
  STRIPE_EXTRA_USER_PRICE_ID: "price_extra",
};

describe("Stripe key mode vs APP_ENV (staging = test, production = live)", () => {
  it("detects the mode from the key prefix, for secret and restricted keys", () => {
    expect(detectKeyMode("sk_test_abc")).toBe("test");
    expect(detectKeyMode("rk_test_abc")).toBe("test");
    expect(detectKeyMode("sk_live_abc")).toBe("live");
    expect(detectKeyMode("rk_live_abc")).toBe("live");
    expect(detectKeyMode("pk_test_abc")).toBeNull();
    expect(detectKeyMode("")).toBeNull();
    expect(detectKeyMode(undefined)).toBeNull();
  });

  it("only production uses live mode", () => {
    expect(expectedStripeMode("production")).toBe("live");
    expect(expectedStripeMode("staging")).toBe("test");
    expect(expectedStripeMode("local")).toBe("test");
    expect(expectedStripeMode("anything-else")).toBe("test");
  });

  it("resolves APP_ENV like the server does", () => {
    expect(resolveAppEnv({ APP_ENV: "Staging", NODE_ENV: "production" })).toBe("staging");
    expect(resolveAppEnv({ NODE_ENV: "production" })).toBe("production");
    expect(resolveAppEnv({})).toBe("local");
  });

  it("staging accepts a test key and REJECTS a live key", () => {
    expect(checkStripeKeyMode({ APP_ENV: "staging", STRIPE_SECRET_KEY: "sk_test_1" }).ok).toBe(true);
    const bad = checkStripeKeyMode({ APP_ENV: "staging", STRIPE_SECRET_KEY: "sk_live_1" });
    expect(bad.ok).toBe(false);
    expect(bad.message).toMatch(/LIVE-mode key/);
    expect(bad.message).toMatch(/never use live keys/);
    expect(() => assertStripeKeyMode({ APP_ENV: "staging", STRIPE_SECRET_KEY: "sk_live_1" })).toThrow(/staging/);
  });

  it("production accepts a live key and REJECTS a test key", () => {
    expect(checkStripeKeyMode({ APP_ENV: "production", STRIPE_SECRET_KEY: "sk_live_1" }).ok).toBe(true);
    const bad = checkStripeKeyMode({ APP_ENV: "production", STRIPE_SECRET_KEY: "sk_test_1" });
    expect(bad.ok).toBe(false);
    expect(bad.message).toMatch(/never use test keys/);
  });

  it("a production process with APP_ENV unset is still treated as production", () => {
    expect(checkStripeKeyMode({ NODE_ENV: "production", STRIPE_SECRET_KEY: "sk_test_1" }).ok).toBe(false);
  });

  it("local never uses live keys either", () => {
    expect(checkStripeKeyMode({ APP_ENV: "local", STRIPE_SECRET_KEY: "sk_live_1" }).ok).toBe(false);
    expect(checkStripeKeyMode({ APP_ENV: "local", STRIPE_SECRET_KEY: "sk_test_1" }).ok).toBe(true);
  });

  it("rejects an unrecognised key and never echoes the key in the message", () => {
    const bad = checkStripeKeyMode({ APP_ENV: "staging", STRIPE_SECRET_KEY: "whatever-secret-value" });
    expect(bad.ok).toBe(false);
    expect(bad.message).not.toContain("whatever-secret-value");
    const live = checkStripeKeyMode({ APP_ENV: "staging", STRIPE_SECRET_KEY: "sk_live_SUPERSECRET" });
    expect(live.message).not.toContain("SUPERSECRET");
  });

  it("no key means billing is simply off, not an error", () => {
    const check = checkStripeKeyMode({ APP_ENV: "production" });
    expect(check).toMatchObject({ configured: false, ok: true });
  });
});

describe("Stripe price lookup", () => {
  it("returns the price for each plan and period, with no cross-plan fallback", () => {
    expect(getPriceIdForPlan("starter", "monthly", PRICES)).toBe("price_starter_m");
    expect(getPriceIdForPlan("starter", "annual", PRICES)).toBe("price_starter_y");
    expect(getPriceIdForPlan("pro", "monthly", PRICES)).toBe("price_pro_m");
    expect(getPriceIdForPlan("pro", "annual", PRICES)).toBe("price_pro_y");
    expect(getPriceIdForPlan("free", "monthly", PRICES)).toBeNull();
    expect(getPriceIdForPlan("pro", "annual", { STRIPE_PRO_PRICE_ID: "price_pro_m" })).toBeNull();
    expect(getPriceIdForPlan("starter", "monthly", { STRIPE_PRO_PRICE_ID: "price_pro_m" })).toBeNull();
  });

  it("maps a price id back to plan and period (not the extra-user add-on)", () => {
    expect(planFromPriceId("price_starter_y", PRICES)).toEqual({ plan: "starter", billingPeriod: "annual" });
    expect(planFromPriceId("price_pro_m", PRICES)).toEqual({ plan: "pro", billingPeriod: "monthly" });
    expect(planFromPriceId("price_extra", PRICES)).toBeNull();
    expect(planFromPriceId("price_unknown", PRICES)).toBeNull();
  });
});

describe("getBillingConfig (public, secret-free)", () => {
  it("reports test mode and which options exist", () => {
    const cfg = getBillingConfig({ APP_ENV: "staging", STRIPE_SECRET_KEY: "sk_test_1", ...PRICES });
    expect(cfg).toEqual({
      configured: true,
      testMode: true,
      prices: {
        starter: { monthly: true, annual: true },
        pro: { monthly: true, annual: true },
      },
      extraUsers: true,
    });
  });

  it("is not test mode in production and hides everything on a key/env mismatch", () => {
    const live = getBillingConfig({ APP_ENV: "production", STRIPE_SECRET_KEY: "sk_live_1", ...PRICES });
    expect(live.configured).toBe(true);
    expect(live.testMode).toBe(false);
    const mismatch = getBillingConfig({ APP_ENV: "staging", STRIPE_SECRET_KEY: "sk_live_1", ...PRICES });
    expect(mismatch.configured).toBe(false);
    expect(mismatch.testMode).toBe(false);
    expect(mismatch.prices.pro.monthly).toBe(false);
  });

  it("only offers the intervals that have a price", () => {
    const cfg = getBillingConfig({
      APP_ENV: "staging",
      STRIPE_SECRET_KEY: "sk_test_1",
      STRIPE_PRO_PRICE_ID: "price_pro_m",
    });
    expect(cfg.prices.pro).toEqual({ monthly: true, annual: false });
    expect(cfg.prices.starter).toEqual({ monthly: false, annual: false });
    expect(cfg.extraUsers).toBe(false);
  });

  it("is off with no key", () => {
    expect(getBillingConfig({ APP_ENV: "staging", ...PRICES }).configured).toBe(false);
  });
});
