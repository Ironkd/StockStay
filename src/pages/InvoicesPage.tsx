import React, { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { useAuth } from "../contexts/useAuth";
import { useToast } from "../contexts/useToast";
import { useClients } from "../hooks/useClients";
import { Button, ConfirmDialog, EmptyState, SectionHeader } from "../components/ui";
import { EditInvoiceModal } from "../components/billing/EditInvoiceModal";
import { InvoiceList } from "../components/billing/InvoiceList";
import { InvoiceModal } from "../components/billing/InvoiceModal";
import { InvoicedByMonth } from "../components/billing/InvoicedByMonth";
import { ReadyToInvoice } from "../components/billing/ReadyToInvoice";
import { SendPreviewModal, type SenderBranding } from "../components/billing/SendPreviewModal";
import { MONTH_NAMES } from "../components/billing/billingFormat";
import {
  invoicesApi,
  type ClientInvoiceSummary,
  type InvoiceListSummary,
  type InvoiceStatusFilter,
} from "../services/invoicesApi";
import { teamApi } from "../services/teamApi";
import type { Invoice, ReadyToInvoiceGroup } from "../types";
import { formatCurrency } from "../utils/format";

const PAGE_SIZE = 25;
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

type InvoiceListData = {
  invoices: Invoice[];
  total: number;
  clientSummaries: Record<string, ClientInvoiceSummary>;
  soldByMonth: Invoice[];
  summary: InvoiceListSummary;
};

const EMPTY_LIST: InvoiceListData = {
  invoices: [],
  total: 0,
  clientSummaries: {},
  soldByMonth: [],
  summary: EMPTY_SUMMARY,
};

const errorMessage = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

export const InvoicesPage: React.FC = () => {
  const { canWrite } = useAuth();
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const propertyIdFilter = searchParams.get("propertyId") || "";
  const { clients } = useClients();

  const [data, setData] = useState<InvoiceListData>(EMPTY_LIST);
  const [loadingInvoices, setLoadingInvoices] = useState(true);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [filter, setFilter] = useState<InvoiceStatusFilter>("all");
  const now = new Date();
  const [selectedYear, setSelectedYear] = useState(now.getUTCFullYear());
  const [selectedMonth, setSelectedMonth] = useState(now.getUTCMonth() + 1);
  const [monthOpen, setMonthOpen] = useState(true);
  /** How many pages of invoices are showing ("Show more invoices" adds one). */
  const pagesShown = useRef(1);

  const [groups, setGroups] = useState<ReadyToInvoiceGroup[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(true);
  const [groupsError, setGroupsError] = useState<string | null>(null);

  const [invoiceModal, setInvoiceModal] = useState<{ clientId: string | null } | null>(null);
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Invoice | null>(null);
  const [sendPreviewInvoice, setSendPreviewInvoice] = useState<Invoice | null>(null);
  const [sendingInvoice, setSendingInvoice] = useState(false);
  const [senderBranding, setSenderBranding] = useState<SenderBranding | null>(null);

  const refreshInvoices = useCallback(async () => {
    setLoadingInvoices(true);
    try {
      const pages = pagesShown.current;
      const base = { status: filter, pageSize: PAGE_SIZE, month: selectedMonth, year: selectedYear };
      const first = await invoicesApi.getPaginatedList({ ...base, page: 1 });
      const wanted = Math.min(pages, first.list.totalPages);
      const rest = await Promise.all(
        Array.from({ length: Math.max(0, wanted - 1) }, (_, i) =>
          invoicesApi.getPaginatedList({ ...base, page: i + 2 })
        )
      );
      pagesShown.current = Math.max(1, wanted);
      setData({
        invoices: [first, ...rest].flatMap((response) => response.list.invoices),
        total: first.list.total,
        clientSummaries: first.clientSummaries,
        soldByMonth: first.soldByMonth,
        summary: first.summary,
      });
      setInvoiceError(null);
    } catch (error) {
      setInvoiceError(errorMessage(error, "Couldn’t load your invoices. Please try again."));
      setData(EMPTY_LIST);
    } finally {
      setLoadingInvoices(false);
    }
  }, [filter, selectedMonth, selectedYear]);

  const refreshGroups = useCallback(async () => {
    try {
      setGroups(await invoicesApi.getReadyToInvoice());
      setGroupsError(null);
    } catch (error) {
      setGroups([]);
      setGroupsError(errorMessage(error, "Please try again."));
    } finally {
      setLoadingGroups(false);
    }
  }, []);

  const refreshAll = useCallback(async () => {
    await Promise.all([refreshInvoices(), refreshGroups()]);
  }, [refreshInvoices, refreshGroups]);

  // A new filter or month starts again from the first page
  useEffect(() => {
    pagesShown.current = 1;
    void refreshInvoices();
  }, [refreshInvoices]);

  useEffect(() => {
    void refreshGroups();
  }, [refreshGroups]);

  // Coming back to this tab: charges or invoices may have changed elsewhere
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refreshAll();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [refreshAll]);

  useEffect(() => {
    let cancelled = false;
    teamApi
      .getTeam()
      .then((response) => {
        if (cancelled) return;
        const team = response.team;
        const style = team.invoiceStyle ?? {};
        setSenderBranding({
          companyName: (style.companyName ?? team.name ?? "Stock Stay").trim() || team.name || "Stock Stay",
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

  const showMore = () => {
    pagesShown.current += 1;
    void refreshInvoices();
  };

  const handleCreated = (invoice: Invoice, { review }: { review: boolean }) => {
    setInvoiceModal(null);
    toast.success(`Invoice #${invoice.invoiceNumber} saved as a draft.`);
    void refreshAll();
    if (review) setSendPreviewInvoice(invoice);
  };

  const handleSaved = (updated: Invoice, previous: Invoice) => {
    setEditingInvoice(null);
    void refreshAll();
    toast.success(
      previous.status === "sent"
        ? `Invoice updated. ${previous.clientName} was not re-emailed automatically.`
        : "Invoice updated"
    );
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    try {
      const result = await invoicesApi.delete(deleteTarget.id);
      await refreshAll();
      toast.success(result?.message || "Invoice deleted");
    } catch (error) {
      toast.error(errorMessage(error, "Couldn’t delete the invoice. Please try again."));
    } finally {
      setDeleteTarget(null);
    }
  };

  const previewClientEmail = sendPreviewInvoice
    ? clients.find((client) => client.id === sendPreviewInvoice.clientId)?.email?.trim() || ""
    : "";

  const handleSendConfirm = async () => {
    if (!sendPreviewInvoice) return;
    if (!previewClientEmail) {
      toast.error("No email address for this client. Add an email in Clients before sending.");
      return;
    }
    setSendingInvoice(true);
    try {
      await invoicesApi.send(sendPreviewInvoice.id);
      await refreshAll();
      setSendPreviewInvoice(null);
      toast.success(`Invoice #${sendPreviewInvoice.invoiceNumber} sent to ${previewClientEmail}.`);
    } catch (error) {
      toast.error(errorMessage(error, "Couldn’t send the invoice. Please try again."));
    } finally {
      setSendingInvoice(false);
    }
  };

  const downloadOne = (invoice: Invoice) =>
    invoicesApi
      .exportCsv(invoice.id, invoice.invoiceNumber)
      .catch((error) => toast.error(errorMessage(error, "Couldn’t download the spreadsheet. Please try again.")));

  const downloadAll = () =>
    invoicesApi
      .exportAllCsv()
      .catch((error) => toast.error(errorMessage(error, "Couldn’t download the spreadsheet. Please try again.")));

  const summary = data.summary;
  const deleteIsDraft = deleteTarget?.status === "draft";

  return (
    <div className="invoices-page">
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title={deleteIsDraft ? "Delete draft invoice" : "Void invoice"}
        message={
          deleteTarget
            ? deleteIsDraft
              ? `Delete invoice #${deleteTarget.invoiceNumber}? Its charges go back to Ready to invoice.`
              : `Void invoice #${deleteTarget.invoiceNumber}? It stays on record as voided, and its charges go back to Ready to invoice.`
            : ""
        }
        confirmLabel={deleteIsDraft ? "Delete" : "Void"}
        danger
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />

      <InvoiceModal
        open={invoiceModal !== null}
        onClose={() => setInvoiceModal(null)}
        clients={clients}
        groups={groups}
        initialClientId={invoiceModal?.clientId ?? null}
        initialPropertyId={propertyIdFilter || undefined}
        onCreated={handleCreated}
        onStale={() => void refreshGroups()}
      />

      <EditInvoiceModal invoice={editingInvoice} onClose={() => setEditingInvoice(null)} onSaved={handleSaved} />

      <SendPreviewModal
        invoice={sendPreviewInvoice}
        branding={senderBranding}
        recipientEmail={previewClientEmail}
        sending={sendingInvoice}
        onClose={() => setSendPreviewInvoice(null)}
        onSend={() => void handleSendConfirm()}
      />

      <SectionHeader
        title="Billing"
        actions={
          <div className="invoice-totals-bar">
            <span className="invoice-total-item" title="Drafts haven’t been sent to the client yet">
              <strong>Drafts</strong> ({summary.draftCount}): {formatCurrency(summary.draftTotal)}
            </span>
            <span className="invoice-total-item">
              <strong>Unpaid</strong> (sent + overdue, {summary.outstandingCount}):{" "}
              {formatCurrency(summary.outstandingTotal)}
            </span>
            <span className="invoice-total-item">
              <strong>Overdue</strong> ({summary.overdueCount}): {formatCurrency(summary.overdueTotal)}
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
        {canWrite ? <Button onClick={() => setInvoiceModal({ clientId: null })}>Invoice a client</Button> : null}
        <Button variant="secondary" onClick={() => void downloadAll()}>
          Download spreadsheet (CSV)
        </Button>
      </div>

      {propertyIdFilter ? (
        <p className="invoice-section-copy">
          Showing charges for one property.{" "}
          <button type="button" className="link-button" onClick={() => setSearchParams({})}>
            Show all
          </button>
        </p>
      ) : null}

      <ReadyToInvoice
        groups={groups}
        loading={loadingGroups}
        error={groupsError}
        onRetry={() => void refreshGroups()}
        canWrite={canWrite}
        propertyId={propertyIdFilter || undefined}
        onInvoiceNow={(clientId) => setInvoiceModal({ clientId })}
      />

      {invoiceError ? (
        <EmptyState
          title="Couldn’t load invoices"
          body={invoiceError}
          error
          primaryLabel="Try again"
          onPrimary={() => void refreshInvoices()}
        />
      ) : (
        <InvoiceList
          invoices={data.invoices}
          total={data.total}
          clientSummaries={data.clientSummaries}
          filter={filter}
          onFilterChange={setFilter}
          loading={loadingInvoices}
          canWrite={canWrite}
          hasMore={data.total > data.invoices.length}
          onShowMore={showMore}
          onSend={setSendPreviewInvoice}
          onEdit={setEditingInvoice}
          onDelete={setDeleteTarget}
          onDownload={(invoice) => void downloadOne(invoice)}
          onInvoiceClient={() => setInvoiceModal({ clientId: null })}
        />
      )}

      {!invoiceError ? (
        <InvoicedByMonth
          invoices={data.soldByMonth}
          year={selectedYear}
          month={selectedMonth}
          onYearChange={setSelectedYear}
          onMonthChange={setSelectedMonth}
          open={monthOpen}
          onToggle={() => setMonthOpen((open) => !open)}
        />
      ) : null}
    </div>
  );
};
