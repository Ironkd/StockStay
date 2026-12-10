/**
 * Client billing: invoices are made on demand from a client's not-yet-invoiced charges.
 * Period math (Team.billingTimezone) only decides when a client is "due" to be invoiced.
 */

import { DateTime } from "luxon";
import { prisma } from "./db.js";
import { normalizeCurrency } from "./regionalSettings.js";
import { moneyStr, qtyStr, Decimal, trimQty, money2, unitRateStr, taxHeading } from "./decimalUtil.js";

const MONEY_DP = 4;

export class ClientBillingError extends Error {
  constructor(message, code = "BILLING_ERROR", details = {}) {
    super(message);
    this.name = "ClientBillingError";
    this.code = code;
    this.details = details;
  }
}

function resolveTimezone(tz) {
  const zone = tz && String(tz).trim() ? String(tz).trim() : "America/Toronto";
  const probe = DateTime.now().setZone(zone);
  if (!probe.isValid) {
    throw new ClientBillingError(`“${zone}” isn't a time zone we recognise.`, "INVALID_TIMEZONE");
  }
  return zone;
}

/** Monday 00:00 of the ISO week containing `dt` in zone. */
function startOfIsoWeek(dt) {
  // Luxon: weekday 1 = Monday … 7 = Sunday
  return dt.startOf("day").minus({ days: dt.weekday - 1 });
}

/**
 * Biweekly anchor: Monday of the ISO week containing team.createdAt.
 */
function biweeklyAnchorMonday(teamCreatedAt, zone) {
  const created = DateTime.fromJSDate(new Date(teamCreatedAt), { zone: "utc" }).setZone(zone);
  return startOfIsoWeek(created);
}

/**
 * Return the closed period containing `instant` for the frequency, or null if none.
 * Period is [start, end) as UTC JS Dates.
 */
export function periodContaining(instant, frequency, { zone, teamCreatedAt }) {
  const tz = resolveTimezone(zone);
  const at = DateTime.fromJSDate(new Date(instant), { zone: "utc" }).setZone(tz);

  if (frequency === "weekly") {
    const start = startOfIsoWeek(at);
    const end = start.plus({ weeks: 1 });
    return { start: start.toUTC().toJSDate(), end: end.toUTC().toJSDate() };
  }

  if (frequency === "monthly_eom") {
    const start = at.startOf("month");
    const end = start.plus({ months: 1 });
    return { start: start.toUTC().toJSDate(), end: end.toUTC().toJSDate() };
  }

  if (frequency === "biweekly") {
    const anchor = biweeklyAnchorMonday(teamCreatedAt, tz);
    const weekStart = startOfIsoWeek(at);
    const days = Math.floor(weekStart.diff(anchor, "days").days);
    const periodIndex = Math.floor(days / 14);
    const start = anchor.plus({ days: periodIndex * 14 });
    const end = start.plus({ days: 14 });
    return { start: start.toUTC().toJSDate(), end: end.toUTC().toJSDate() };
  }

  throw new ClientBillingError("Choose weekly, biweekly or monthly billing.", "VALIDATION");
}

/**
 * List closed periods (end <= asOf) that may need invoicing, walking back from asOf.
 * Caps lookback to avoid infinite history (maxPeriods).
 */
export function listClosedPeriods(frequency, { zone, teamCreatedAt, asOf = new Date(), maxPeriods = 24 }) {
  const tz = resolveTimezone(zone);
  const now = DateTime.fromJSDate(new Date(asOf), { zone: "utc" }).setZone(tz);
  const periods = [];
  let cursor = now;

  for (let i = 0; i < maxPeriods + 4; i++) {
    const period = periodContaining(cursor.toUTC().toJSDate(), frequency, {
      zone: tz,
      teamCreatedAt,
    });
    if (period.end.getTime() <= now.toUTC().toJSDate().getTime()) {
      periods.push(period);
    }
    // Step into previous period
    cursor = DateTime.fromJSDate(period.start, { zone: "utc" }).setZone(tz).minus({ seconds: 1 });
    if (periods.length >= maxPeriods) break;
    // Stop if before team creation
    if (teamCreatedAt && period.end.getTime() < new Date(teamCreatedAt).getTime()) break;
  }

  // Oldest first
  periods.reverse();
  return periods;
}

