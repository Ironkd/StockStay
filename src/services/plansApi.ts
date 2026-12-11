import { API_BASE_URL } from "../config/api";
import type { BillingConfig, PlansConfig } from "../types";

/** Public plan limits for marketing (no auth). */
export async function fetchPlansConfig(): Promise<PlansConfig> {
  const res = await fetch(`${API_BASE_URL}/plans`);
  if (!res.ok) {
    throw new Error("Failed to load plan pricing");
  }
  return res.json();
}

/** Public billing facts (is Stripe on, test mode?, which plan/interval prices exist). No auth, no secrets. */
export async function fetchBillingConfig(): Promise<BillingConfig> {
  const res = await fetch(`${API_BASE_URL}/billing/config`);
  if (!res.ok) {
    throw new Error("Failed to load billing options");
  }
  return res.json();
}
