import {
  organizationOps,
} from "../db.js";
import {
  BillingError,
  changeSubscriptionPlan,
  createCheckoutSession,
  createCustomerPortalSession,
  ensureOrgStripeCustomer,
  getPublicBillingConfig,
  isBillingConfigured,
  stripeKeyCheck,
  updateExtraUserSlots,
} from "../billing.js";
import { getEffectivePlan, getPlanLimits } from "../trialManager.js";

/**
 * @param {import("express").Express} app
 * @param {object} deps
 */
export function registerBillingRoutes(app, deps) {
  const {
    authenticateToken,
    loadCurrentUser,
  } = deps;

// ==================== BILLING (STRIPE) ROUTES ====================

const APP_URL = process.env.APP_URL || process.env.FRONTEND_URL || "http://localhost:5173";

/**
 * Public, secret-free billing facts: is billing on, is Stripe in TEST mode (staging shows a
 * "use card 4242…" hint), which plan/period prices exist, trial length.
 */
app.get("/api/billing/config", (_req, res) => {
  res.json(getPublicBillingConfig());
});

/** Shared guard: billing on + key mode matches APP_ENV; a mismatch is logged loudly and reported as unavailable. */
function billingUnavailable(res) {
  if (!stripeKeyCheck.ok) {
    console.error(`[BILLING] Refusing billing request: ${stripeKeyCheck.message}`);
    return res.status(503).json({ message: "Billing is temporarily unavailable. Please contact support." });
  }
  if (!isBillingConfigured()) {
    return res.status(503).json({ message: "Billing is not configured. Contact support." });
  }
  return null;
}

function sendBillingError(res, error, fallbackMessage, logLabel) {
  if (error instanceof BillingError) {
    return res.status(error.status).json({ message: error.message, code: error.code });
  }
  console.error(logLabel, error);
  return res.status(500).json({ message: fallbackMessage });
}

function parseChoice(body) {
  const plan = body?.plan === "starter" || body?.plan === "pro" ? body.plan : null;
  const billingPeriod = body?.billingPeriod === "annual" ? "annual" : "monthly";
  return { plan, billingPeriod };
}

app.post("/api/billing/create-checkout-session", authenticateToken, async (req, res) => {
  try {
    const unavailable = billingUnavailable(res);
    if (unavailable) return unavailable;
    const currentUser = await loadCurrentUser(req);
    if (!currentUser?.organizationId) {
      return res.status(400).json({ message: "Your account isn't part of a team yet." });
    }
    if (!currentUser.isOrgOwner) {
      return res.status(403).json({ message: "Only the account owner can manage billing." });
    }
    const { plan, billingPeriod } = parseChoice(req.body);
    if (!plan) {
      return res.status(400).json({ message: "Choose the Starter or Pro plan.", code: "INVALID_PLAN" });
    }
    const base = (APP_URL || "").replace(/\/$/, "");
    const successUrl = req.body.successUrl || `${base}/settings?checkout=success`;
    const cancelUrl = req.body.cancelUrl || `${base}/settings?checkout=cancelled`;
    // Trial length is decided server-side; any stripeTrialDays sent by a client is ignored.
    const { url } = await createCheckoutSession({
      organizationId: currentUser.organizationId,
      customerEmail: currentUser.email,
      successUrl,
      cancelUrl,
      plan,
      billingPeriod,
    });
    res.json({ url });
  } catch (error) {
    sendBillingError(res, error, "We couldn't start checkout. Please try again.", "Create checkout session error:");
  }
});

/** Switch an existing subscription to another plan / billing period (upgrade, downgrade, monthly <-> yearly). */
app.post("/api/billing/change-plan", authenticateToken, async (req, res) => {
  try {
    const unavailable = billingUnavailable(res);
    if (unavailable) return unavailable;
    const currentUser = await loadCurrentUser(req);
    if (!currentUser?.organizationId) {
      return res.status(400).json({ message: "Your account isn't part of a team yet." });
    }
    if (!currentUser.isOrgOwner) {
      return res.status(403).json({ message: "Only the account owner can manage billing." });
    }
    const { plan, billingPeriod } = parseChoice(req.body);
    if (!plan) {
      return res.status(400).json({ message: "Choose the Starter or Pro plan.", code: "INVALID_PLAN" });
    }
    const result = await changeSubscriptionPlan(currentUser.organizationId, plan, billingPeriod);
    res.json(result);
  } catch (error) {
    sendBillingError(res, error, "We couldn't change your plan. Please try again.", "Change plan error:");
  }
});

app.post("/api/billing/customer-portal", authenticateToken, async (req, res) => {
  try {
    const unavailable = billingUnavailable(res);
    if (unavailable) return unavailable;
    const currentUser = await loadCurrentUser(req);
    if (!currentUser?.organizationId) {
      return res.status(400).json({ message: "Your account isn't part of a team yet." });
    }
    if (!currentUser.isOrgOwner) {
      return res.status(403).json({ message: "Only the account owner can manage billing." });
    }
    const customerId = await ensureOrgStripeCustomer(currentUser.organizationId, currentUser.email);
    const base = (APP_URL || "").replace(/\/$/, "");
    const returnUrl = req.body.returnUrl || `${base}/settings`;
    const { url } = await createCustomerPortalSession({
      customerId,
      returnUrl,
    });
    res.json({ url });
  } catch (error) {
    console.error("Customer portal error:", error);
    res.status(500).json({ message: "We couldn't open the billing page. Please try again." });
  }
});

/** Set extra user slots (Starter: 0–2, Pro: 0–3). $5/mo per slot. Requires STRIPE_EXTRA_USER_PRICE_ID. */
app.patch("/api/billing/extra-user", authenticateToken, async (req, res) => {
  try {
    const currentUser = await loadCurrentUser(req);
    if (!currentUser?.organizationId) {
      return res.status(400).json({ message: "Your account isn't part of a team yet." });
    }
    if (!currentUser.isOrgOwner) {
      return res.status(403).json({ message: "Only the account owner can manage extra users." });
    }
    const org = await organizationOps.findById(currentUser.organizationId);
    if (!org) return res.status(404).json({ message: "We couldn't find your account." });
    const effectivePlan = getEffectivePlan(org);
    const limits = getPlanLimits(effectivePlan);
    if (limits.baseMaxUsers == null) {
      return res.status(400).json({ message: "Extra users are only available on the Starter and Pro plans." });
    }
    const maxExtra = limits.maxExtraUserSlots ?? 0;
    const quantity = typeof req.body.quantity === "number" ? Math.max(0, Math.min(maxExtra, Math.floor(req.body.quantity))) : (org.extraUserSlots ?? 0);
    const result = await updateExtraUserSlots(currentUser.organizationId, quantity);
    res.json(result);
  } catch (error) {
    console.error("Extra user slots error:", error);
    res.status(500).json({ message: "We couldn't update the extra users. Please try again." });
  }
});
}
