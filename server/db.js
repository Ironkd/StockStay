/**
 * Database helper module using Prisma
 * Uses PostgreSQL (Supabase) via pg adapter when DATABASE_URL is a postgres URL.
 */

import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';
import pg from 'pg';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { readFileSync, existsSync } from 'fs';
import { qtyStr, moneyStr } from './decimalUtil.js';
import { normalizeRole, effectivePages, permissionsFor, normalizePropertyLimit } from './roles.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

// Load .env file manually (for local development)
const envFile = join(__dirname, '.env');
let databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl && existsSync(envFile)) {
  const envContent = readFileSync(envFile, 'utf8');
  const match = envContent.match(/DATABASE_URL=["']?([^"'\n]+)["']?/);
  if (match) {
    databaseUrl = match[1];
    process.env.DATABASE_URL = databaseUrl;
  }
}

const isPostgres = databaseUrl && (
  databaseUrl.startsWith('postgresql://') ||
  databaseUrl.startsWith('postgres://') ||
  databaseUrl.includes('supabase')
);

let prisma;
if (isPostgres) {
  const url = new URL(databaseUrl.replace(/^postgres(ql)?:\/\//, 'http://'));
  const poolConfig = {
    host: url.hostname,
    port: parseInt(url.port, 10) || 5432,
    database: url.pathname.slice(1) || 'postgres',
    user: url.username || 'postgres',
    password: url.password,
    ssl: url.hostname.includes('supabase') ? { rejectUnauthorized: false } : undefined,
  };
  const pool = new pg.Pool(poolConfig);
  const adapter = new PrismaPg(pool);
  prisma = new PrismaClient({ adapter });
  console.log('🔌 Using PostgreSQL');
} else {
  throw new Error(
    'DATABASE_URL must be a PostgreSQL URL (Docker local or Supabase). ' +
    'Example: postgresql://stockstay:stockstay@localhost:5432/stockstay'
  );
}

// Helper to parse JSON fields
const parseJson = (str, defaultValue = null) => {
  if (!str) return defaultValue;
  try {
    return JSON.parse(str);
  } catch {
    return defaultValue;
  }
};

// Helper to stringify JSON fields
const stringifyJson = (value) => {
  if (value === null || value === undefined) return null;
  return JSON.stringify(value);
};

function mapUser(user) {
  if (!user) return null;
  return { ...user };
}

function mapMembership(m) {
  if (!m) return null;
  return {
    ...m,
    allowedPages: parseJson(m.allowedPages),
    allowedPropertyIds: parseJson(m.allowedPropertyIds),
  };
}

// User operations
export const userOps = {
  async findById(id) {
    const user = await prisma.user.findUnique({ where: { id } });
    return mapUser(user);
  },

  async findByEmail(email) {
    if (!email || typeof email !== "string") return null;
    const normalized = email.trim().toLowerCase();
    let user = null;
    try {
      user = await prisma.user.findFirst({
        where: { email: { equals: normalized, mode: "insensitive" } },
        orderBy: { updatedAt: "desc" },
      });
    } catch (err) {
      console.warn("findByEmail: case-insensitive lookup failed, trying exact match:", err.message);
      user = await prisma.user.findUnique({ where: { email: normalized } });
      if (!user) user = await prisma.user.findUnique({ where: { email: email.trim() } });
    }
    return mapUser(user);
  },

  async findByEmailVerificationToken(token) {
    if (!token) return null;
    const user = await prisma.user.findFirst({
      where: {
        emailVerificationToken: token,
        emailVerificationExpiresAt: { gt: new Date() },
      },
    });
    return mapUser(user);
  },

  async create(data) {
    const user = await prisma.user.create({ data });
    return mapUser(user);
  },

  async update(id, data) {
    const user = await prisma.user.update({ where: { id }, data });
    return mapUser(user);
  },
};

export const organizationOps = {
  async findById(id) {
    if (!id) return null;
    return prisma.organization.findUnique({ where: { id } });
  },

  async create(data) {
    return prisma.organization.create({ data });
  },

  async update(id, data) {
    return prisma.organization.update({ where: { id }, data });
  },
};

export const membershipOps = {
  async findByUserAndTeam(userId, teamId) {
    if (!userId || !teamId) return null;
    const m = await prisma.userMembership.findUnique({
      where: { userId_teamId: { userId, teamId } },
    });
    return mapMembership(m);
  },

  async findAllByUser(userId) {
    const rows = await prisma.userMembership.findMany({
      where: { userId },
      include: { team: { include: { organization: true } } },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((m) => ({
      ...mapMembership(m),
      team: m.team,
    }));
  },

  async findAllByTeam(teamId) {
    const rows = await prisma.userMembership.findMany({
      where: { teamId },
      include: { user: true },
      orderBy: { createdAt: "asc" },
    });
    return rows.map((m) => ({
      ...mapMembership(m),
      user: m.user,
    }));
  },

  async countByTeam(teamId) {
    return prisma.userMembership.count({ where: { teamId } });
  },

  async create(data) {
    const m = await prisma.userMembership.create({
      data: {
        ...data,
        allowedPages: stringifyJson(data.allowedPages),
        allowedPropertyIds: stringifyJson(data.allowedPropertyIds),
      },
    });
    return mapMembership(m);
  },

  async update(id, data) {
    const m = await prisma.userMembership.update({
      where: { id },
      data: {
        ...data,
        allowedPages: data.allowedPages !== undefined ? stringifyJson(data.allowedPages) : undefined,
        allowedPropertyIds:
          data.allowedPropertyIds !== undefined
            ? stringifyJson(data.allowedPropertyIds)
            : undefined,
      },
    });
    return mapMembership(m);
  },

  async upsertForUserTeam(userId, teamId, data) {
    const m = await prisma.userMembership.upsert({
      where: { userId_teamId: { userId, teamId } },
      create: {
        userId,
        teamId,
        teamRole: data.teamRole || "viewer",
        maxInventoryItems: data.maxInventoryItems ?? null,
        allowedPages: stringifyJson(data.allowedPages),
        allowedPropertyIds: stringifyJson(data.allowedPropertyIds),
      },
      update: {
        teamRole: data.teamRole !== undefined ? data.teamRole : undefined,
        maxInventoryItems: data.maxInventoryItems !== undefined ? data.maxInventoryItems : undefined,
        allowedPages: data.allowedPages !== undefined ? stringifyJson(data.allowedPages) : undefined,
        allowedPropertyIds:
          data.allowedPropertyIds !== undefined
            ? stringifyJson(data.allowedPropertyIds)
            : undefined,
      },
    });
    return mapMembership(m);
  },

  async deleteByUserAndTeam(userId, teamId) {
    await prisma.userMembership.deleteMany({ where: { userId, teamId } });
  },
};

export const DEFAULT_STOCK_LOCATION_NAME = "Central supply";

/**
 * Ensure the team has at least one stock location (default: "Central supply").
 * Idempotent for empty teams; does not create a second default if any location exists.
 */
export async function ensureDefaultStockLocation(teamId) {
  if (!teamId) return null;
  const existing = await prisma.stockLocation.findFirst({
    where: { teamId, archivedAt: null },
    orderBy: { createdAt: "asc" },
  });
  if (existing) return mapStockLocation(existing);
  const row = await prisma.stockLocation.create({
    data: {
      teamId,
      name: DEFAULT_STOCK_LOCATION_NAME,
      address: null,
      tags: [],
    },
    include: {
      properties: { include: { property: true } },
    },
  });
  return mapStockLocation(row);
}

/**
 * Create Organization + Team + owner membership and set activeTeamId.
 * Also creates the default "Central supply" stock location.
 * @returns {{ organization, team, membership, stockLocation }}
 */
export async function provisionOrganizationWithTeam({
  ownerUserId,
  organizationName,
  teamName,
}) {
  const organization = await organizationOps.create({
    name: organizationName,
    ownerId: ownerUserId,
    plan: "free",
  });
  const team = await teamOps.create({
    name: teamName || organizationName,
    ownerId: ownerUserId,
    organizationId: organization.id,
  });
  const membership = await membershipOps.create({
    userId: ownerUserId,
    teamId: team.id,
    teamRole: "owner",
  });
  await userOps.update(ownerUserId, { activeTeamId: team.id });
  const stockLocation = await ensureDefaultStockLocation(team.id);
  return { organization, team, membership, stockLocation };
}

/**
 * Full membership context for the user's active team.
 * Enriched user includes teamId alias (= activeTeamId) and role/scopes from membership
 * so existing API handlers can keep using currentUser.teamId / teamRole / allowedPages.
 */
export async function getMembershipContext(userId) {
  const user = await userOps.findById(userId);
  if (!user) return null;

  let activeTeamId = user.activeTeamId;
  let membership = activeTeamId
    ? await membershipOps.findByUserAndTeam(userId, activeTeamId)
    : null;

  if (activeTeamId && !membership) {
    activeTeamId = null;
  }

  if (!activeTeamId) {
    const memberships = await membershipOps.findAllByUser(userId);
    if (memberships.length > 0) {
      activeTeamId = memberships[0].teamId;
      membership = memberships[0];
      await userOps.update(userId, { activeTeamId });
      user.activeTeamId = activeTeamId;
    }
  }

  const team = activeTeamId ? await teamOps.findById(activeTeamId) : null;
  const organization = team?.organizationId
    ? await organizationOps.findById(team.organizationId)
    : null;

  const allMemberships = await membershipOps.findAllByUser(userId);
  const membershipSummaries = allMemberships.map((m) => ({
    teamId: m.teamId,
    teamName: m.team?.name ?? null,
    teamRole: normalizeRole(m.teamRole),
    organizationId: m.team?.organizationId ?? null,
    organizationName: m.team?.organization?.name ?? null,
  }));

  // What a person can do follows from their role (see roles.js). The stored allowedPages column
  // is no longer read; only the optional property limit is kept, and only for roles that use it.
  const role = membership ? normalizeRole(membership.teamRole) : null;
  const enrichedUser = {
    ...user,
    teamId: activeTeamId,
    teamRole: role,
    permissions: permissionsFor(role),
    maxInventoryItems: membership?.maxInventoryItems ?? null,
    allowedPages: effectivePages(role),
    allowedPropertyIds: normalizePropertyLimit(role, membership?.allowedPropertyIds),
    organizationId: organization?.id ?? null,
    isOrgOwner: organization ? organization.ownerId === userId : false,
  };

  return {
    user: enrichedUser,
    membership,
    team,
    organization,
    memberships: membershipSummaries,
  };
}

// Password reset token operations
export const passwordResetTokenOps = {
  async create(data) {
    return prisma.passwordResetToken.create({ data });
  },

  async findByToken(token) {
    if (!token) return null;
    const record = await prisma.passwordResetToken.findUnique({
      where: { token },
      include: { user: true },
    });
    if (!record || record.expiresAt < new Date()) return null;
    return record;
  },

  async deleteByToken(token) {
    await prisma.passwordResetToken.deleteMany({ where: { token } });
  },

  async deleteByUserId(userId) {
    await prisma.passwordResetToken.deleteMany({ where: { userId } });
  },
};

// Team operations
export const teamOps = {
  async findById(id) {
    if (!id) return null;
    try {
      return await prisma.team.findUnique({
        where: { id },
        include: { organization: true },
      });
    } catch (err) {
      console.warn("teamOps.findById failed:", err.message);
      return null;
    }
  },

  async create(data) {
    return await prisma.team.create({ data });
  },

  async update(id, data) {
    return await prisma.team.update({ where: { id }, data });
  },

  async findAllByOrganization(organizationId) {
    return prisma.team.findMany({
      where: { organizationId },
      orderBy: { createdAt: "asc" },
    });
  },
};

// Property operations
export const propertyOps = {
  async findAllByTeam(teamId) {
    return await prisma.property.findMany({
      where: { teamId },
      orderBy: { createdAt: 'asc' },
    });
  },

  async countByTeam(teamId) {
    return await prisma.property.count({ where: { teamId, archivedAt: null } });
  },

  async createForTeam(teamId, data) {
    const payload = {
      teamId,
      name: data.name,
      location: data.location || null,
    };
    if (data.clientId !== undefined) {
      payload.clientId = data.clientId || null;
    }
    if (data.markupPercentage !== undefined) {
      payload.markupPercentage =
        data.markupPercentage === null || data.markupPercentage === ""
          ? null
          : data.markupPercentage;
    }
    return await prisma.property.create({ data: payload });
  },

  async update(id, data) {
    const payload = {};
    if (data.name !== undefined) payload.name = data.name;
    if (data.location !== undefined) payload.location = data.location;
    if (data.clientId !== undefined) payload.clientId = data.clientId || null;
    if (data.archivedAt !== undefined) payload.archivedAt = data.archivedAt;
    if (data.markupPercentage !== undefined) {
      payload.markupPercentage =
        data.markupPercentage === null || data.markupPercentage === ""
          ? null
          : data.markupPercentage;
    }
    return await prisma.property.update({
      where: { id },
      data: payload,
    });
  },

  async setArchived(id, archived) {
    return await prisma.property.update({
      where: { id },
      data: { archivedAt: archived ? new Date() : null },
    });
  },

  async delete(id) {
    const replenishmentCount = await prisma.replenishment.count({ where: { propertyId: id } });
    if (replenishmentCount > 0) {
      const err = new Error(
        "You can't delete a property that has stock history. Archive it instead to keep your records."
      );
      err.code = "HAS_HISTORY";
      throw err;
    }
    const invoiceLineCount = await prisma.invoiceLine.count({ where: { propertyId: id } });
    if (invoiceLineCount > 0) {
      const err = new Error(
        "You can't delete a property that appears on invoices. Archive it instead to keep your records."
      );
      err.code = "HAS_HISTORY";
      throw err;
    }
    return await prisma.property.delete({ where: { id } });
  },
};

const CLIENT_WRITABLE_FIELDS = [
  "name",
  "email",
  "phone",
  "address",
  "streetAddress",
  "city",
  "province",
  "postalCode",
  "country",
  "company",
  "notes",
  "defaultMarkupPercentage",
  "billingFrequency",
  "taxRate",
  "taxLabel",
];

function pickClientFields(data, { includeTeamId = false } = {}) {
  const payload = {};
  for (const key of CLIENT_WRITABLE_FIELDS) {
    if (data[key] !== undefined) payload[key] = data[key];
  }
  if (includeTeamId && data.teamId !== undefined) {
    payload.teamId = data.teamId;
  }
  return payload;
}

/** Tax rate goes to the app as a plain number (or null when the client has none). */
function mapClientRow(client) {
  if (!client) return client;
  return { ...client, taxRate: client.taxRate != null ? Number(client.taxRate) : null };
}

// Client operations (team-scoped)
export const clientOps = {
  async findAll(teamId) {
    if (teamId == null || teamId === "") {
      return [];
    }
    const rows = await prisma.client.findMany({ where: { teamId }, orderBy: { createdAt: 'desc' } });
    return rows.map(mapClientRow);
  },

  async findById(id) {
    return mapClientRow(await prisma.client.findUnique({ where: { id } }));
  },

  async create(data) {
    const payload = pickClientFields(data, { includeTeamId: true });
    return mapClientRow(await prisma.client.create({ data: payload }));
  },

  async update(id, data) {
    const payload = pickClientFields(data, { includeTeamId: false });
    return mapClientRow(await prisma.client.update({ where: { id }, data: payload }));
  },

  async delete(id) {
    const propertyCount = await prisma.property.count({ where: { clientId: id } });
    if (propertyCount > 0) {
      const err = new Error(
        "You can't delete a client that still has properties. Move those properties to another client first."
      );
      err.code = "HAS_HISTORY";
      throw err;
    }
    const invoiceCount = await prisma.invoice.count({ where: { clientId: id } });
    if (invoiceCount > 0) {
      const err = new Error(
        "You can't delete a client that has invoices. Keep the record for your billing history."
      );
      err.code = "HAS_HISTORY";
      throw err;
    }
    return await prisma.client.delete({ where: { id } });
  },
};

// Invoice operations (team-scoped)
const invoiceLineInclude = {
  lines: {
    include: {
      property: { select: { id: true, name: true } },
    },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  },
};

function mapInvoiceRow(inv) {
  if (!inv) return null;
  const legacyItems = parseJson(inv.items, []);
  const lines = Array.isArray(inv.lines)
    ? inv.lines.map((line) => ({
        ...line,
        quantity: line.quantity != null ? String(line.quantity) : "0",
        unitPrice: line.unitPrice != null ? String(line.unitPrice) : "0",
        amount: line.amount != null ? String(line.amount) : "0",
      }))
    : [];
  const items =
    lines.length > 0
      ? lines.map((l) => ({
          name: l.description,
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitPrice),
          total: Number(l.amount),
          propertyId: l.propertyId,
          propertyName: l.property?.name,
          replenishmentLineId: l.replenishmentLineId,
        }))
      : legacyItems;
  return {
    ...inv,
    items,
    lines,
    taxRate: inv.taxRate != null ? Number(inv.taxRate) : 0,
    subtotal: inv.subtotal != null ? Number(inv.subtotal) : 0,
    tax: inv.tax != null ? Number(inv.tax) : 0,
    total: inv.total != null ? Number(inv.total) : 0,
    billingPeriodStart: inv.billingPeriodStart
      ? new Date(inv.billingPeriodStart).toISOString()
      : null,
    billingPeriodEnd: inv.billingPeriodEnd
      ? new Date(inv.billingPeriodEnd).toISOString()
      : null,
  };
}

const INVOICE_WRITABLE_FIELDS = [
  "invoiceNumber",
  "clientId",
  "clientName",
  "date",
  "dueDate",
  "items",
  "billingPeriodStart",
  "billingPeriodEnd",
  "taxRate",
  "taxLabel",
  "subtotal",
  "tax",
  "total",
  "status",
  "notes",
  "currency",
];

function pickInvoiceFields(data, { includeTeamId = false } = {}) {
  const payload = {};
  for (const key of INVOICE_WRITABLE_FIELDS) {
    if (data[key] !== undefined) {
      if (key === "items") {
        payload.items = stringifyJson(data.items || []);
      } else {
        payload[key] = data[key];
      }
    }
  }
  if (includeTeamId && data.teamId !== undefined) {
    payload.teamId = data.teamId;
  }
  return payload;
}

/**
 * Free the charges an invoice was holding so they can be invoiced again.
 * With `keepLines` the invoice's lines stay as a record (voided invoices); they are detached
 * from the charges because one charge can only be on one invoice line.
 */
async function releaseInvoiceCharges(tx, invoiceId, { keepLines = false } = {}) {
  const lines = await tx.invoiceLine.findMany({
    where: { invoiceId, replenishmentLineId: { not: null } },
    select: { id: true, replenishmentLineId: true },
  });
  if (lines.length === 0) return;
  await tx.replenishmentLine.updateMany({
    where: { id: { in: lines.map((l) => l.replenishmentLineId) } },
    data: { invoiced: false },
  });
  if (keepLines) {
    await tx.invoiceLine.updateMany({
      where: { id: { in: lines.map((l) => l.id) } },
      data: { replenishmentLineId: null },
    });
  }
}

export const invoiceOps = {
  async findAll(teamId) {
    if (teamId == null || teamId === "") {
      return [];
    }
    const invoices = await prisma.invoice.findMany({
      where: { teamId },
      include: invoiceLineInclude,
      orderBy: { createdAt: "desc" },
    });
    return invoices.map(mapInvoiceRow);
  },

  async findById(id, teamId) {
    if (teamId == null || teamId === "") {
      return null;
    }
    const invoice = await prisma.invoice.findFirst({
      where: { id, teamId },
      include: invoiceLineInclude,
    });
    return mapInvoiceRow(invoice);
  },

  async create(data) {
    const payload = pickInvoiceFields(data, { includeTeamId: true });
    if (payload.items === undefined) {
      payload.items = stringifyJson([]);
    }
    if (payload.taxRate === undefined) payload.taxRate = 0;
    if (payload.billingPeriodStart === undefined) payload.billingPeriodStart = null;
    if (payload.billingPeriodEnd === undefined) payload.billingPeriodEnd = null;
    const invoice = await prisma.invoice.create({
      data: payload,
      include: invoiceLineInclude,
    });
    return mapInvoiceRow(invoice);
  },

  async update(id, teamId, data) {
    if (teamId == null || teamId === "") {
      return null;
    }
    const payload = pickInvoiceFields(data, { includeTeamId: false });
    const invoice = await prisma.$transaction(async (tx) => {
      const result = await tx.invoice.updateMany({
        where: { id, teamId },
        data: payload,
      });
      if (result.count === 0) {
        return null;
      }
      return tx.invoice.findFirst({
        where: { id, teamId },
        include: invoiceLineInclude,
      });
    });
    return mapInvoiceRow(invoice);
  },

  async delete(id, teamId) {
    if (teamId == null || teamId === "") {
      return null;
    }
    const deleted = await prisma.$transaction(async (tx) => {
      const invoice = await tx.invoice.findFirst({ where: { id, teamId } });
      if (!invoice) {
        return null;
      }
      // Put the charges back under "Ready to invoice" before the lines go.
      await releaseInvoiceCharges(tx, id);
      const result = await tx.invoice.deleteMany({ where: { id, teamId } });
      return result.count === 0 ? null : invoice;
    });
    return deleted;
  },

  /** Void an invoice: it stays on record, but its charges go back to "Ready to invoice". */
  async void(id, teamId) {
    if (teamId == null || teamId === "") {
      return null;
    }
    const invoice = await prisma.$transaction(async (tx) => {
      const result = await tx.invoice.updateMany({ where: { id, teamId }, data: { status: "void" } });
      if (result.count === 0) {
        return null;
      }
      await releaseInvoiceCharges(tx, id, { keepLines: true });
      return tx.invoice.findFirst({ where: { id, teamId }, include: invoiceLineInclude });
    });
    return mapInvoiceRow(invoice);
  },
};

// Invitation operations
export const invitationOps = {
  async findAllByTeam(teamId) {
    const invitations = await prisma.invitation.findMany({
      where: { teamId },
      orderBy: { createdAt: 'desc' },
    });
    return invitations.map((inv) => ({
      ...inv,
      allowedPages: parseJson(inv.allowedPages),
      allowedPropertyIds: parseJson(inv.allowedPropertyIds),
    }));
  },

  async findByToken(token) {
    const invitation = await prisma.invitation.findUnique({ where: { token } });
    if (!invitation) return null;
    return {
      ...invitation,
      allowedPages: parseJson(invitation.allowedPages),
      allowedPropertyIds: parseJson(invitation.allowedPropertyIds),
    };
  },

  async create(data) {
    const invitation = await prisma.invitation.create({
      data: {
        ...data,
        allowedPages: stringifyJson(data.allowedPages),
        allowedPropertyIds: stringifyJson(data.allowedPropertyIds),
      },
    });
    return {
      ...invitation,
      allowedPages: parseJson(invitation.allowedPages),
      allowedPropertyIds: parseJson(invitation.allowedPropertyIds),
    };
  },

  async update(id, data) {
    const invitation = await prisma.invitation.update({
      where: { id },
      data: {
        ...data,
        allowedPages:
          data.allowedPages !== undefined ? stringifyJson(data.allowedPages) : undefined,
        allowedPropertyIds:
          data.allowedPropertyIds !== undefined
            ? stringifyJson(data.allowedPropertyIds)
            : undefined,
      },
    });
    return {
      ...invitation,
      allowedPages: parseJson(invitation.allowedPages),
      allowedPropertyIds: parseJson(invitation.allowedPropertyIds),
    };
  },

  async delete(id) {
    await prisma.invitation.delete({ where: { id } });
  },

  async findById(id) {
    const invitation = await prisma.invitation.findUnique({ where: { id } });
    if (!invitation) return null;
    return {
      ...invitation,
      allowedPages: parseJson(invitation.allowedPages),
      allowedPropertyIds: parseJson(invitation.allowedPropertyIds),
    };
  },
};

/** Catalogue qty fields: fixed 6 dp. Money fields: fixed 4 dp. */
function decimalToString(value, { money = false } = {}) {
  if (value == null) return null;
  try {
    return money ? moneyStr(value) : qtyStr(value);
  } catch {
    if (typeof value === "object" && typeof value.toString === "function") {
      return value.toString();
    }
    return String(value);
  }
}

function normalizeTags(tags) {
  if (Array.isArray(tags)) return tags.map((t) => String(t));
  if (typeof tags === "string") {
    try {
      const parsed = JSON.parse(tags);
      return Array.isArray(parsed) ? parsed.map((t) => String(t)) : [];
    } catch {
      return [];
    }
  }
  return [];
}

function normalizeVisibleCategories(value) {
  if (value == null) return null;
  if (!Array.isArray(value)) return null;
  const cleaned = [
    ...new Set(
      value
        .map((c) => (typeof c === "string" ? c.trim() : ""))
        .filter(Boolean)
    ),
  ];
  return cleaned;
}

function mapStockLocation(row) {
  if (!row) return null;
  return {
    ...row,
    tags: normalizeTags(row.tags),
    visibleCategories: normalizeVisibleCategories(row.visibleCategories),
    showUncategorized: row.showUncategorized !== false,
    properties: Array.isArray(row.properties)
      ? row.properties.map((link) => ({
          id: link.id,
          propertyId: link.propertyId,
          property: link.property
            ? { id: link.property.id, name: link.property.name, location: link.property.location }
            : undefined,
        }))
      : undefined,
  };
}

function mapSupplyItem(row) {
  if (!row) return null;
  return {
    ...row,
    defaultReorderPoint: decimalToString(row.defaultReorderPoint),
    defaultReorderQuantity: decimalToString(row.defaultReorderQuantity),
    baseUnit: row.baseUnit
      ? {
          id: row.baseUnit.id,
          code: row.baseUnit.code,
          name: row.baseUnit.name,
          dimension: row.baseUnit.dimension,
        }
      : undefined,
  };
}

function mapStockOnHand(row) {
  if (!row) return null;
  return {
    id: row.id,
    skuId: row.skuId,
    stockLocationId: row.stockLocationId,
    quantity: decimalToString(row.quantity),
    lastPurchasePrice:
      row.lastPurchasePrice != null
        ? decimalToString(row.lastPurchasePrice, { money: true })
        : null,
    lastUnitRate: row.lastUnitRate != null ? decimalToString(row.lastUnitRate) : null,
    stockLocation: row.stockLocation
      ? { id: row.stockLocation.id, name: row.stockLocation.name }
      : undefined,
  };
}

function mapSku(row, { stockLocationId } = {}) {
  if (!row) return null;
  const hands = Array.isArray(row.stockOnHands)
    ? row.stockOnHands
    : row.stockOnHand
      ? [row.stockOnHand]
      : [];
  let stockOnHand;
  if (stockLocationId) {
    const match = hands.find((h) => h.stockLocationId === stockLocationId);
    stockOnHand = mapStockOnHand(match);
  } else if (hands.length === 1) {
    stockOnHand = mapStockOnHand(hands[0]);
  } else {
    stockOnHand = undefined;
  }
  return {
    id: row.id,
    teamId: row.teamId,
    supplyItemId: row.supplyItemId,
    name: row.name,
    supplier: row.supplier,
    brand: row.brand ?? null,
    packSize: decimalToString(row.packSize),
    purchasePrice: decimalToString(row.purchasePrice, { money: true }),
    unitRate: decimalToString(row.unitRate),
    archivedAt: row.archivedAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    stockOnHand,
    stockOnHands: hands.map(mapStockOnHand),
    supplyItem: row.supplyItem
      ? {
          id: row.supplyItem.id,
          name: row.supplyItem.name,
          category: row.supplyItem.category,
          baseUnitId: row.supplyItem.baseUnitId,
        }
      : undefined,
  };
}

export const unitOfMeasureOps = {
  async findAll() {
    return prisma.unitOfMeasure.findMany({ orderBy: { code: "asc" } });
  },

  async findById(id) {
    if (!id) return null;
    return prisma.unitOfMeasure.findUnique({ where: { id } });
  },

  async findByCode(code) {
    if (!code) return null;
    return prisma.unitOfMeasure.findUnique({ where: { code } });
  },
};

export const stockLocationOps = {
  async findAllByTeam(teamId, { includeArchived = false } = {}) {
    const rows = await prisma.stockLocation.findMany({
      where: {
        teamId,
        ...(includeArchived ? {} : { archivedAt: null }),
      },
      include: {
        properties: { include: { property: true } },
      },
      orderBy: { name: "asc" },
    });
    return rows.map(mapStockLocation);
  },

  async countActiveByTeam(teamId) {
    return prisma.stockLocation.count({ where: { teamId, archivedAt: null } });
  },

  async findById(id) {
    if (!id) return null;
    const row = await prisma.stockLocation.findUnique({
      where: { id },
      include: {
        properties: { include: { property: true } },
      },
    });
    return mapStockLocation(row);
  },

  async create(data) {
    const row = await prisma.stockLocation.create({
      data: {
        teamId: data.teamId,
        name: data.name,
        address: data.address ?? null,
        tags: normalizeTags(data.tags),
      },
      include: {
        properties: { include: { property: true } },
      },
    });
    return mapStockLocation(row);
  },

  async update(id, data) {
    const row = await prisma.stockLocation.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.address !== undefined ? { address: data.address } : {}),
        ...(data.tags !== undefined ? { tags: normalizeTags(data.tags) } : {}),
        ...(data.visibleCategories !== undefined
          ? { visibleCategories: normalizeVisibleCategories(data.visibleCategories) }
          : {}),
        ...(data.showUncategorized !== undefined
          ? { showUncategorized: Boolean(data.showUncategorized) }
          : {}),
        ...(data.archivedAt !== undefined ? { archivedAt: data.archivedAt } : {}),
      },
      include: {
        properties: { include: { property: true } },
      },
    });
    return mapStockLocation(row);
  },

  async linkProperty(stockLocationId, propertyId) {
    const link = await prisma.stockLocationProperty.create({
      data: { stockLocationId, propertyId },
      include: { property: true },
    });
    return {
      id: link.id,
      propertyId: link.propertyId,
      property: link.property
        ? { id: link.property.id, name: link.property.name, location: link.property.location }
        : undefined,
    };
  },

  async unlinkProperty(stockLocationId, propertyId) {
    await prisma.stockLocationProperty.deleteMany({
      where: { stockLocationId, propertyId },
    });
  },
};

