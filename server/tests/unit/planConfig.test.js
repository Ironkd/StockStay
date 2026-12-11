import { describe, it, expect } from "vitest";
import {
  buildMarketingFeatures,
  getTrialDays,
  getAllPlans,
  getPlanLimits,
  getResourceMax,
  isWithinLimit,
} from "../../planConfig.js";

describe("planConfig (E1-9 / E4-8 / E8-5)", () => {
  it("exposes free/starter/pro", () => {
    const all = getAllPlans();
    expect(all.plans.free).toBeTruthy();
    expect(all.plans.starter).toBeTruthy();
    expect(all.plans.pro).toBeTruthy();
  });

  it("Free caps match live JSON", () => {
    const free = getPlanLimits("free");
    expect(free.maxProperties).toBe(1);
    expect(free.maxStockLocations).toBe(1);
    expect(free.maxSupplyItems).toBe(10);
    expect(free.maxSkus).toBe(15);
    expect(free.maxInventoryItems).toBe(30);
  });

  it("isWithinLimit treats null as unlimited", () => {
    expect(isWithinLimit(null, 999)).toBe(true);
    expect(isWithinLimit(1, 0)).toBe(true);
    expect(isWithinLimit(1, 1)).toBe(false);
  });

  it("getResourceMax maps resource keys", () => {
    const free = getPlanLimits("free");
    expect(getResourceMax(free, "properties")).toBe(1);
    expect(getResourceMax(free, "skus")).toBe(15);
    expect(getResourceMax(free, "users", 3)).toBe(3);
  });

  it("exposes the trial length from the same config", () => {
    expect(getTrialDays()).toBe(14);
    expect(getAllPlans().trialDays).toBe(getTrialDays());
  });

  it("builds the customer-facing feature lines from the numeric limits (cannot drift)", () => {
    const { plans, extraUserPrice } = getAllPlans();
    expect(plans.free.marketingFeatures).toEqual([
      "1 property",
      "1 user (just you)",
      "1 storage location",
      "Up to 10 item types",
      "Up to 15 brands & sizes",
      "No credit card required",
    ]);
    expect(plans.starter.marketingFeatures).toEqual([
      "3 properties",
      "3 users included",
      `Up to 2 extra users at $${extraUserPrice}/mo each`,
      "3 storage locations",
      "Up to 50 item types",
      "Up to 100 brands & sizes",
      "Everything in Free",
    ]);
    expect(plans.pro.marketingFeatures).toEqual([
      "10 properties",
      "5 users included",
      `Up to 3 extra users at $${extraUserPrice}/mo each`,
      "10 storage locations",
      "Unlimited item types, brands & sizes",
      "Shopping list",
      "Everything in Starter",
    ]);
    for (const plan of Object.values(plans)) {
      expect(plan.marketingFeatures).toEqual(buildMarketingFeatures(getPlanLimits(plan.id), extraUserPrice));
    }
  });

  it("follows the numbers when a limit changes", () => {
    const lines = buildMarketingFeatures(
      {
        maxProperties: 25,
        baseMaxUsers: 8,
        maxExtraUserSlots: 4,
        maxStockLocations: null,
        maxSupplyItems: 200,
        maxSkus: null,
      },
      7
    );
    expect(lines).toEqual([
      "25 properties",
      "8 users included",
      "Up to 4 extra users at $7/mo each",
      "Unlimited storage locations",
      "Up to 200 item types",
      "Unlimited brands & sizes",
    ]);
  });

  it("lists what every plan includes", () => {
    expect(getAllPlans().includedInEveryPlan.length).toBeGreaterThan(0);
  });
});
