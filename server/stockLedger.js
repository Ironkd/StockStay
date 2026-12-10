/**
 * StockTransaction ledger engine (Appendix A #4).
 * Sole path for mutating StockOnHand quantities.
 * Historical property_stock rows remain readable; new posts must not use that entity type.
 */

import crypto from "crypto";
import { Prisma } from "@prisma/client";
import { prisma } from "./db.js";
import { computeUnitRate, moneyStr } from "./decimalUtil.js";

const Decimal = Prisma.Decimal;
const QTY_DP = 6;
const MONEY_DP = 4;

export class InsufficientStockError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "InsufficientStockError";
    this.code = "INSUFFICIENT_STOCK";
    this.details = details;
  }
}

export class LedgerValidationError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "LedgerValidationError";
    this.code = "LEDGER_VALIDATION";
    this.details = details;
  }
}

// Plain-language names for the fields that can fail number parsing (shown to users).
const FIELD_LABELS = {
  quantity: "Quantity",
  baseQty: "Quantity",
  packSize: "Pack size",
  purchasePrice: "Price",
  unitPrice: "Price",
  fromDate: "Start date",
  toDate: "End date",
};

function toDecimal(value, fieldName = "quantity") {
  const label = FIELD_LABELS[fieldName] || "That value";
  try {
    const d = value instanceof Decimal ? value : new Decimal(value);
    if (!d.isFinite()) {
      throw new LedgerValidationError(`${label} must be a number.`);
    }
    return d;
  } catch (err) {
    if (err instanceof LedgerValidationError) throw err;
    throw new LedgerValidationError(`${label} must be a number.`);
  }
}

function quantizeQty(value) {
  return toDecimal(value).toDecimalPlaces(QTY_DP, Decimal.ROUND_HALF_UP);
}

function decimalToString(value) {
  if (value == null) return null;
  return toDecimal(value).toFixed(QTY_DP);
}

/**
 * Break-pack: pack qty consumed = baseQty / packSize (6 dp, half-up).
 */
export function computePackQtyFromBase(baseQty, packSize) {
  const base = quantizeQty(baseQty);
  const pack = toDecimal(packSize, "packSize");
  if (pack.lte(0)) {
    throw new LedgerValidationError("Enter how many are in each pack.");
  }
  if (base.lt(0)) {
    throw new LedgerValidationError("Quantity can't be negative.");
  }
  if (base.isZero()) {
    return new Decimal(0);
  }
  const packQty = base.div(pack).toDecimalPlaces(QTY_DP, Decimal.ROUND_HALF_UP);
  if (packQty.isZero()) {
    throw new LedgerValidationError(
      "That quantity is too small to move. Please try a larger amount."
    );
  }
  return packQty;
}

async function lockStockOnHand(tx, id) {
  const rows = await tx.$queryRaw`
    SELECT id, quantity, "skuId"
    FROM "StockOnHand"
    WHERE id = ${id}
    FOR UPDATE
  `;
  return rows[0] || null;
}

function sortIds(ids) {
  return [...new Set(ids.filter(Boolean))].sort();
}

async function applyEntriesInTx(tx, entries, { postingId, userId, referenceType, referenceId }) {
  for (const entry of entries) {
    if (entry.entityType === "property_stock") {
      throw new LedgerValidationError(
        "Something went wrong. Please try again."
      );
    }
  }

  const sohIds = sortIds(
    entries.filter((e) => e.entityType === "stock_on_hand").map((e) => e.entityId)
  );

  for (const id of sohIds) {
    const row = await lockStockOnHand(tx, id);
    if (!row) throw new LedgerValidationError("We couldn't find that stock record.");
  }

  const ordered = [...entries]
    .filter((e) => e.entityType === "stock_on_hand")
    .sort((a, b) => a.entityId.localeCompare(b.entityId));

  const created = [];
  for (const entry of ordered) {
    const delta = quantizeQty(entry.quantityDelta);
    const row = await lockStockOnHand(tx, entry.entityId);
    const current = toDecimal(row.quantity);
    const next = quantizeQty(current.add(delta));
    if (next.lt(0)) {
      throw new InsufficientStockError("There isn't enough in stock for that.", {
        entityType: entry.entityType,
        entityId: entry.entityId,
        current: decimalToString(current),
        delta: decimalToString(delta),
      });
    }
    await tx.stockOnHand.update({
      where: { id: entry.entityId },
      data: { quantity: next },
    });

    const txn = await tx.stockTransaction.create({
      data: {
        teamId: entry.teamId,
        entityType: entry.entityType,
        entityId: entry.entityId,
        quantityDelta: delta,
        transactionType: entry.transactionType,
        postingId,
        referenceType: referenceType ?? null,
        referenceId: referenceId ?? null,
        reason: entry.reason ?? null,
        effectiveAt: entry.effectiveAt ?? null,
        unitPrice: entry.unitPrice ?? null,
        supplier: entry.supplier ?? null,
        createdByUserId: userId ?? null,
      },
    });
    created.push({
      ...txn,
      quantityDelta: decimalToString(txn.quantityDelta),
      unitPrice: txn.unitPrice != null ? moneyStr(txn.unitPrice) : null,
      effectiveAt: txn.effectiveAt ? txn.effectiveAt.toISOString() : null,
    });
  }

  return { postingId, transactions: created };
}

