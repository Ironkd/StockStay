/**
 * Stripe configuration rules (no Stripe SDK import, no side effects — safe to unit test).
 *
 *  - Which Stripe mode each environment must use:
 *      production → live keys (sk_live_… / rk_live_…)
 *      staging, local, anything else → TEST keys (sk_test_… / rk_test_…)
 *  - Which price ids exist for which plan + billing period.
 *
 * `APP_ENV` is the source of truth (`NODE_ENV` is `production` on both staging and production).
 * If the key mode and `APP_ENV` disagree the server refuses to start (server.js) and billing is
 * switched off (billing.js), so staging can never charge real cards and production can never
 * silently run on test keys.
 */

/** Same resolution as server.js: APP_ENV wins; otherwise NODE_ENV=production means production. */
export function resolveAppEnv(env = process.env) {
  const isProduction = env.NODE_ENV === "production";
  return String(env.APP_ENV || (isProduction ? "production" : "local")).toLowerCase();
}

/** "test" | "live" | null (unrecognised). Accepts secret (sk_) and restricted (rk_) keys. */
export function detectKeyMode(key) {
  const value = String(key || "").trim();
  if (/^(sk|rk)_test_/.test(value)) return "test";
  if (/^(sk|rk)_live_/.test(value)) return "live";
  return null;
}

/** production uses live Stripe; every other environment (staging, local, …) uses test mode. */
export function expectedStripeMode(appEnv) {
  return appEnv === "production" ? "live" : "test";
}

/**
 * @returns {{ configured: boolean, ok: boolean, appEnv: string, expected: "test"|"live", actual: "test"|"live"|null, message: string|null }}
 *   `ok` is true when no key is set (billing simply off) or the key mode matches APP_ENV.
 *   The message never contains the key itself.
 */
export function checkStripeKeyMode(env = process.env) {
  const appEnv = resolveAppEnv(env);
  const expected = expectedStripeMode(appEnv);
  const key = String(env.STRIPE_SECRET_KEY || "").trim();
  if (!key) {
    return { configured: false, ok: true, appEnv, expected, actual: null, message: null };
  }
  const actual = detectKeyMode(key);
  if (actual === expected) {
    return { configured: true, ok: true, appEnv, expected, actual, message: null };
  }
  const message =
    actual === null
      ? `STRIPE_SECRET_KEY is not a recognised Stripe key (expected sk_${expected}_… or rk_${expected}_…) but APP_ENV=${appEnv} requires Stripe ${expected} mode.`
      : `STRIPE_SECRET_KEY is a ${actual.toUpperCase()}-mode key but APP_ENV=${appEnv} requires Stripe ${expected.toUpperCase()} mode. ` +
        (expected === "test"
          ? "Staging and local must never use live keys."
          : "Production must never use test keys.");
  return { configured: true, ok: false, appEnv, expected, actual, message };
}

/** Throws (message safe to log) when the configured key mode does not match APP_ENV. */
export function assertStripeKeyMode(env = process.env) {
  const check = checkStripeKeyMode(env);
  if (!check.ok) throw new Error(check.message);
  return check;
}

/** Stripe price ids from the environment, keyed by plan then billing period. */
export function getStripePriceIds(env = process.env) {
  const id = (name) => String(env[name] || "").trim() || null;
  return {
    starter: { monthly: id("STRIPE_STARTER_PRICE_ID"), annual: id("STRIPE_STARTER_ANNUAL_PRICE_ID") },
    pro: { monthly: id("STRIPE_PRO_PRICE_ID"), annual: id("STRIPE_PRO_ANNUAL_PRICE_ID") },
    extraUser: id("STRIPE_EXTRA_USER_PRICE_ID"),
  };
}

/** The price id to charge for a plan + period, or null when that combination is not set up. No fallbacks. */
export function getPriceIdForPlan(plan, billingPeriod, env = process.env) {
  if (plan !== "starter" && plan !== "pro") return null;
  const period = billingPeriod === "annual" ? "annual" : "monthly";
  return getStripePriceIds(env)[plan][period];
}

/** Reverse lookup: which plan/period a Stripe price id belongs to (null for unknown ids, e.g. the extra-user add-on). */
export function planFromPriceId(priceId, env = process.env) {
  if (!priceId) return null;
  const ids = getStripePriceIds(env);
  for (const plan of ["starter", "pro"]) {
    for (const period of ["monthly", "annual"]) {
      if (ids[plan][period] === priceId) return { plan, billingPeriod: period };
    }
  }
  return null;
}

/**
 * Public, non-secret billing facts for the UI.
 * `testMode` drives the "Test mode: use card 4242…" hint — true whenever Stripe is in test mode.
 */
export function getBillingConfig(env = process.env) {
  const check = checkStripeKeyMode(env);
  const ids = getStripePriceIds(env);
  const available = check.configured && check.ok;
  const prices = {
    starter: { monthly: available && Boolean(ids.starter.monthly), annual: available && Boolean(ids.starter.annual) },
    pro: { monthly: available && Boolean(ids.pro.monthly), annual: available && Boolean(ids.pro.annual) },
  };
  const configured = prices.starter.monthly || prices.starter.annual || prices.pro.monthly || prices.pro.annual;
  return {
    configured,
    testMode: available && check.actual === "test",
    prices,
    extraUsers: available && Boolean(ids.extraUser),
  };
}
