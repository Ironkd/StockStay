import React, { useEffect, useState } from "react";
import { Button, ConfirmDialog } from "../ui";
import { PricingTable } from "./PricingTable";
import { fetchBillingConfig, fetchPlansConfig } from "../../services/plansApi";
import { teamApi } from "../../services/teamApi";
import { isPaidPlanId, planRank, priceLabel, type BillingPeriod } from "../../lib/plans";
import type { BillingConfig, PlanTierLimits, PlansConfig, TeamInfo } from "../../types";

type Props = {
  team: Pick<TeamInfo, "plan" | "hasSubscription" | "billingInterval" | "extraUserSlots">;
  /** Plan to highlight (e.g. when the owner arrives from an upgrade prompt). */
  initialPlan?: "starter" | "pro" | null;
  initialPeriod?: BillingPeriod | null;
  /** Called after an in-place plan change so the page can reload the team. */
  onChanged: () => void | Promise<void>;
  /** Opens the Stripe customer portal (used for "go back to Free"). */
  onManageSubscription?: () => void;
};

/** The hint shown on staging / local, where Stripe runs in test mode. */
export const TEST_MODE_HINT =
  "Test mode: no real charges. At checkout use card 4242 4242 4242 4242, any future expiry date and any CVC.";

type Pending = { plan: PlanTierLimits & { id: "starter" | "pro" }; period: BillingPeriod };

/**
 * Lets the account owner choose a plan and billing period, then either goes to Stripe Checkout
 * (no subscription yet) or switches the existing subscription in place (upgrade, downgrade, monthly <-> yearly).
 */
