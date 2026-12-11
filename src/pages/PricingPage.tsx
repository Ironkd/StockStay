import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Button } from "../components/ui";
import { PricingTable } from "../components/billing/PricingTable";
import { useAuth } from "../contexts/useAuth";
import { fetchPlansConfig } from "../services/plansApi";
import { isPaidPlanId, type BillingPeriod } from "../lib/plans";
import type { PlanTierLimits, PlansConfig } from "../types";

export const PricingPage: React.FC = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [config, setConfig] = useState<PlansConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [period, setPeriod] = useState<BillingPeriod>("monthly");

  useEffect(() => {
    fetchPlansConfig()
      .then(setConfig)
      .catch((err) => setError(err instanceof Error ? err.message : "Couldn’t load the plans. Please try again."));
  }, []);

  const renderAction = (plan: PlanTierLimits, chosen: BillingPeriod) => {
    if (user) {
      // Signed in: paid plans go straight to the plan picker in Settings, pre-selected.
      if (!isPaidPlanId(plan.id)) return null;
      return (
        <Button
          type="button"
          className={`pricing-button ${plan.id === "starter" ? "primary" : ""}`}
          onClick={() => navigate(`/settings?tab=billing&plan=${plan.id}&period=${chosen}`)}
        >
          Choose {plan.name}
        </Button>
      );
    }
    return (
      <Button
        type="button"
        className={`pricing-button ${plan.id === "starter" ? "primary" : ""}`}
        onClick={() => navigate("/login?mode=signup")}
      >
        {plan.monthlyPrice === 0 ? "Get started free" : `Start with ${plan.name}`}
      </Button>
    );
  };

  return (
    <div className="landing-page">
      <header className="landing-hero legal-hero">
        <div className="landing-container">
          <nav className="landing-nav">
            <Link to="/" className="landing-logo legal-logo-link">
              <img src="/logo.png" alt="Stock Stay" className="logo-img" />
              <span className="logo-text">
                <span className="brand-stock">Stock</span>
                <span className="brand-stay">Stay</span>
              </span>
            </Link>
            <div className="landing-nav-links">
              {user ? (
                <Button type="button" className="nav-button primary" onClick={() => navigate("/dashboard")}>
                  Back to the app
                </Button>
              ) : (
                <>
                  <Button type="button" variant="secondary" className="nav-button" onClick={() => navigate("/login")}>
                    Sign in
                  </Button>
                  <Button type="button" className="nav-button primary" onClick={() => navigate("/login?mode=signup")}>
                    Get started
                  </Button>
                </>
              )}
            </div>
          </nav>
        </div>
      </header>

      <main className="legal-content">
        <div className="legal-inner pricing-inner">
          <h1>Pricing</h1>
          <p className="legal-updated">
            Start free, then upgrade when you need more properties or people.
            {config ? ` Prices are in ${config.currency}.` : ""}
            {config?.trialDays ? ` Starter and Pro start with a ${config.trialDays}-day free trial.` : ""}
          </p>

          {error && (
            <div className="error-message pricing-error" role="alert">
              {error}
            </div>
          )}

          {config ? (
            <PricingTable
              config={config}
              period={period}
              onPeriodChange={setPeriod}
              renderAction={renderAction}
            />
          ) : null}

          {!config && !error && <p>Loading plans…</p>}
        </div>
      </main>
    </div>
  );
};
