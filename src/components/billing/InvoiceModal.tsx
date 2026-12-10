import React, { useEffect, useMemo, useRef, useState } from "react";
import { Badge, Button, FormField, Icon, Modal } from "../ui";
import { ApiError } from "../../config/api";
import { invoicesApi } from "../../services/invoicesApi";
import type { Client, Invoice, ReadyToInvoiceGroup } from "../../types";
import { formatCurrency } from "../../utils/format";
import { DEFAULT_DUE_DAYS, addDaysIso, formatCalendarDate, taxHeading, todayIso } from "./billingFormat";

type ExtraLine = { key: string; description: string; quantity: string; unitPrice: string };

type Props = {
  open: boolean;
  onClose: () => void;
  clients: Client[];
  /** What's waiting to be invoiced, per client. */
  groups: ReadyToInvoiceGroup[];
  /** Start with this client chosen (from a client's "Invoice now"). */
  initialClientId?: string | null;
  /** Start with only this property's charges ticked (from a link on a property page). */
  initialPropertyId?: string;
  /** `review` is true for "Save and review to send". */
  onCreated: (invoice: Invoice, options: { review: boolean }) => void;
  /** The server said some charges are already invoiced: refresh what's waiting. */
  onStale?: () => void;
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const isBlankLine = (l: ExtraLine) => !l.description.trim() && !l.unitPrice.trim() && (l.quantity.trim() === "" || l.quantity === "1");

/** The form for making an invoice right now: pick a client, tick charges, add lines, save a draft. */
export const InvoiceModal: React.FC<Props> = (props) => {
  if (!props.open) return null;
  return (
    <Modal open onClose={props.onClose} title="Invoice a client" maxWidth="960px">
      <InvoiceForm {...props} />
    </Modal>
  );
};

const InvoiceForm: React.FC<Props> = ({
  onClose,
  clients,
  groups,
  initialClientId,
  initialPropertyId,
  onCreated,
  onStale,
}) => {
  const groupFor = (clientId: string) => groups.find((g) => g.client?.id === clientId);
  const clientDefaults = (clientId: string) => {
    const client = groups.find((g) => g.client?.id === clientId)?.client ?? clients.find((c) => c.id === clientId);
    return {
      taxRate: client?.taxRate != null ? String(client.taxRate) : "",
      taxLabel: client?.taxLabel ?? "",
    };
  };
  const initialSelection = (clientId: string, propertyId?: string) =>
    new Set(
      (groupFor(clientId)?.lines ?? [])
        .filter((line) => !propertyId || line.property?.id === propertyId)
        .map((line) => line.id)
    );

  const startClient = initialClientId ?? "";
  const [clientId, setClientId] = useState(startClient);
  const [invoiceNumber, setInvoiceNumber] = useState("");
  const numberTouched = useRef(false);
  const [date, setDate] = useState(todayIso());
  const [dueDate, setDueDate] = useState(addDaysIso(todayIso(), DEFAULT_DUE_DAYS));
  const dueTouched = useRef(false);
  const [taxRate, setTaxRate] = useState(clientDefaults(startClient).taxRate);
  const [taxLabel, setTaxLabel] = useState(clientDefaults(startClient).taxLabel);
  const [selected, setSelected] = useState<Set<string>>(() => initialSelection(startClient, initialPropertyId));
  const [extraLines, setExtraLines] = useState<ExtraLine[]>([]);
  const [notes, setNotes] = useState("");
  const [saving, setSaving] = useState(false);
  const [banner, setBanner] = useState<string | null>(null);
  const [numberError, setNumberError] = useState<string | undefined>();
  const [lineErrors, setLineErrors] = useState<Record<string, string>>({});

  // The number is filled in for you; only a number you change is sent.
  useEffect(() => {
    let cancelled = false;
    invoicesApi
      .nextNumber()
      .then((next) => {
        if (!cancelled && !numberTouched.current) setInvoiceNumber(next);
      })
      .catch(() => {
        /* The server picks a number when saving, so a failed suggestion is harmless. */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const group = clientId ? groupFor(clientId) : undefined;
  const lines = useMemo(() => group?.lines ?? [], [group]);

  const chooseClient = (id: string) => {
    setClientId(id);
    const defaults = clientDefaults(id);
    setTaxRate(defaults.taxRate);
    setTaxLabel(defaults.taxLabel);
    setSelected(initialSelection(id));
    setBanner(null);
  };

  const changeDate = (value: string) => {
    setDate(value);
    if (!dueTouched.current && value) setDueDate(addDaysIso(value, DEFAULT_DUE_DAYS));
  };

  const toggleLine = (id: string) =>
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allTicked = lines.length > 0 && lines.every((l) => selected.has(l.id));
  const toggleAll = () => setSelected(allTicked ? new Set() : new Set(lines.map((l) => l.id)));

  const addExtraLine = () =>
    setExtraLines((prev) => [...prev, { key: crypto.randomUUID(), description: "", quantity: "1", unitPrice: "" }]);
  const updateExtraLine = (key: string, patch: Partial<ExtraLine>) =>
    setExtraLines((prev) => prev.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const removeExtraLine = (key: string) => setExtraLines((prev) => prev.filter((l) => l.key !== key));

  const totals = useMemo(() => {
    let subtotal = 0;
    for (const line of lines) {
      if (selected.has(line.id)) subtotal += Number(line.billBackAmount) || 0;
    }
    for (const extra of extraLines) {
      subtotal += round2((Number(extra.quantity) || 0) * (Number(extra.unitPrice) || 0));
    }
    subtotal = round2(subtotal);
    const rate = Number(taxRate);
    const tax = Number.isFinite(rate) && rate > 0 ? round2((subtotal * rate) / 100) : 0;
    return { subtotal, tax, total: round2(subtotal + tax) };
  }, [lines, selected, extraLines, taxRate]);

  const rateNumber = Number(taxRate);
  const taxRateInvalid = taxRate.trim() !== "" && (!Number.isFinite(rateNumber) || rateNumber < 0 || rateNumber > 100);

  const save = async (review: boolean) => {
    setBanner(null);
    setNumberError(undefined);
    setLineErrors({});

    if (!clientId) {
      setBanner("Choose a client to invoice.");
      return;
    }
    if (taxRateInvalid) {
      setBanner("Tax rate must be a number between 0 and 100.");
      return;
    }

    const typed = extraLines.filter((l) => !isBlankLine(l));
    const errors: Record<string, string> = {};
    for (const line of typed) {
      if (!line.description.trim()) errors[line.key] = "Add a description.";
      else if (!(Number(line.quantity) > 0)) errors[line.key] = "Quantity must be above zero.";
      else if (line.unitPrice.trim() === "" || !Number.isFinite(Number(line.unitPrice))) errors[line.key] = "Add a price.";
    }
    if (Object.keys(errors).length > 0) {
      setLineErrors(errors);
      return;
    }
    if (selected.size === 0 && typed.length === 0) {
      setBanner("Tick at least one charge or add a line to invoice.");
      return;
    }

    setSaving(true);
    try {
      const invoice = await invoicesApi.createFromCharges({
        clientId,
        replenishmentLineIds: Array.from(selected),
        customLines: typed.map((l) => ({
          description: l.description.trim(),
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitPrice),
        })),
        date,
        dueDate,
        taxRate: taxRate.trim() === "" ? "" : Number(taxRate),
        taxLabel: taxLabel.trim(),
        invoiceNumber: numberTouched.current && invoiceNumber.trim() ? invoiceNumber.trim() : undefined,
        notes,
      });
      onCreated(invoice, { review });
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined;
      const message = error instanceof Error ? error.message : "Couldn’t create the invoice. Please try again.";
      if (code === "DUPLICATE_INVOICE_NUMBER") {
        setNumberError(message);
      } else {
        setBanner(message);
        if (code === "CHARGES_ALREADY_INVOICED") onStale?.();
      }
    } finally {
      setSaving(false);
    }
  };

  const sortedClients = useMemo(() => [...clients].sort((a, b) => a.name.localeCompare(b.name)), [clients]);
  const clientsWaiting = new Set(groups.map((g) => g.client?.id).filter(Boolean));

  return (
    <form
      className="stacked-form"
      onSubmit={(e) => {
        e.preventDefault();
        void save(false);
      }}
    >
      {banner ? (
        <p className="form-banner error" role="alert">
          {banner}
        </p>
      ) : null}

      <div className="form-grid invoice-form-grid">
        <FormField label="Client" required>
          {(inputProps) => (
            <select {...inputProps} value={clientId} onChange={(e) => chooseClient(e.target.value)} required>
              <option value="">Select a client</option>
              {sortedClients.map((client) => (
                <option key={client.id} value={client.id}>
                  {client.name}
                  {clientsWaiting.has(client.id) ? " (charges waiting)" : ""}
                </option>
              ))}
            </select>
          )}
        </FormField>
        <FormField
          label="Invoice number"
          help="Filled in for you. Change it only if you use your own numbering."
          error={numberError}
        >
          {(inputProps) => (
            <input
              {...inputProps}
              type="text"
              value={invoiceNumber}
              onChange={(e) => {
                numberTouched.current = true;
                setInvoiceNumber(e.target.value);
                setNumberError(undefined);
              }}
            />
          )}
        </FormField>
        <FormField label="Invoice date" required>
          {(inputProps) => (
            <input {...inputProps} type="date" value={date} onChange={(e) => changeDate(e.target.value)} required />
          )}
        </FormField>
        <FormField label="Due date" required>
          {(inputProps) => (
            <input
              {...inputProps}
              type="date"
              value={dueDate}
              onChange={(e) => {
                dueTouched.current = true;
                setDueDate(e.target.value);
              }}
              required
            />
          )}
        </FormField>
        <FormField
          label="Tax rate (%)"
          help={
            clientId
              ? "From this client’s settings. Change it here for this invoice only."
              : "Pick a client and their tax rate fills in here."
          }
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
              onChange={(e) => setTaxRate(e.target.value)}
            />
          )}
        </FormField>
        <FormField label="Tax name (optional)" help="Shown on the invoice, like “HST (13%)”.">
          {(inputProps) => (
            <input
              {...inputProps}
              type="text"
              maxLength={20}
              placeholder="e.g. HST"
              value={taxLabel}
              onChange={(e) => setTaxLabel(e.target.value)}
            />
          )}
        </FormField>
      </div>

      <div className="invoice-items-section">
        <div className="invoice-items-heading">
          <div>
            <h4>Charges to include</h4>
            <p>Untick anything you want to leave for a later invoice.</p>
          </div>
        </div>
        {!clientId ? (
          <p className="invoice-section-copy">Choose a client to see the charges waiting for them.</p>
        ) : lines.length === 0 ? (
          <p className="invoice-section-copy">
            Nothing is waiting for this client right now. You can still add your own lines below.
          </p>
        ) : (
          <div className="invoice-table-wrap">
            <table className="inventory-table invoice-line-items-table">
              <thead>
                <tr>
                  <th>
                    <input
                      type="checkbox"
                      checked={allTicked}
                      onChange={toggleAll}
                      aria-label="Include all charges"
                    />
                  </th>
                  <th>Type</th>
                  <th>Property</th>
                  <th>Item</th>
                  <th>Date</th>
                  <th>Amount</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((line) => {
                  const item = line.supplyItem?.name || line.sku?.name || "Item";
                  return (
                    <tr key={line.id}>
                      <td>
                        <input
                          type="checkbox"
                          checked={selected.has(line.id)}
                          onChange={() => toggleLine(line.id)}
                          aria-label={`Include ${item} at ${line.property?.name ?? "property"}`}
                        />
                      </td>
                      <td>
                        <Badge tone={line.isCredit ? "warning" : "info"}>{line.isCredit ? "Credit" : "Charge"}</Badge>
                      </td>
                      <td>{line.property?.name || "—"}</td>
                      <td>{item}</td>
                      <td>{formatCalendarDate(line.createdAt)}</td>
                      <td className={line.isCredit ? "invoice-amount-negative" : undefined}>
                        {formatCurrency(Number(line.billBackAmount))}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="invoice-items-section">
        <div className="invoice-items-heading">
          <div>
            <h4>Your own lines</h4>
            <p>Add anything else to bill, like a cleaning fee.</p>
          </div>
          <Button variant="secondary" size="sm" onClick={addExtraLine}>
            Add a line
          </Button>
        </div>
        {extraLines.map((line, index) => (
          <div key={line.key} className="invoice-extra-line">
            <FormField label="Description" error={lineErrors[line.key]}>
              {(inputProps) => (
                <input
                  {...inputProps}
                  type="text"
                  placeholder="e.g. Cleaning fee"
                  aria-label={`Line ${index + 1} description`}
                  value={line.description}
                  onChange={(e) => updateExtraLine(line.key, { description: e.target.value })}
                />
              )}
            </FormField>
            <FormField label="Quantity">
              {(inputProps) => (
                <input
                  {...inputProps}
                  type="number"
                  min={0}
                  step="any"
                  aria-label={`Line ${index + 1} quantity`}
                  value={line.quantity}
                  onChange={(e) => updateExtraLine(line.key, { quantity: e.target.value })}
                />
              )}
            </FormField>
            <FormField label="Price each">
              {(inputProps) => (
                <input
                  {...inputProps}
                  type="number"
                  step="any"
                  aria-label={`Line ${index + 1} price each`}
                  value={line.unitPrice}
                  onChange={(e) => updateExtraLine(line.key, { unitPrice: e.target.value })}
                />
              )}
            </FormField>
            <button
              type="button"
              className="icon-button invoice-extra-line-remove"
              onClick={() => removeExtraLine(line.key)}
              aria-label={`Remove line ${index + 1}`}
            >
              <Icon name="delete" size={16} />
            </button>
          </div>
        ))}

        <div className="invoice-totals">
          <div>
            <strong>Subtotal:</strong> {formatCurrency(totals.subtotal)}
          </div>
          <div>
            <strong>{taxHeading({ taxLabel, taxRate: taxRateInvalid ? 0 : rateNumber })}:</strong>{" "}
            {formatCurrency(totals.tax)}
          </div>
          <div className="invoice-total">
            <strong>Total:</strong> {formatCurrency(totals.total)}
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
        <Button variant="secondary" type="submit" disabled={saving}>
          {saving ? "Saving…" : "Save draft"}
        </Button>
        <Button disabled={saving} onClick={() => void save(true)}>
          Save and review to send
        </Button>
      </div>
    </form>
  );
};