/**
 * Post one or more immutable ledger legs and update balances atomically.
 */
export async function postEntries(entries, options = {}) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new LedgerValidationError("Something went wrong. Please try again.");
  }

  const postingId = options.postingId || crypto.randomUUID();
  const userId = options.userId ?? null;
  const referenceType = options.referenceType ?? null;
  const referenceId = options.referenceId ?? null;

  const normalized = entries.map((e, i) => {
    if (!e.teamId) throw new LedgerValidationError("Something went wrong. Please try again.");
    if (e.entityType === "property_stock") {
      throw new LedgerValidationError(
        "Something went wrong. Please try again."
      );
    }
    if (!e.entityType || e.entityType !== "stock_on_hand") {
      throw new LedgerValidationError("Something went wrong. Please try again.");
    }
    if (!e.entityId) throw new LedgerValidationError("Something went wrong. Please try again.");
    if (!e.transactionType) {
      throw new LedgerValidationError("Something went wrong. Please try again.");
    }
    const delta = quantizeQty(e.quantityDelta);
    if (delta.isZero()) {
      throw new LedgerValidationError("Enter a quantity other than zero.");
    }
    return {
      teamId: e.teamId,
      entityType: e.entityType,
      entityId: e.entityId,
      quantityDelta: delta,
      transactionType: e.transactionType,
      reason: e.reason ?? null,
      effectiveAt: e.effectiveAt ?? null,
      unitPrice: e.unitPrice != null ? toDecimal(e.unitPrice, "unitPrice") : null,
    };
  });

  return prisma.$transaction(async (tx) =>
    applyEntriesInTx(tx, normalized, { postingId, userId, referenceType, referenceId })
  );
}

async function resolveStockOnHandForSku(
  teamId,
  skuId,
  stockLocationId,
  { createIfMissing = false, db = prisma } = {}
) {
  if (!stockLocationId) {
    throw new LedgerValidationError("Choose a storage location.");
  }
  const sku = await db.sku.findUnique({
    where: { id: skuId },
  });
  if (!sku || sku.teamId !== teamId) {
    throw new LedgerValidationError("We couldn't find that pack.");
  }
  if (sku.archivedAt) {
    throw new LedgerValidationError("That pack has been archived");
  }
  const location = await db.stockLocation.findFirst({
    where: { id: stockLocationId, teamId, archivedAt: null },
  });
  if (!location) {
    throw new LedgerValidationError("We couldn't find that location.");
  }

  let stockOnHand = await db.stockOnHand.findUnique({
    where: { skuId_stockLocationId: { skuId, stockLocationId } },
  });
  if (!stockOnHand) {
    if (!createIfMissing) {
      throw new LedgerValidationError("That pack isn’t stocked at this location");
    }
    stockOnHand = await db.stockOnHand.create({
      data: {
        skuId,
        stockLocationId,
        quantity: 0,
        lastPurchasePrice: sku.purchasePrice,
        lastUnitRate: sku.unitRate,
      },
    });
  }
  return { sku, stockOnHand };
}

/**
 * Parse a receipt's business date. Defaults to now; rejects invalid dates and
 * dates more than a day in the future.
 */
export function parsePurchasedAt(purchasedAt) {
  if (purchasedAt == null || purchasedAt === "") return new Date();
  const parsed = new Date(purchasedAt);
  if (Number.isNaN(parsed.getTime())) {
    throw new LedgerValidationError("Enter a valid date.");
  }
  const maxFuture = new Date();
  maxFuture.setDate(maxFuture.getDate() + 1);
  maxFuture.setHours(23, 59, 59, 999);
  if (parsed.getTime() > maxFuture.getTime()) {
    throw new LedgerValidationError("The date can't be more than a day in the future.");
  }
  return parsed;
}

