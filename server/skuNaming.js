/**
 * SKU identity and naming.
 * A pack is identified by supply item + brand + pack size, so two brands (or two sizes)
 * of the same item are always separate SKUs with separate stock.
 */

import { Decimal } from "./decimalUtil.js";

/** Trim, collapse whitespace; empty becomes null. */
export function normalizeBrand(raw) {
  if (typeof raw !== "string") return null;
  const b = raw.trim().replace(/\s+/g, " ");
  return b || null;
}

export function sameBrand(a, b) {
  return (normalizeBrand(a) ?? "").toLowerCase() === (normalizeBrand(b) ?? "").toLowerCase();
}

export function sameIdentity(sku, { brand, packSize }) {
  return new Decimal(sku.packSize).eq(new Decimal(packSize)) && sameBrand(sku.brand, brand);
}

function formatPackSize(packSize) {
  return new Decimal(packSize).toDecimalPlaces(6).toString();
}

const MEASURED_UNITS = new Set(["ml", "l", "g", "kg", "fl_oz", "gal", "oz", "lb"]);

/** How a unit reads inside a name: "fl oz" rather than the stored code "fl_oz". */
const UNIT_SHORT = { fl_oz: "fl oz" };
export function unitShort(unitCode) {
  return UNIT_SHORT[unitCode] ?? unitCode;
}

/**
 * e.g. "Toilet paper (Kirkland, pack of 40)", "Sponge (single)", "Bleach (Kirkland, 2250 ml pack)".
 * Items counted by volume/weight read "<total> <unit> pack"; counted items read "pack of N".
 */
export function autoSkuName(itemName, brand, packSize, unitCode) {
  const size = new Decimal(packSize);
  let label;
  if (unitCode && MEASURED_UNITS.has(unitCode)) {
    label = `${formatPackSize(size)} ${unitShort(unitCode)} pack`;
  } else {
    label = size.eq(1) ? "single" : `pack of ${formatPackSize(size)}`;
  }
  const b = normalizeBrand(brand);
  return `${itemName} (${b ? `${b}, ` : ""}${label})`;
}

/** Make `base` unique among the team's SKU names (archived included, as the DB constraint is). */
export async function uniqueSkuName(db, teamId, base, { excludeId } = {}) {
  const rows = await db.sku.findMany({
    where: { teamId, name: { startsWith: base }, ...(excludeId ? { NOT: { id: excludeId } } : {}) },
    select: { name: true },
  });
  const taken = new Set(rows.map((r) => r.name));
  let name = base;
  for (let n = 2; taken.has(name); n += 1) name = `${base} (${n})`;
  return name;
}