function mapInvoiceLine(line) {
  if (!line) return null;
  return {
    ...line,
    quantity: qtyStr(line.quantity),
    unitPrice: qtyStr(line.unitPrice),
    amount: moneyStr(line.amount),
    property: line.property
      ? { id: line.property.id, name: line.property.name }
      : undefined,
  };
}

function mapInvoice(inv) {
  if (!inv) return null;
  const legacyItems =
    typeof inv.items === "string"
      ? (() => {
          try {
            return JSON.parse(inv.items || "[]");
          } catch {
            return [];
          }
        })()
      : Array.isArray(inv.items)
        ? inv.items
        : [];

  const lines = Array.isArray(inv.lines) ? inv.lines.map(mapInvoiceLine) : [];
  // Prefer InvoiceLine rows; fall back to legacy JSON items shaped for UI/email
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

const invoiceInclude = {
  lines: {
    include: {
      property: { select: { id: true, name: true } },
    },
    orderBy: [{ sortOrder: "asc" }, { createdAt: "asc" }],
  },
};

function isInvoiceNumberConflict(error) {
  return (
    error?.code === "P2002" &&
    Array.isArray(error?.meta?.target) &&
    error.meta.target.includes("teamId") &&
    error.meta.target.includes("invoiceNumber")
  );
}

function invoiceSequenceFromNumber(invoiceNumber) {
  const match = String(invoiceNumber || "").match(/(\d+)$/);
  return match ? Number(match[1]) : 1;
}

/**
 * INV-{year}-{0001…}: one above the highest number already used this year, so a gap left by a
 * deleted invoice is never refilled (a deleted latest draft's number is simply free again, and
 * sent invoices are voided, not deleted, so their numbers stay taken). Restarts each January.
 * Hand-typed numbers in other formats are ignored.
 */
async function nextInvoiceNumber(teamId, tx = prisma, { minSequence = 1 } = {}) {
  const year = new Date().getFullYear();
  const prefix = `INV-${year}-`;
  const rows = await tx.invoice.findMany({
    where: { teamId, invoiceNumber: { startsWith: prefix } },
    select: { invoiceNumber: true },
  });
  let highest = 0;
  for (const row of rows) {
    if (!String(row.invoiceNumber).startsWith(prefix)) continue;
    const rest = String(row.invoiceNumber).slice(prefix.length);
    if (/^\d+$/.test(rest)) highest = Math.max(highest, Number(rest));
  }
  const sequence = Math.max(highest + 1, minSequence);
  return `${prefix}${String(sequence).padStart(4, "0")}`;
}

async function withRetrySavepoint(tx, attempt, work) {
  if (typeof tx?.$executeRawUnsafe !== "function") {
    return work();
  }

  const savepoint = `invoice_number_retry_${attempt}`;
  await tx.$executeRawUnsafe(`SAVEPOINT ${savepoint}`);
  try {
    const result = await work();
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${savepoint}`);
    return result;
  } catch (error) {
    try {
      await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${savepoint}`);
    } catch {}
    throw error;
  }
}

export async function createInvoiceWithRetry(teamId, createInvoice, { tx = prisma, maxAttempts = 5 } = {}) {
  let minSequence = 1;
  let lastError = null;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const invoiceNumber = await nextInvoiceNumber(teamId, tx, { minSequence });
    try {
      return await withRetrySavepoint(tx, attempt, () => createInvoice(invoiceNumber));
    } catch (error) {
      if (!isInvoiceNumberConflict(error)) {
        throw error;
      }
      lastError = error;
      minSequence = invoiceSequenceFromNumber(invoiceNumber) + 1;
    }
  }

  throw new ClientBillingError("We couldn't create a unique invoice number. Please try again.", "CONFLICT", {
    cause: lastError?.message || null,
  });
}

