import React, { useEffect, useMemo, useState } from "react";
import type { Replenishment, ReplenishmentLine } from "../types";
import { replenishmentApi } from "../services/replenishmentApi";
import { StockFlowModal } from "./StockFlowModal";
import { Button, EmptyState, FormField } from "./ui";
import { useSupplyItemUnits } from "../hooks/useSupplyItemUnits";
import { formatCurrency, formatQty, toInputString } from "../utils/format";
import { QuantityField } from "./stock/QuantityField";
import { unitWord } from "../utils/units";

type Props = {
  propertyId?: string;
  supplyItemId?: string;
  onClose: () => void;
  onSuccess: () => void;
};

type ChargeOption = {
  line: ReplenishmentLine;
  replenishment: Replenishment;
  remaining: number;
};

export const ReturnStockModal: React.FC<Props> = ({
  propertyId,
  supplyItemId,
  onClose,
  onSuccess,
}) => {
  const [options, setOptions] = useState<ChargeOption[]>([]);
  const [lineId, setLineId] = useState("");
  const [baseQty, setBaseQty] = useState("");
  /** "Return all" was used: send the exact remainder, not the rounded number shown in the box. */
  const [returnAll, setReturnAll] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingList, setLoadingList] = useState(true);
  const [error, setError] = useState("");
  const { unitCodeOf } = useSupplyItemUnits();

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoadingList(true);
      try {
        const rows = await replenishmentApi.list({ limit: 100, propertyId });
        const opts: ChargeOption[] = [];
        for (const rep of rows) {
          if (propertyId && rep.propertyId !== propertyId) continue;
          if (rep.direction !== "replenish") continue;
          for (const line of rep.lines || []) {
            if (supplyItemId && line.supplyItemId !== supplyItemId) continue;
            if (line.reversesLineId) continue;
            const returned = (line.reversedBy || []).reduce(
              (sum, l) => sum + Math.abs(Number(l.baseQtyDeployed) || 0),
              0
            );
            const remaining = Math.max(0, (Number(line.baseQtyDeployed) || 0) - returned);
            if (remaining > 0.0000001) {
              opts.push({ line, replenishment: rep, remaining });
            }
          }
        }
        if (!cancelled) setOptions(opts);
      } catch {
        if (!cancelled) setOptions([]);
      } finally {
        if (!cancelled) setLoadingList(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [propertyId, supplyItemId]);

  useEffect(() => {
    setReturnAll(false);
  }, [lineId]);

  const selected = useMemo(
    () => options.find((o) => o.line.id === lineId) || null,
    [options, lineId]
  );

  useEffect(() => {
    if (!lineId) return;
    let cancelled = false;
    replenishmentApi
      .getReturnable(lineId)
      .then((row) => {
        if (cancelled) return;
        const remaining = Number(row.remaining) || 0;
        setOptions((prev) =>
          prev.map((o) => (o.line.id === lineId ? { ...o, remaining } : o))
        );
      })
      .catch(() => {
        /* keep client-computed remaining */
      });
    return () => {
      cancelled = true;
    };
  }, [lineId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!lineId) {
      setError("Choose which delivery you’re returning from.");
      return;
    }
    const qty = returnAll && selected ? selected.remaining : Number(baseQty);
    if (!(qty > 0)) {
      setError("Enter how many you’re returning.");
      return;
    }
    if (selected && qty > selected.remaining + 1e-9) {
      setError(
        `You can return at most ${formatQty(selected.remaining, 2)} ${unitWord(unitCodeOf(selected.line.supplyItemId), selected.remaining)} from this delivery.`
      );
      return;
    }
    setLoading(true);
    try {
      await replenishmentApi.createReturn({
        reversesLineId: lineId,
        baseQty: qty,
      });
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Return failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <StockFlowModal
      title="Return stock"
      error={error}
      loading={loading}
      onClose={onClose}
    >
      {loadingList ? (
        <p className="stock-form-note">Loading deliveries…</p>
      ) : options.length === 0 ? (
        <EmptyState
          title="Nothing to return yet"
          body="Stock you’ve sent to this property can be returned from here."
          secondaryLabel="Close"
          onSecondary={onClose}
        />
      ) : (
        <form onSubmit={handleSubmit} className="inventory-form stacked-form">
          <FormField label="Which delivery are you returning from?" required>
            {(inputProps) => (
              <select
                {...inputProps}
                value={lineId}
                onChange={(e) => setLineId(e.target.value)}
                required
                disabled={loading}
              >
                <option value="">Choose a delivery…</option>
                {options.map(({ line, replenishment, remaining }) => (
                  <option key={line.id} value={line.id}>
                    {(line.supplyItem?.name || line.sku?.name || "Item") +
                      ` · ${replenishment.property?.name || "Property"}` +
                      ` · ${formatQty(remaining, 2)} ${unitWord(unitCodeOf(line.supplyItemId), remaining)} left to return` +
                      ` · ${new Date(replenishment.createdAt).toLocaleDateString()}`}
                  </option>
                ))}
              </select>
            )}
          </FormField>

          {selected ? (
            <p className="stock-form-note">
              Originally sent {formatQty(Number(selected.line.baseQtyDeployed), 2)}{" "}
              {unitWord(unitCodeOf(selected.line.supplyItemId), Number(selected.line.baseQtyDeployed))} ·{" "}
              {formatQty(selected.remaining, 2)} {unitWord(unitCodeOf(selected.line.supplyItemId), selected.remaining)} can still be returned · the client was charged {formatCurrency(selected.line.billBackAmount)}
            </p>
          ) : null}

          <FormField label="How many are you returning?" required>
            {(inputProps) => (
              <QuantityField
                id={inputProps.id}
                aria-describedby={inputProps["aria-describedby"]}
                value={baseQty}
                onChange={(v) => {
                  setBaseQty(v);
                  setReturnAll(false);
                }}
                unitCode={selected ? unitCodeOf(selected.line.supplyItemId) ?? "ea" : undefined}
                required
                disabled={loading}
              />
            )}
          </FormField>
          {selected && selected.remaining > 0 ? (
            <div>
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={loading}
                onClick={() => {
                  setBaseQty(toInputString(selected.remaining));
                  setReturnAll(true);
                }}
              >
                Return all ({formatQty(selected.remaining)}{" "}
                {unitWord(unitCodeOf(selected.line.supplyItemId), selected.remaining)})
              </Button>
            </div>
          ) : null}

          <div className="form-actions">
            <Button type="button" variant="secondary" onClick={onClose} disabled={loading}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? "Returning…" : "Confirm return"}
            </Button>
          </div>
        </form>
      )}
    </StockFlowModal>
  );
};
