import type { Client, Property } from "../types";
import { formatCurrency } from "./format";

export type MarkupInfo = {
  pct: number;
  label: string;
};

/** Match server effectiveMarkup: property's own markup → client's standard markup → 0 */
export function effectiveMarkup(
  property: Property | undefined | null,
  client?: Client | null,
  clients: Client[] = []
): MarkupInfo {
  if (!property) return { pct: 0, label: "none" };

  if (property.markupPercentage != null && property.markupPercentage !== "") {
    const pct = Number(property.markupPercentage) || 0;
    return { pct, label: `Set for this property (${pct}%)` };
  }

  const resolved =
    client ?? (property.clientId ? clients.find((c) => c.id === property.clientId) : undefined);

  if (resolved) {
    const pct = Number(resolved.defaultMarkupPercentage ?? 0) || 0;
    return { pct, label: `Client's standard (${pct}%)` };
  }

  return { pct: 0, label: "none" };
}

/** billBackAmount = baseQty × unitRate × (1 + markup/100); credits negative */
export function estimateBillBack(
  baseQty: number,
  unitRate: number,
  markupPct: number,
  { credit = false }: { credit?: boolean } = {}
): number {
  if (!(baseQty > 0) || !Number.isFinite(baseQty) || !Number.isFinite(unitRate)) {
    return 0;
  }
  const amount = baseQty * unitRate * (1 + (markupPct || 0) / 100);
  return credit ? -amount : amount;
}

/** @deprecated Prefer formatCurrency from utils/format */
export function formatMoney(amount: number): string {
  return formatCurrency(amount);
}