/**
 * What the client reads on the invoice: "Supplies delivered: Toilet paper (Kirkland, pack of 40)".
 * Auto-named packs already start with the item name, so it isn't repeated.
 */
export function buildLineDescription(rl) {
  const itemName = rl.supplyItem?.name || rl.sku?.name || "Item";
  const skuName = rl.sku?.name || "";
  let label = itemName;
  if (skuName && skuName !== itemName) {
    label = skuName.toLowerCase().startsWith(itemName.toLowerCase()) ? skuName : `${itemName} (${skuName})`;
  }
  const prefix = rl.replenishment?.direction === "return" ? "Credit for returned supplies" : "Supplies delivered";
  return `${prefix}: ${label}`;
}

const TAX_LABEL_MAX = 20;
const CUSTOM_DESCRIPTION_MAX = 200;
const DEFAULT_DUE_DAYS = 14;

/**
 * Check a tax rate typed by a person. Blank means "no tax" (null).
 * @returns {Decimal|null}
 */
export function parseTaxRate(value) {
  if (value === undefined || value === null || String(value).trim() === "") return null;
  let rate;
  try {
    rate = new Decimal(String(value).trim());
  } catch {
    throw new ClientBillingError("Tax rate must be a number, like 13.", "VALIDATION");
  }
  if (!rate.isFinite()) {
    throw new ClientBillingError("Tax rate must be a number, like 13.", "VALIDATION");
  }
  if (rate.lt(0) || rate.gt(100)) {
    throw new ClientBillingError("Tax rate must be between 0 and 100.", "VALIDATION");
  }
  return rate;
}

/** Blank means "no name" (null). */
export function parseTaxLabel(value) {
  if (value === undefined || value === null) return null;
  const label = String(value).trim();
  if (!label) return null;
  if (label.length > TAX_LABEL_MAX) {
    throw new ClientBillingError(`Tax name can be up to ${TAX_LABEL_MAX} characters.`, "VALIDATION");
  }
  return label;
}

/**
 * Clean the tax fields of a client form. Only touches fields that were sent.
 * @returns {{taxRate?: string|null, taxLabel?: string|null}}
 */
export function normalizeClientTax(body = {}) {
  const out = {};
  if (body.taxRate !== undefined) {
    const rate = parseTaxRate(body.taxRate);
    out.taxRate = rate ? rate.toString() : null;
  }
  if (body.taxLabel !== undefined) {
    out.taxLabel = parseTaxLabel(body.taxLabel);
  }
  return out;
}

function isoDateOrThrow(value, label) {
  const parsed = DateTime.fromISO(String(value), { zone: "utc" });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value)) || !parsed.isValid) {
    throw new ClientBillingError(`${label} must be a date.`, "VALIDATION");
  }
  return parsed.toISODate();
}

function normalizeCustomLines(customLines) {
  if (customLines === undefined || customLines === null) return [];
  if (!Array.isArray(customLines)) {
    throw new ClientBillingError("Extra lines must be a list.", "VALIDATION");
  }
  return customLines.map((line, index) => {
    const description = String(line?.description ?? "").trim();
    if (!description) {
      throw new ClientBillingError(`Line ${index + 1} needs a description.`, "VALIDATION");
    }
    if (description.length > CUSTOM_DESCRIPTION_MAX) {
      throw new ClientBillingError(
        `Line ${index + 1}'s description can be up to ${CUSTOM_DESCRIPTION_MAX} characters.`,
        "VALIDATION"
      );
    }
    let quantity;
    let unitPrice;
    try {
      quantity = new Decimal(String(line?.quantity ?? 1));
      unitPrice = new Decimal(String(line?.unitPrice ?? 0));
    } catch {
      throw new ClientBillingError(`Line ${index + 1} needs a quantity and a price that are numbers.`, "VALIDATION");
    }
    if (!quantity.isFinite() || !unitPrice.isFinite() || quantity.lte(0)) {
      throw new ClientBillingError(`Line ${index + 1} needs a quantity above zero and a price.`, "VALIDATION");
    }
    return {
      description,
      quantity,
      unitPrice,
      amount: quantity.mul(unitPrice).toDecimalPlaces(2, Decimal.ROUND_HALF_UP),
    };
  });
}