/**
 * Receive packs of a SKU into a location inside a caller-supplied transaction.
 * Price falls back to the last price paid at this location, then the SKU's price.
 * A SKU that has never had a price requires one on its first receipt.
 */
export async function receiveStockInTx(
  tx,
  {
    teamId,
    skuId,
    stockLocationId,
    packQty,
    purchasePrice,
    effectiveAt,
    supplier,
    postingId,
    userId,
    referenceType,
    referenceId,
  }
) {
  const qty = quantizeQty(packQty);
  if (!(qty.gt(0))) {
    throw new LedgerValidationError("Enter a quantity greater than zero.");
  }

  const { sku, stockOnHand } = await resolveStockOnHandForSku(teamId, skuId, stockLocationId, {
    createIfMissing: true,
    db: tx,
  });

  const priceRaw =
    purchasePrice === undefined || purchasePrice === null || purchasePrice === ""
      ? stockOnHand.lastPurchasePrice ?? sku.purchasePrice
      : purchasePrice;
  if (priceRaw === undefined || priceRaw === null) {
    throw new LedgerValidationError(
      `Enter a price for ${sku.name}; it has not been priced yet`,
      { code: "PRICE_REQUIRED", skuId: sku.id }
    );
  }
  const price = toDecimal(priceRaw, "purchasePrice").toDecimalPlaces(
    MONEY_DP,
    Decimal.ROUND_HALF_UP
  );
  if (price.lt(0)) {
    throw new LedgerValidationError("Price can't be negative.");
  }

  const unitRate = computeUnitRate(price, sku.packSize);

  await tx.sku.update({
    where: { id: sku.id },
    data: { purchasePrice: price, unitRate },
  });

  await tx.stockOnHand.update({
    where: { id: stockOnHand.id },
    data: { lastPurchasePrice: price, lastUnitRate: unitRate },
  });

  return applyEntriesInTx(
    tx,
    [
      {
        teamId,
        entityType: "stock_on_hand",
        entityId: stockOnHand.id,
        quantityDelta: qty,
        transactionType: "receipt",
        unitPrice: price,
        supplier: typeof supplier === "string" && supplier.trim() ? supplier.trim() : null,
        effectiveAt: effectiveAt ?? new Date(),
      },
    ],
    {
      postingId: postingId || crypto.randomUUID(),
      userId,
      referenceType: referenceType ?? null,
      referenceId: referenceId ?? null,
    }
  );
}

export async function receiveStock({
  teamId,
  skuId,
  stockLocationId,
  packQty,
  purchasePrice,
  purchasedAt,
  supplier,
  userId,
  referenceType,
  referenceId,
}) {
  const effectiveAt = parsePurchasedAt(purchasedAt);
  return prisma.$transaction((tx) =>
    receiveStockInTx(tx, {
      teamId,
      skuId,
      stockLocationId,
      packQty,
      purchasePrice,
      effectiveAt,
      supplier,
      userId,
      referenceType,
      referenceId,
    })
  );
}

export async function adjustStockOnHand({
  teamId,
  skuId,
  stockLocationId,
  quantityDelta,
  reason,
  userId,
  referenceType,
  referenceId,
}) {
  const delta = quantizeQty(quantityDelta);
  if (delta.isZero()) {
    throw new LedgerValidationError("Enter a quantity other than zero.");
  }
  const { stockOnHand } = await resolveStockOnHandForSku(teamId, skuId, stockLocationId, {
    createIfMissing: true,
  });
  return postEntries(
    [
      {
        teamId,
        entityType: "stock_on_hand",
        entityId: stockOnHand.id,
        quantityDelta: delta,
        transactionType: "adjustment",
        reason: reason ? String(reason).trim() || null : null,
      },
    ],
    { userId, referenceType, referenceId }
  );
}

/**
 * Break-pack replenish or return: StockOnHand pack delta only.
 * PropertyId is validated for team membership (billing destination) but not balanced.
 */
