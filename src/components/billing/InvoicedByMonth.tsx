import React, { useMemo } from "react";
import { EmptyState, FormField } from "../ui";
import type { Invoice } from "../../types";
import { formatCurrency, formatQty } from "../../utils/format";
import { CollapsibleSection } from "./CollapsibleSection";
import { MONTH_NAMES, formatCalendarDate, getUtcYearMonth } from "./billingFormat";

type Props = {
  invoices: Invoice[];
  year: number;
  month: number;
  onYearChange: (year: number) => void;
  onMonthChange: (month: number) => void;
  open: boolean;
  onToggle: () => void;
};

/** What was invoiced in one month, grouped by client. */
export const InvoicedByMonth: React.FC<Props> = ({
  invoices,
  year,
  month,
  onYearChange,
  onMonthChange,
  open,
  onToggle,
}) => {
  const years = useMemo(() => {
    const currentYear = new Date().getUTCFullYear();
    const list: number[] = [];
    for (let i = currentYear - 5; i <= currentYear + 5; i += 1) list.push(i);
    return list;
  }, []);

  const byClient = useMemo(() => {
    const map = new Map<string, { clientName: string; invoices: Invoice[] }>();
    for (const invoice of invoices) {
      const existing = map.get(invoice.clientId);
      if (existing) existing.invoices.push(invoice);
      else map.set(invoice.clientId, { clientName: invoice.clientName, invoices: [invoice] });
    }
    return Array.from(map.entries()).map(([clientId, data]) => ({ clientId, ...data }));
  }, [invoices]);

  return (
    <CollapsibleSection
      title="Invoiced by month"
      open={open}
      onToggle={onToggle}
      className="invoice-section-card sold-by-month-panel"
      controls={
        <div className="sold-by-month-controls">
          <FormField label="Year" className="month-picker-label">
            {(inputProps) => (
              <select
                {...inputProps}
                value={year}
                onChange={(e) => onYearChange(Number(e.target.value))}
                className="month-picker"
              >
                {years.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <FormField label="Month" className="month-picker-label">
            {(inputProps) => (
              <select
                {...inputProps}
                value={month}
                onChange={(e) => onMonthChange(Number(e.target.value))}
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
        {byClient.length === 0 ? (
          <EmptyState title={`No invoices in ${MONTH_NAMES[month - 1]} ${year}`} />
        ) : (
          <div className="sold-by-month-clients">
            {byClient.map(({ clientId, clientName, invoices: clientInvoices }) => (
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
                        const yearMonth = getUtcYearMonth(invoice.date);
                        return (invoice.items ?? []).map((item, index) => (
                          <tr key={`${invoice.id}-${item.id ?? index}`}>
                            <td>
                              <div className="invoice-table-primary">#{invoice.invoiceNumber}</div>
                              <div className="invoice-table-secondary">
                                {formatCurrency(invoice.total, invoice.currency)} ·{" "}
                                {MONTH_NAMES[(yearMonth?.month ?? month) - 1]} {yearMonth?.year ?? year}
                              </div>
                            </td>
                            <td>{formatCalendarDate(invoice.date)}</td>
                            <td>{item.name}</td>
                            <td>{formatQty(item.quantity)}</td>
                            <td>{formatCurrency(item.unitPrice, invoice.currency)}</td>
                            <td>{formatCurrency(item.total, invoice.currency)}</td>
                          </tr>
                        ))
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
  );
};