function chargesUnavailable() {
  return new ClientBillingError(
    "Some of these charges were just invoiced. Refresh and try again.",
    "CHARGES_ALREADY_INVOICED"
  );
}

function duplicateNumber(invoiceNumber) {
  return new ClientBillingError(
    `Invoice number ${invoiceNumber} is already used. Pick a different number.`,
    "DUPLICATE_INVOICE_NUMBER"
  );
}

/** The number a new invoice would get right now (the form shows it; it's re-checked on save). */
export async function suggestInvoiceNumber(teamId) {
  return nextInvoiceNumber(teamId);
}

/**
 * Make one draft invoice for a client, right now, outside any billing cycle.
 *
 * It holds the client's not-yet-invoiced charges (all of them, or just `replenishmentLineIds`)
 * plus any extra typed lines. The charges are claimed in the same transaction, so a charge can
 * never end up on two invoices.
 *
 * Tax starts as the client's tax rate and name unless `taxRate` / `taxLabel` are sent.
 * `allowedPropertyIds` (null = all) limits charges for property-restricted team members.
 */
export async function createInvoiceForClient(
  teamId,
  {
    clientId,
    replenishmentLineIds,
    customLines,
    date,
    dueDate,
    taxRate,
    taxLabel,
    invoiceNumber,
    notes,
    allowedPropertyIds = null,
  } = {}
) {
  const team = await prisma.team.findUnique({ where: { id: teamId } });
  if (!team) {
    throw new ClientBillingError("We couldn't find your account.", "NOT_FOUND");
  }
  const client = clientId ? await prisma.client.findFirst({ where: { id: clientId, teamId } }) : null;
  if (!client) {
    throw new ClientBillingError("Choose a client to invoice.", "NOT_FOUND");
  }
  const zone = resolveTimezone(team.billingTimezone);

  const issueDate = date ? isoDateOrThrow(date, "Invoice date") : DateTime.now().setZone(zone).toISODate();
  const due = dueDate
    ? isoDateOrThrow(dueDate, "Due date")
    : DateTime.fromISO(issueDate, { zone: "utc" }).plus({ days: DEFAULT_DUE_DAYS }).toISODate();

  const explicitRate = parseTaxRate(taxRate);
  const rate = explicitRate ?? (taxRate === undefined && client.taxRate != null ? new Decimal(client.taxRate) : new Decimal(0));
  const label = taxLabel !== undefined ? parseTaxLabel(taxLabel) : parseTaxLabel(client.taxLabel);

  const extras = normalizeCustomLines(customLines);

  let wantedIds = null;
  if (replenishmentLineIds !== undefined && replenishmentLineIds !== null) {
    if (!Array.isArray(replenishmentLineIds)) {
      throw new ClientBillingError("Charges must be a list.", "VALIDATION");
    }
    wantedIds = [...new Set(replenishmentLineIds.map(String))];
  }

  const trimmedNumber = typeof invoiceNumber === "string" ? invoiceNumber.trim() : "";
  if (trimmedNumber.length > 60) {
    throw new ClientBillingError("Invoice number can be up to 60 characters.", "VALIDATION");
  }

  const charges =
    wantedIds && wantedIds.length === 0
      ? []
      : await prisma.replenishmentLine.findMany({
          where: {
            invoiced: false,
            billable: true,
            ...(wantedIds ? { id: { in: wantedIds } } : {}),
            replenishment: {
              teamId,
              property: { clientId: client.id },
              ...(allowedPropertyIds ? { propertyId: { in: allowedPropertyIds } } : {}),
            },
          },
          include: {
            sku: { select: { id: true, name: true } },
            supplyItem: { select: { id: true, name: true } },
            replenishment: { select: { id: true, direction: true, createdAt: true, propertyId: true } },
          },
          orderBy: { createdAt: "asc" },
        });

  if (wantedIds && charges.length !== wantedIds.length) {
    throw chargesUnavailable();
  }
  if (charges.length === 0 && extras.length === 0) {
    throw new ClientBillingError("There's nothing to invoice yet. Tick a charge or add a line.", "VALIDATION");
  }

  let subtotal = new Decimal(0);
  const lineData = [];
  let sortOrder = 0;
  for (const rl of charges) {
    const amount = new Decimal(rl.billBackAmount);
    subtotal = subtotal.add(amount);
    const qty = new Decimal(rl.baseQtyDeployed).abs();
    lineData.push({
      propertyId: rl.replenishment.propertyId,
      replenishmentLineId: rl.id,
      description: buildLineDescription(rl),
      quantity: qty,
      unitPrice: qty.gt(0) ? amount.div(qty).toDecimalPlaces(6, Decimal.ROUND_HALF_UP) : new Decimal(0),
      amount,
      sortOrder: sortOrder++,
    });
  }
  for (const extra of extras) {
    subtotal = subtotal.add(extra.amount);
    lineData.push({
      propertyId: null,
      replenishmentLineId: null,
      description: extra.description,
      quantity: extra.quantity,
      unitPrice: extra.unitPrice,
      amount: extra.amount,
      sortOrder: sortOrder++,
    });
  }

  subtotal = subtotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const taxAmount = subtotal.mul(rate).div(100).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
  const total = subtotal.add(taxAmount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

  const dates = charges.map((rl) => new Date(rl.replenishment.createdAt).getTime());
  const periodStart = dates.length ? new Date(Math.min(...dates)) : null;
  const periodEnd = dates.length ? new Date(Math.max(...dates)) : null;

  if (trimmedNumber) {
    const taken = await prisma.invoice.findFirst({ where: { teamId, invoiceNumber: trimmedNumber } });
    if (taken) throw duplicateNumber(trimmedNumber);
  }

  try {
    const invoice = await prisma.$transaction(async (tx) => {
      if (charges.length > 0) {
        const claimed = await tx.replenishmentLine.updateMany({
          where: { id: { in: charges.map((c) => c.id) }, invoiced: false, billable: true },
          data: { invoiced: true },
        });
        if (claimed.count !== charges.length) {
          throw chargesUnavailable();
        }
      }

      const create = (number) =>
        tx.invoice.create({
          data: {
            teamId,
            invoiceNumber: number,
            clientId: client.id,
            clientName: client.name,
            date: issueDate,
            dueDate: due,
            items: "[]",
            billingPeriodStart: periodStart,
            billingPeriodEnd: periodEnd,
            taxRate: rate,
            taxLabel: label,
            subtotal: subtotal.toFixed(2),
            tax: taxAmount.toFixed(2),
            total: total.toFixed(2),
            status: "draft",
            notes: typeof notes === "string" ? notes : "",
            currency: normalizeCurrency(team.currency),
            lines: { create: lineData },
          },
          include: invoiceInclude,
        });

      return trimmedNumber ? create(trimmedNumber) : createInvoiceWithRetry(teamId, create, { tx });
    });
    return mapInvoice(invoice);
  } catch (error) {
    if (error instanceof ClientBillingError) throw error;
    if (error?.code === "P2002") {
      const target = Array.isArray(error?.meta?.target) ? error.meta.target : [];
      if (target.includes("replenishmentLineId")) throw chargesUnavailable();
      if (target.includes("invoiceNumber")) throw duplicateNumber(trimmedNumber);
    }
    throw error;
  }
}

/**
 * Group not-yet-invoiced charges by client for the Billing page.
 * `due` means the client's billing cycle has ended since their oldest charge.
 *
 * @param {Array} lines rows from listUnbilledLines (already filtered to what the user may see)
 * @param {Array} clients team clients (for tax + frequency)
 */
export function groupReadyToInvoice(lines, clients, { zone, teamCreatedAt, asOf = new Date() }) {
  const tz = resolveTimezone(zone);
  const byClient = new Map();
  const clientById = new Map((clients || []).map((c) => [c.id, c]));

  for (const line of lines || []) {
    const clientId = line.property?.client?.id ?? null;
    if (!byClient.has(clientId)) byClient.set(clientId, []);
    byClient.get(clientId).push(line);
  }

  const groups = [];
  for (const [clientId, rows] of byClient) {
    let charges = new Decimal(0);
    let credits = new Decimal(0);
    let oldest = null;
    for (const row of rows) {
      const amount = new Decimal(row.billBackAmount ?? 0);
      if (amount.lt(0)) credits = credits.add(amount.abs());
      else charges = charges.add(amount);
      const at = new Date(row.createdAt);
      if (!oldest || at < oldest) oldest = at;
    }

    const client = clientId ? clientById.get(clientId) : null;
    let due = false;
    let dueSince = null;
    if (client && oldest) {
      const frequency = client.billingFrequency || "monthly_eom";
      const current = periodContaining(asOf, frequency, { zone: tz, teamCreatedAt });
      if (oldest.getTime() < current.start.getTime()) {
        due = true;
        dueSince = periodContaining(oldest, frequency, { zone: tz, teamCreatedAt }).end.toISOString();
      }
    }

    groups.push({
      client: client
        ? {
            id: client.id,
            name: client.name,
            email: client.email || "",
            taxRate: client.taxRate != null ? Number(client.taxRate) : null,
            taxLabel: client.taxLabel || null,
            billingFrequency: client.billingFrequency || "monthly_eom",
          }
        : null,
      lines: rows,
      count: rows.length,
      charges: Number(charges.toFixed(2)),
      credits: Number(credits.toFixed(2)),
      net: Number(charges.sub(credits).toFixed(2)),
      due,
      dueSince,
    });
  }

  groups.sort((a, b) => {
    if (!a.client !== !b.client) return a.client ? -1 : 1; // "no client" group last
    if (a.due !== b.due) return a.due ? -1 : 1;
    return String(a.client?.name || "").localeCompare(String(b.client?.name || ""));
  });
  return groups;
}

export async function getInvoiceWithLines(teamId, id) {
  const inv = await prisma.invoice.findFirst({
    where: { id, teamId },
    include: invoiceInclude,
  });
  return mapInvoice(inv);
}

export async function listInvoicesWithLines(teamId) {
  const rows = await prisma.invoice.findMany({
    where: { teamId },
    include: invoiceInclude,
    orderBy: { createdAt: "desc" },
  });
  return rows.map(mapInvoice);
}

/**
 * Recalculate totals after tax rate / line edits on a draft.
 */
export async function updateDraftInvoice(teamId, id, { taxRate, taxLabel, notes, status, dueDate, date }) {
  const existing = await prisma.invoice.findFirst({
    where: { id, teamId },
    include: { lines: true },
  });
  if (!existing) {
    throw new ClientBillingError("Invoice not found", "NOT_FOUND");
  }

  const data = {};
  if (notes !== undefined) data.notes = notes == null ? "" : String(notes);
  if (dueDate !== undefined) data.dueDate = dueDate;
  if (date !== undefined) data.date = date;
  if (status !== undefined) {
    if (!["draft", "sent", "paid", "overdue"].includes(status)) {
      throw new ClientBillingError("That isn't a valid invoice status.", "VALIDATION");
    }
    data.status = status;
  }

  if (taxLabel !== undefined) data.taxLabel = parseTaxLabel(taxLabel);

  if (taxRate !== undefined) {
    if (existing.status !== "draft" && existing.lines.length > 0) {
      // Allow tax edit only on drafts for scheduled invoices
      throw new ClientBillingError("You can only change the tax rate on a draft invoice.", "VALIDATION");
    }
    const rate = parseTaxRate(taxRate) ?? new Decimal(0);
    let subtotal = new Decimal(0);
    if (existing.lines.length > 0) {
      for (const line of existing.lines) {
        subtotal = subtotal.add(new Decimal(line.amount));
      }
    } else {
      subtotal = new Decimal(existing.subtotal || 0);
    }
    const taxAmount = subtotal
      .mul(rate)
      .div(100)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const total = subtotal.add(taxAmount).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    data.taxRate = rate;
    data.subtotal = subtotal.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);
    data.tax = taxAmount.toFixed(2);
    data.total = total.toFixed(2);
  }

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.invoice.updateMany({
      where: { id, teamId },
      data,
    });
    if (result.count === 0) {
      return null;
    }
    return tx.invoice.findFirst({
      where: { id, teamId },
      include: invoiceInclude,
    });
  });
  if (!updated) {
    throw new ClientBillingError("Invoice not found", "NOT_FOUND");
  }
  return mapInvoice(updated);
}

