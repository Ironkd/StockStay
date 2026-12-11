/**
 * Adding many item types at once, shared by "Add common items" (POST /api/supply-items/bulk)
 * and the first-property setup wizard (POST /api/onboarding/setup).
 *
 * Names that already exist (any case, archived included) are skipped, never duplicated, so
 * running the same list twice is safe. The plan's room for item types is checked for the whole
 * batch first: either the batch fits or nothing is created.
 */

import { unitOfMeasureOps, supplyItemOps } from "./db.js";
import { canCreateResource, toPlanLimitResponse } from "./trialManager.js";

export const MAX_BULK_SUPPLY_ITEMS = 200;

/** A request problem the route turns into an HTTP answer. */
export class SupplyItemBulkError extends Error {
  /** @param {number} status @param {Record<string, unknown>} body */
  constructor(status, body) {
    super(typeof body.message === "string" ? body.message : "Couldn't add the items.");
    this.name = "SupplyItemBulkError";
    this.status = status;
    this.body = body;
  }
}

/**
 * @param {object} params
 * @param {string} params.teamId
 * @param {object} params.organization the team's organization (for the plan)
 * @param {Array<{ name?: string, category?: string, baseUnitId?: string }>} params.items
 * @returns {Promise<{ created: object[], skipped: Array<{ name: string, reason: string }>, existing: object[] }>}
 *   `existing` are the already-there items that matched a requested name (so callers can still use them).
 */
export async function createSupplyItemsBatch({ teamId, organization, items }) {
  if (!Array.isArray(items) || items.length === 0) {
    throw new SupplyItemBulkError(400, { message: "Choose at least one item to add." });
  }
  if (items.length > MAX_BULK_SUPPLY_ITEMS) {
    throw new SupplyItemBulkError(400, {
      message: `You can add at most ${MAX_BULK_SUPPLY_ITEMS} items at once.`,
    });
  }
  const units = await unitOfMeasureOps.findAll();
  const unitIds = new Set(units.map((u) => u.id));
  const taken = new Set((await supplyItemOps.findNamesByTeam(teamId)).map((n) => n.toLowerCase()));
  const toCreate = [];
  const skipped = [];
  const existingNames = [];
  for (const raw of items) {
    const name = typeof raw?.name === "string" ? raw.name.trim().replace(/\s+/g, " ") : "";
    if (!name) {
      throw new SupplyItemBulkError(400, { message: "Every item needs a name." });
    }
    if (typeof raw?.baseUnitId !== "string" || !unitIds.has(raw.baseUnitId)) {
      throw new SupplyItemBulkError(400, { message: `Choose how ${name} is counted.` });
    }
    if (taken.has(name.toLowerCase())) {
      skipped.push({ name, reason: "exists" });
      existingNames.push(name.toLowerCase());
      continue;
    }
    taken.add(name.toLowerCase());
    toCreate.push({ name, category: raw.category, baseUnitId: raw.baseUnitId });
  }
  if (toCreate.length > 0) {
    if (!organization) {
      throw new SupplyItemBulkError(404, { message: "We couldn't find your account." });
    }
    const currentCount = await supplyItemOps.countActiveByTeam(teamId);
    // canCreateResource(count) allows one more; N more fit iff count + N - 1 is allowed.
    const check = canCreateResource(organization, "supplyItems", currentCount + toCreate.length - 1);
    if (!check.allowed) {
      const remaining = Math.max(0, check.max - currentCount);
      throw new SupplyItemBulkError(403, {
        ...toPlanLimitResponse(
          { ...check, used: currentCount },
          remaining === 0
            ? `You've reached your plan's limit of ${check.max} item types. Upgrade to add more.`
            : `Your plan has room for ${remaining} more item type${remaining === 1 ? "" : "s"}, but you selected ${toCreate.length}. Deselect some or upgrade your plan.`
        ),
        remaining,
      });
    }
    // Reuse existing category spellings (case-insensitive), including within this batch.
    const spelled = new Map();
    for (const item of await supplyItemOps.findAllByTeam(teamId, { includeArchived: true })) {
      if (item.category) spelled.set(item.category.toLowerCase(), item.category);
    }
    for (const item of toCreate) {
      const cat = typeof item.category === "string" ? item.category.trim().replace(/\s+/g, " ") : "";
      const key = cat.toLowerCase();
      if (cat && !spelled.has(key)) spelled.set(key, cat);
      item.category = cat ? spelled.get(key) : "";
    }
  }
  const created = toCreate.length > 0 ? await supplyItemOps.createMany(teamId, toCreate) : [];
  let existing = [];
  if (existingNames.length > 0) {
    const wanted = new Set(existingNames);
    existing = (await supplyItemOps.findAllByTeam(teamId)).filter((i) => wanted.has(i.name.toLowerCase()));
  }
  return { created, skipped, existing };
}
