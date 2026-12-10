import type { LocationLowStockRow, Sku, UnbilledLine } from "../types";
import { describePack, unitWord } from "./units";
import { formatQty } from "./format";

/** One line of Home's "Running low" list, already worded for a property manager. */
export type RunningLowRow = {
  id: string;
  itemName: string;
  category: string;
  locationId: string;
  locationName: string;
  /** "24 items" */
  inStock: string;
  /** "1 × pack of 24" (only when it is one kind of pack, so the sum is easy to follow) */
  packs: string | null;
  /** "30" in the item's own unit, e.g. "30 items" */
  alertAt: string;
  /** "48 items", or null when no usual order amount is set and nothing is short */
  buy: string | null;
  isOut: boolean;
};

const num = (value: string | number | null | undefined): number => {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
};

/** Packs of this item held at this location, as "2 × pack of 24" (null if mixed, none or unknown). */
const packBreakdown = (
  row: LocationLowStockRow,
  skus: Sku[],
  unitCode: string
): string | null => {
  const held = skus
    .filter((sku) => !sku.archivedAt && sku.supplyItemId === row.supplyItemId)
    .map((sku) => {
      const hands = sku.stockOnHands?.length ? sku.stockOnHands : sku.stockOnHand ? [sku.stockOnHand] : [];
      const here = hands.find((h) => h.stockLocationId === row.stockLocationId);
      return { sku, qty: num(here?.quantity) };
    })
    .filter((entry) => entry.qty > 0);
  if (held.length !== 1) return null;
  const { sku, qty } = held[0];
  return `${formatQty(qty)} × ${describePack(num(sku.packSize), unitCode)}`;
};

/**
 * The low-stock rows to show on Home. The server already lists the most urgent first; this keeps that
 * order, words each row, and returns how many more there are beyond `limit`.
 */
export const buildRunningLow = (
  lowStock: LocationLowStockRow[],
  skus: Sku[],
  limit = 6
): { rows: RunningLowRow[]; hiddenCount: number } => {
  const rows = lowStock.slice(0, limit).map((row): RunningLowRow => {
    const unitCode = row.supplyItem?.baseUnit?.code || "ea";
    const onHand = num(row.onHandBase);
    const alertAt = num(row.reorderPoint);
    const buyQty = num(row.suggestedBuyBase);
    const qtyText = (n: number) => `${formatQty(n)} ${unitWord(unitCode, n)}`;
    return {
      id: row.id,
      itemName: row.supplyItem?.name || "Item",
      category: row.supplyItem?.category?.trim() || "",
      locationId: row.stockLocationId,
      locationName: row.stockLocation?.name || "Storage location",
      inStock: qtyText(onHand),
      packs: onHand > 0 ? packBreakdown(row, skus, unitCode) : null,
      alertAt: qtyText(alertAt),
      buy: buyQty > 0 ? qtyText(buyQty) : null,
      isOut: onHand <= 0,
    };
  });
  return { rows, hiddenCount: Math.max(0, lowStock.length - rows.length) };
};

/** One client's charges that are not on an invoice yet. */
export type WaitingClient = {
  key: string;
  name: string;
  /** Number of charges and credits waiting. */
  count: number;
  /** Charges minus credits. */
  net: number;
};

/** Group not-yet-invoiced lines by client, biggest first; lines with no client go last. */
export const groupWaitingByClient = (lines: UnbilledLine[]): WaitingClient[] => {
  const groups = new Map<string, WaitingClient>();
  for (const line of lines) {
    const client = line.property?.client ?? null;
    const key = client?.id ?? "none";
    const group = groups.get(key) ?? {
      key,
      name: client?.name?.trim() || "No client set",
      count: 0,
      net: 0,
    };
    group.count += 1;
    group.net += num(line.billBackAmount);
    groups.set(key, group);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, net: Math.round(g.net * 100) / 100 }))
    .sort((a, b) => (a.key === "none" ? 1 : 0) - (b.key === "none" ? 1 : 0) || b.net - a.net);
};
