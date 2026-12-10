import type { Invoice } from "../../types";

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

export const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/** Days between an invoice's date and its due date when nobody picks one. */
export const DEFAULT_DUE_DAYS = 14;

/** Show a date the way the person's browser does, without the time zone shifting a plain date. */
export const formatCalendarDate = (value: string | Date | null | undefined) => {
  if (!value) return "—";
  const stringValue = typeof value === "string" ? value : "";
  const dateOnlyMatch = stringValue.match(DATE_ONLY_PATTERN);
  const date = dateOnlyMatch
    ? new Date(Date.UTC(Number(dateOnlyMatch[1]), Number(dateOnlyMatch[2]) - 1, Number(dateOnlyMatch[3])))
    : value instanceof Date
      ? value
      : new Date(value);

  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat(undefined, {
    timeZone: "UTC",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).format(date);
};

export const getUtcYearMonth = (value: string | Date | null | undefined) => {
  if (!value) return null;
  const stringValue = typeof value === "string" ? value : "";
  const dateOnlyMatch = stringValue.match(DATE_ONLY_PATTERN);
  if (dateOnlyMatch) {
    return { year: Number(dateOnlyMatch[1]), month: Number(dateOnlyMatch[2]) };
  }
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return { year: date.getUTCFullYear(), month: date.getUTCMonth() + 1 };
};

/** Today as YYYY-MM-DD in the person's own calendar (what a date input expects). */
export const todayIso = (now = new Date()) => {
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
};

/** A plain date plus some days, as YYYY-MM-DD. */
export const addDaysIso = (iso: string, days: number) => {
  const match = iso.match(DATE_ONLY_PATTERN);
  if (!match) return iso;
  const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  return date.toISOString().slice(0, 10);
};

/** "HST (13%)", "Tax (5%)", or "Tax" when there's no rate. Same wording as the PDF and email. */
export const taxHeading = (invoice: { taxLabel?: string | null; taxRate?: number | string | null }) => {
  const label = (invoice.taxLabel ?? "").trim() || "Tax";
  const rate = Number(invoice.taxRate);
  if (!Number.isFinite(rate) || rate <= 0) return label;
  return `${label} (${Number(rate.toFixed(4))}%)`;
};

/** Which dates the charges on an invoice cover, e.g. "3/1/2026 – 3/9/2026". Empty for typed-only invoices. */
export const getChargesCoveredLabel = (invoice: Invoice) => {
  if (!invoice.billingPeriodStart || !invoice.billingPeriodEnd) return "";
  const start = formatCalendarDate(invoice.billingPeriodStart);
  const end = formatCalendarDate(invoice.billingPeriodEnd);
  return start === end ? `Charges from ${start}` : `Charges from ${start} – ${end}`;
};