export const supplyItemOps = {
  async findAllByTeam(teamId, { includeArchived = false } = {}) {
    const rows = await prisma.supplyItem.findMany({
      where: {
        teamId,
        ...(includeArchived ? {} : { archivedAt: null }),
      },
      include: { baseUnit: true },
      orderBy: { name: "asc" },
    });
    return rows.map(mapSupplyItem);
  },

  async countActiveByTeam(teamId) {
    return prisma.supplyItem.count({ where: { teamId, archivedAt: null } });
  },

  async findById(id) {
    if (!id) return null;
    const row = await prisma.supplyItem.findUnique({
      where: { id },
      include: { baseUnit: true },
    });
    return mapSupplyItem(row);
  },

  async create(data) {
    const row = await prisma.supplyItem.create({
      data: {
        teamId: data.teamId,
        name: data.name,
        category: data.category ?? "",
        baseUnitId: data.baseUnitId,
        defaultReorderPoint: data.defaultReorderPoint ?? 0,
        defaultReorderQuantity: data.defaultReorderQuantity ?? 0,
      },
      include: { baseUnit: true },
    });
    return mapSupplyItem(row);
  },

  /** Names (any case) already taken on the team, including archived items. */
  async findNamesByTeam(teamId) {
    const rows = await prisma.supplyItem.findMany({ where: { teamId }, select: { name: true } });
    return rows.map((r) => r.name);
  },

  /** Create several supply items atomically. */
  async createMany(teamId, items) {
    const rows = await prisma.$transaction(
      items.map((data) =>
        prisma.supplyItem.create({
          data: {
            teamId,
            name: data.name,
            category: data.category ?? "",
            baseUnitId: data.baseUnitId,
          },
          include: { baseUnit: true },
        })
      )
    );
    return rows.map(mapSupplyItem);
  },

  async update(id, data) {
    const row = await prisma.supplyItem.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.category !== undefined ? { category: data.category } : {}),
        ...(data.baseUnitId !== undefined ? { baseUnitId: data.baseUnitId } : {}),
        ...(data.defaultReorderPoint !== undefined
          ? { defaultReorderPoint: data.defaultReorderPoint }
          : {}),
        ...(data.defaultReorderQuantity !== undefined
          ? { defaultReorderQuantity: data.defaultReorderQuantity }
          : {}),
        ...(data.archivedAt !== undefined ? { archivedAt: data.archivedAt } : {}),
      },
      include: { baseUnit: true },
    });
    return mapSupplyItem(row);
  },
};