export function invoiceLinesToCsvRows(invoice) {
  const periodStart = invoice.billingPeriodStart || "";
  const periodEnd = invoice.billingPeriodEnd || "";
  const rows = [];
  const lines =
    Array.isArray(invoice.lines) && invoice.lines.length > 0
      ? invoice.lines
      : (invoice.items || []).map((i) => ({
          description: i.name,
          quantity: i.quantity,
          unitPrice: i.unitPrice,
          amount: i.total,
          property: i.propertyName ? { name: i.propertyName } : null,
        }));

  for (const line of lines) {
    rows.push({
      invoiceNumber: invoice.invoiceNumber,
      clientName: invoice.clientName,
      status: invoice.status,
      date: invoice.date,
      dueDate: invoice.dueDate || "",
      billingPeriodStart: periodStart,
      billingPeriodEnd: periodEnd,
      property: line.property?.name || "",
      description: line.description || line.name || "",
      quantity: trimQty(line.quantity),
      unitPrice: unitRateStr(line.unitPrice),
      amount: money2(line.amount ?? line.total),
      taxName: taxHeading(invoice),
      tax: invoice.tax,
      total: invoice.total,
    });
  }
  if (rows.length === 0) {
    rows.push({
      invoiceNumber: invoice.invoiceNumber,
      clientName: invoice.clientName,
      status: invoice.status,
      date: invoice.date,
      dueDate: invoice.dueDate || "",
      billingPeriodStart: periodStart,
      billingPeriodEnd: periodEnd,
      property: "",
      description: "",
      quantity: "",
      unitPrice: "",
      amount: "",
      taxName: taxHeading(invoice),
      tax: invoice.tax,
      total: invoice.total,
    });
  }
  return rows;
}

export function buildInvoicesCsv(invoices) {
  // [row key, plain-language column heading]
  const columns = [
    ["invoiceNumber", "Invoice number"],
    ["clientName", "Client"],
    ["status", "Status"],
    ["date", "Date"],
    ["dueDate", "Due date"],
    ["billingPeriodStart", "Period start"],
    ["billingPeriodEnd", "Period end"],
    ["property", "Property"],
    ["description", "Description"],
    ["quantity", "Quantity"],
    ["unitPrice", "Price each"],
    ["amount", "Amount"],
    ["taxName", "Tax name"],
    ["tax", "Tax"],
    ["total", "Total"],
  ];
  const escape = (v) => {
    const s = String(v ?? "");
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const lines = [columns.map(([, label]) => escape(label)).join(",")];
  for (const inv of invoices) {
    for (const row of invoiceLinesToCsvRows(inv)) {
      lines.push(columns.map(([key]) => escape(row[key])).join(","));
    }
  }
  return lines.join("\n");
}
