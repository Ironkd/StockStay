import React, { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Badge, Button, Icon } from "../components/ui";
import { fetchPlansConfig } from "../services/plansApi";
import type { PlansConfig } from "../types";

function formatCap(n: number | null | undefined, unlimitedLabel = "Unlimited"): string {
  if (n == null) return unlimitedLabel;
  return String(n);
}

export const PricingPage: React.FC = () => {
  const navigate = useNavigate();
  const [config, setConfig] = useState<PlansConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [billingPeriod, setBillingPeriod] = useState<"monthly" | "annual">("monthly");

  useEffect(() => {
    fetchPlansConfig()
      .then(setConfig)
      .catch((err) => setError(err instanceof Error ? err.message : "Couldn’t load the plans. Please try again."));
  }, []);

  const tiers = config ? [config.plans.free, config.plans.starter, config.plans.pro] : [];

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
              <Button type="button" variant="secondary" className="nav-button" onClick={() => navigate("/login")}>
                Sign in
              </Button>
              <Button type="button" className="nav-button primary" onClick={() => navigate("/login?mode=signup")}>
                Get started
              </Button>
            </div>
          </nav>
        </div>
      </header>

      <main className="legal-content">
        <div className="legal-inner">
          <h1>Pricing</h1>
          <p className="legal-updated">
            Plan limits shown here are always up to date{config ? `. Prices are in ${config.currency}` : ""}.
          </p>

          {error && (
            <div className="error-message pricing-error" role="alert">
              {error}
            </div>
          )}

          <div className="billing-toggle" role="group" aria-label="Billing period">
            <Button
              type="button"
              variant="ghost"
              className={`billing-option ${billingPeriod === "monthly" ? "active" : ""}`}
              onClick={() => setBillingPeriod("monthly")}
            >
              Monthly
            </Button>
            <Button
              type="button"
              variant="ghost"
              className={`billing-option ${billingPeriod === "annual" ? "active" : ""}`}
              onClick={() => setBillingPeriod("annual")}
            >
              Annual
            </Button>
          </div>

          <div className="pricing-grid">
            {tiers.map((plan) => (
              <div key={plan.id} className={`pricing-card ${plan.id === "starter" ? "featured" : ""}`}>
                <div className="pricing-header">
                  {plan.id === "starter" ? (
                    <div className="pricing-card-badge-row">
                      <Badge tone="info">Most popular</Badge>
                    </div>
                  ) : null}
                  <h3>{plan.name}</h3>
                  <div className="pricing-price">
                    <span className="price-amount">${billingPeriod === "monthly" ? plan.monthlyPrice : plan.annualPrice}</span>
                    <span className="price-period">
                      {plan.monthlyPrice === 0
                        ? " forever"
                        : billingPeriod === "monthly"
                          ? " / month"
                          : " / year"}
                    </span>
                  </div>
                </div>
                <ul className="pricing-features">
                  {(plan.marketingFeatures && plan.marketingFeatures.length > 0
                    ? plan.marketingFeatures
                    : [
                        `${formatCap(plan.maxProperties)} properties`,
                        `${formatCap(plan.baseMaxUsers ?? plan.maxUsers)} users`,
                        `${formatCap(plan.maxStockLocations)} storage location${plan.maxStockLocations === 1 ? "" : "s"}`,
                        `${plan.maxSupplyItems == null ? "Unlimited" : `Up to ${plan.maxSupplyItems}`} item types`,
                        `${plan.maxSkus == null ? "Unlimited" : `Up to ${plan.maxSkus}`} brands & sizes`,
                      ]
                  ).map((line) => (
                    <li key={line}>
                      <Icon name="check" size={14} />
                      {line}
                    </li>
                  ))}
                </ul>
                {config && plan.id !== "free" && (plan.maxExtraUserSlots ?? 0) > 0 && (
                  <p className="pricing-extra-users">
                    Extra users: up to {plan.maxExtraUserSlots} @ ${config.extraUserPrice}/mo each
                  </p>
                )}
                <Button
                  type="button"
                  className={`pricing-button ${plan.id === "starter" ? "primary" : ""}`}
                  onClick={() => navigate("/login?mode=signup")}
                >
                  Get started
                </Button>
              </div>
            ))}
          </div>

          {!config && !error && <p>Loading plans…</p>}
        </div>
      </main>
    </div>
  );
};
