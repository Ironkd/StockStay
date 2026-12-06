/**
 * Bulk property creation ("Add several at once").
 * Every row is validated first and the whole batch is created in one transaction:
 * either every property is created (and linked to stock locations) or none are.
 */

import { prisma, ensureDefaultStockLocation } from "./db.js";

export const MAX_BULK_PROPERTIES = 200;
const MAX_NAME_LENGTH = 200;

export class PropertyBulkValidationError extends Error {
  /** @param {Array<{ index: number, field: string, message: string }>} rows */
  constructor(rows) {
    super(
      rows.length === 1
        ? rows[0].message
        : `${rows.length} rows need attention before the properties can be added.`
    );
    this.name = "PropertyBulkValidationError";
    this.code = "BULK_INVALID";
    this.rows = rows;
  }
}

export class PropertyBulkLimitError extends Error {
  constructor(check, remaining) {
    super("Property plan limit reached");
    this.name = "PropertyBulkLimitError";
    this.check = check;
    this.remaining = remaining;
  }
}

export class PropertyBulkRequestError extends Error {
  constructor(message) {
    super(message);
    this.name = "PropertyBulkRequestError";
    this.code = "BULK_REQUEST";
  }
}

const normName = (s) => s.trim().replace(/\s+/g, " ");

/**
 * @param {object} params
 * @param {string} params.teamId
 * @param {Array<{ name?: string, location?: string, clientId?: string, markupPercentage?: number|string }>} params.rows
 * @param {string[]} [params.stockLocationIds] locations to link every new property to (default: the team's default)
 * @param {(count: number) => Promise<{ allowed: boolean, remaining?: number } & Record<string, unknown>>} [params.checkLimit]
 */
export async function createPropertiesBatch({ teamId, rows, stockLocationIds, checkLimit }) {
  if (!Array.isArray(rows) || rows.length === 0) {
    throw new PropertyBulkRequestError("Add at least one property.");
  }
  if (rows.length > MAX_BULK_PROPERTIES) {
    throw new PropertyBulkRequestError(`You can add at most ${MAX_BULK_PROPERTIES} properties at once.`);
  }

  // Preload what the rows can reference.
  const clientIds = [...new Set(rows.map((r) => r?.clientId).filter((id) => typeof id === "string" && id))];
  const [clients, existing] = await Promise.all([
    clientIds.length ? prisma.client.findMany({ where: { id: { in: clientIds }, teamId }, select: { id: true } }) : [],
    prisma.property.findMany({ where: { teamId }, select: { name: true } }),
  ]);
  const clientOk = new Set(clients.map((c) => c.id));
  const taken = new Set(existing.map((p) => normName(p.name).toLowerCase()));

  const errors = [];
  const fail = (index, field, message) => errors.push({ index, field, message });
  const seen = new Map();
  const clean = rows.map((raw, index) => {
    const row = raw && typeof raw === "object" ? raw : {};
    const name = typeof row.name === "string" ? normName(row.name) : "";
    if (!name) {
      fail(index, "name", "Give this property a name.");
    } else if (name.length > MAX_NAME_LENGTH) {
      fail(index, "name", `Names can be at most ${MAX_NAME_LENGTH} characters.`);
    } else {
      const key = name.toLowerCase();
      if (taken.has(key)) {
        fail(index, "name", `You already have a property called “${name}”.`);
      } else if (seen.has(key)) {
        fail(index, "name", `“${name}” appears more than once in this list (row ${seen.get(key) + 1}).`);
      } else {
        seen.set(key, index);
      }
    }

    const location = typeof row.location === "string" ? row.location.trim() : "";

    let clientId = null;
    if (typeof row.clientId === "string" && row.clientId) {
      if (clientOk.has(row.clientId)) clientId = row.clientId;
      else fail(index, "clientId", "That billing client no longer exists.");
    }

    let markupPercentage = null;
    if (row.markupPercentage !== undefined && row.markupPercentage !== null && row.markupPercentage !== "") {
      const m = Number(row.markupPercentage);
      if (!Number.isFinite(m) || m < 0 || m > 1000) {
        fail(index, "markupPercentage", "Markup must be a number between 0 and 1000.");
      } else {
        markupPercentage = m;
      }
    }

    return { name, location: location || null, clientId, markupPercentage };
  });

  if (errors.length > 0) throw new PropertyBulkValidationError(errors);

  if (checkLimit) {
    const check = await checkLimit(clean.length);
    if (!check.allowed) throw new PropertyBulkLimitError(check, check.remaining ?? 0);
  }

  // Locations to link: the ones asked for (valid, active, this team), else the default.
  let locationIds = [];
  if (Array.isArray(stockLocationIds)) {
    const wanted = [...new Set(stockLocationIds.filter((id) => typeof id === "string" && id))];
    if (wanted.length) {
      const found = await prisma.stockLocation.findMany({
        where: { id: { in: wanted }, teamId, archivedAt: null },
        select: { id: true },
      });
      locationIds = found.map((l) => l.id);
    }
  }
  if (locationIds.length === 0) {
    const fallback = await ensureDefaultStockLocation(teamId);
    if (fallback?.id) locationIds = [fallback.id];
  }

  const created = await prisma.$transaction(
    async (tx) => {
      const out = [];
      for (const row of clean) {
        const property = await tx.property.create({
          data: {
            teamId,
            name: row.name,
            location: row.location,
            clientId: row.clientId,
            markupPercentage: row.markupPercentage,
          },
        });
        out.push(property);
      }
      if (locationIds.length) {
        await tx.stockLocationProperty.createMany({
          data: out.flatMap((p) => locationIds.map((stockLocationId) => ({ stockLocationId, propertyId: p.id }))),
          skipDuplicates: true,
        });
      }
      return out;
    },
    { timeout: 30000, maxWait: 10000 }
  );

  return { created, linkedLocationIds: locationIds };
}
