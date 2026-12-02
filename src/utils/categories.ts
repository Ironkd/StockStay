import { DEFAULT_CATEGORIES } from "../data/commonSupplyItems";

/**
 * Category choices: the team's existing categories plus the built-in defaults,
 * de-duplicated case-insensitively (the team's own spelling wins).
 */
export function buildCategoryOptions(existing: string[]): string[] {
  const seen = new Map<string, string>();
  for (const raw of [...existing, ...DEFAULT_CATEGORIES]) {
    const c = raw.trim().replace(/\s+/g, " ");
    if (c && !seen.has(c.toLowerCase())) seen.set(c.toLowerCase(), c);
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
}
