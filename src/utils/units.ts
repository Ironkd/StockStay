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
  { mode: "each", label: "Individual items", hint: "Pods, rolls, bottles, bars", codes: ["ea"] },
  { mode: "volume", label: "By volume", hint: "Liquids", codes: ["ml", "l"] },
  { mode: "weight", label: "By weight", hint: "Powders and bulk goods", codes: ["g", "kg"] },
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
  return unitCode === "ea" || !unitCode
    ? "How many items come in one pack you buy? Use 1 if it is sold individually."
    : "How much is in one pack you buy? Use the same unit you count this item in.";
}

/** Short unit word for quantities: "24 items", "500 ml". */
export function unitWord(unitCode: string | undefined, qty: number): string {
  if (!unitCode || unitCode === "ea") return qty === 1 ? "item" : "items";
  if (unitCode === "pack") return qty === 1 ? "pack" : "packs";
  return unitCode;
}

/** "pack of 24" / "single" description of a SKU's size. */
export function describePack(packSize: number): string {
  return packSize === 1 ? "single" : `pack of ${packSize.toLocaleString(undefined, { maximumFractionDigits: 4 })}`;
}

/** "Kirkland · pack of 40" (brand first so same-sized packs are distinguishable), or just "pack of 40". */
export function packLabel(sku: { brand?: string | null; packSize: string | number }): string {
  const size = describePack(Number(sku.packSize));
  const brand = sku.brand?.trim();
  return brand ? `${brand} · ${size}` : size;
}

/** Same brand, ignoring case and extra spaces (an empty brand equals no brand). */
export function sameBrand(a?: string | null, b?: string | null): boolean {
  const norm = (x?: string | null) => (x ?? "").trim().replace(/\s+/g, " ").toLowerCase();
  return norm(a) === norm(b);
}
