import React from "react";
import { Button, Icon } from "../ui";
import {
  annualSavings,
  bestAnnualSavingsPercent,
  priceLabel,
  PLAN_ORDER,
  type BillingPeriod,
  type PlanId,
} from "../../lib/plans";
import type { PlanTierLimits, PlansConfig } from "../../types";

type Props = {
  config: PlansConfig;
  period: BillingPeriod;
  onPeriodChange: (period: BillingPeriod) => void;
  /** Which plans to show (default: Free, Starter and Pro). */
  planIds?: PlanId[];
  /** Plan the customer is on now: gets a "Your plan" badge. */
  currentPlanId?: string | null;
  /** Plan the customer was nudged towards: gets an outline. */
  selectedPlanId?: string | null;
  /** Turn a billing period off when it can't be bought (no Stripe price for it). */
  monthlyAvailable?: boolean;
  annualAvailable?: boolean;
  /** The button (or other action) under each plan. */
  renderAction: (plan: PlanTierLimits, period: BillingPeriod) => React.ReactNode;
};

/**
 * The one pricing display used by the public Landing and Pricing pages and by the in-app plan picker.
 * Every number and feature line comes from the plan config (GET /api/plans), so it cannot drift.
 */
export const PricingTable: React.FC<Props> = ({
  config,
  period,
  onPeriodChange,
  planIds = PLAN_ORDER,
  currentPlanId = null,
  selectedPlanId = null,
  monthlyAvailable = true,
  annualAvailable = true,
  renderAction,
}) => {
  const savingsPercent = bestAnnualSavingsPercent(config);
  const trialDays = config.trialDays ?? 0;
  const plans = planIds.map((id) => config.plans[id]).filter(Boolean);

  return (
    <>
      <div className="billing-toggle" role="group" aria-label="Billing period">
        <Button
          type="button"
          variant="ghost"
          className={`billing-option ${period === "monthly" ? "active" : ""}`}
          aria-pressed={period === "monthly"}
          disabled={!monthlyAvailable}
          onClick={() => onPeriodChange("monthly")}
        >
          Monthly
        </Button>
        <Button
          type="button"
          variant="ghost"
          className={`billing-option ${period === "annual" ? "active" : ""}`}
          aria-pressed={period === "annual"}
          disabled={!annualAvailable}
          onClick={() => onPeriodChange("annual")}
        >
          Yearly {savingsPercent > 0 ? <span className="savings-badge">Save {savingsPercent}%</span> : null}
        </Button>
      </div>

      <div className="pricing-grid">
        {plans.map((plan) => {
          const price = priceLabel(plan, period);
          const savings = annualSavings(plan);
          const isCurrent = currentPlanId === plan.id;
          const classes = ["pricing-card"];
          if (plan.id === "starter") classes.push("featured");
          if (selectedPlanId === plan.id) classes.push("selected");
          return (
            <div key={plan.id} className={classes.join(" ")} data-plan={plan.id}>
              {isCurrent ? (
                <div className="pricing-badge">Your plan</div>
              ) : plan.id === "starter" ? (
                <div className="pricing-badge">
                  <Icon name="star" size={13} /> Most popular
                </div>
              ) : null}
              <div className="pricing-header">
                <h3>{plan.name}</h3>
                {plan.monthlyPrice > 0 && trialDays > 0 ? (
                  <p className="pricing-trial">
                    <Icon name="gift" size={15} /> {trialDays}-day free trial
                  </p>
                ) : null}
                <div className="pricing-price">
                  <span className="price-amount">{price.amount}</span>
                  <span className="price-period">{price.suffix}</span>
                </div>
                {period === "annual" && plan.monthlyPrice > 0 && savings.amount > 0 ? (
                  <div className="annual-savings">
                    Save ${savings.amount}
                    {savings.monthsFree > 0 ? `, ${savings.monthsFree} ${savings.monthsFree === 1 ? "month" : "months"} free` : ""}
                  </div>
                ) : null}
              </div>
              <ul className="pricing-features">
                {(plan.marketingFeatures ?? []).map((line) => (
                  <li key={line}>
                    <Icon name="check" size={14} /> {line}
                  </li>
                ))}
              </ul>
              {renderAction(plan, period)}
            </div>
          );
        })}
      </div>

      {config.includedInEveryPlan && config.includedInEveryPlan.length > 0 ? (
        <div className="pricing-included">
          <h3>Every plan includes</h3>
          <ul>
            {config.includedInEveryPlan.map((line) => (
              <li key={line}>
                <Icon name="check" size={14} /> {line}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </>
  );
};
