import type { UnitOfMeasure } from "../types";

/**
 * Plain-language way to choose how a supply item is counted.
 * "pack" is deliberately not offered: a pack is how an item is *bought* (a SKU),
 * not how it is counted, and "packs of packs" made the pack-size field confusing.
 */
export type CountingMode = "each" | "volume" | "weight";

export type CountingOption = {
  mode: CountingMode;
  label: string;
  hint: string;
  /** Unit codes available in this mode; the first is the default. */
  codes: string[];
};

export const COUNTING_OPTIONS: CountingOption[] = [
  { mode: "each", label: "Individual items", hint: "Bottles, rolls, pods, bars, bags", codes: ["ea"] },
  { mode: "volume", label: "By volume", hint: "Liquids you measure out, e.g. from a bulk jug", codes: ["ml", "l"] },
  { mode: "weight", label: "By weight", hint: "Powders you weigh out", codes: ["g", "kg"] },
];

const UNIT_NAMES: Record<string, string> = {
  ml: "Millilitres (ml)",
  l: "Litres (l)",
  g: "Grams (g)",
  kg: "Kilograms (kg)",
};

export function unitChoiceLabel(code: string): string {
  return UNIT_NAMES[code] ?? code;
}

export function countingModeForCode(code: string | undefined): CountingMode | null {
  if (!code) return null;
  return COUNTING_OPTIONS.find((o) => o.codes.includes(code))?.mode ?? null;
}

export function countingOption(mode: CountingMode): CountingOption {
  return COUNTING_OPTIONS.find((o) => o.mode === mode) ?? COUNTING_OPTIONS[0];
}

export function unitByCode(units: UnitOfMeasure[], code: string): UnitOfMeasure | undefined {
  return units.find((u) => u.code === code);
}

/** Label for the "how many are in a pack?" field. */
export function packSizeLabel(unitCode?: string): string {
  switch (unitCode) {
    case "ml":
      return "Millilitres (ml) in each pack";
    case "l":
      return "Litres in each pack";
    case "g":
      return "Grams (g) in each pack";
    case "kg":
      return "Kilograms in each pack";
    case "ea":
    case undefined:
    case "":
      return "Items in each pack";
    default:
      return "Units in each pack";
  }
}

/** Short version of {@link packSizeLabel} for narrow table cells and placeholders. */
export function packSizeShort(unitCode?: string): string {
  switch (unitCode) {
    case "ea":
    case undefined:
    case "":
      return "Items per pack";
    case "l":
      return "Litres per pack";
    case "kg":
      return "kg per pack";
    default:
      return `${unitCode} per pack`;
  }
}

export function packSizeHelp(unitCode?: string): string {
  return isMeasured(unitCode)
    ? `Describe it like the label on the box. For 3 bottles of 750 ${unitCode}, enter 3 × 750 and we work out the total. For a single bottle, leave the first box blank.`
    : "How many items come in one pack you buy? Use 1 if it is sold individually.";
}

/** Short unit word for quantities: "24 items", "500 ml". */
export function unitWord(unitCode: string | undefined, qty: number): string {
  if (!unitCode || unitCode === "ea") return qty === 1 ? "item" : "items";
  if (unitCode === "pack") return qty === 1 ? "pack" : "packs";
  if (unitCode === "l") return qty === 1 ? "litre" : "litres";
  return unitCode;
}

/** Full unit name for sentences: "millilitres", "litres", "grams", "kilograms", "items". */
export function unitNameLong(unitCode?: string): string {
  switch (unitCode) {
    case "ml":
      return "millilitres";
    case "l":
      return "litres";
    case "g":
      return "grams";
    case "kg":
      return "kilograms";
    case "pack":
      return "packs";
    default:
      return "items";
  }
}

const MEASURED = new Set(["ml", "l", "g", "kg"]);

/** True for liquids and weights, where a pack is described as containers × size each. */
export function isMeasured(unitCode?: string): boolean {
  return Boolean(unitCode && MEASURED.has(unitCode));
}

function fmt(n: number): string {
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

/** "pack of 24" / "single" for counted items; "2,250 ml pack" for liquids and weights. */
export function describePack(packSize: number, unitCode?: string): string {
  if (isMeasured(unitCode)) return `${fmt(packSize)} ${unitCode} pack`;
  return packSize === 1 ? "single" : `pack of ${fmt(packSize)}`;
}

/**
 * Total contents of a pack from how the user describes it.
 * Counted items: just the number in the pack. Measured: containers (blank = 1) × size of each.
 */
export function packTotal(unitCode: string | undefined, count: string, each: string): number | null {
  if (isMeasured(unitCode)) {
    const size = Number(each);
    const n = count.trim() === "" ? 1 : Number(count);
    if (!(size > 0) || !(n > 0) || !Number.isFinite(size) || !Number.isFinite(n)) return null;
    return n * size;
  }
  const n = Number(count);
  return n > 0 && Number.isFinite(n) ? n : null;
}

/** "Kirkland · pack of 40" (brand first so same-sized packs are distinguishable), or just "pack of 40". */
export function packLabel(
  sku: { brand?: string | null; packSize: string | number },
  unitCode?: string
): string {
  const size = describePack(Number(sku.packSize), unitCode);
  const brand = sku.brand?.trim();
  return brand ? `${brand} · ${size}` : size;
}

/** Same brand, ignoring case and extra spaces (an empty brand equals no brand). */
export function sameBrand(a?: string | null, b?: string | null): boolean {
  const norm = (x?: string | null) => (x ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return norm(a) === norm(b);
}

/**
 * What the quantity in a receive row counts, in words: "packs of 24", "2,250 ml packs", or "singles".
 * Tells people whether "12" means twelve single bottles or twelve cases.
 */
export function packNoun(packSize: number | null, unitCode?: string): string {
  if (packSize == null || !(packSize > 0)) return "packs";
  if (isMeasured(unitCode)) return `${fmt(packSize)} ${unitCode} packs`;
  return packSize === 1 ? "singles" : `packs of ${fmt(packSize)}`;
}