export async function postBreakPackMove({
  teamId,
  skuId,
  stockLocationId,
  propertyId,
  baseQty,
  direction,
  userId,
  referenceType,
  referenceId,
  postingId,
}) {
  if (direction !== "replenish" && direction !== "return") {
    throw new LedgerValidationError("Something went wrong. Please try again.");
  }
  const base = quantizeQty(baseQty);
  if (!(base.gt(0))) {
    throw new LedgerValidationError("Enter a quantity greater than zero.");
  }

  const { sku, stockOnHand } = await resolveStockOnHandForSku(teamId, skuId, stockLocationId);
  const property = await prisma.property.findFirst({
    where: { id: propertyId, teamId },
  });
  if (!property) {
    throw new LedgerValidationError("We couldn't find that property.");
  }
  const supplyItem = await prisma.supplyItem.findFirst({
    where: { id: sku.supplyItemId, teamId },
  });
  if (!supplyItem || supplyItem.archivedAt) {
    throw new LedgerValidationError("We couldn't find that item.");
  }

  const packQty = computePackQtyFromBase(base, sku.packSize);
  const id = postingId || crypto.randomUUID();

  return prisma.$transaction(async (tx) => {
    const sohDelta = direction === "replenish" ? packQty.neg() : packQty;
    const sohType = direction === "replenish" ? "replenishment_out" : "replenishment_in";

    const result = await applyEntriesInTx(
      tx,
      [
        {
          teamId,
          entityType: "stock_on_hand",
          entityId: stockOnHand.id,
          quantityDelta: sohDelta,
          transactionType: sohType,
        },
      ],
      {
        postingId: id,
        userId,
        referenceType,
        referenceId,
      }
    );

    return {
      ...result,
      packQty: decimalToString(packQty),
      baseQty: decimalToString(base),
    };
  });
}

function decimalToStringThreshold(value) {
  return decimalToString(value);
}

const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function thresholdMapKey(stockLocationId, supplyItemId) {
  return `${stockLocationId}::${supplyItemId}`;
}

function parseReportDateInput(value, fieldName) {
  const raw = typeof value === "string" ? value.trim() : "";
  if (!raw) return null;
  const parsed = DATE_ONLY_RE.test(raw) ? new Date(`${raw}T00:00:00.000Z`) : new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw new LedgerValidationError(`Enter a valid ${FIELD_LABELS[fieldName]?.toLowerCase() || "date"}.`);
  }
  return { parsed, isDateOnly: DATE_ONLY_RE.test(raw) };
}

function buildBusinessDateRange(fromDate, toDate) {
  const from = parseReportDateInput(fromDate, "fromDate");
  const to = parseReportDateInput(toDate, "toDate");

  if (from && to && from.parsed.getTime() > to.parsed.getTime()) {
    throw new LedgerValidationError("The start date must be on or before the end date.");
  }

  return {
    from: from?.parsed ?? null,
    to: to?.parsed ?? null,
    toExclusive:
      to && to.isDateOnly ? new Date(to.parsed.getTime() + 24 * 60 * 60 * 1000) : null,
  };
}

function buildRangeFilter(range) {
  const filter = {};
  if (range.from) filter.gte = range.from;
  if (range.toExclusive) {
    filter.lt = range.toExclusive;
  } else if (range.to) {
    filter.lte = range.to;
  }
  return Object.keys(filter).length > 0 ? filter : null;
}

async function getOnHandBaseByLocationSupplyItem(teamId, stockLocationIds) {
  const rows = await prisma.stockOnHand.findMany({
    where: {
      stockLocationId: stockLocationIds?.length ? { in: stockLocationIds } : undefined,
      sku: { teamId, archivedAt: null },
    },
    select: {
      stockLocationId: true,
      quantity: true,
      sku: { select: { supplyItemId: true, packSize: true } },
    },
  });

  const totals = new Map();
  for (const row of rows) {
    const key = thresholdMapKey(row.stockLocationId, row.sku.supplyItemId);
    const current = totals.get(key) || new Decimal(0);
    totals.set(key, current.add(toDecimal(row.quantity).mul(toDecimal(row.sku.packSize))));
  }
  return totals;
}

function mapThresholdRow(row, onHandBase) {
  const reorderPoint = toDecimal(row.reorderPoint);
  return {
    ...row,
    reorderPoint: decimalToStringThreshold(row.reorderPoint),
    reorderQuantity: decimalToStringThreshold(row.reorderQuantity),
    onHandBase: decimalToStringThreshold(onHandBase),
    isLow: reorderPoint.gt(0) && onHandBase.lte(reorderPoint),
    supplyItem: row.supplyItem
      ? {
          ...row.supplyItem,
          defaultReorderPoint: decimalToStringThreshold(row.supplyItem.defaultReorderPoint),
          defaultReorderQuantity: decimalToStringThreshold(row.supplyItem.defaultReorderQuantity),
        }
      : undefined,
  };
}

/**
 * On-hand base units for a supply item at a location (sum of packs × packSize).
 */
export async function sumOnHandBaseAtLocation(stockLocationId, supplyItemId) {
  const rows = await prisma.stockOnHand.findMany({
    where: {
      stockLocationId,
      sku: { supplyItemId, archivedAt: null },
    },
    include: { sku: { select: { packSize: true } } },
  });
  let total = new Decimal(0);
  for (const row of rows) {
    total = total.add(toDecimal(row.quantity).mul(toDecimal(row.sku.packSize)));
  }
  return quantizeQty(total);
}

