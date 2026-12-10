import React from "react";
import { Button, Modal } from "../ui";
import type { Invoice } from "../../types";
import { formatCurrency, formatQty } from "../../utils/format";
import { formatCalendarDate, taxHeading } from "./billingFormat";

export type SenderBranding = {
  companyName: string;
  companyAddress: string;
  companyPhone: string;
  companyEmail: string;
};

type Props = {
  invoice: Invoice | null;
  branding: SenderBranding | null;
  /** Where it will go; empty when the client has no email yet. */
  recipientEmail: string;
  sending: boolean;
  onClose: () => void;
  onSend: () => void;
};

/** "This is what your client will get" with a Send button. */
export const SendPreviewModal: React.FC<Props> = ({ invoice, branding, recipientEmail, sending, onClose, onSend }) => (
  <Modal
    open={Boolean(invoice)}
    onClose={onClose}
    title={`Preview — Invoice from ${branding?.companyName ?? "you"}`}
    maxWidth="640px"
    busy={sending}
    className="modal-content invoice-send-preview-modal"
  >
    {invoice && (
      <div className="invoice-send-preview">
        <div className="invoice-preview-sheet">
          {branding && (branding.companyName || branding.companyAddress || branding.companyPhone || branding.companyEmail) ? (
            <div className="invoice-preview-block">
              <p className="invoice-preview-label">From</p>
              <p className="invoice-preview-copy">
                {branding.companyName}
                {branding.companyAddress
                  ? `\n${branding.companyAddress
                      .split(/\n/)
                      .filter((line) => line.trim())
                      .join("\n")}`
                  : ""}
                {branding.companyPhone ? `\nTel: ${branding.companyPhone}` : ""}
                {branding.companyEmail ? `\n${branding.companyEmail}` : ""}
              </p>
            </div>
          ) : null}

          <div className="invoice-preview-block">
            <p className="invoice-preview-label">Bill to</p>
            <p className="invoice-preview-copy invoice-preview-copy--strong">{invoice.clientName}</p>
          </div>

          <div className="invoice-preview-meta">
            <p>
              <strong>Invoice</strong> {invoice.invoiceNumber}
            </p>
            <p>
              <strong>Date:</strong> {formatCalendarDate(invoice.date)}
            </p>
            <p>
              <strong>Due date:</strong> {formatCalendarDate(invoice.dueDate)}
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
                {(invoice.items || []).map((item, index) => (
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

          <div className="invoice-preview-summary">
            <p>
              <strong>Subtotal:</strong> {formatCurrency(invoice.subtotal, invoice.currency)}
            </p>
            <p>
              <strong>{taxHeading(invoice)}:</strong> {formatCurrency(invoice.tax, invoice.currency)}
            </p>
            <p className="invoice-preview-total">
              <strong>Total:</strong> {formatCurrency(invoice.total, invoice.currency)}
            </p>
          </div>

          {invoice.notes && <p className="invoice-preview-notes">{invoice.notes}</p>}
        </div>

        <p className="invoice-preview-recipient">
          This will be sent to: <strong>{recipientEmail || "—"}</strong>
        </p>
        {!recipientEmail && (
          <p className="form-banner error">No email for this client. Add an email in Clients before sending.</p>
        )}
        <div className="form-actions">
          <Button variant="secondary" onClick={onClose} disabled={sending}>
            Cancel
          </Button>
          <Button onClick={onSend} disabled={sending || !recipientEmail}>
            {sending ? "Sending…" : `Send to ${recipientEmail || "client"}`}
          </Button>
        </div>
      </div>
    )}
  </Modal>
);
