/**
 * Stripe billing module
 * - Create Checkout Session for Pro subscription
 * - Handle webhooks to sync subscription status to Organization
 */

import Stripe from "stripe";
import { organizationOps, prisma, teamOps } from "./db.js";
import { getPlanLimits, getTrialDays } from "./trialManager.js";
import {
  checkStripeKeyMode,
  getBillingConfig,
  getPriceIdForPlan,
  getStripePriceIds,
  planFromPriceId,
} from "./stripeConfig.js";

const stripeSecretKey = process.env.STRIPE_SECRET_KEY;
const stripeWebhookSecret = process.env.STRIPE_WEBHOOK_SECRET;

/**
 * Key-mode guard: the Stripe client is only created when the key's mode matches APP_ENV
 * (production → live, everything else → test). On a mismatch `stripe` stays null so no
 * request can ever reach Stripe with the wrong kind of key; server.js also refuses to start.
 */
export const stripeKeyCheck = checkStripeKeyMode();
if (!stripeKeyCheck.ok) {
  console.error(`[BILLING] ${stripeKeyCheck.message} Billing is disabled.`);
}

export const stripe = stripeSecretKey && stripeKeyCheck.ok ? new Stripe(stripeSecretKey) : null;

/** True when the Stripe key is present and its mode matches APP_ENV, and at least one plan price is set. */
export function isBillingConfigured() {
  return Boolean(stripe) && getBillingConfig().configured;
}

/** Facts for the UI (no secrets): configured?, test mode?, which plan/period prices exist. */
export function getPublicBillingConfig() {
  return { ...getBillingConfig(), trialDays: getTrialDays() };
}

/** Error whose message is safe to show to the customer. */
export class BillingError extends Error {
  constructor(message, status = 400, code = "BILLING_ERROR") {
    super(message);
    this.name = "BillingError";
    this.status = status;
    this.code = code;
  }
}

/** An org with a live (or trialing / past-due) Stripe subscription changes plan in place, not via a second Checkout. */
export function hasActiveSubscription(org) {
  return Boolean(
    org?.stripeSubscriptionId &&
      ["active", "trialing", "past_due"].includes(org.stripeSubscriptionStatus ?? "")
  );
}

/**
 * Trial days Stripe Checkout may grant. Decided on the server (never from the browser):
 * 0 if the org has ever had a Stripe subscription; the remaining days if it is mid app-trial; otherwise the full trial.
 */
export function trialDaysForCheckout(org, now = new Date()) {
  if (org?.stripeSubscriptionId || org?.stripeSubscriptionStatus) return 0;
  if (org?.isOnTrial && org.trialEndsAt) {
    const remaining = Math.ceil((new Date(org.trialEndsAt) - now) / (24 * 60 * 60 * 1000));
    return Math.max(0, Math.min(remaining, getTrialDays()));
  }
  return getTrialDays();
}

/**
 * Resolve organization id from Stripe metadata (organizationId preferred; legacy teamId supported).
 */
async function resolveOrganizationIdFromMetadata(metadata) {
  if (metadata?.organizationId) return metadata.organizationId;
  if (metadata?.teamId) {
    const team = await teamOps.findById(metadata.teamId);
    return team?.organizationId ?? null;
  }
  return null;
}

function getStripeCustomerId(customer) {
  if (!customer) return null;
  return typeof customer === "string" ? customer : customer.id ?? null;
}

async function claimWebhookEvent(eventId) {
  try {
    await prisma.processedWebhookEvent.create({
      data: { stripeEventId: eventId },
    });
    return true;
  } catch (err) {
    if (err?.code === "P2002") return false;
    throw err;
  }
}

async function releaseWebhookEvent(eventId) {
  await prisma.processedWebhookEvent.deleteMany({
    where: { stripeEventId: eventId },
  });
}