export const locationSupplyThresholdOps = {
  async listByLocation(teamId, stockLocationId) {
    const location = await prisma.stockLocation.findFirst({
      where: { id: stockLocationId, teamId },
    });
    if (!location) return null;
    const rows = await prisma.locationSupplyThreshold.findMany({
      where: { stockLocationId },
      include: {
        supplyItem: {
          select: {
            id: true,
            name: true,
            category: true,
            baseUnitId: true,
            defaultReorderPoint: true,
            defaultReorderQuantity: true,
          },
        },
      },
      orderBy: { updatedAt: "desc" },
    });
    const onHandByKey = await getOnHandBaseByLocationSupplyItem(teamId, [stockLocationId]);
    return rows.map((row) =>
      mapThresholdRow(
        row,
        quantizeQty(onHandByKey.get(thresholdMapKey(stockLocationId, row.supplyItemId)) || 0)
      )
    );
  },

  async listByTeam(teamId) {
    const rows = await prisma.locationSupplyThreshold.findMany({
      where: {
        stockLocation: { teamId, archivedAt: null },
        supplyItem: { teamId, archivedAt: null },
      },
      include: {
        stockLocation: { select: { id: true, name: true } },
        supplyItem: {
          select: {
            id: true,
            name: true,
            category: true,
            baseUnitId: true,
            defaultReorderPoint: true,
            defaultReorderQuantity: true,
          },
        },
      },
      orderBy: [{ stockLocationId: "asc" }, { updatedAt: "desc" }],
    });

    const onHandByKey = await getOnHandBaseByLocationSupplyItem(
      teamId,
      [...new Set(rows.map((row) => row.stockLocationId))]
    );

    return rows.map((row) =>
      mapThresholdRow(
        row,
        quantizeQty(
          onHandByKey.get(thresholdMapKey(row.stockLocationId, row.supplyItemId)) || 0
        )
      )
    );
  },

  async upsert(teamId, stockLocationId, supplyItemId, { reorderPoint, reorderQuantity }) {
    const location = await prisma.stockLocation.findFirst({
      where: { id: stockLocationId, teamId, archivedAt: null },
    });
    if (!location) {
      throw new LedgerValidationError("We couldn't find that location.");
    }
    const supplyItem = await prisma.supplyItem.findFirst({
      where: { id: supplyItemId, teamId, archivedAt: null },
    });
    if (!supplyItem) {
      throw new LedgerValidationError("We couldn't find that item.");
    }
    const point = quantizeQty(reorderPoint ?? 0);
    const qty = quantizeQty(reorderQuantity ?? 0);
    if (point.lt(0) || qty.lt(0)) {
      throw new LedgerValidationError("The low-stock alert and usual order amount can't be negative.");
    }
    const row = await prisma.locationSupplyThreshold.upsert({
      where: {
        stockLocationId_supplyItemId: { stockLocationId, supplyItemId },
      },
      create: {
        stockLocationId,
        supplyItemId,
        reorderPoint: point,
        reorderQuantity: qty,
      },
      update: {
        reorderPoint: point,
        reorderQuantity: qty,
      },
      include: {
        supplyItem: {
          select: { id: true, name: true, category: true, baseUnitId: true },
        },
        stockLocation: { select: { id: true, name: true } },
      },
    });
    const onHandBase = await sumOnHandBaseAtLocation(stockLocationId, supplyItemId);
    return {
      ...row,
      reorderPoint: decimalToStringThreshold(row.reorderPoint),
      reorderQuantity: decimalToStringThreshold(row.reorderQuantity),
      onHandBase: decimalToStringThreshold(onHandBase),
      isLow: point.gt(0) && onHandBase.lte(point),
    };
  },

  /**
   * Low-stock rows across the team: thresholds with reorderPoint > 0 and onHand <= point.
   * On-hand is counted in base units (packs x pack size, e.g. 2 packs of "TP 24" = 48), the same
   * units the alert is set in, and is looked up once for all locations rather than once per row.
   */
  async listLowStock(teamId) {
    const thresholds = await prisma.locationSupplyThreshold.findMany({
      where: {
        reorderPoint: { gt: 0 },
        stockLocation: { teamId, archivedAt: null },
        supplyItem: { teamId, archivedAt: null },
      },
      include: {
        stockLocation: { select: { id: true, name: true } },
        supplyItem: {
          select: {
            id: true,
            name: true,
            category: true,
            baseUnitId: true,
            baseUnit: { select: { id: true, code: true, name: true } },
          },
        },
      },
      orderBy: [{ stockLocationId: "asc" }, { updatedAt: "desc" }],
    });
    if (thresholds.length === 0) return [];
    const onHandByKey = await getOnHandBaseByLocationSupplyItem(
      teamId,
      [...new Set(thresholds.map((t) => t.stockLocationId))]
    );
    const low = [];
    for (const t of thresholds) {
      const reorderPoint = toDecimal(t.reorderPoint);
      const onHandBase = quantizeQty(
        onHandByKey.get(thresholdMapKey(t.stockLocationId, t.supplyItemId)) || 0
      );
      if (onHandBase.lte(reorderPoint)) {
        const reorderQuantity = toDecimal(t.reorderQuantity);
        const shortfall = quantizeQty(reorderPoint.sub(onHandBase));
        const suggestedBuy = reorderQuantity.gt(0) ? reorderQuantity : shortfall;
        low.push({
          id: t.id,
          stockLocationId: t.stockLocationId,
          supplyItemId: t.supplyItemId,
          reorderPoint: decimalToStringThreshold(t.reorderPoint),
          reorderQuantity: decimalToStringThreshold(t.reorderQuantity),
          onHandBase: decimalToStringThreshold(onHandBase),
          suggestedBuyBase: decimalToStringThreshold(suggestedBuy),
          stockLocation: t.stockLocation,
          supplyItem: t.supplyItem,
        });
      }
    }
    // Most urgent first: emptiest compared with its alert, then by name.
    const urgency = (row) => Number(row.onHandBase) / Number(row.reorderPoint);
    low.sort(
      (a, b) =>
        urgency(a) - urgency(b) ||
        String(a.supplyItem?.name || "").localeCompare(String(b.supplyItem?.name || ""))
    );
    return low;
  },
};

