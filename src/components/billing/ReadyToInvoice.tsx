import React, { useState } from "react";
import { Badge, Button, Card, EmptyState } from "../ui";
import type { ReadyToInvoiceGroup } from "../../types";
import { formatCurrency, formatQty } from "../../utils/format";
import { formatCalendarDate } from "./billingFormat";

type Props = {
  groups: ReadyToInvoiceGroup[];
  loading?: boolean;
  /** Set when loading failed, so an empty list isn't mistaken for "nothing waiting". */
  error?: string | null;
  onRetry?: () => void;
  canWrite: boolean;
  /** Only show charges for this property (from a link on a property page). */
  propertyId?: string;
  onInvoiceNow: (clientId: string) => void;
};

const chargesLabel = (n: number) => `${n} ${n === 1 ? "charge" : "charges"}`;

/** Charges waiting to be invoiced, one group per client, each with its own "Invoice now". */
export const ReadyToInvoice: React.FC<Props> = ({
  groups,
  loading,
  error,
  onRetry,
  canWrite,
  propertyId,
  onInvoiceNow,
}) => {
  const visibleGroups = propertyId
    ? groups
        .map((g) => ({ ...g, lines: g.lines.filter((l) => l.property?.id === propertyId) }))
        .filter((g) => g.lines.length > 0)
    : groups;

  const totalCount = visibleGroups.reduce((sum, g) => sum + g.lines.length, 0);
  const [opened, setOpened] = useState<Record<string, boolean>>({});
  const keyOf = (g: ReadyToInvoiceGroup) => g.client?.id ?? "none";
  // With only a couple of clients, show their charges straight away; otherwise keep the list short.
  const isOpen = (g: ReadyToInvoiceGroup) => opened[keyOf(g)] ?? visibleGroups.length <= 2;

  return (
    <Card className="invoice-section-card ready-to-invoice">
      <div className="ready-heading">
        <h3>
          Ready to invoice{!loading && !error ? ` (${totalCount})` : ""}
        </h3>
        <p className="invoice-section-copy">
          Charges that aren&apos;t on an invoice yet, by client. Choose <strong>Invoice now</strong> whenever
          you&apos;re ready. You don&apos;t have to wait for the end of a billing period.
          {propertyId ? " Showing the selected property only." : ""}
        </p>
      </div>

      {loading ? (
        <EmptyState title="Loading charges…" />
      ) : error ? (
        <EmptyState
          title="Couldn’t load the charges waiting to be invoiced"
          body={error}
          error
          primaryLabel="Try again"
          onPrimary={onRetry}
        />
      ) : visibleGroups.length === 0 ? (
        <EmptyState
          title="Nothing is waiting to be invoiced"
          body="When you send stock to a property, the charge appears here under its client."
        />
      ) : (
        <div className="ready-groups">
          {visibleGroups.map((group) => {
            const key = keyOf(group);
            const open = isOpen(group);
            const bodyId = `ready-group-${key}`;
            const name = group.client?.name ?? "No client";
            return (
              <section key={key} className="ready-group" aria-label={name}>
                <div className="ready-group-header">
                  <button
                    type="button"
                    className="ready-group-toggle"
                    aria-expanded={open}
                    aria-controls={bodyId}
                    onClick={() => setOpened((prev) => ({ ...prev, [key]: !open }))}
                  >
                    <span className="ready-group-name">{name}</span>{" "}
                    <span className="ready-group-meta">
                      {chargesLabel(group.lines.length)} · Net {formatCurrency(group.net)}
                    </span>{" "}
                    {group.due ? (
                      <Badge tone="warning">
                        Due to invoice
                        {group.dueSince ? ` since ${formatCalendarDate(group.dueSince)}` : ""}
                      </Badge>
                    ) : null}
                  </button>
                  {canWrite && group.client ? (
                    <Button
                      size="sm"
                      onClick={() => onInvoiceNow(group.client!.id)}
                      aria-label={`Invoice ${group.client.name} now`}
                    >
                      Invoice now
                    </Button>
                  ) : null}
                </div>

                {open ? (
                  <div id={bodyId} className="ready-group-body">
                    {!group.client ? (
                      <p className="invoice-section-copy">
                        These charges are for properties that no longer have a client. Add a client to the
                        property in its settings, then invoice them here.
                      </p>
                    ) : null}
                    <div className="invoice-summary-row">
                      <span>Charges {formatCurrency(group.charges)}</span>
                      <span>Credits {formatCurrency(-group.credits)}</span>
                      <span>Net {formatCurrency(group.net)}</span>
                    </div>
                    <div className="invoice-table-wrap">
                      <table className="inventory-table invoice-data-table">
                        <thead>
                          <tr>
                            <th>Type</th>
                            <th>Property</th>
                            <th>Item</th>
                            <th>Quantity</th>
                            <th>Amount</th>
                            <th>Date</th>
                          </tr>
                        </thead>
                        <tbody>
                          {group.lines.map((line) => (
                            <tr key={line.id}>
                              <td>
                                <Badge tone={line.isCredit ? "warning" : "info"}>
                                  {line.isCredit ? "Credit" : "Charge"}
                                </Badge>
                              </td>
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
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      )}
    </Card>
  );
};
