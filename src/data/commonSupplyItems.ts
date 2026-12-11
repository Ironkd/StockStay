/**
 * Starter catalogue offered to new accounts. Deliberately has no packs, SKUs or
 * prices: those are captured when stock is first received.
 * Bottled and bagged goods are counted as individual items (one bottle = 1) so that people
 * never have to think in ml or grams unless they choose "by volume/weight" themselves.
 * Review with David before launch; keep names unique (case-insensitive).
 */
export type CommonSupplyItem = {
  name: string;
  category: string;
  /** Unit code: "ea" (count), "ml" (volume) or "g" (weight). */
  unit: "ea" | "ml" | "g";
};

export const DEFAULT_CATEGORIES = [
  "Cleaning",
  "Kitchen",
  "Bathroom",
  "Laundry & linens",
  "Guest amenities",
  "Maintenance & safety",
] as const;

export const COMMON_SUPPLY_ITEMS: CommonSupplyItem[] = [
  // Cleaning
  { name: "All-purpose cleaner", category: "Cleaning", unit: "ea" },
  { name: "Glass cleaner", category: "Cleaning", unit: "ea" },
  { name: "Bathroom cleaner", category: "Cleaning", unit: "ea" },
  { name: "Toilet bowl cleaner", category: "Cleaning", unit: "ea" },
  { name: "Floor cleaner", category: "Cleaning", unit: "ea" },
  { name: "Bleach", category: "Cleaning", unit: "ea" },
  { name: "Disinfectant wipes", category: "Cleaning", unit: "ea" },
  { name: "Sponges", category: "Cleaning", unit: "ea" },
  { name: "Microfibre cloths", category: "Cleaning", unit: "ea" },
  { name: "Rubber gloves", category: "Cleaning", unit: "ea" },
  { name: "Trash bags", category: "Cleaning", unit: "ea" },

  // Kitchen
  { name: "Coffee pods", category: "Kitchen", unit: "ea" },
  { name: "Ground coffee", category: "Kitchen", unit: "ea" },
  { name: "Tea bags", category: "Kitchen", unit: "ea" },
  { name: "Sugar sachets", category: "Kitchen", unit: "ea" },
  { name: "Dish soap", category: "Kitchen", unit: "ea" },
  { name: "Dishwasher tablets", category: "Kitchen", unit: "ea" },
  { name: "Paper towels", category: "Kitchen", unit: "ea" },
  { name: "Paper napkins", category: "Kitchen", unit: "ea" },
  { name: "Cooking oil", category: "Kitchen", unit: "ea" },
  { name: "Salt", category: "Kitchen", unit: "ea" },
  { name: "Aluminium foil", category: "Kitchen", unit: "ea" },
  { name: "Bottled water", category: "Kitchen", unit: "ea" },

  // Bathroom
  { name: "Toilet paper", category: "Bathroom", unit: "ea" },
  { name: "Tissues", category: "Bathroom", unit: "ea" },
  { name: "Hand soap", category: "Bathroom", unit: "ea" },
  { name: "Shampoo", category: "Bathroom", unit: "ea" },
  { name: "Conditioner", category: "Bathroom", unit: "ea" },
  { name: "Body wash", category: "Bathroom", unit: "ea" },
  { name: "Bar soap", category: "Bathroom", unit: "ea" },

  // Laundry & linens
  { name: "Laundry detergent", category: "Laundry & linens", unit: "ea" },
  { name: "Laundry pods", category: "Laundry & linens", unit: "ea" },
  { name: "Fabric softener", category: "Laundry & linens", unit: "ea" },
  { name: "Stain remover", category: "Laundry & linens", unit: "ea" },
  { name: "Dryer sheets", category: "Laundry & linens", unit: "ea" },
  { name: "Bath towels", category: "Laundry & linens", unit: "ea" },
  { name: "Hand towels", category: "Laundry & linens", unit: "ea" },
  { name: "Washcloths", category: "Laundry & linens", unit: "ea" },
  { name: "Bath mats", category: "Laundry & linens", unit: "ea" },
  { name: "Sheet sets", category: "Laundry & linens", unit: "ea" },
  { name: "Pillowcases", category: "Laundry & linens", unit: "ea" },
  { name: "Duvet covers", category: "Laundry & linens", unit: "ea" },
  { name: "Pillow protectors", category: "Laundry & linens", unit: "ea" },

  // Guest amenities
  { name: "Toothbrushes", category: "Guest amenities", unit: "ea" },
  { name: "Mini toothpaste", category: "Guest amenities", unit: "ea" },
  { name: "Razors", category: "Guest amenities", unit: "ea" },
  { name: "Cotton buds", category: "Guest amenities", unit: "ea" },
  { name: "Shower caps", category: "Guest amenities", unit: "ea" },
  { name: "Air freshener", category: "Guest amenities", unit: "ea" },

  // Maintenance & safety
  { name: "Light bulbs", category: "Maintenance & safety", unit: "ea" },
  { name: "AA batteries", category: "Maintenance & safety", unit: "ea" },
  { name: "AAA batteries", category: "Maintenance & safety", unit: "ea" },
  { name: "Smoke alarm batteries", category: "Maintenance & safety", unit: "ea" },
  { name: "Air filters", category: "Maintenance & safety", unit: "ea" },
  { name: "Plasters", category: "Maintenance & safety", unit: "ea" },
];

/**
 * What the setup wizard ticks for a new account, most essential first. The first ten matter most:
 * the Free plan has room for ten item types, so those are what a Free account gets by default.
 * Every name must be in COMMON_SUPPLY_ITEMS (a test checks).
 */
export const STARTER_DEFAULT_NAMES: string[] = [
  "Toilet paper",
  "Paper towels",
  "Trash bags",
  "Hand soap",
  "Dish soap",
  "Shampoo",
  "Conditioner",
  "Body wash",
  "Laundry detergent",
  "All-purpose cleaner",
  "Dishwasher tablets",
  "Bathroom cleaner",
  "Sponges",
  "Tissues",
  "Coffee pods",
  "Tea bags",
  "Toilet bowl cleaner",
  "Glass cleaner",
];

/** The wizard's starting selection, cut to how many item types the plan has room for. */
export function defaultStarterSelection(room: number): string[] {
  return STARTER_DEFAULT_NAMES.slice(0, Math.max(0, Math.min(room, STARTER_DEFAULT_NAMES.length)));
}
