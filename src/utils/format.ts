/** Shared display formatters for money, dates, and quantities. */

/**
 * The currency the signed-in team works in ("USD" or "CAD"). Set by AuthProvider so that every
 * `formatCurrency` call follows the team's setting without each caller passing it in.
 */
let displayCurrency = "USD";

export function setDisplayCurrency(currency: string | null | undefined): void {
  displayCurrency = currency && /^[A-Z]{3}$/.test(currency) ? currency : "USD";
}

export function getDisplayCurrency(): string {
  return displayCurrency;
}

export function formatCurrency(amount: number | string | null | undefined, currency = displayCurrency): string {
  const n = Number(amount);
  if (!Number.isFinite(n)) return "$0.00";
  try {
    return new Intl.NumberFormat(undefined, {
      style: "currency",
      currency,
      // "$" for both USD and CAD: a team only ever sees its own currency, and "US$" confused Canadian users.
      currencyDisplay: "narrowSymbol",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(n);
  } catch {
    return `$${n.toFixed(2)}`;
  }
}

export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString();
}

export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString();
}

/**
 * Quantities: whole numbers stay whole, otherwise at most `maxFractionDigits` (default 2) decimals.
 * Tiny non-zero amounts read "<0.01" rather than a misleading "0".
 */
export function formatQty(value: number | string | null | undefined, maxFractionDigits = 2): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0";
  const smallest = 0.5 * Math.pow(10, -maxFractionDigits);
  if (n !== 0 && Math.abs(n) < smallest) {
    return `${n < 0 ? ">-" : "<"}${Math.pow(10, -maxFractionDigits).toFixed(maxFractionDigits)}`;
  }
  return n.toLocaleString(undefined, {
    maximumFractionDigits: maxFractionDigits,
  });
}

/**
 * Value for an editable number input: rounded and trimmed ("2.500000" -> "2.5", "0.333333" -> "0.33").
 * Blank for null/undefined/non-numbers. Storage keeps full precision; people shouldn't have to see it.
 */
export function toInputString(value: number | string | null | undefined, maxFractionDigits = 2): string {
  if (value === null || value === undefined || value === "") return "";
  const n = Number(value);
  if (!Number.isFinite(n)) return "";
  const factor = Math.pow(10, maxFractionDigits);
  const rounded = Math.round(n * factor) / factor;
  return String(rounded);
}

/**
 * Price per unit (e.g. per ml). Normal prices show 2 dp; rates under $1 show up to 4 dp,
 * so $0.004/ml isn't rounded to "$0.00".
 */
export function formatUnitRate(rate: number | string | null | undefined, currency = displayCurrency): string {
  const n = Number(rate);
  if (!Number.isFinite(n)) return "$0.00";
  if (n !== 0 && Math.abs(n) < 1) {
    try {
      return new Intl.NumberFormat(undefined, {
        style: "currency",
        currency,
        currencyDisplay: "narrowSymbol",
        minimumFractionDigits: 2,
        maximumFractionDigits: 4,
      }).format(n);
    } catch {
      return `$${n.toFixed(4).replace(/0+$/, "")}`;
    }
  }
  return formatCurrency(n, currency);
}

/** Percent without noise: 10 -> "10%", 7.5 -> "7.5%", 8.875 -> "8.88%". */
export function formatPercent(value: number | string | null | undefined, maxFractionDigits = 2): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return "0%";
  return `${n.toLocaleString(undefined, { maximumFractionDigits: maxFractionDigits })}%`;
}