/**
 * PropertySupplyItem: the standing list of supply items a property is stocked with,
 * each with an optional par quantity. Mirrors locationSupplyThresholdOps one level up.
 */
async function sumUnbilledAllocatedBase(teamId, propertyId, supplyItemId) {
  const lines = await prisma.replenishmentLine.findMany({
    where: {
      supplyItemId,
      invoiced: false,
      billable: true,
      replenishment: { teamId, propertyId },
    },
    select: { baseQtyDeployed: true, billBackAmount: true, replenishment: { select: { direction: true } } },
  });
  let total = new Decimal(0);
  for (const line of lines) {
    const sign =
      toDecimal(line.billBackAmount).lt(0) || line.replenishment.direction === "return" ? -1 : 1;
    total = total.add(toDecimal(line.baseQtyDeployed).mul(sign));
  }
  return quantizeQty(total);
}

export const propertySupplyItemOps = {
  async listByProperty(teamId, propertyId) {
    const property = await prisma.property.findFirst({ where: { id: propertyId, teamId } });
    if (!property) return null;

    const [rows, unbilledLines] = await Promise.all([
      prisma.propertySupplyItem.findMany({
        where: { propertyId },
        include: {
          supplyItem: {
            select: { id: true, name: true, category: true, baseUnitId: true, archivedAt: true },
          },
        },
        orderBy: { updatedAt: "desc" },
      }),
      prisma.replenishmentLine.findMany({
        where: {
          invoiced: false,
          billable: true,
          replenishment: { teamId, propertyId },
        },
        select: {
          supplyItemId: true,
          baseQtyDeployed: true,
          billBackAmount: true,
          sku: { select: { name: true } },
          replenishment: { select: { direction: true } },
        },
      }),
    ]);

    const allocatedSinceInvoice = new Map();
    const skuNamesBySupplyItem = new Map();
    for (const line of unbilledLines) {
      const sign =
        toDecimal(line.billBackAmount).lt(0) || line.replenishment.direction === "return" ? -1 : 1;
      const current = allocatedSinceInvoice.get(line.supplyItemId) || new Decimal(0);
      allocatedSinceInvoice.set(
        line.supplyItemId,
        current.add(toDecimal(line.baseQtyDeployed).mul(sign))
      );
      if (line.sku?.name) {
        const names = skuNamesBySupplyItem.get(line.supplyItemId) || new Set();
        names.add(line.sku.name);
        skuNamesBySupplyItem.set(line.supplyItemId, names);
      }
    }

    return rows.map((r) => ({
      ...r,
      parQuantity: decimalToStringThreshold(r.parQuantity),
      allocatedSinceInvoice: decimalToStringThreshold(
        allocatedSinceInvoice.get(r.supplyItemId) || new Decimal(0)
      ),
      recentSkuNames: Array.from(skuNamesBySupplyItem.get(r.supplyItemId) || []),
    }));
  },

  async upsert(teamId, propertyId, supplyItemId, { parQuantity }) {
    const property = await prisma.property.findFirst({ where: { id: propertyId, teamId } });
    if (!property) {
      throw new LedgerValidationError("We couldn't find that property.");
    }
    if (property.archivedAt) {
      throw new LedgerValidationError("Archived properties can't be changed.");
    }
    const supplyItem = await prisma.supplyItem.findFirst({
      where: { id: supplyItemId, teamId, archivedAt: null },
    });
    if (!supplyItem) {
      throw new LedgerValidationError("We couldn't find that item.");
    }
    const par = quantizeQty(parQuantity ?? 0);
    if (par.lt(0)) {
      throw new LedgerValidationError("The keep-stocked-at amount can't be negative.");
    }
    const row = await prisma.propertySupplyItem.upsert({
      where: {
        propertyId_supplyItemId: { propertyId, supplyItemId },
      },
      create: {
        propertyId,
        supplyItemId,
        parQuantity: par,
      },
      update: {
        parQuantity: par,
      },
      include: {
        supplyItem: { select: { id: true, name: true, category: true, baseUnitId: true } },
      },
    });
    const allocatedBase = await sumUnbilledAllocatedBase(teamId, propertyId, supplyItemId);
    return {
      ...row,
      parQuantity: decimalToStringThreshold(row.parQuantity),
      allocatedSinceInvoice: decimalToStringThreshold(allocatedBase),
      recentSkuNames: [],
    };
  },

  /**
   * Add or update several usual items for a property at once (all-or-nothing).
   * @param {Array<{ supplyItemId: string, parQuantity?: number|string }>} items
   */
  async upsertMany(teamId, propertyId, items) {
    if (!Array.isArray(items) || items.length === 0) {
      throw new LedgerValidationError("Choose at least one item to add.");
    }
    if (items.length > 200) {
      throw new LedgerValidationError("You can add at most 200 items at once.");
    }
    const property = await prisma.property.findFirst({ where: { id: propertyId, teamId } });
    if (!property) {
      throw new LedgerValidationError("We couldn't find that property.");
    }
    if (property.archivedAt) {
      throw new LedgerValidationError("Archived properties can't be changed.");
    }

    const ids = [...new Set(items.map((i) => i?.supplyItemId).filter((id) => typeof id === "string" && id))];
    const [found, existingRows] = await Promise.all([
      prisma.supplyItem.findMany({
        where: { id: { in: ids }, teamId, archivedAt: null },
        select: { id: true },
      }),
      prisma.propertySupplyItem.findMany({ where: { propertyId, supplyItemId: { in: ids } }, select: { supplyItemId: true } }),
    ]);
    const okIds = new Set(found.map((s) => s.id));
    const alreadyThere = new Set(existingRows.map((r) => r.supplyItemId));

    const errors = [];
    const seen = new Set();
    const clean = [];
    items.forEach((raw, index) => {
      const supplyItemId = typeof raw?.supplyItemId === "string" ? raw.supplyItemId : "";
      if (!supplyItemId || !okIds.has(supplyItemId)) {
        errors.push({ index, field: "supplyItemId", message: "That item no longer exists." });
        return;
      }
      if (seen.has(supplyItemId)) {
        errors.push({ index, field: "supplyItemId", message: "That item is in the list twice." });
        return;
      }
      seen.add(supplyItemId);
      let par;
      try {
        par = quantizeQty(raw.parQuantity === undefined || raw.parQuantity === null || raw.parQuantity === "" ? 0 : raw.parQuantity);
      } catch {
        errors.push({ index, field: "parQuantity", message: "Keep-stocked-at must be a number." });
        return;
      }
      if (par.lt(0)) {
        errors.push({ index, field: "parQuantity", message: "Keep-stocked-at can’t be negative." });
        return;
      }
      clean.push({ supplyItemId, par });
    });
    if (errors.length > 0) {
      throw new LedgerValidationError(
        errors.length === 1 ? errors[0].message : `${errors.length} items need attention.`,
        { rows: errors }
      );
    }

    await prisma.$transaction(
      clean.map(({ supplyItemId, par }) =>
        prisma.propertySupplyItem.upsert({
          where: { propertyId_supplyItemId: { propertyId, supplyItemId } },
          create: { propertyId, supplyItemId, parQuantity: par },
          update: { parQuantity: par },
        })
      )
    );
    return {
      added: clean.filter((c) => !alreadyThere.has(c.supplyItemId)).length,
      updated: clean.filter((c) => alreadyThere.has(c.supplyItemId)).length,
    };
  },

  async remove(teamId, propertyId, supplyItemId) {
    const property = await prisma.property.findFirst({ where: { id: propertyId, teamId } });
    if (!property) {
      throw new LedgerValidationError("We couldn't find that property.");
    }
    if (property.archivedAt) {
      throw new LedgerValidationError("Archived properties can't be changed.");
    }
    const result = await prisma.propertySupplyItem.deleteMany({
      where: { propertyId, supplyItemId },
    });
    return result.count > 0;
  },
};

