/**
 * Team-level regional choices. These only change how things are labelled and which
 * units are offered when setting up items. Nothing is ever converted.
 */

export const UNIT_SYSTEMS = ["metric", "us", "both"];
export const CURRENCIES = ["USD", "CAD"];

export const DEFAULT_UNIT_SYSTEM = "both";
export const DEFAULT_CURRENCY = "USD";

export function normalizeUnitSystem(value) {
  return UNIT_SYSTEMS.includes(value) ? value : DEFAULT_UNIT_SYSTEM;
}

export function normalizeCurrency(value) {
  const code = typeof value === "string" ? value.trim().toUpperCase() : "";
  return CURRENCIES.includes(code) ? code : DEFAULT_CURRENCY;
}