async function resolveVerifiedOrganizationForSubscription(subscription, eventType) {
  const organizationId = await resolveOrganizationIdFromMetadata(subscription.metadata);
  if (!organizationId) return null;

  const org = await organizationOps.findById(organizationId);
  if (!org) {
    console.warn(`[BILLING] Ignoring ${eventType}: organization ${organizationId} not found`);
    return null;
  }

  const eventCustomerId = getStripeCustomerId(subscription.customer);
  const eventSubscriptionId = subscription.id ?? null;
  const hasStoredStripeLink = Boolean(org.stripeCustomerId || org.stripeSubscriptionId);

  if (!hasStoredStripeLink) {
    console.log(
      `[BILLING] First Stripe linkage for org ${organizationId} via ${eventType}: customer=${eventCustomerId ?? "unknown"} subscription=${eventSubscriptionId ?? "unknown"}`
    );
    return { organizationId, org, eventCustomerId, eventSubscriptionId };
  }

  const customerMismatch = org.stripeCustomerId && org.stripeCustomerId !== eventCustomerId;
  const subscriptionMismatch =
    org.stripeSubscriptionId && org.stripeSubscriptionId !== eventSubscriptionId;

  // A customer id mismatch is always rejected - the event genuinely refers to a different
  // Stripe customer than the one linked to this org. A subscription-id-only mismatch on a
  // created/updated event is treated as "the customer's subscription was replaced" (e.g.
  // cancel-then-resubscribe, or a plan change that creates a new subscription object) and is
  // allowed through so the org adopts the new subscription id. Stripe does not guarantee
  // webhook delivery order, so rejecting this outright could permanently strand the org on a
  // stale subscription id with no reconciliation path. `deleted` events still require an
  // exact subscription-id match so a stale cancellation for an already-replaced subscription
  // can't cancel the org's current, newer subscription.
  const allowSubscriptionReplacement =
    subscriptionMismatch && !customerMismatch && eventType !== "customer.subscription.deleted";

  if (customerMismatch || (subscriptionMismatch && !allowSubscriptionReplacement)) {
    console.warn(
      `[BILLING] Ignoring ${eventType} for org ${organizationId}: Stripe identity mismatch (stored customer=${org.stripeCustomerId ?? "none"}, event customer=${eventCustomerId ?? "none"}, stored subscription=${org.stripeSubscriptionId ?? "none"}, event subscription=${eventSubscriptionId ?? "none"})`
    );
    return null;
  }

  if (allowSubscriptionReplacement) {
    console.log(
      `[BILLING] ${eventType} for org ${organizationId} references a new subscription id (stored=${org.stripeSubscriptionId}, event=${eventSubscriptionId}); adopting it as the customer id matches.`
    );
  }

  return { organizationId, org, eventCustomerId, eventSubscriptionId };
}

function requireStripe() {
  if (!stripe) {
    throw new BillingError("Billing isn't available right now. Please contact support.", 503, "BILLING_UNAVAILABLE");
  }
  return stripe;
}

function normalisePlan(plan) {
  if (plan !== "starter" && plan !== "pro") {
    throw new BillingError("Choose the Starter or Pro plan.", 400, "INVALID_PLAN");
  }
  return plan;
}

function requirePriceId(plan, billingPeriod) {
  const priceId = getPriceIdForPlan(plan, billingPeriod);
  if (!priceId) {
    throw new BillingError(
      `${plan === "pro" ? "Pro" : "Starter"} ${billingPeriod === "annual" ? "yearly" : "monthly"} billing isn't available yet. Please choose another option or contact support.`,
      400,
      "PRICE_NOT_CONFIGURED"
    );
  }
  return priceId;
}

/**
 * Start Stripe Checkout for a NEW subscription. The plan and billing period come from the customer's
 * choice; the trial length is decided here (see trialDaysForCheckout), never by the browser.
 * @param {Object} opts - { organizationId, customerEmail, successUrl, cancelUrl, plan, billingPeriod }
 */