export const stockTransactionOps = {
  async findAllByTeam(teamId, opts = {}) {
    let entityType = opts.entityType;
    let resolvedEntityIds =
      opts.entityId !== undefined
        ? Array.isArray(opts.entityId)
          ? opts.entityId
          : [opts.entityId]
        : null;

    if (opts.skuId) {
      const sohWhere = { skuId: opts.skuId };
      if (opts.stockLocationId) sohWhere.stockLocationId = opts.stockLocationId;
      const hands = await prisma.stockOnHand.findMany({
        where: sohWhere,
        select: { id: true },
      });
      if (hands.length === 0) return [];
      entityType = "stock_on_hand";
      resolvedEntityIds = hands.map((h) => h.id);
    }

    const limit = Math.min(opts.limit || 200, 1000);
    const dateRange =
      opts.fromDate || opts.toDate ? buildBusinessDateRange(opts.fromDate, opts.toDate) : null;
    const dateUpperExclusive = dateRange
      ? dateRange.toExclusive ??
        (dateRange.to ? new Date(dateRange.to.getTime() + 1) : null)
      : null;

    // The business date used for ordering/limiting is COALESCE(effectiveAt, createdAt),
    // which Prisma's query builder cannot express directly. Select ordered IDs with raw
    // SQL first (matching the same filters the old Prisma `where` applied), then fetch and
    // format full rows via Prisma. This avoids truncating by createdAt before applying the
    // real business-date order, which could otherwise drop/keep the wrong rows once the
    // limit is hit.
    const conditions = [Prisma.sql`"teamId" = ${teamId}`];
    if (entityType) conditions.push(Prisma.sql`"entityType" = ${entityType}`);
    if (resolvedEntityIds) {
      if (resolvedEntityIds.length === 0) return [];
      conditions.push(Prisma.sql`"entityId" IN (${Prisma.join(resolvedEntityIds)})`);
    }
    if (opts.postingId) conditions.push(Prisma.sql`"postingId" = ${opts.postingId}`);
    if (opts.transactionType)
      conditions.push(Prisma.sql`"transactionType" = ${opts.transactionType}`);
    if (dateRange?.from)
      conditions.push(Prisma.sql`COALESCE("effectiveAt", "createdAt") >= ${dateRange.from}`);
    if (dateUpperExclusive)
      conditions.push(Prisma.sql`COALESCE("effectiveAt", "createdAt") < ${dateUpperExclusive}`);

    const whereSql = Prisma.join(conditions, " AND ");
    const idRows = await prisma.$queryRaw`
      SELECT "id"
      FROM "StockTransaction"
      WHERE ${whereSql}
      ORDER BY COALESCE("effectiveAt", "createdAt") DESC, "createdAt" DESC
      LIMIT ${limit}
    `;
    const ids = idRows.map((r) => r.id);
    if (ids.length === 0) return [];
    const rowsById = new Map(
      (
        await prisma.stockTransaction.findMany({
          where: { id: { in: ids } },
        })
      ).map((r) => [r.id, r])
    );
    const rows = ids.map((id) => rowsById.get(id)).filter(Boolean);
    const userIds = [
      ...new Set(rows.map((r) => r.createdByUserId).filter((id) => typeof id === "string" && id)),
    ];
    const users =
      userIds.length === 0
        ? []
        : await prisma.user.findMany({
            where: { id: { in: userIds } },
            select: { id: true, name: true, firstName: true, lastName: true },
          });
    const userById = new Map(users.map((u) => [u.id, u]));
    return rows.map((r) => ({
      ...r,
      quantityDelta: decimalToString(r.quantityDelta),
      unitPrice: r.unitPrice != null ? moneyStr(r.unitPrice) : null,
      effectiveAt: r.effectiveAt ? r.effectiveAt.toISOString() : null,
      createdByUser: r.createdByUserId ? userById.get(r.createdByUserId) || null : null,
    }));
  },
};