export const skuOps = {
  async findAllByTeam(teamId, { includeArchived = false, supplyItemId, stockLocationId } = {}) {
    const rows = await prisma.sku.findMany({
      where: {
        teamId,
        ...(includeArchived ? {} : { archivedAt: null }),
        ...(supplyItemId ? { supplyItemId } : {}),
        ...(stockLocationId
          ? { stockOnHands: { some: { stockLocationId } } }
          : {}),
      },
      include: {
        stockOnHands: stockLocationId
          ? {
              where: { stockLocationId },
              include: { stockLocation: { select: { id: true, name: true } } },
            }
          : {
              include: { stockLocation: { select: { id: true, name: true } } },
            },
        supplyItem: true,
      },
      orderBy: { name: "asc" },
    });
    return rows.map((row) => mapSku(row, { stockLocationId }));
  },

  async countActiveByTeam(teamId) {
    return prisma.sku.count({ where: { teamId, archivedAt: null } });
  },

  async findById(id, { stockLocationId } = {}) {
    if (!id) return null;
    const row = await prisma.sku.findUnique({
      where: { id },
      include: {
        stockOnHands: {
          ...(stockLocationId ? { where: { stockLocationId } } : {}),
          include: { stockLocation: { select: { id: true, name: true } } },
        },
        supplyItem: true,
      },
    });
    return mapSku(row, { stockLocationId });
  },

  async create(data) {
    const row = await prisma.sku.create({
      data: {
        teamId: data.teamId,
        supplyItemId: data.supplyItemId,
        name: data.name,
        supplier: data.supplier ?? null,
        brand: data.brand ?? null,
        packSize: data.packSize,
        purchasePrice: data.purchasePrice,
        unitRate: data.unitRate,
      },
      include: {
        stockOnHands: {
          include: { stockLocation: { select: { id: true, name: true } } },
        },
        supplyItem: true,
      },
    });
    return mapSku(row);
  },

  async update(id, data) {
    const row = await prisma.sku.update({
      where: { id },
      data: {
        ...(data.name !== undefined ? { name: data.name } : {}),
        ...(data.supplier !== undefined ? { supplier: data.supplier } : {}),
        ...(data.brand !== undefined ? { brand: data.brand } : {}),
        ...(data.packSize !== undefined ? { packSize: data.packSize } : {}),
        ...(data.purchasePrice !== undefined ? { purchasePrice: data.purchasePrice } : {}),
        ...(data.unitRate !== undefined ? { unitRate: data.unitRate } : {}),
        ...(data.archivedAt !== undefined ? { archivedAt: data.archivedAt } : {}),
      },
      include: {
        stockOnHands: {
          include: { stockLocation: { select: { id: true, name: true } } },
        },
        supplyItem: true,
      },
    });
    return mapSku(row);
  },

  async ensureStockOnHand(skuId, stockLocationId) {
    const existing = await prisma.stockOnHand.findUnique({
      where: {
        skuId_stockLocationId: { skuId, stockLocationId },
      },
      include: { stockLocation: { select: { id: true, name: true } } },
    });
    if (existing) return mapStockOnHand(existing);
    const created = await prisma.stockOnHand.create({
      data: {
        skuId,
        stockLocationId,
        quantity: 0,
      },
      include: { stockLocation: { select: { id: true, name: true } } },
    });
    return mapStockOnHand(created);
  },
};

export { prisma };