export const PlanPicker: React.FC<Props> = ({ team, initialPlan, initialPeriod, onChanged, onManageSubscription }) => {
  const [config, setConfig] = useState<PlansConfig | null>(null);
  const [billing, setBilling] = useState<BillingConfig | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [period, setPeriod] = useState<BillingPeriod>(
    initialPeriod ?? (team.billingInterval === "year" ? "annual" : "monthly")
  );
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState<Pending | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.all([fetchPlansConfig(), fetchBillingConfig()])
      .then(([plans, billingConfig]) => {
        if (cancelled) return;
        setConfig(plans);
        setBilling(billingConfig);
      })
      .catch(() => {
        if (!cancelled) setLoadError("We couldn’t load the plans. Please refresh and try again.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  if (loadError) return <p className="form-banner error">{loadError}</p>;
  if (!config || !billing) return <p className="plan-picker-loading">Loading plans…</p>;

  const hasSubscription = Boolean(team.hasSubscription);
  const currentPlan = hasSubscription ? team.plan : null;
  const currentPeriod: BillingPeriod | null = hasSubscription
    ? team.billingInterval === "year"
      ? "annual"
      : "monthly"
    : null;
  const monthlyAvailable = billing.prices.starter.monthly || billing.prices.pro.monthly;
  const annualAvailable = billing.prices.starter.annual || billing.prices.pro.annual;
  const periodLabel = (p: BillingPeriod) => (p === "annual" ? "yearly" : "monthly");

  const start = async (plan: "starter" | "pro", chosen: BillingPeriod) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      if (hasSubscription) {
        await teamApi.changePlan({ plan, billingPeriod: chosen });
        setNotice(`You’re now on the ${config.plans[plan].name} plan, billed ${periodLabel(chosen)}.`);
        setPending(null);
        await onChanged();
      } else {
        const { url } = await teamApi.createCheckoutSession({ plan, billingPeriod: chosen });
        window.location.href = url;
        return;
      }
    } catch (err) {
      setPending(null);
      setError(err instanceof Error ? err.message : "Couldn’t update your plan. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const onChoose = (plan: PlanTierLimits & { id: "starter" | "pro" }, chosen: BillingPeriod) => {
    setError(null);
    setNotice(null);
    if (hasSubscription) setPending({ plan, period: chosen });
    else void start(plan.id, chosen);
  };

  const renderAction = (plan: PlanTierLimits, chosen: BillingPeriod) => {
    if (!isPaidPlanId(plan.id)) return null;
    const paid = plan as PlanTierLimits & { id: "starter" | "pro" };
    const available = billing.configured && billing.prices[paid.id][chosen];
    const isCurrent = currentPlan === paid.id && currentPeriod === chosen;
    let label: string;
    if (!hasSubscription) label = `Choose ${paid.name}`;
    else if (isCurrent) label = "Your current plan";
    else if (currentPlan === paid.id) label = `Switch to ${periodLabel(chosen)} billing`;
    else if (planRank(paid.id) > planRank(currentPlan)) label = `Upgrade to ${paid.name}`;
    else label = `Switch to ${paid.name}`;
    return (
      <Button
        type="button"
        className={`pricing-button ${paid.id === "starter" ? "primary" : ""}`}
        disabled={busy || isCurrent || !available}
        onClick={() => onChoose(paid, chosen)}
      >
        {!available && !isCurrent ? "Not available yet" : busy && !hasSubscription ? "Redirecting…" : label}
      </Button>
    );
  };

  const pendingPrice = pending ? priceLabel(pending.plan, pending.period) : null;
  const goingDown = pending ? planRank(pending.plan.id) < planRank(currentPlan) : false;
  const extraSlots = team.extraUserSlots ?? 0;
  const trimsExtraUsers = pending ? extraSlots > (pending.plan.maxExtraUserSlots ?? 0) : false;

  return (
    <div className="plan-picker">
      {billing.testMode ? (
        <p className="billing-test-mode" role="note">
          {TEST_MODE_HINT}
        </p>
      ) : null}
      {!billing.configured ? (
        <p className="form-banner error">Online plan changes aren’t available right now. Please contact support.</p>
      ) : null}
      {error ? (
        <p className="form-banner error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="form-banner success" role="status">
          {notice}
        </p>
      ) : null}

      <PricingTable
        config={config}
        period={period}
        onPeriodChange={setPeriod}
        planIds={["starter", "pro"]}
        currentPlanId={currentPlan}
        selectedPlanId={initialPlan ?? null}
        monthlyAvailable={monthlyAvailable}
        annualAvailable={annualAvailable}
        renderAction={renderAction}
      />

      <p className="plan-picker-note">
        {hasSubscription
          ? "Changes are prorated on your next invoice."
          : `New subscribers start with a ${billing.trialDays}-day free trial. You’ll enter your card on Stripe’s secure page.`}
        {hasSubscription && onManageSubscription ? (
          <>
            {" "}
            To go back to the Free plan,{" "}
            <button type="button" className="settings-inline-link" onClick={onManageSubscription}>
              cancel in Manage subscription
            </button>
            .
          </>
        ) : null}
      </p>

      <ConfirmDialog
        open={Boolean(pending)}
        title="Change your plan?"
        confirmLabel="Change plan"
        busy={busy}
        onCancel={() => setPending(null)}
        onConfirm={() => {
          if (pending) void start(pending.plan.id, pending.period);
        }}
        message={
          pending && pendingPrice ? (
            <div>
              <p>
                Switch to <strong>{pending.plan.name}</strong>, billed {periodLabel(pending.period)} at{" "}
                <strong>
                  {pendingPrice.amount}
                  {pendingPrice.suffix}
                </strong>
                . The difference is prorated on your next invoice.
              </p>
              {goingDown ? (
                <p>
                  If you’re using more than the {pending.plan.name} plan allows, your data is kept but you won’t be able
                  to add more until you’re back within the limits.
                </p>
              ) : null}
              {trimsExtraUsers ? (
                <p>
                  {pending.plan.name} allows up to {pending.plan.maxExtraUserSlots} extra users, so your extra users will
                  be reduced to that.
                </p>
              ) : null}
            </div>
          ) : null
        }
      />
    </div>
  );
};
