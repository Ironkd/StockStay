import React, { useEffect, useMemo, useState } from "react";
import { usePermissions } from "../../hooks/usePermissions";
import type { Sku, StockTransaction, StockTransactionActor, SupplyItem } from "../../types";
import { stockTransactionsApi } from "../../services/catalogueApi";
import { EmptyState, FormField, Modal } from "../ui";
import { packLabel } from "../../utils/units";
import { formatCurrency, formatDate, formatDateTime, formatQty } from "../../utils/format";

type Props = {
  locationId: string;
  locationName: string;
  items: SupplyItem[];
  /** SKUs at this location (with `stockOnHand`), used to name each ledger row. */
  skus: Sku[];
  /** Pre-select an item (from a row's "History" action). */
  initialItemId?: string;
  onClose: () => void;
};

const TYPE_LABELS: Record<string, string> = {
  receipt: "Received",
  adjustment: "Adjusted",
  replenishment_out: "Sent to property",
  replenishment_in: "Returned",
  invoice: "Invoiced",
};

function actorName(user?: StockTransactionActor | null): string {
  if (!user) return "—";
  const full = [user.firstName, user.lastName].filter(Boolean).join(" ").trim();
  return full || user.name || "—";
}

/** The stock ledger, kept out of the main screen but one click away. */
export const ActivityModal: React.FC<Props> = ({
  locationId,
  locationName,
  items,
  skus,
  initialItemId = "",
  onClose,
}) => {
  const { canSeeMoney } = usePermissions();
  const [itemId, setItemId] = useState(initialItemId);
  const [rows, setRows] = useState<StockTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    // One request for the whole location (was up to 25 parallel requests).
    stockTransactionsApi
      .getAll({ stockLocationId: locationId, limit: 200 })
      .then((r) => {
        if (!cancelled) setRows(r);
      })
      .catch((err) => {
        if (!cancelled) setError(err instanceof Error ? err.message : "Couldn’t load activity.");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [locationId]);

  const bySoh = useMemo(() => {
    const map = new Map<string, { sku: Sku; item?: SupplyItem }>();
    for (const sku of skus) {
      if (sku.stockOnHand) {
        map.set(sku.stockOnHand.id, {
          sku,
          item: items.find((i) => i.id === sku.supplyItemId),
        });
      }
    }
    return map;
  }, [skus, items]);

  const visible = useMemo(
    () =>
      rows.filter((t) => !itemId || bySoh.get(t.entityId)?.sku.supplyItemId === itemId),
    [rows, itemId, bySoh]
  );

  const itemOptions = useMemo(() => {
    const ids = new Set([...bySoh.values()].map((v) => v.sku.supplyItemId));
    return items
      .filter((i) => ids.has(i.id))
      .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }));
  }, [bySoh, items]);

  return (
    <Modal open onClose={onClose} title={`Activity · ${locationName}`} maxWidth="860px">
      <div className="inventory-form stacked-form">
        <FormField label="Show" className="stock-page-filter-field">
          {(inputProps) => (
            <select {...inputProps} value={itemId} onChange={(e) => setItemId(e.target.value)}>
              <option value="">All items</option>
              {itemOptions.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.name}
                </option>
              ))}
            </select>
          )}
        </FormField>

        {loading ? (
          <p className="stock-form-note">Loading…</p>
        ) : error ? (
          <p className="form-banner error" role="alert">
            {error}
          </p>
        ) : visible.length === 0 ? (
          <EmptyState title="No activity yet" body="Stock you receive or correct will show up here." />
        ) : (
          <>
          <p className="stock-form-note">
            A pack is how an item is purchased: a brand and a size, for example “Kirkland · pack of 40”.
          </p>
          <div className="table-wrapper">
            <table className="inventory-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Item</th>
                  <th>What happened</th>
                  <th>Packs</th>
                  {canSeeMoney ? <th>Price per pack</th> : null}
                  <th>Note</th>
                  <th>By</th>
                </tr>
              </thead>
              <tbody>
                {visible.map((t) => {
                  const ref = bySoh.get(t.entityId);
                  const delta = Number(t.quantityDelta);
                  return (
                    <tr key={t.id}>
                      <td title={formatDateTime(t.createdAt)}>{formatDate(t.effectiveAt || t.createdAt)}</td>
                      <td>
                        {ref?.item?.name ?? ref?.sku.name ?? "—"}
                        {ref ? (
                          <div className="checklist-label-meta">{packLabel(ref.sku, ref.item?.baseUnit?.code)}</div>
                        ) : null}
                      </td>
                      <td>
                        {TYPE_LABELS[t.transactionType] ?? t.transactionType.replace(/_/g, " ")}
                        {t.supplier ? (
                          <div className="checklist-label-meta">from {t.supplier}</div>
                        ) : null}
                      </td>
                      <td>
                        {delta > 0 ? "+" : ""}
                        {formatQty(delta)}
                      </td>
                      {canSeeMoney ? <td>{t.unitPrice != null ? formatCurrency(t.unitPrice) : "—"}</td> : null}
                      <td>{t.reason || "—"}</td>
                      <td>{actorName(t.createdByUser)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          </>
        )}
      </div>
    </Modal>
  );
};
