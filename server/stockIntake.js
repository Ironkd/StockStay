/**
 * Bulk stock intake ("bulk receive").
 *
 * Each row either targets an existing SKU, or names a supply item + pack size.
 * In the second case the item's existing SKU with that pack size is reused,
 * and a SKU is created automatically if there isn't one yet. Everything
 * (validation, SKU creation, receipts) happens in one transaction: either all
 * rows are received or none are.
 */

import crypto from "crypto";
import { prisma } from "./db.js";
import { Decimal } from "./decimalUtil.js";
import {
  LedgerValidationError,
  parsePurchasedAt,
  receiveStockInTx,
} from "./stockLedger.js";

export const MAX_INTAKE_ROWS = 200;

export class IntakeValidationError extends Error {
  /** @param {Array<{ index: number, field: string, message: string }>} rows */
  constructor(rows) {
    super(
      rows.length === 1
        ? rows[0].message
        : `${rows.length} rows need attention before stock can be received.`
    );
    this.name = "IntakeValidationError";
    this.code = "INTAKE_INVALID";
    this.rows = rows;
  }
}

export class IntakePlanLimitError extends Error {
  constructor(check) {
    super("SKU plan limit reached");
    this.name = "IntakePlanLimitError";
    this.check = check;
  }
}

function parseNumber(value) {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function formatPackSize(packSize) {
  // 24 -> "24", 0.5 -> "0.5", trailing zeros trimmed.
  return new Decimal(packSize).toDecimalPlaces(6).toString();
}

function defaultSkuName(itemName, packSize) {
  return packSize.eq(1)
    ? `${itemName} (single)`
    : `${itemName} (pack of ${formatPackSize(packSize)})`;
}

/**
 * @param {object} params
 * @param {string} params.teamId
 * @param {string} params.stockLocationId
 * @param {string} [params.purchasedAt]
 * @param {Array<object>} params.rows
 * @param {string} [params.userId]
 * @param {(newSkuCount: number) => Promise<{ allowed: boolean }>} [params.checkSkuLimit]
 */
export async function receiveStockBatch({
  teamId,
  stockLocationId,
  purchasedAt,
  rows,
  userId,
  checkSkuLimit,
}) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new LedgerValidationError("Add at least one row to receive.");
  }
  if (rows.length > MAX_INTAKE_ROWS) {
    throw new LedgerValidationError(`You can receive at most ${MAX_INTAKE_ROWS} rows at once.`);
  }
  const effectiveAt = parsePurchasedAt(purchasedAt);
  const postingId = crypto.randomUUID();

  return prisma.$transaction(
    async (tx) => {
      const location = await tx.stockLocation.findFirst({
        where: { id: stockLocationId, teamId, archivedAt: null },
      });
      if (!location) {
        throw new LedgerValidationError("Stock location not found for team");
      }

      const errors = [];
      const fail = (index, field, message) => errors.push({ index, field, message });

      // Preload everything the rows reference.
      const skuIds = [...new Set(rows.map((r) => r?.skuId).filter(Boolean))];
      const itemIds = [...new Set(rows.map((r) => r?.supplyItemId).filter(Boolean))];
      const [skus, items, itemSkus, sohs] = await Promise.all([
        tx.sku.findMany({ where: { id: { in: skuIds }, teamId } }),
        tx.supplyItem.findMany({ where: { id: { in: itemIds }, teamId } }),
        tx.sku.findMany({
          where: { supplyItemId: { in: itemIds }, teamId, archivedAt: null },
        }),
        tx.stockOnHand.findMany({
          where: { stockLocationId, skuId: { in: skuIds } },
        }),
      ]);
      const skuById = new Map(skus.map((s) => [s.id, s]));
      const itemById = new Map(items.map((i) => [i.id, i]));
      const sohBySku = new Map(sohs.map((s) => [s.skuId, s]));

      // Pass 1: validate and resolve each row to an existing SKU or a SKU to create.
      const resolved = [];
      /** key -> { supplyItemId, packSize: Decimal, skuName?, supplier? } */
      const toCreate = new Map();

      rows.forEach((raw, index) => {
        const row = raw && typeof raw === "object" ? raw : {};
        const qty = parseNumber(row.quantity);
        if (qty === null || Number.isNaN(qty) || !(qty > 0)) {
          fail(index, "quantity", "Enter how many packs you received.");
        }
        const price = parseNumber(row.purchasePrice);
        if (Number.isNaN(price) || (price !== null && price < 0)) {
          fail(index, "purchasePrice", "Price must be zero or more.");
        }

        let sku = null;
        let createKey = null;
        if (row.skuId) {
          sku = skuById.get(row.skuId);
          if (!sku || sku.archivedAt) {
            fail(index, "skuId", "This pack no longer exists.");
          }
        } else if (row.supplyItemId) {
          const item = itemById.get(row.supplyItemId);
          if (!item || item.archivedAt) {
            fail(index, "supplyItemId", "This item no longer exists.");
          } else {
            const pack = parseNumber(row.packSize);
            if (pack === null || Number.isNaN(pack) || !(pack > 0)) {
              fail(index, "packSize", "Enter how many items are in each pack.");
            } else {
              const packSize = new Decimal(pack);
              sku = itemSkus.find((s) => new Decimal(s.packSize).eq(packSize)) || null;
              if (!sku) {
                createKey = `${item.id}|${packSize.toString()}`;
                if (!toCreate.has(createKey)) {
                  toCreate.set(createKey, {
                    supplyItemId: item.id,
                    itemName: item.name,
                    packSize,
                    skuName:
                      typeof row.skuName === "string" && row.skuName.trim()
                        ? row.skuName.trim()
                        : null,
                    supplier:
                      typeof row.supplier === "string" && row.supplier.trim()
                        ? row.supplier.trim()
                        : null,
                  });
                }
              }
            }
          }
        } else {
          fail(index, "supplyItemId", "Choose an item.");
        }

        // A price is needed unless this pack has been bought/priced before.
        if (price === null) {
          const known = sku
            ? sohBySku.get(sku.id)?.lastPurchasePrice ?? sku.purchasePrice
            : null;
          if (known == null && (sku || createKey)) {
            fail(index, "purchasePrice", "Enter the price you paid per pack.");
          }
        }

        resolved.push({ index, sku, createKey, qty, price });
      });

      if (errors.length > 0) throw new IntakeValidationError(errors);

      // Plan limit: every new SKU counts.
      if (toCreate.size > 0 && checkSkuLimit) {
        const check = await checkSkuLimit(toCreate.size);
        if (!check.allowed) throw new IntakePlanLimitError(check);
      }

      // Pass 2: create the missing SKUs (unique, readable names).
      const created = new Map();
      if (toCreate.size > 0) {
        const existingNames = new Set(
          (await tx.sku.findMany({ where: { teamId }, select: { name: true } })).map(
            (s) => s.name
          )
        );
        for (const [key, spec] of toCreate) {
          const base = spec.skuName || defaultSkuName(spec.itemName, spec.packSize);
          let name = base;
          for (let n = 2; existingNames.has(name); n += 1) name = `${base} (${n})`;
          existingNames.add(name);
          const sku = await tx.sku.create({
            data: {
              teamId,
              supplyItemId: spec.supplyItemId,
              name,
              supplier: spec.supplier,
              packSize: spec.packSize,
              purchasePrice: null,
              unitRate: null,
            },
          });
          created.set(key, sku);
        }
      }

      // Pass 3: receive.
      const transactions = [];
      for (const r of resolved) {
        const sku = r.sku || created.get(r.createKey);
        const result = await receiveStockInTx(tx, {
          teamId,
          skuId: sku.id,
          stockLocationId,
          packQty: r.qty,
          purchasePrice: r.price ?? undefined,
          effectiveAt,
          postingId,
          userId,
          referenceType: "stock_intake",
        });
        transactions.push(...result.transactions);
      }

      return {
        postingId,
        received: resolved.length,
        createdSkus: created.size,
        transactions,
      };
    },
    { timeout: 30000, maxWait: 10000 }
  );
}