export async function createCheckoutSession(opts) {
  const client = requireStripe();
  const {
    organizationId,
    teamId: legacyTeamId,
    customerEmail,
    successUrl,
    cancelUrl,
    billingPeriod = "monthly",
  } = opts;
  const plan = normalisePlan(opts.plan ?? "pro");

  let orgId = organizationId;
  if (!orgId && legacyTeamId) {
    const team = await teamOps.findById(legacyTeamId);
    orgId = team?.organizationId;
  }
  const org = await organizationOps.findById(orgId);
  if (!org) throw new BillingError("We couldn't find your account.", 404, "ORG_NOT_FOUND");
  if (hasActiveSubscription(org)) {
    throw new BillingError(
      "You already have a subscription. Use Change plan to switch.",
      409,
      "ALREADY_SUBSCRIBED"
    );
  }

  const priceId = requirePriceId(plan, billingPeriod);

  let customerId = org.stripeCustomerId;
  if (!customerId) {
    const customer = await client.customers.create({
      email: customerEmail,
      metadata: { organizationId: org.id },
    });
    customerId = customer.id;
    await organizationOps.update(org.id, { stripeCustomerId: customerId });
  }

  const subscriptionData = { metadata: { organizationId: org.id, plan } };
  const trialDays = trialDaysForCheckout(org);
  if (trialDays > 0) {
    subscriptionData.trial_period_days = trialDays;
  }

  const session = await client.checkout.sessions.create({
    customer: customerId,
    mode: "subscription",
    line_items: [
      {
        price: priceId,
        quantity: 1,
      },
    ],
    success_url: successUrl,
    cancel_url: cancelUrl,
    metadata: { organizationId: org.id, plan },
    subscription_data: subscriptionData,
    allow_promotion_codes: true,
  });

  return { url: session.url };
}

/**
 * Switch an existing subscription to another plan and/or billing period (upgrade, downgrade, monthly ↔ yearly).
 * Updates the Stripe subscription in place (prorated) so the customer never ends up with two subscriptions.
 * Extra-user slots above the new plan's maximum are trimmed. Cancelling to Free goes through the customer portal.
 */
export async function changeSubscriptionPlan(organizationId, planInput, billingPeriod = "monthly") {
  const client = requireStripe();
  const plan = normalisePlan(planInput);
  const org = await organizationOps.findById(organizationId);
  if (!org) throw new BillingError("We couldn't find your account.", 404, "ORG_NOT_FOUND");
  if (!hasActiveSubscription(org)) {
    throw new BillingError("You don't have a subscription yet. Choose a plan to start one.", 409, "NO_SUBSCRIPTION");
  }
  const priceId = requirePriceId(plan, billingPeriod);

  const sub = await client.subscriptions.retrieve(org.stripeSubscriptionId, {
    expand: ["items.data.price"],
  });
  if (!["active", "trialing"].includes(sub.status)) {
    throw new BillingError("Your subscription isn't active. Use Manage subscription to fix the payment first.", 409, "SUBSCRIPTION_INACTIVE");
  }

  const extraUserPriceId = getStripePriceIds().extraUser;
  const items = sub.items?.data ?? [];
  const planItem = items.find((it) => it.price?.id && it.price.id !== extraUserPriceId);
  if (!planItem) {
    throw new BillingError("We couldn't find your current plan on Stripe. Please contact support.", 409, "NO_PLAN_ITEM");
  }
  if (planItem.price.id === priceId) {
    throw new BillingError("You're already on that plan.", 400, "NO_CHANGE");
  }

  const updates = [{ id: planItem.id, price: priceId }];
  const maxExtra = getPlanLimits(plan).maxExtraUserSlots ?? 0;
  let extraUserSlots = getExtraUserSlots(org);
  const extraItem = extraUserPriceId ? items.find((it) => it.price?.id === extraUserPriceId) : null;
  if (extraItem) {
    if (maxExtra === 0) {
      updates.push({ id: extraItem.id, deleted: true });
      extraUserSlots = 0;
    } else if ((extraItem.quantity ?? 0) > maxExtra) {
      updates.push({ id: extraItem.id, quantity: maxExtra });
      extraUserSlots = maxExtra;
    }
  }

  await client.subscriptions.update(sub.id, {
    items: updates,
    metadata: { ...(sub.metadata ?? {}), organizationId: org.id, plan },
    proration_behavior: "create_prorations",
  });

  const limits = getPlanLimits(plan);
  await organizationOps.update(org.id, {
    plan,
    maxProperties: limits.maxProperties,
    extraUserSlots,
    billingInterval: billingPeriod === "annual" ? "year" : "month",
  });
  return { plan, billingPeriod, extraUserSlots };
}

