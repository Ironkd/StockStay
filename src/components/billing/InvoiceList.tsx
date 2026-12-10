import React, { useMemo } from "react";
import { Badge, Button, Card, EmptyState, Icon, Tabs } from "../ui";
import type { TabItem } from "../ui";
import type { ClientInvoiceSummary, InvoiceStatusFilter } from "../../services/invoicesApi";
import type { Invoice } from "../../types";
import { formatCurrency } from "../../utils/format";
import { formatCalendarDate, getChargesCoveredLabel } from "./billingFormat";

type Props = {
  /** Loaded so far, already sorted by client. */
  invoices: Invoice[];
  /** Matching invoices across all pages. */
  total: number;
  clientSummaries: Record<string, ClientInvoiceSummary>;
  filter: InvoiceStatusFilter;
  onFilterChange: (filter: InvoiceStatusFilter) => void;
  loading?: boolean;
  canWrite: boolean;
  hasMore: boolean;
  onShowMore: () => void;
  onSend: (invoice: Invoice) => void;
  onEdit: (invoice: Invoice) => void;
  onDelete: (invoice: Invoice) => void;
  onDownload: (invoice: Invoice) => void;
  onInvoiceClient?: () => void;
};

const FILTERS: TabItem[] = [
  { key: "all", label: "All" },
  { key: "draft", label: "Drafts" },
  { key: "unpaid", label: "Unpaid" },
  { key: "paid", label: "Paid" },
];

const statusTone = (status: Invoice["status"]) => {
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

const statusLabel = (status: Invoice["status"]) => (status === "void" ? "VOIDED" : status.toUpperCase());

const EMPTY_TEXT: Record<InvoiceStatusFilter, string> = {
  all: "No invoices yet",
  draft: "No draft invoices",
  unpaid: "No unpaid invoices",
  paid: "No paid invoices yet",
};

/** All invoices in one list, grouped under each client, with a filter by status. */
export const InvoiceList: React.FC<Props> = ({
  invoices,
  total,
  clientSummaries,
  filter,
  onFilterChange,
  loading,
  canWrite,
  hasMore,
  onShowMore,
  onSend,
  onEdit,
  onDelete,
  onDownload,
  onInvoiceClient,
}) => {
  const groups = useMemo(() => {
    const byClient = new Map<string, { key: string; name: string; invoices: Invoice[] }>();
    for (const invoice of invoices) {
      const key = invoice.clientId || "none";
      const existing = byClient.get(key);
      if (existing) existing.invoices.push(invoice);
      else byClient.set(key, { key, name: invoice.clientName || "No client", invoices: [invoice] });
    }
    return Array.from(byClient.values());
  }, [invoices]);

  return (
    <Card className="invoice-section-card">
      <div className="ready-heading">
        <h3>Invoices{!loading ? ` (${total})` : ""}</h3>
      </div>
      <Tabs
        items={FILTERS}
        active={filter}
        onChange={(key) => onFilterChange(key as InvoiceStatusFilter)}
        className="invoice-filter-tabs"
      />

      <div className="invoice-section-body">
        {groups.length === 0 ? (
          <EmptyState
            title={loading ? "Loading invoices…" : EMPTY_TEXT[filter]}
            primaryLabel={!loading && filter === "all" && canWrite ? "Invoice a client" : undefined}
            onPrimary={!loading && filter === "all" && canWrite ? onInvoiceClient : undefined}
          />
        ) : (
          <div className="invoice-client-groups">
            {groups.map((group) => {
              const summary = clientSummaries[group.key];
              return (
                <section key={group.key} className="invoice-client-group" aria-label={group.name}>
                  <div className="invoice-client-group-header">
                    <h4 className="invoice-client-group-name">{group.name}</h4>
                    <span className="invoice-client-group-meta">
                      {summary
                        ? `${summary.count} ${summary.count === 1 ? "invoice" : "invoices"}`
                        : `${group.invoices.length} ${group.invoices.length === 1 ? "invoice" : "invoices"}`}
                      {summary && summary.unpaidCount > 0
                        ? ` · Unpaid ${formatCurrency(summary.unpaidTotal, group.invoices[0]?.currency)}`
                        : ""}
                    </span>
                  </div>
                  <div className="invoice-table-wrap">
                    <table className="inventory-table invoice-data-table">
                      <thead>
                        <tr>
                          <th>Invoice</th>
                          <th>Date</th>
                          <th>Due date</th>
                          <th>Total</th>
                          <th>Status</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.invoices.map((invoice) => {
                          const covered = getChargesCoveredLabel(invoice);
                          const finished = invoice.status === "paid" || invoice.status === "void";
                          return (
                            <tr key={invoice.id}>
                              <td>
                                <div className="invoice-table-primary">#{invoice.invoiceNumber}</div>
                                {covered ? <div className="invoice-table-secondary">{covered}</div> : null}
                              </td>
                              <td>{formatCalendarDate(invoice.date)}</td>
                              <td>{formatCalendarDate(invoice.dueDate)}</td>
                              <td>{formatCurrency(invoice.total, invoice.currency)}</td>
                              <td>
                                <Badge tone={statusTone(invoice.status)}>{statusLabel(invoice.status)}</Badge>
                              </td>
                              <td>
                                <div className="invoice-actions">
                                  {canWrite && invoice.status !== "sent" && !finished ? (
                                    <Button
                                      size="sm"
                                      className="invoice-send-button"
                                      onClick={() => onSend(invoice)}
                                      title="Email this invoice to your client (with PDF)"
                                    >
                                      Send
                                    </Button>
                                  ) : null}
                                  <button
                                    type="button"
                                    className="icon-button"
                                    onClick={() => onDownload(invoice)}
                                    title="Download as spreadsheet (CSV)"
                                    aria-label={`Download invoice ${invoice.invoiceNumber} as a spreadsheet (CSV)`}
                                  >
                                    <Icon name="download" size={16} />
                                  </button>
                                  {canWrite && !finished ? (
                                    <button
                                      type="button"
                                      className="icon-button"
                                      onClick={() => onEdit(invoice)}
                                      title="Edit"
                                      aria-label={`Edit invoice ${invoice.invoiceNumber}`}
                                    >
                                      <Icon name="edit" size={16} />
                                    </button>
                                  ) : null}
                                  {canWrite && invoice.status !== "void" ? (
                                    <button
                                      type="button"
                                      className="icon-button"
                                      onClick={() => onDelete(invoice)}
                                      title={invoice.status === "draft" ? "Delete" : "Void"}
                                      aria-label={`${invoice.status === "draft" ? "Delete" : "Void"} invoice ${invoice.invoiceNumber}`}
                                    >
                                      <Icon name="delete" size={16} />
                                    </button>
                                  ) : null}
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              );
            })}
          </div>
        )}

        {hasMore ? (
          <div className="pagination-controls">
            <span className="pagination-status">
              Showing {invoices.length} of {total}
            </span>
            <Button variant="secondary" disabled={loading} onClick={onShowMore}>
              Show more invoices
            </Button>
          </div>
        ) : null}
      </div>
    </Card>
  );
};
