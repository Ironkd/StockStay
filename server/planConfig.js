/**
 * Live plan limits — loaded once at boot from plan-limits.json
 * (override path with PLAN_LIMITS_PATH). Restart required after edits.
 */

import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_PATH = path.join(__dirname, "plan-limits.json");

const RESOURCE_LIMIT_KEYS = {
  properties: "maxProperties",
  stockLocations: "maxStockLocations",
  supplyItems: "maxSupplyItems",
  skus: "maxSkus",
  inventoryItems: "maxInventoryItems",
};

function loadConfig() {
  const configPath = process.env.PLAN_LIMITS_PATH
    ? path.resolve(process.env.PLAN_LIMITS_PATH)
    : DEFAULT_PATH;
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(configPath, "utf8"));
  } catch (err) {
    throw new Error(
      `[planConfig] Failed to load plan limits from ${configPath}: ${err.message}`
    );
  }
  if (!raw?.plans?.free || !raw?.plans?.starter || !raw?.plans?.pro) {
    throw new Error(`[planConfig] Invalid plan-limits file (need free/starter/pro): ${configPath}`);
  }
  console.log(`[planConfig] Loaded plan limits from ${configPath}`);
  return { configPath, data: raw };
}

const { data: planData } = loadConfig();

/** Free-trial length (days) for app trials and the Stripe Checkout trial. One source: plan-limits.json. */
export function getTrialDays() {
  const days = Number(planData.trialDays);
  return Number.isFinite(days) && days >= 0 ? Math.floor(days) : 14;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const upTo = (n, noun) => (n == null ? `Unlimited ${noun}` : `Up to ${n} ${noun}`);

/**
 * Customer-facing feature lines, generated from the numeric limits so they can never drift from what
 * the server enforces. Non-numeric selling points come from the plan's `highlights` in plan-limits.json.
 */
export function buildMarketingFeatures(plan, extraUserPrice = planData.extraUserPrice ?? 5) {
  const lines = [];
  lines.push(plan.maxProperties == null ? "Unlimited properties" : plural(plan.maxProperties, "property", "properties"));
  if (plan.baseMaxUsers != null) {
    lines.push(`${plan.baseMaxUsers} users included`);
    if ((plan.maxExtraUserSlots ?? 0) > 0) {
      lines.push(`Up to ${plan.maxExtraUserSlots} extra users at $${extraUserPrice}/mo each`);
    }
  } else if (plan.maxUsers === 1) {
    lines.push("1 user (just you)");
  } else if (plan.maxUsers == null) {
    lines.push("Unlimited users");
  } else {
    lines.push(`${plan.maxUsers} users`);
  }
  lines.push(
    plan.maxStockLocations == null
      ? "Unlimited storage locations"
      : plural(plan.maxStockLocations, "storage location", "storage locations")
  );
  if (plan.maxSupplyItems == null && plan.maxSkus == null) {
    lines.push("Unlimited item types, brands & sizes");
  } else {
    lines.push(upTo(plan.maxSupplyItems, "item types"));
    lines.push(upTo(plan.maxSkus, "brands & sizes"));
  }
  for (const line of plan.highlights ?? []) lines.push(line);
  return lines;
}

export function getAllPlans() {
  const extraUserPrice = planData.extraUserPrice ?? 5;
  const plans = {};
  for (const [id, plan] of Object.entries(planData.plans)) {
    plans[id] = { ...plan, marketingFeatures: buildMarketingFeatures(plan, extraUserPrice) };
  }
  return {
    currency: planData.currency || "USD",
    extraUserPrice,
    trialDays: getTrialDays(),
    includedInEveryPlan: planData.includedInEveryPlan ?? [],
    plans,
  };
}

/**
 * @param {string} plan
 * @returns {object}
 */
export function getPlanLimits(plan) {
  const key = typeof plan === "string" ? plan.toLowerCase() : "free";
  return planData.plans[key] || planData.plans.free;
}

/**
 * @param {object|null} limits
 * @param {string} resource - properties | stockLocations | supplyItems | skus | inventoryItems | users
 * @param {number|null} effectiveMaxUsers - for users resource
 */
export function getResourceMax(limits, resource, effectiveMaxUsers = null) {
  if (resource === "users") {
    return effectiveMaxUsers;
  }
  const key = RESOURCE_LIMIT_KEYS[resource];
  if (!key || !limits) return null;
  const max = limits[key];
  return max === undefined ? null : max;
}

/**
 * @param {number|null|undefined} max
 * @param {number} currentCount
 */
export function isWithinLimit(max, currentCount) {
  if (max == null) return true;
  return currentCount < max;
}

/**
 * @param {object} params
 * @param {string} params.plan
 * @param {string} params.resource
 * @param {number} params.used
 * @param {number|null} params.max
 * @param {string} [params.message]
 */
export function planLimitErrorBody({ plan, resource, used, max, message }) {
  // [singular, plural] in the words customers use on the Pricing page.
  const [singular, plural] =
    {
      properties: ["property", "properties"],
      users: ["person", "people"],
      stockLocations: ["storage location", "storage locations"],
      supplyItems: ["item type", "item types"],
      skus: ["brand & size", "brands & sizes"],
      inventoryItems: ["item in stock", "items in stock"],
    }[resource] || [resource, resource];

  return {
    code: "PLAN_LIMIT",
    resource,
    used,
    max,
    plan,
    message:
      message ||
      (max == null
        ? `You've reached your plan's limit for ${plural}. Upgrade to add more.`
        : `You've reached your plan's limit of ${max} ${max === 1 ? singular : plural}. Upgrade to add more.`),
    upgradePath: "/pricing",
    upgradeAvailable: true,
  };
}
