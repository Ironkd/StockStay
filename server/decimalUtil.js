/**
 * Shared Decimal helpers for stock / catalogue APIs.
 * Prefer these over float division for unitRate and qty/money string formatting.
 */

import { Prisma } from "@prisma/client";

const Decimal = Prisma.Decimal;
export const QTY_DP = 6;
export const MONEY_DP = 4;

export function toDecimal(value, fieldName = "value") {
  try {
    const d = value instanceof Decimal ? value : new Decimal(value);
    if (!d.isFinite()) throw new Error("not finite");
    return d;
  } catch {
    const err = new Error(`${fieldName} must be a number`);
    err.code = "VALIDATION";
    throw err;
  }
}

export function qtyStr(d) {
  return toDecimal(d).toDecimalPlaces(QTY_DP, Decimal.ROUND_HALF_UP).toFixed(QTY_DP);
}

export function moneyStr(d) {
  return toDecimal(d).toDecimalPlaces(MONEY_DP, Decimal.ROUND_HALF_UP).toFixed(MONEY_DP);
}

export function markupStr(d) {
  return toDecimal(d).toFixed(4);
}

/** unitRate = purchasePrice / packSize with Decimal math */
export function computeUnitRate(purchasePrice, packSize) {
  const price = toDecimal(purchasePrice, "purchasePrice");
  const pack = toDecimal(packSize, "packSize");
  if (!(pack.gt(0))) {
    const err = new Error("packSize must be greater than zero");
    err.code = "VALIDATION";
    throw err;
  }
  return price.div(pack).toDecimalPlaces(QTY_DP, Decimal.ROUND_HALF_UP);
}

/**
 * Display helpers for text people read (emails, PDFs, CSV exports, error messages).
 * Storage stays 6 dp for quantities / 4 dp for money; these only trim what is shown.
 */

/** Quantity: whole when whole, otherwise at most 2 dp ("2", "2.5", "0.33"). Tiny amounts read "<0.01". */
export function trimQty(value, dp = 2) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0";
  const smallest = 0.5 * Math.pow(10, -dp);
  if (n !== 0 && Math.abs(n) < smallest) return `${n < 0 ? ">-" : "<"}${Math.pow(10, -dp).toFixed(dp)}`;
  return String(Number(n.toFixed(dp)));
}

/** Money amount to exactly 2 dp ("12.35"). */
export function money2(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toFixed(2) : "0.00";
}

/**
 * Price per unit: 2 dp normally, but up to 4 dp when under 1 (never rounds $0.004 to $0.00).
 * Returns a plain number string without the currency symbol, e.g. "0.004", "0.5", "2.40".
 */
export function unitRateStr(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0.00";
  if (n !== 0 && Math.abs(n) < 1) {
    const trimmed = n.toFixed(4).replace(/0+$/, "");
    const [whole, frac = ""] = trimmed.split(".");
    return `${whole}.${frac.padEnd(2, "0")}`;
  }
  return n.toFixed(2);
}

export { Decimal };