/**
 * Ensure organization has a Stripe customer. Returns customer ID.
 */
export async function ensureOrgStripeCustomer(organizationId, customerEmail) {
  if (!stripe) {
    throw new Error("Stripe billing is not configured. Set STRIPE_SECRET_KEY.");
  }
  const org = await organizationOps.findById(organizationId);
  if (org?.stripeCustomerId) return org.stripeCustomerId;
  const customer = await stripe.customers.create({
    email: customerEmail,
    metadata: { organizationId },
  });
  await organizationOps.update(organizationId, { stripeCustomerId: customer.id });
  return customer.id;
}

/** @deprecated use ensureOrgStripeCustomer */
export async function ensureTeamStripeCustomer(teamId, customerEmail) {
  const team = await teamOps.findById(teamId);
  if (!team?.organizationId) throw new Error("Team not found");
  return ensureOrgStripeCustomer(team.organizationId, customerEmail);
}

export function getExtraUserSlots(org) {
  return Math.max(0, Math.floor(Number(org.extraUserSlots ?? 0)));
}

/**
 * Update extra user add-on quantity on the organization subscription.
 */
export async function updateExtraUserSlots(organizationId, newQuantity) {
  const stripeExtraUserPriceId = getStripePriceIds().extraUser;
  if (!stripe || !stripeExtraUserPriceId) {
    throw new Error("Extra user pricing is not configured. Set STRIPE_EXTRA_USER_PRICE_ID.");
  }
  const org = await organizationOps.findById(organizationId);
  if (!org?.stripeSubscriptionId) {
    if (org?.isOnTrial) {
      throw new Error("You're on a trial. Extra user slots are available after you subscribe. Use 'Manage subscription' to add a payment method; once your trial converts to a paid subscription, you can add extra users here.");
    }
    throw new Error("No active subscription. Subscribe to Starter or Pro first.");
  }
  const sub = await stripe.subscriptions.retrieve(org.stripeSubscriptionId, {
    expand: ["items.data.price"],
  });
  if (!["active", "trialing"].includes(sub.status)) {
    throw new Error("Subscription is not active.");
  }
  const items = sub.items?.data ?? [];
  const extraItem = items.find((it) => it.price?.id === stripeExtraUserPriceId);
  const otherItems = items.filter((it) => it.price?.id !== stripeExtraUserPriceId);

  const updates = [];
  for (const it of otherItems) {
    updates.push({ id: it.id, quantity: it.quantity });
  }
  if (newQuantity > 0) {
    if (extraItem) {
      updates.push({ id: extraItem.id, quantity: newQuantity });
    } else {
      updates.push({ price: stripeExtraUserPriceId, quantity: newQuantity });
    }
  } else if (extraItem) {
    updates.push({ id: extraItem.id, deleted: true });
  }

  if (updates.length === 0) return { extraUserSlots: 0 };
  await stripe.subscriptions.update(org.stripeSubscriptionId, { items: updates });
  await organizationOps.update(organizationId, { extraUserSlots: newQuantity });
  return { extraUserSlots: newQuantity };
}

