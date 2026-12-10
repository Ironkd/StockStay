import type { UnitOfMeasure } from "../types";
import type { UnitSystem } from "./regional";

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
  /** Every unit code this mode can use (metric first, then US); the first is the default. */
  codes: string[];
  /** Which of those codes belong to each measurement system. */
  systems: { metric: string[]; us: string[] };
};

export const COUNTING_OPTIONS: CountingOption[] = [
  { mode: "each", label: "Individual items", hint: "Bottles, rolls, pods, bars, bags", codes: ["ea"], systems: { metric: ["ea"], us: ["ea"] } },
  {
    mode: "volume",
    label: "By volume",
    hint: "Liquids you measure out, e.g. from a bulk jug",
    codes: ["ml", "l", "fl_oz", "gal"],
    systems: { metric: ["ml", "l"], us: ["fl_oz", "gal"] },
  },
  {
    mode: "weight",
    label: "By weight",
    hint: "Powders you weigh out",
    codes: ["g", "kg", "oz", "lb"],
    systems: { metric: ["g", "kg"], us: ["oz", "lb"] },
  },
];

const UNIT_NAMES: Record<string, string> = {
  ml: "Millilitres (ml)",
  l: "Litres (l)",
  fl_oz: "Fluid ounces (fl oz)",
  gal: "Gallons (gal)",
  g: "Grams (g)",
  kg: "Kilograms (kg)",
  oz: "Ounces (oz)",
  lb: "Pounds (lb)",
};

/** How a unit reads inside a sentence or label: "fl oz" rather than the stored code "fl_oz". */
export function unitShort(unitCode?: string): string {
  if (unitCode === "fl_oz") return "fl oz";
  return unitCode ?? "";
}

/**
 * Units to offer for a counting mode, for the team's measurement choice.
 * `currentCode` is always included, so an item set up in the other system never loses its unit.
 */
export function unitCodesFor(mode: CountingMode, system: UnitSystem, currentCode?: string): string[] {
  const opt = countingOption(mode);
  const base = system === "metric" ? opt.systems.metric : system === "us" ? opt.systems.us : opt.codes;
  const codes = [...base];
  if (currentCode && opt.codes.includes(currentCode) && !codes.includes(currentCode)) codes.push(currentCode);
  return codes;
}

/** The unit a new item starts with in this mode ("both" starts metric, as before). */
export function defaultUnitCode(mode: CountingMode, system: UnitSystem): string {
  return unitCodesFor(mode, system)[0];
}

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
    case "fl_oz":
      return "Fluid ounces (fl oz) in each pack";
    case "gal":
      return "Gallons in each pack";
    case "oz":
      return "Ounces (oz) in each pack";
    case "lb":
      return "Pounds (lb) in each pack";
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
    case "gal":
      return "Gallons per pack";
    default:
      return `${unitShort(unitCode)} per pack`;
  }
}

/** A believable container size for examples ("3 bottles of 750 ml", "3 bottles of 25 fl oz"). */
export function unitExampleSize(unitCode?: string): number {
  switch (unitCode) {
    case "ml":
      return 750;
    case "fl_oz":
      return 25;
    case "g":
      return 500;
    case "oz":
      return 16;
    default:
      return 1;
  }
}

export function packSizeHelp(unitCode?: string): string {
  return isMeasured(unitCode)
    ? `Describe it like the label on the box. For 3 bottles of ${unitExampleSize(unitCode)} ${unitShort(unitCode)}, enter 3 × ${unitExampleSize(unitCode)} and we work out the total. For a single bottle, leave the first box blank.`
    : "How many items come in one pack you buy? Use 1 if it is sold individually.";
}

/** Short unit word for quantities: "24 items", "500 ml". */
export function unitWord(unitCode: string | undefined, qty: number): string {
  if (!unitCode || unitCode === "ea") return qty === 1 ? "item" : "items";
  if (unitCode === "pack") return qty === 1 ? "pack" : "packs";
  if (unitCode === "l") return qty === 1 ? "litre" : "litres";
  if (unitCode === "gal") return qty === 1 ? "gallon" : "gallons";
  return unitShort(unitCode);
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
    case "fl_oz":
      return "fluid ounces";
    case "gal":
      return "gallons";
    case "oz":
      return "ounces";
    case "lb":
      return "pounds";
    case "pack":
      return "packs";
    default:
      return "items";
  }
}

const MEASURED = new Set(["ml", "l", "g", "kg", "fl_oz", "gal", "oz", "lb"]);

/** True for liquids and weights, where a pack is described as containers × size each. */
export function isMeasured(unitCode?: string): boolean {
  return Boolean(unitCode && MEASURED.has(unitCode));
}

function fmt(n: number): string {
  return n.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

/** "pack of 24" / "single" for counted items; "2,250 ml pack" for liquids and weights. */
export function describePack(packSize: number, unitCode?: string): string {
  if (isMeasured(unitCode)) return `${fmt(packSize)} ${unitShort(unitCode)} pack`;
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
  if (isMeasured(unitCode)) return `${fmt(packSize)} ${unitShort(unitCode)} packs`;
  return packSize === 1 ? "singles" : `packs of ${fmt(packSize)}`;
}
