import { apiRequest, API_BASE_URL } from "../config/api";
import { CreateInvoiceFromChargesInput, Invoice, ReadyToInvoiceGroup } from "../types";

export type InvoiceStatusFilter = "all" | "draft" | "unpaid" | "paid";

export type InvoiceListParams = {
  status?: InvoiceStatusFilter;
  page?: number;
  pageSize?: number;
  month?: number;
  year?: number;
};

export type PaginatedInvoiceSlice = {
  invoices: Invoice[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
};

export type InvoiceListSummary = {
  draftTotal: number;
  draftCount: number;
  outstandingTotal: number;
  outstandingCount: number;
  overdueTotal: number;
  overdueCount: number;
  issuedMonthTotal: number;
  issuedMonthCount: number;
  issuedYearTotal: number;
  issuedYearCount: number;
};

/** Per client: how many invoices match the filter, and what they still owe. */
export type ClientInvoiceSummary = { count: number; unpaidCount: number; unpaidTotal: number };

export type PaginatedInvoiceListResponse = {
  /** Sorted by client, newest first within a client. */
  list: PaginatedInvoiceSlice;
  /** Keyed by client id ("none" for invoices with no client). */
  clientSummaries: Record<string, ClientInvoiceSummary>;
  soldByMonth: Invoice[];
  summary: InvoiceListSummary;
};

function authHeaders(): HeadersInit {
  const token = sessionStorage.getItem("auth_token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

async function downloadCsv(endpoint: string, filename: string): Promise<void> {
  const url = `${API_BASE_URL}${endpoint}`;
  const res = await fetch(url, { headers: authHeaders() });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error((err as { message?: string }).message || "Export failed");
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(objectUrl);
}

export const invoicesApi = {
  getAll: async (): Promise<Invoice[]> => {
    return apiRequest<Invoice[]>("/invoices");
  },

  getPaginatedList: async (
    params: InvoiceListParams = {}
  ): Promise<PaginatedInvoiceListResponse> => {
    const searchParams = new URLSearchParams();
    searchParams.set("paginated", "true");
    searchParams.set("status", params.status ?? "all");
    searchParams.set("page", String(params.page ?? 1));
    searchParams.set("pageSize", String(params.pageSize ?? 20));
    if (params.month != null) searchParams.set("month", String(params.month));
    if (params.year != null) searchParams.set("year", String(params.year));
    return apiRequest<PaginatedInvoiceListResponse>(`/invoices?${searchParams.toString()}`);
  },

  getById: async (id: string): Promise<Invoice> => {
    return apiRequest<Invoice>(`/invoices/${id}`);
  },

  create: async (invoice: Omit<Invoice, "id" | "createdAt" | "updatedAt">): Promise<Invoice> => {
    return apiRequest<Invoice>("/invoices", {
      method: "POST",
      body: JSON.stringify(invoice),
    });
  },

  update: async (
    id: string,
    invoice: Partial<Omit<Invoice, "id" | "createdAt" | "updatedAt">>
  ): Promise<Invoice> => {
    return apiRequest<Invoice>(`/invoices/${id}`, {
      method: "PUT",
      body: JSON.stringify(invoice),
    });
  },

  delete: async (id: string): Promise<{ message?: string; invoice?: Invoice }> => {
    return apiRequest<{ message?: string; invoice?: Invoice }>(`/invoices/${id}`, {
      method: "DELETE",
    });
  },

  send: async (id: string): Promise<{ message: string; sentTo?: string }> => {
    return apiRequest<{ message: string; sentTo?: string }>(`/invoices/${id}/send`, {
      method: "POST",
    });
  },

  /** The number a new invoice would get now (shown in the form; the server re-checks it on save). */
  nextNumber: async (): Promise<string> => {
    const res = await apiRequest<{ invoiceNumber: string }>("/invoices/next-number");
    return res.invoiceNumber;
  },

  /** Charges waiting to be invoiced, grouped by client. */
  getReadyToInvoice: async (): Promise<ReadyToInvoiceGroup[]> => {
    const res = await apiRequest<{ groups: ReadyToInvoiceGroup[] }>("/billing/ready-to-invoice");
    return res.groups;
  },

  /** Make a draft invoice for a client from their waiting charges plus any extra lines. */
  createFromCharges: async (input: CreateInvoiceFromChargesInput): Promise<Invoice> => {
    return apiRequest<Invoice>("/billing/invoices", {
      method: "POST",
      body: JSON.stringify(input),
    });
  },

  exportCsv: async (id: string, invoiceNumber?: string): Promise<void> => {
    await downloadCsv(
      `/invoices/${id}/export.csv`,
      `invoice-${invoiceNumber || id}.csv`
    );
  },

  exportAllCsv: async (ids?: string[]): Promise<void> => {
    const q = ids?.length ? `?ids=${ids.map(encodeURIComponent).join(",")}` : "";
    await downloadCsv(
      `/invoices/export.csv${q}`,
      `invoices-${new Date().toISOString().slice(0, 10)}.csv`
    );
  },
};