export async function createCustomerPortalSession(opts) {
  if (!stripe) {
    throw new Error("Stripe billing is not configured. Set STRIPE_SECRET_KEY.");
  }
  const { customerId, returnUrl } = opts;
  const session = await stripe.billingPortal.sessions.create({
    customer: customerId,
    return_url: returnUrl,
  });
  return { url: session.url };
}

/**
 * Handle Stripe webhook event. Sync subscription status to Organization.
 */
export async function handleWebhook(rawBody, signature) {
  if (!stripe || !stripeWebhookSecret) {
    throw new Error("Stripe webhook is not configured. Set STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET.");
  }
  let event;
  try {
    event = stripe.webhooks.constructEvent(rawBody, signature, stripeWebhookSecret);
  } catch (err) {
    throw new Error(`Webhook signature verification failed: ${err.message}`);
  }

  if (!event.id) {
    throw new Error("Webhook event is missing an id.");
  }

  const claimed = await claimWebhookEvent(event.id);
  if (!claimed) {
    console.log(`[BILLING] Ignoring duplicate Stripe webhook event ${event.id}`);
    return { received: true, duplicate: true };
  }

  try {
    switch (event.type) {
      case "customer.subscription.created":
      case "customer.subscription.updated": {
        const subscription = event.data.object;
        const resolved = await resolveVerifiedOrganizationForSubscription(subscription, event.type);
        if (!resolved) break;

        const { organizationId, eventCustomerId } = resolved;
        const status = subscription.status;
        const isActive = ["active", "trialing"].includes(status);
        const stripeExtraUserPriceId = getStripePriceIds().extraUser;
        const items = subscription.items?.data ?? [];
        const planItem = items.find((item) => item.price?.id && item.price.id !== stripeExtraUserPriceId);
        // The price actually on the subscription is the truth (the customer portal can switch plans
        // without touching metadata); metadata is the fallback for prices we don't recognise.
        const plan =
          planFromPriceId(planItem?.price?.id)?.plan ??
          (subscription.metadata?.plan === "starter" ? "starter" : "pro");
        const limits = getPlanLimits(plan);
        const interval = planItem?.price?.recurring?.interval ?? null;
        const billingInterval = interval === "year" || interval === "month" ? interval : null;
        let extraUserSlots = 0;
        if (stripeExtraUserPriceId) {
          const extraItem = items.find((item) => item.price?.id === stripeExtraUserPriceId);
          if (extraItem?.quantity) extraUserSlots = Math.max(0, Math.floor(Number(extraItem.quantity)));
        }
        await organizationOps.update(organizationId, {
          plan: isActive ? plan : "free",
          maxProperties: isActive ? limits.maxProperties : 1,
          extraUserSlots: isActive ? extraUserSlots : 0,
          stripeCustomerId: eventCustomerId || undefined,
          stripeSubscriptionId: subscription.id,
          stripeSubscriptionStatus: status,
          billingInterval: isActive ? billingInterval : null,
          isOnTrial: false,
          trialEndsAt: null,
          trialPlan: null,
        });
        console.log(`[BILLING] Subscription ${subscription.id} for org ${organizationId}: ${plan} ${status}, extraUserSlots=${extraUserSlots}`);
        break;
      }
      case "customer.subscription.deleted": {
        const subscription = event.data.object;
        const resolved = await resolveVerifiedOrganizationForSubscription(subscription, event.type);
        if (!resolved) break;

        const { organizationId } = resolved;
        await organizationOps.update(organizationId, {
          plan: "free",
          maxProperties: 1,
          extraUserSlots: 0,
          stripeSubscriptionId: null,
          stripeSubscriptionStatus: "canceled",
          billingInterval: null,
        });
        console.log(`[BILLING] Subscription canceled for org ${organizationId}`);
        break;
      }
      default:
        break;
    }

    return { received: true };
  } catch (err) {
    await releaseWebhookEvent(event.id);
    throw err;
  }
}
