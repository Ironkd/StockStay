import type { AuthUser } from "../services/authApi";

/** Team-level choices. They change labels and which units are offered; nothing is ever converted. */
export type UnitSystem = NonNullable<AuthUser["unitSystem"]>;
export type CurrencyCode = NonNullable<AuthUser["currency"]>;

export const DEFAULT_UNIT_SYSTEM: UnitSystem = "both";
export const DEFAULT_CURRENCY: CurrencyCode = "USD";

export const UNIT_SYSTEM_OPTIONS: { value: UnitSystem; label: string }[] = [
  { value: "metric", label: "Metric (ml, litres, grams, kg)" },
  { value: "us", label: "US (fl oz, gallons, oz, lb)" },
  { value: "both", label: "Both" },
];

export const CURRENCY_OPTIONS: { value: CurrencyCode; label: string }[] = [
  { value: "USD", label: "US dollars (USD)" },
  { value: "CAD", label: "Canadian dollars (CAD)" },
];

export function normalizeUnitSystem(value: unknown): UnitSystem {
  return value === "metric" || value === "us" || value === "both" ? value : DEFAULT_UNIT_SYSTEM;
}

export function normalizeCurrency(value: unknown): CurrencyCode {
  return value === "USD" || value === "CAD" ? value : DEFAULT_CURRENCY;
}
