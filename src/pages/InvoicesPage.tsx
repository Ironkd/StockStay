import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../contexts/useAuth";
import { useToast } from "../contexts/useToast";
import { useClients } from "../hooks/useClients";
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  FormField,
  Icon,
  Modal,
  SectionHeader,
} from "../components/ui";
import {
  invoicesApi,
  type InvoiceListSummary,
  type PaginatedInvoiceListResponse,
} from "../services/invoicesApi";
import { replenishmentApi } from "../services/replenishmentApi";
import { teamApi } from "../services/teamApi";
import { Invoice, InvoiceItem, UnbilledLine } from "../types";
import { formatCurrency, formatQty } from "../utils/format";

const PAGE_SIZE = 20;
const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const MONTH_NAMES = [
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
const EMPTY_SUMMARY: InvoiceListSummary = {
  draftTotal: 0,
  draftCount: 0,
  outstandingTotal: 0,
  outstandingCount: 0,
  overdueTotal: 0,
  overdueCount: 0,
  issuedMonthTotal: 0,
  issuedMonthCount: 0,
  issuedYearTotal: 0,
  issuedYearCount: 0,
};

type InvoiceSectionKey = "unbilled" | "soldByMonth" | "activeInvoices" | "sentInvoices";

type CollapsibleSectionProps = {
  title: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  controls?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
};

const CollapsibleSection: React.FC<CollapsibleSectionProps> = ({
  title,
  open,
  onToggle,
  controls,
  children,
  className,
}) => (
  <Card className={className}>
    <div className="invoice-section-header" onClick={onToggle}>
      <h3>{title}</h3>
      <div
        className="invoice-section-header-actions"
        onClick={(e) => e.stopPropagation()}
      >
        {controls}
        <button
          type="button"
          className="collapse-toggle"
          onClick={onToggle}
          title={open ? "Hide section" : "Show section"}
          aria-label={open ? "Collapse section" : "Expand section"}
          aria-expanded={open}
        >
          <span className="sr-only">
            {open ? "Collapse section" : "Expand section"}
          </span>
        </button>
      </div>
    </div>
    {open ? children : null}
  </Card>
);

const getStatusTone = (status: Invoice["status"]) => {
  switch (status) {
    case "paid":
      return "success" as const;
    case "sent":
      return "info" as const;
    case "overdue":
      return "danger" as const;
    default:
      return "neutral" as const;
  }
};

const createEmptyPaginatedResponse = (): PaginatedInvoiceListResponse => ({
  active: { invoices: [], page: 1, pageSize: PAGE_SIZE, total: 0, totalPages: 1 },
  sent: { invoices: [], page: 1, pageSize: PAGE_SIZE, total: 0, totalPages: 1 },
  soldByMonth: [],
  summary: EMPTY_SUMMARY,
});

const formatCalendarDate = (value: string | Date | null | undefined) => {
  if (!value) return "—";
  const stringValue = typeof value === "string" ? value : "";
  const dateOnlyMatch = stringValue.match(DATE_ONLY_PATTERN);
  const date = dateOnlyMatch
    ? new Date(
        Date.UTC(
          Number(dateOnlyMatch[1]),
          Number(dateOnlyMatch[2]) - 1,
          Number(dateOnlyMatch[3])
        )
      )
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

const getUtcYearMonth = (value: string | Date | null | undefined) => {
  if (!value) return null;
  const stringValue = typeof value === "string" ? value : "";
  const dateOnlyMatch = stringValue.match(DATE_ONLY_PATTERN);
  if (dateOnlyMatch) {
    return {
      year: Number(dateOnlyMatch[1]),
      month: Number(dateOnlyMatch[2]),
    };
  }

  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
  };
};

const getBillingPeriodLabel = (invoice: Invoice) => {
  if (!invoice.billingPeriodStart || !invoice.billingPeriodEnd) return "—";
  return `${formatCalendarDate(invoice.billingPeriodStart)} – ${formatCalendarDate(invoice.billingPeriodEnd)}`;
};

export const InvoicesPage: React.FC = () => {
  const { canWrite } = useAuth();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const propertyIdFilter = searchParams.get("propertyId") || "";
  const { clients } = useClients();
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [sendPreviewInvoice, setSendPreviewInvoice] = useState<Invoice | null>(null);
  const [sendingInvoice, setSendingInvoice] = useState(false);
  const [senderBranding, setSenderBranding] = useState<{
    companyName: string;
    companyAddress: string;
    companyPhone: string;
    companyEmail: string;
  } | null>(null);
  const [unbilledLines, setUnbilledLines] = useState<UnbilledLine[]>([]);
  const [generatingDrafts, setGeneratingDrafts] = useState(false);
  const [generateMessage, setGenerateMessage] = useState<string | null>(null);
  const [deleteInvoiceId, setDeleteInvoiceId] = useState<string | null>(null);
  const [activePage, setActivePage] = useState(1);
  const [sentPage, setSentPage] = useState(1);
  const now = new Date();
  const [selectedYear, setSelectedYear] = useState(now.getUTCFullYear());
  const [selectedMonth, setSelectedMonth] = useState(now.getUTCMonth() + 1);
  const [invoiceData, setInvoiceData] = useState<PaginatedInvoiceListResponse>(
    createEmptyPaginatedResponse
  );
  const [loadingInvoices, setLoadingInvoices] = useState(true);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [sectionVisibility, setSectionVisibility] = useState<Record<InvoiceSectionKey, boolean>>({
    unbilled: true,
    soldByMonth: true,
    activeInvoices: true,
    sentInvoices: true,
  });
  const [formData, setFormData] = useState({
    invoiceNumber: "",
    clientId: "",
    date: new Date().toISOString().split("T")[0],
    dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
      .toISOString()
      .split("T")[0],
    items: [] as InvoiceItem[],
    tax: 0,
    status: "draft" as Invoice["status"],
    notes: "",
  });
  const [currentItem, setCurrentItem] = useState({
    name: "",
    quantity: 1,
    unitPrice: 0,
  });

  const toggleSection = (section: InvoiceSectionKey) => {
    setSectionVisibility((prev) => ({
      ...prev,
      [section]: !prev[section],
    }));
  };

  const loadUnbilledLines = useCallback(async () => {
    try {
      const rows = await replenishmentApi.listUnbilled();
      setUnbilledLines(rows);
    } catch {
      setUnbilledLines([]);
    }
  }, []);

  const refreshInvoices = useCallback(async () => {
    setLoadingInvoices(true);
    try {
      const data = await invoicesApi.getPaginatedList({
        activePage,
        sentPage,
        pageSize: PAGE_SIZE,
        month: selectedMonth,
        year: selectedYear,
      });
      setInvoiceData(data);
      setInvoiceError(null);
      if (data.active.page !== activePage) {
        setActivePage(data.active.page);
      }
      if (data.sent.page !== sentPage) {
        setSentPage(data.sent.page);
      }
    } catch (error) {
      setInvoiceError(error instanceof Error ? error.message : "Couldn’t load your invoices. Please try again.");
      setInvoiceData(createEmptyPaginatedResponse());
    } finally {
      setLoadingInvoices(false);
    }
  }, [activePage, sentPage, selectedMonth, selectedYear]);

  const refreshAllInvoiceData = useCallback(async () => {
    await Promise.all([refreshInvoices(), loadUnbilledLines()]);
  }, [loadUnbilledLines, refreshInvoices]);

  useEffect(() => {
    void refreshInvoices();
  }, [refreshInvoices]);

  useEffect(() => {
    void loadUnbilledLines();
  }, [loadUnbilledLines]);

  useEffect(() => {
    const onRefresh = () => {
      void refreshAllInvoiceData();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") onRefresh();
    };
    window.addEventListener("invoices-refresh", onRefresh);
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      window.removeEventListener("invoices-refresh", onRefresh);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [refreshAllInvoiceData]);

  useEffect(() => {
    let cancelled = false;
    teamApi
      .getTeam()
      .then((data) => {
        if (cancelled) return;
        const t = data.team;
        const style = t.invoiceStyle ?? {};
        setSenderBranding({
          companyName: (style.companyName ?? t.name ?? "Stock Stay").trim() || t.name || "Stock Stay",
          companyAddress: (style.companyAddress ?? "").trim(),
          companyPhone: (style.companyPhone ?? "").trim(),
          companyEmail: (style.companyEmail ?? "").trim(),
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const visibleUnbilledLines = useMemo(() => {
    if (!propertyIdFilter) return unbilledLines;
    return unbilledLines.filter((line) => line.property?.id === propertyIdFilter);
  }, [propertyIdFilter, unbilledLines]);

  const unbilledTotals = useMemo(() => {
    let charges = 0;
    let credits = 0;
    for (const line of visibleUnbilledLines) {
      const amount = Number(line.billBackAmount) || 0;
      if (amount >= 0) charges += amount;
      else credits += amount;
    }
    return { charges, credits, net: charges + credits };
  }, [visibleUnbilledLines]);

  const calculations = useMemo(() => {
    const subtotal = formData.items.reduce((sum, item) => sum + item.total, 0);
    const taxAmount = (subtotal * formData.tax) / 100;
    const total = subtotal + taxAmount;
    return { subtotal, taxAmount, total };
  }, [formData.items, formData.tax]);

  const years = useMemo(() => {
    const currentYear = new Date().getUTCFullYear();
    const yearList = [];
    for (let i = currentYear - 5; i <= currentYear + 5; i += 1) {
      yearList.push(i);
    }
    return yearList;
  }, []);

  const soldByMonth = useMemo(() => {
    const byClient = new Map<string, { clientName: string; invoices: Invoice[] }>();
    for (const invoice of invoiceData.soldByMonth) {
      const existing = byClient.get(invoice.clientId);
      if (existing) {
        existing.invoices.push(invoice);
      } else {
        byClient.set(invoice.clientId, {
          clientName: invoice.clientName,
          invoices: [invoice],
        });
      }
    }
    return Array.from(byClient.entries()).map(([clientId, data]) => ({
      clientId,
      clientName: data.clientName,
      invoices: data.invoices,
    }));
  }, [invoiceData.soldByMonth]);

  const summary = invoiceData.summary;
  const activeInvoices = invoiceData.active.invoices;
  const sentInvoices = invoiceData.sent.invoices;
  const statusOptions = useMemo(() => {
    if (!editingInvoice) {
      return [
        { value: "draft", label: "Draft" },
        { value: "sent", label: "Sent" },
      ];
    }

    switch (editingInvoice.status) {
      case "draft":
        return [
          { value: "draft", label: "Draft" },
          { value: "sent", label: "Sent" },
        ];
      case "sent":
        return [
          { value: "sent", label: "Sent" },
          { value: "overdue", label: "Overdue" },
          { value: "paid", label: "Paid" },
        ];
      case "overdue":
        return [
          { value: "overdue", label: "Overdue" },
          { value: "sent", label: "Sent" },
          { value: "paid", label: "Paid" },
        ];
      default:
        return [{ value: "paid", label: "Paid" }];
    }
  }, [editingInvoice]);

  const closeForm = () => {
    setFormData({
      invoiceNumber: "",
      clientId: "",
      date: new Date().toISOString().split("T")[0],
      dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000)
        .toISOString()
        .split("T")[0],
      items: [],
      tax: 0,
      status: "draft",
      notes: "",
    });
    setCurrentItem({ name: "", quantity: 1, unitPrice: 0 });
    setEditingInvoice(null);
    setShowForm(false);
  };

  const openCreateForm = () => {
    closeForm();
    setShowForm(true);
  };

  const addItemToInvoice = () => {
    if (!currentItem.name.trim() || currentItem.quantity <= 0) {
      toast.error("Enter an item name and a quantity.");
      return;
    }

    const newItem: InvoiceItem = {
      id: crypto.randomUUID(),
      name: currentItem.name.trim(),
      quantity: currentItem.quantity,
      unitPrice: currentItem.unitPrice,
      total: currentItem.quantity * currentItem.unitPrice,
    };

    setFormData((prev) => ({
      ...prev,
      items: [...prev.items, newItem],
    }));
    setCurrentItem({ name: "", quantity: 1, unitPrice: 0 });
  };

  const removeItemFromInvoice = (itemId: string) => {
    setFormData((prev) => ({
      ...prev,
      items: prev.items.filter((item) => item.id !== itemId),
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formData.invoiceNumber || !formData.clientId) {
      toast.error("Enter an invoice number and choose a client.");
      return;
    }

    const selectedClient = clients.find((client) => client.id === formData.clientId);
    if (!selectedClient) {
      toast.error("Choose a client from the list.");
      return;
    }

    const isScheduled =
      Boolean(editingInvoice?.billingPeriodStart) ||
      Boolean(editingInvoice?.lines && editingInvoice.lines.length > 0);

    const invoiceData = isScheduled
      ? {
          taxRate: Math.round(formData.tax * 100) / 100,
          notes: formData.notes,
          status: formData.status,
          dueDate: formData.dueDate,
          date: formData.date,
        }
      : {
          ...formData,
          tax: Math.round(formData.tax * 100) / 100,
          clientName: selectedClient.name,
          subtotal: calculations.subtotal,
          total: calculations.total,
        };

    const wasPreviouslySent = editingInvoice?.status === "sent";

    try {
      if (editingInvoice) {
        await invoicesApi.update(editingInvoice.id, invoiceData);
      } else if (!isScheduled) {
        await invoicesApi.create(
          invoiceData as Omit<Invoice, "id" | "createdAt" | "updatedAt">
        );
      } else {
        throw new Error("Invoices for a billing period are made with Create draft invoices.");
      }

      await refreshAllInvoiceData();

      if (wasPreviouslySent && editingInvoice) {
        toast.success(
          `Invoice updated. ${editingInvoice.clientName} was not re-emailed automatically.`
        );
      } else {
        toast.success(editingInvoice ? "Invoice updated" : "Invoice created");
      }

      closeForm();
    } catch (error) {
      console.error("Error saving invoice:", error);
      toast.error("There was a problem saving this invoice. Please try again.");
    }
  };

  const handleEdit = (invoice: Invoice) => {
    setEditingInvoice(invoice);
    const taxRate =
      invoice.taxRate != null && invoice.taxRate !== undefined
        ? Number(invoice.taxRate)
        : invoice.subtotal && invoice.subtotal !== 0
          ? (invoice.tax / invoice.subtotal) * 100
          : Number(invoice.tax);
    setFormData({
      invoiceNumber: invoice.invoiceNumber,
      clientId: invoice.clientId,
      date: invoice.date,
      dueDate: invoice.dueDate,
      items: invoice.items,
      tax: Math.round((taxRate || 0) * 100) / 100,
      status: invoice.status,
      notes: invoice.notes || "",
    });
    setShowForm(true);
  };

  const handleConfirmDelete = () => {
    if (!deleteInvoiceId) return;
    void (async () => {
      try {
        const result = await invoicesApi.delete(deleteInvoiceId);
        await refreshAllInvoiceData();
        toast.success(result?.message || "Invoice deleted");
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "Couldn’t delete the invoice. Please try again.");
      } finally {
        setDeleteInvoiceId(null);
      }
    })();
  };

  const handleSendConfirm = async () => {
    if (!sendPreviewInvoice) return;
    const clientEmail = clients.find((client) => client.id === sendPreviewInvoice.clientId)?.email?.trim();
    if (!clientEmail) {
      toast.error("No email address for this client. Add an email in Clients before sending.");
      return;
    }
    setSendingInvoice(true);
    try {
      await invoicesApi.send(sendPreviewInvoice.id);
      await refreshAllInvoiceData();
      setSendPreviewInvoice(null);
      toast.success(`Invoice #${sendPreviewInvoice.invoiceNumber} sent to ${clientEmail}.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : "Couldn’t send the invoice. Please try again.";
      toast.error(message);
    } finally {
      setSendingInvoice(false);
    }
  };

  /** The invoice being edited keeps its own currency; a brand-new one uses the team default. */
  const formCurrency = editingInvoice?.currency;

  const previewClientEmail = sendPreviewInvoice
    ? clients.find((client) => client.id === sendPreviewInvoice.clientId)?.email?.trim()
    : "";

  const renderInvoiceRows = (invoiceList: Invoice[]) =>
    invoiceList.map((invoice) => (
      <tr key={invoice.id}>
        <td>
          <div className="invoice-table-primary">#{invoice.invoiceNumber}</div>
          <div className="invoice-table-secondary">{invoice.clientName}</div>
        </td>
        <td>{formatCalendarDate(invoice.date)}</td>
        <td>{formatCalendarDate(invoice.dueDate)}</td>
        <td>{getBillingPeriodLabel(invoice)}</td>
        <td>{formatCurrency(invoice.total, invoice.currency)}</td>
        <td>
          <Badge tone={getStatusTone(invoice.status)}>{invoice.status.toUpperCase()}</Badge>
        </td>
        <td>
          <div className="invoice-actions">
            {canWrite && invoice.status !== "sent" && (
              <Button
                size="sm"
                className="invoice-send-button"
                onClick={() => setSendPreviewInvoice(invoice)}
                title="Email this invoice to your client (with PDF)"
                disabled={invoice.status === "paid"}
              >
                Send
              </Button>
            )}
            <button
              className="icon-button"
              onClick={() =>
                invoicesApi
                  .exportCsv(invoice.id, invoice.invoiceNumber)
                  .catch((err) =>
                    toast.error(err instanceof Error ? err.message : "Couldn’t download the spreadsheet. Please try again.")
                  )
              }
              title="Download as spreadsheet (CSV)"
              aria-label={`Download invoice ${invoice.invoiceNumber} as a spreadsheet (CSV)`}
            >
              <Icon name="download" size={16} />
            </button>
            {canWrite && (
              <>
                {invoice.status !== "paid" ? (
                  <button
                    className="icon-button"
                    onClick={() => handleEdit(invoice)}
                    title="Edit"
                    aria-label={`Edit invoice ${invoice.invoiceNumber}`}
                  >
                    <Icon name="edit" size={16} />
                  </button>
                ) : null}
                <button
                  className="icon-button"
                  onClick={() => setDeleteInvoiceId(invoice.id)}
                  title="Delete"
                  aria-label={`Delete invoice ${invoice.invoiceNumber}`}
                >
                  <Icon name="delete" size={16} />
                </button>
              </>
            )}
          </div>
        </td>
      </tr>
    ));

  return (
    <div className="invoices-page">
      <ConfirmDialog
        open={Boolean(deleteInvoiceId)}
        title="Delete invoice"
        message="Are you sure you want to delete this invoice?"
        confirmLabel="Delete"
        danger
        onConfirm={handleConfirmDelete}
        onCancel={() => setDeleteInvoiceId(null)}
      />

      <Modal
        open={showForm}
        onClose={closeForm}
        title={editingInvoice ? "Edit invoice" : "Create invoice"}
        maxWidth="960px"
      >
        {editingInvoice?.status === "sent" ? (
          <p className="form-banner error">
            This invoice has already been emailed. Saving changes won’t email the client again.
          </p>
        ) : null}
        <form onSubmit={handleSubmit} className="stacked-form">
          <div className="form-grid invoice-form-grid">
            <FormField label="Invoice number" required>
              {(inputProps) => (
                <input
                  {...inputProps}
                  type="text"
                  value={formData.invoiceNumber}
                  onChange={(e) =>
                    setFormData({ ...formData, invoiceNumber: e.target.value })
                  }
                  required
                />
              )}
            </FormField>
            <FormField label="Client" required>
              {(inputProps) => (
                <select
                  {...inputProps}
                  value={formData.clientId}
                  onChange={(e) =>
                    setFormData({ ...formData, clientId: e.target.value })
                  }
                  required
                >
                  <option value="">Select a client</option>
                  {clients.map((client) => (
                    <option key={client.id} value={client.id}>
                      {client.name}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
            <FormField label="Date" required>
              {(inputProps) => (
                <input
                  {...inputProps}
                  type="date"
                  value={formData.date}
                  onChange={(e) =>
                    setFormData({ ...formData, date: e.target.value })
                  }
                  required
                />
              )}
            </FormField>
            <FormField label="Due date" required>
              {(inputProps) => (
                <input
                  {...inputProps}
                  type="date"
                  value={formData.dueDate}
                  onChange={(e) =>
                    setFormData({ ...formData, dueDate: e.target.value })
                  }
                  required
                />
              )}
            </FormField>
            <FormField label="Tax (%)">
              {(inputProps) => (
                <input
                  {...inputProps}
                  type="number"
                  value={formData.tax}
                  onChange={(e) =>
                    setFormData({ ...formData, tax: Number(e.target.value) })
                  }
                  min={0}
                  step={0.01}
                />
              )}
            </FormField>
            <FormField label="Status" help="A draft hasn’t been sent to the client yet.">
              {(inputProps) => (
                <select
                  {...inputProps}
                  value={formData.status}
                  onChange={(e) =>
                    setFormData({
                      ...formData,
                      status: e.target.value as Invoice["status"],
                    })
                  }
                >
                  {statusOptions.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
          </div>

          <div className="invoice-items-section">
            <div className="invoice-items-heading">
              <div>
                <h4>Items</h4>
                <p>Add one or more line items to calculate totals.</p>
              </div>
            </div>
            <div className="form-grid invoice-form-grid">
              <FormField label="Item name" required>
                {(inputProps) => (
                  <input
                    {...inputProps}
                    type="text"
                    value={currentItem.name}
                    onChange={(e) =>
                      setCurrentItem({ ...currentItem, name: e.target.value })
                    }
                    placeholder="e.g. Cleaning supplies"
                  />
                )}
              </FormField>
              <FormField label="Quantity" required>
                {(inputProps) => (
                  <input
                    {...inputProps}
                    type="number"
                    value={currentItem.quantity}
                    onChange={(e) =>
                      setCurrentItem({
                        ...currentItem,
                        quantity: Number(e.target.value),
                      })
                    }
                    min={1}
                  />
                )}
              </FormField>
              <FormField label="Price each" required>
                {(inputProps) => (
                  <input
                    {...inputProps}
                    type="number"
                    value={currentItem.unitPrice}
                    onChange={(e) =>
                      setCurrentItem({
                        ...currentItem,
                        unitPrice: Number(e.target.value),
                      })
                    }
                    min={0}
                    step={0.01}
                  />
                )}
              </FormField>
              <div className="field invoice-item-action">
                <span className="field-label">Action</span>
                <Button
                  variant="secondary"
                  onClick={addItemToInvoice}
                  disabled={!currentItem.name.trim() || currentItem.quantity <= 0}
                >
                  Add Item
                </Button>
              </div>
            </div>

            {formData.items.length > 0 ? (
              <div className="invoice-table-wrap">
                <table className="inventory-table invoice-line-items-table">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Quantity</th>
                      <th>Price each</th>
                      <th>Total</th>
                      <th>Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {formData.items.map((item) => (
                      <tr key={item.id}>
                        <td>{item.name}</td>
                        <td>{formatQty(item.quantity)}</td>
                        <td>{formatCurrency(item.unitPrice, formCurrency)}</td>
                        <td>{formatCurrency(item.total, formCurrency)}</td>
                        <td>
                          <button
                            type="button"
                            onClick={() => item.id && removeItemFromInvoice(item.id)}
                            className="icon-button"
                            aria-label={`Remove ${item.name}`}
                          >
                            <Icon name="delete" size={16} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <EmptyState title="No items yet" />
            )}

            <div className="invoice-totals">
              <div>
                <strong>Subtotal:</strong> {formatCurrency(calculations.subtotal, formCurrency)}
              </div>
              <div>
                <strong>Tax:</strong> {formatCurrency(calculations.taxAmount, formCurrency)}
              </div>
              <div className="invoice-total">
                <strong>Total:</strong> {formatCurrency(calculations.total, formCurrency)}
              </div>
            </div>
          </div>

          <FormField label="Notes" className="notes-field">
            {(inputProps) => (
              <textarea
                {...inputProps}
                value={formData.notes}
                onChange={(e) =>
                  setFormData({ ...formData, notes: e.target.value })
                }
                rows={3}
              />
            )}
          </FormField>

          <div className="form-actions">
            <Button variant="secondary" onClick={closeForm}>
              Cancel
            </Button>
            <Button type="submit">
              {editingInvoice ? "Save changes" : "Create invoice"}
            </Button>
          </div>
        </form>
      </Modal>

      <Modal
        open={Boolean(sendPreviewInvoice)}
        onClose={() => setSendPreviewInvoice(null)}
        title={`Preview — Invoice from ${senderBranding?.companyName ?? "you"}`}
        maxWidth="640px"
        busy={sendingInvoice}
        className="modal-content invoice-send-preview-modal"
      >
        {sendPreviewInvoice && (
          <div className="invoice-send-preview">
            <div className="invoice-preview-sheet">
              {senderBranding &&
              (senderBranding.companyName ||
                senderBranding.companyAddress ||
                senderBranding.companyPhone ||
                senderBranding.companyEmail) ? (
                <div className="invoice-preview-block">
                  <p className="invoice-preview-label">From</p>
                  <p className="invoice-preview-copy">
                    {senderBranding.companyName}
                    {senderBranding.companyAddress
                      ? `\n${senderBranding.companyAddress
                          .split(/\n/)
                          .filter((line) => line.trim())
                          .join("\n")}`
                      : ""}
                    {senderBranding.companyPhone ? `\nTel: ${senderBranding.companyPhone}` : ""}
                    {senderBranding.companyEmail ? `\n${senderBranding.companyEmail}` : ""}
                  </p>
                </div>
              ) : null}

              <div className="invoice-preview-block">
                <p className="invoice-preview-label">Bill to</p>
                <p className="invoice-preview-copy invoice-preview-copy--strong">
                  {sendPreviewInvoice.clientName}
                </p>
              </div>

              <div className="invoice-preview-meta">
                <p>
                  <strong>Invoice</strong> {sendPreviewInvoice.invoiceNumber}
                </p>
                <p>
                  <strong>Date:</strong> {formatCalendarDate(sendPreviewInvoice.date)}
                </p>
                <p>
                  <strong>Due date:</strong> {formatCalendarDate(sendPreviewInvoice.dueDate)}
                </p>
              </div>

              <div className="invoice-table-wrap">
                <table className="inventory-table invoice-preview-table">
                  <thead>
                    <tr>
                      <th>Item</th>
                      <th>Quantity</th>
                      <th>Price each</th>
                      <th>Total</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(sendPreviewInvoice.items || []).map((item) => (
                      <tr key={item.id}>
                        <td>{item.name}</td>
                        <td>{formatQty(item.quantity)}</td>
                        <td>{formatCurrency(item.unitPrice, sendPreviewInvoice.currency)}</td>
                        <td>{formatCurrency(item.total, sendPreviewInvoice.currency)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <div className="invoice-preview-summary">
                <p>
                  <strong>Subtotal:</strong> {formatCurrency(sendPreviewInvoice.subtotal, sendPreviewInvoice.currency)}
                </p>
                <p>
                  <strong>Tax:</strong> {formatCurrency(sendPreviewInvoice.tax, sendPreviewInvoice.currency)}
                </p>
                <p className="invoice-preview-total">
                  <strong>Total:</strong> {formatCurrency(sendPreviewInvoice.total, sendPreviewInvoice.currency)}
                </p>
              </div>

              {sendPreviewInvoice.notes && (
                <p className="invoice-preview-notes">{sendPreviewInvoice.notes}</p>
              )}
            </div>

            <p className="invoice-preview-recipient">
              This will be sent to: <strong>{previewClientEmail || "—"}</strong>
            </p>
            {!previewClientEmail && (
              <p className="form-banner error">
                No email for this client. Add an email in Clients before sending.
              </p>
            )}
            <div className="form-actions">
              <Button
                variant="secondary"
                onClick={() => setSendPreviewInvoice(null)}
                disabled={sendingInvoice}
              >
                Cancel
              </Button>
              <Button
                onClick={handleSendConfirm}
                disabled={sendingInvoice || !previewClientEmail}
              >
                {sendingInvoice ? "Sending…" : `Send to ${previewClientEmail || "client"}`}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <SectionHeader
        title="Billing"
        description={
          generateMessage ? (
            <span className="billing-generate-message">{generateMessage}</span>
          ) : undefined
        }
        actions={
          <div className="invoice-totals-bar">
            <span className="invoice-total-item" title="Drafts haven’t been sent to the client yet">
              <strong>Drafts</strong> ({summary.draftCount}):{" "}
              {formatCurrency(summary.draftTotal)}
            </span>
            <span className="invoice-total-item">
              <strong>Unpaid</strong> (sent + overdue, {summary.outstandingCount}):{" "}
              {formatCurrency(summary.outstandingTotal)}
            </span>
            <span className="invoice-total-item">
              <strong>Overdue</strong> ({summary.overdueCount}):{" "}
              {formatCurrency(summary.overdueTotal)}
            </span>
            <span className="invoice-total-item">
              <strong>
                Issued in {MONTH_NAMES[selectedMonth - 1]} {selectedYear}
              </strong>{" "}
              ({summary.issuedMonthCount}): {formatCurrency(summary.issuedMonthTotal)}
            </span>
            <span className="invoice-total-item">
              <strong>Issued in {selectedYear}</strong> ({summary.issuedYearCount}):{" "}
              {formatCurrency(summary.issuedYearTotal)}
            </span>
          </div>
        }
      />

      <div className="section-header-actions billing-page-actions">
        {canWrite ? (
          <Button
            disabled={generatingDrafts}
            onClick={async () => {
              setGeneratingDrafts(true);
              setGenerateMessage(null);
              try {
                const result = await invoicesApi.generateDrafts();
                setGenerateMessage(
                  result.count > 0
                    ? `Created ${result.count} draft invoice${result.count === 1 ? "" : "s"}.`
                    : "No new draft invoices. Either nothing is waiting to be invoiced yet, or invoices already exist for those periods."
                );
                await refreshAllInvoiceData();
              } catch (err) {
                setGenerateMessage(
                  err instanceof Error ? err.message : "Couldn’t create the draft invoices. Please try again."
                );
              } finally {
                setGeneratingDrafts(false);
              }
            }}
          >
            {generatingDrafts ? "Creating…" : "Create draft invoices"}
          </Button>
        ) : null}
        <Button
          variant="secondary"
          onClick={async () => {
            try {
              await invoicesApi.exportAllCsv();
            } catch (err) {
              setGenerateMessage(err instanceof Error ? err.message : "Couldn’t download the spreadsheet. Please try again.");
            }
          }}
        >
          Download spreadsheet (CSV)
        </Button>
        {canWrite ? <Button onClick={openCreateForm}>Create invoice</Button> : null}
      </div>

      {loadingInvoices ? (
        <EmptyState title="Loading invoices…" />
      ) : invoiceError ? (
        <EmptyState
          title="Couldn't load invoices"
          body={invoiceError}
          error
          primaryLabel="Retry invoices"
          onPrimary={() => void refreshInvoices()}
        />
      ) : null}

      <CollapsibleSection
        title={`Not yet invoiced (${visibleUnbilledLines.length})`}
        open={sectionVisibility.unbilled}
        onToggle={() => toggleSection("unbilled")}
        className="invoice-section-card"
      >
        <div className="invoice-section-body">
          <p className="invoice-section-copy">
            When you click <strong>Create draft invoices</strong>, these are added to each client&apos;s
            invoice once their billing period (weekly, biweekly or monthly) has ended. Credits are
            returned items.
            {propertyIdFilter ? " Filtered to the selected property." : ""}
          </p>
          {visibleUnbilledLines.length === 0 ? (
            <EmptyState
              title="Nothing is waiting to be invoiced"
            />
          ) : (
            <>
              <div className="invoice-summary-row">
                <span>Charges {formatCurrency(unbilledTotals.charges)}</span>
                <span>Credits {formatCurrency(unbilledTotals.credits)}</span>
                <span>Net {formatCurrency(unbilledTotals.net)}</span>
              </div>
              <div className="invoice-table-wrap">
                <table className="inventory-table invoice-data-table">
                  <thead>
                    <tr>
                      <th>Type</th>
                      <th>Client</th>
                      <th>Property</th>
                      <th>Item</th>
                      <th>Quantity</th>
                      <th>Amount</th>
                      <th>Date</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleUnbilledLines.map((line) => (
                      <tr key={line.id}>
                        <td>
                          <Badge tone={line.isCredit ? "warning" : "info"}>
                            {line.isCredit ? "Credit" : "Charge"}
                          </Badge>
                        </td>
                        <td>{line.property?.client?.name || "—"}</td>
                        <td>{line.property?.name || "—"}</td>
                        <td>{line.supplyItem?.name || line.sku?.name || "—"}</td>
                        <td>{formatQty(line.baseQtyDeployed)}</td>
                        <td className={line.isCredit ? "invoice-amount-negative" : undefined}>
                          {formatCurrency(Number(line.billBackAmount))}
                        </td>
                        <td>{formatCalendarDate(line.createdAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </CollapsibleSection>

      {!loadingInvoices && !invoiceError ? (
        <>
          <CollapsibleSection
            title="Invoiced by month"
            open={sectionVisibility.soldByMonth}
            onToggle={() => toggleSection("soldByMonth")}
            className="invoice-section-card sold-by-month-panel"
            controls={
              <div className="sold-by-month-controls">
                <FormField label="Year" className="month-picker-label">
                  {(inputProps) => (
                    <select
                      {...inputProps}
                      value={selectedYear}
                      onChange={(e) => setSelectedYear(Number(e.target.value))}
                      className="month-picker"
                    >
                      {years.map((year) => (
                        <option key={year} value={year}>
                          {year}
                        </option>
                      ))}
                    </select>
                  )}
                </FormField>
                <FormField label="Month" className="month-picker-label">
                  {(inputProps) => (
                    <select
                      {...inputProps}
                      value={selectedMonth}
                      onChange={(e) => setSelectedMonth(Number(e.target.value))}
                      className="month-picker"
                    >
                      {MONTH_NAMES.map((name, index) => (
                        <option key={name} value={index + 1}>
                          {name}
                        </option>
                      ))}
                    </select>
                  )}
                </FormField>
              </div>
            }
          >
            <div className="invoice-section-body">
              {soldByMonth.length === 0 ? (
                <EmptyState
                  title={`No invoices in ${MONTH_NAMES[selectedMonth - 1]} ${selectedYear}`}
                />
              ) : (
                <div className="sold-by-month-clients">
                  {soldByMonth.map(({ clientId, clientName, invoices: clientInvoices }) => (
                    <div key={clientId} className="sold-by-month-client">
                      <div className="sold-by-month-client-header">
                        <h4 className="sold-by-month-client-name">{clientName}</h4>
                        <span className="sold-by-month-client-total">
                          {formatCurrency(
                            clientInvoices.reduce((sum, invoice) => sum + invoice.total, 0),
                            clientInvoices[0]?.currency
                          )}
                        </span>
                      </div>
                      <div className="invoice-table-wrap">
                        <table className="inventory-table sold-items-table">
                          <thead>
                            <tr>
                              <th>Invoice</th>
                              <th>Billed on</th>
                              <th>Item</th>
                              <th>Quantity</th>
                              <th>Price each</th>
                              <th>Total</th>
                            </tr>
                          </thead>
                          <tbody>
                            {clientInvoices.flatMap((invoice) => {
                              const invoiceYearMonth = getUtcYearMonth(invoice.date);
                              return (invoice.items ?? []).map((item) => (
                                <tr key={`${invoice.id}-${item.id}`}>
                                  <td>
                                    <div className="invoice-table-primary">
                                      #{invoice.invoiceNumber}
                                    </div>
                                    <div className="invoice-table-secondary">
                                      {formatCurrency(invoice.total, invoice.currency)} ·{" "}
                                      {MONTH_NAMES[
                                        (invoiceYearMonth?.month ?? selectedMonth) - 1
                                      ]}{" "}
                                      {invoiceYearMonth?.year ?? selectedYear}
                                    </div>
                                  </td>
                                  <td>{formatCalendarDate(invoice.date)}</td>
                                  <td>{item.name}</td>
                                  <td>{formatQty(item.quantity)}</td>
                                  <td>{formatCurrency(item.unitPrice, invoice.currency)}</td>
                                  <td>{formatCurrency(item.total, invoice.currency)}</td>
                                </tr>
                              ));
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            title={`Active invoices (${invoiceData.active.total})`}
            open={sectionVisibility.activeInvoices}
            onToggle={() => toggleSection("activeInvoices")}
            className="invoice-section-card"
          >
            <div className="invoice-section-body">
              {activeInvoices.length === 0 ? (
                <EmptyState
                  title="No active invoices"
                  primaryLabel={canWrite ? "Create invoice" : undefined}
                  onPrimary={canWrite ? openCreateForm : undefined}
                />
              ) : (
                <>
                  <div className="invoice-table-wrap">
                    <table className="inventory-table invoice-data-table">
                      <thead>
                        <tr>
                          <th>Invoice</th>
                          <th>Date</th>
                          <th>Due date</th>
                          <th>Billing period</th>
                          <th>Total</th>
                          <th>Status</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>{renderInvoiceRows(activeInvoices)}</tbody>
                    </table>
                  </div>
                  {invoiceData.active.total > invoiceData.active.pageSize ? (
                    <div className="pagination-controls">
                      <Button
                        variant="secondary"
                        disabled={invoiceData.active.page <= 1 || loadingInvoices}
                        onClick={() => setActivePage((page) => Math.max(1, page - 1))}
                      >
                        Prev
                      </Button>
                      <span className="pagination-status">
                        Page {invoiceData.active.page} of {invoiceData.active.totalPages}
                      </span>
                      <Button
                        variant="secondary"
                        disabled={
                          invoiceData.active.page >= invoiceData.active.totalPages ||
                          loadingInvoices
                        }
                        onClick={() => setActivePage((page) => page + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </CollapsibleSection>

          <CollapsibleSection
            title={`Sent invoices (${invoiceData.sent.total})`}
            open={sectionVisibility.sentInvoices}
            onToggle={() => toggleSection("sentInvoices")}
            className="invoice-section-card"
          >
            <div className="invoice-section-body">
              {sentInvoices.length === 0 ? (
                <EmptyState
                  title="No sent invoices yet"
                />
              ) : (
                <>
                  <div className="invoice-table-wrap">
                    <table className="inventory-table invoice-data-table">
                      <thead>
                        <tr>
                          <th>Invoice</th>
                          <th>Date</th>
                          <th>Due date</th>
                          <th>Billing period</th>
                          <th>Total</th>
                          <th>Status</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>{renderInvoiceRows(sentInvoices)}</tbody>
                    </table>
                  </div>
                  {invoiceData.sent.total > invoiceData.sent.pageSize ? (
                    <div className="pagination-controls">
                      <Button
                        variant="secondary"
                        disabled={invoiceData.sent.page <= 1 || loadingInvoices}
                        onClick={() => setSentPage((page) => Math.max(1, page - 1))}
                      >
                        Prev
                      </Button>
                      <span className="pagination-status">
                        Page {invoiceData.sent.page} of {invoiceData.sent.totalPages}
                      </span>
                      <Button
                        variant="secondary"
                        disabled={
                          invoiceData.sent.page >= invoiceData.sent.totalPages ||
                          loadingInvoices
                        }
                        onClick={() => setSentPage((page) => page + 1)}
                      >
                        Next
                      </Button>
                    </div>
                  ) : null}
                </>
              )}
            </div>
          </CollapsibleSection>
        </>
      ) : null}
    </div>
  );
};
