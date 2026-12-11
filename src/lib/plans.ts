import type { PlanTierLimits, PlansConfig } from "../types";

export type PlanId = "free" | "starter" | "pro";
export type BillingPeriod = "monthly" | "annual";

export const PLAN_ORDER: PlanId[] = ["free", "starter", "pro"];

export function planRank(plan: string | null | undefined): number {
  const index = PLAN_ORDER.indexOf((plan ?? "free") as PlanId);
  return index === -1 ? 0 : index;
}

export function isPaidPlanId(id: string): id is "starter" | "pro" {
  return id === "starter" || id === "pro";
}

/** What a customer saves by paying yearly instead of 12 monthly payments. All from the plan config. */
export function annualSavings(plan: Pick<PlanTierLimits, "monthlyPrice" | "annualPrice">) {
  const yearAtMonthly = plan.monthlyPrice * 12;
  const amount = Math.max(0, yearAtMonthly - plan.annualPrice);
  const percent = yearAtMonthly > 0 ? Math.round((amount / yearAtMonthly) * 100) : 0;
  const monthsFree = plan.monthlyPrice > 0 ? Math.round(amount / plan.monthlyPrice) : 0;
  return { amount, percent, monthsFree };
}

/** The biggest yearly saving across the paid plans (for the "Save 17%" badge). 0 when there is none. */
export function bestAnnualSavingsPercent(config: PlansConfig | null): number {
  if (!config) return 0;
  return Math.max(0, ...[config.plans.starter, config.plans.pro].map((plan) => annualSavings(plan).percent));
}

export function priceLabel(plan: PlanTierLimits, period: BillingPeriod) {
  if (plan.monthlyPrice === 0) return { amount: `$${plan.monthlyPrice}`, suffix: " forever" };
  return period === "annual"
    ? { amount: `$${plan.annualPrice}`, suffix: " / year" }
    : { amount: `$${plan.monthlyPrice}`, suffix: " / month" };
}
