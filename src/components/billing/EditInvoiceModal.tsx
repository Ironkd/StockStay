import React, { useState } from "react";
import { Button, FormField, Modal } from "../ui";
import { invoicesApi } from "../../services/invoicesApi";
import type { Invoice } from "../../types";
import { formatCurrency, formatQty } from "../../utils/format";
import { taxHeading } from "./billingFormat";

type Props = {
  invoice: Invoice | null;
  onClose: () => void;
  onSaved: (updated: Invoice, previous: Invoice) => void;
};

const statusOptionsFor = (status: Invoice["status"]) => {
  switch (status) {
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
      return [{ value: status, label: status === "paid" ? "Paid" : "Voided" }];
  }
};

/** Change an invoice's dates, tax, notes or status. What's on it stays as it was made. */
export const EditInvoiceModal: React.FC<Props> = ({ invoice, onClose, onSaved }) => {
  if (!invoice) return null;
  return (
    <Modal open onClose={onClose} title="Edit invoice" maxWidth="760px">
      <EditForm invoice={invoice} onClose={onClose} onSaved={onSaved} />
    </Modal>
  );
};

const EditForm: React.FC<{ invoice: Invoice; onClose: () => void; onSaved: Props["onSaved"] }> = ({
  invoice,
  onClose,
  onSaved,
}) => {
  const [date, setDate] = useState(invoice.date);
  const [dueDate, setDueDate] = useState(invoice.dueDate);
  const [taxRate, setTaxRate] = useState(invoice.taxRate ? String(invoice.taxRate) : "");
  const [taxLabel, setTaxLabel] = useState(invoice.taxLabel ?? "");
  const [status, setStatus] = useState<Invoice["status"]>(invoice.status);
  const [notes, setNotes] = useState(invoice.notes ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isDraft = invoice.status === "draft";
  const rate = Number(taxRate);
  const taxRateInvalid = taxRate.trim() !== "" && (!Number.isFinite(rate) || rate < 0 || rate > 100);
  const subtotal = Number(invoice.subtotal) || 0;
  // percent × dollars, rounded to the cent
  const tax = isDraft ? Math.round((taxRateInvalid ? 0 : rate || 0) * subtotal) / 100 : Number(invoice.tax) || 0;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (taxRateInvalid) {
      setError("Tax rate must be a number between 0 and 100.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const updated = await invoicesApi.update(invoice.id, {
        date,
        dueDate,
        status,
        notes,
        ...(isDraft ? { taxRate: taxRate.trim() === "" ? 0 : Number(taxRate), taxLabel: taxLabel.trim() } : {}),
      });
      onSaved(updated, invoice);
    } catch (err) {
      setError(err instanceof Error ? err.message : "There was a problem saving this invoice. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <form onSubmit={handleSubmit} className="stacked-form">
      {invoice.status === "sent" ? (
        <p className="form-banner error">
          This invoice has already been emailed. Saving changes won’t email the client again.
        </p>
      ) : null}
      {error ? (
        <p className="form-banner error" role="alert">
          {error}
        </p>
      ) : null}

      <p className="invoice-section-copy">
        <strong>#{invoice.invoiceNumber}</strong> for <strong>{invoice.clientName}</strong>
      </p>

      <div className="form-grid invoice-form-grid">
        <FormField label="Invoice date" required>
          {(inputProps) => (
            <input {...inputProps} type="date" value={date} onChange={(e) => setDate(e.target.value)} required />
          )}
        </FormField>
        <FormField label="Due date" required>
          {(inputProps) => (
            <input {...inputProps} type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} required />
          )}
        </FormField>
        <FormField
          label="Tax rate (%)"
          help={isDraft ? undefined : "The tax can only be changed while the invoice is a draft."}
          error={taxRateInvalid ? "Enter a number between 0 and 100." : undefined}
        >
          {(inputProps) => (
            <input
              {...inputProps}
              type="number"
              step="any"
              min={0}
              max={100}
              inputMode="decimal"
              value={taxRate}
              disabled={!isDraft}
              onChange={(e) => setTaxRate(e.target.value)}
            />
          )}
        </FormField>
        <FormField label="Tax name (optional)">
          {(inputProps) => (
            <input
              {...inputProps}
              type="text"
              maxLength={20}
              placeholder="e.g. HST"
              value={taxLabel}
              disabled={!isDraft}
              onChange={(e) => setTaxLabel(e.target.value)}
            />
          )}
        </FormField>
        <FormField label="Status" help="A draft hasn’t been sent to the client yet.">
          {(inputProps) => (
            <select
              {...inputProps}
              value={status}
              onChange={(e) => setStatus(e.target.value as Invoice["status"])}
              disabled={invoice.status === "paid" || invoice.status === "void"}
            >
              {statusOptionsFor(invoice.status).map((option) => (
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
            <h4>What’s on this invoice</h4>
            <p>
              {isDraft
                ? "To change what’s on this invoice, delete the draft and invoice again. The charges go back to Ready to invoice."
                : "These can’t be changed once an invoice has been sent."}
            </p>
          </div>
        </div>
        <div className="invoice-table-wrap">
          <table className="inventory-table invoice-line-items-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Quantity</th>
                <th>Price each</th>
                <th>Total</th>
              </tr>
            </thead>
            <tbody>
              {(invoice.items ?? []).map((item, index) => (
                <tr key={item.id ?? `${item.name}-${index}`}>
                  <td>{item.name}</td>
                  <td>{formatQty(item.quantity)}</td>
                  <td>{formatCurrency(item.unitPrice, invoice.currency)}</td>
                  <td>{formatCurrency(item.total, invoice.currency)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="invoice-totals">
          <div>
            <strong>Subtotal:</strong> {formatCurrency(subtotal, invoice.currency)}
          </div>
          <div>
            <strong>{taxHeading({ taxLabel, taxRate: taxRateInvalid ? 0 : rate })}:</strong>{" "}
            {formatCurrency(tax, invoice.currency)}
          </div>
          <div className="invoice-total">
            <strong>Total:</strong> {formatCurrency(subtotal + tax, invoice.currency)}
          </div>
        </div>
      </div>

      <FormField label="Notes" className="notes-field">
        {(inputProps) => <textarea {...inputProps} value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} />}
      </FormField>

      <div className="form-actions">
        <Button variant="secondary" onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <Button type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save changes"}
        </Button>
      </div>
    </form>
  );
};
