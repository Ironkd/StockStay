import React, { useEffect, useMemo, useState } from "react";
import type { Client, Property, Sku, StockLocation } from "../types";
import { stockLocationsApi } from "../services/stockLocationsApi";
import { skusApi } from "../services/catalogueApi";
import { replenishmentApi } from "../services/replenishmentApi";
import { effectiveMarkup, estimateBillBack, formatMoney } from "../utils/billBack";
import { StockFlowModal } from "./StockFlowModal";
import { Button, FormField } from "./ui";
import { useSupplyItemUnits } from "../hooks/useSupplyItemUnits";
import { formatQty, toInputString } from "../utils/format";
import { QuantityField } from "./stock/QuantityField";
import { packLabel, unitWord } from "../utils/units";

type Props = {
  properties: Property[];
  clients?: Client[];
  stockLocations?: StockLocation[];
  initialFromPropertyId?: string;
  supplyItemId?: string;
  onClose: () => void;
  onSuccess: () => void;
};

export const TransferStockModal: React.FC<Props> = ({
  properties,
  clients = [],
  stockLocations: stockLocationsProp,
  initialFromPropertyId = "",
  supplyItemId,
  onClose,
  onSuccess,
}) => {
  const [fromPropertyId, setFromPropertyId] = useState(initialFromPropertyId);
  const [toPropertyId, setToPropertyId] = useState("");
  const [stockLocationId, setStockLocationId] = useState("");
  const [skuId, setSkuId] = useState("");
  const [baseQty, setBaseQty] = useState("");
  /** "Move all" was used: send the exact remainder, not the rounded number shown in the box. */
  const [moveAll, setMoveAll] = useState(false);
  const [locations, setLocations] = useState<StockLocation[]>(stockLocationsProp || []);
  const [skus, setSkus] = useState<Sku[]>([]);
  const [availableBase, setAvailableBase] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const { unitCodeOf } = useSupplyItemUnits();

  useEffect(() => {
    setMoveAll(false);
  }, [skuId, fromPropertyId]);

  useEffect(() => {
    setFromPropertyId(initialFromPropertyId);
  }, [initialFromPropertyId]);

  useEffect(() => {
    if (stockLocationsProp) {
      setLocations(stockLocationsProp);
      return;
    }
    stockLocationsApi
      .getAll()
      .then(setLocations)
      .catch(() => setLocations([]));
  }, [stockLocationsProp]);

  const fromProperty = properties.find((p) => p.id === fromPropertyId);
  const toProperty = properties.find((p) => p.id === toPropertyId);
  const fromMarkup = useMemo(
    () => effectiveMarkup(fromProperty, null, clients),
    [fromProperty, clients]
  );
  const toMarkup = useMemo(
    () => effectiveMarkup(toProperty, null, clients),
    [toProperty, clients]
  );

  const sharedLocations = useMemo(() => {
    if (!fromPropertyId || !toPropertyId) return [];
    return locations.filter((loc) => {
      const links = loc.properties || [];
      const hasFrom = links.some((p) => p.propertyId === fromPropertyId);
      const hasTo = links.some((p) => p.propertyId === toPropertyId);
      return hasFrom && hasTo;
    });
  }, [locations, fromPropertyId, toPropertyId]);

  const sharedKey = sharedLocations.map((l) => l.id).join(",");

  useEffect(() => {
    setStockLocationId("");
    setSkuId("");
    setSkus([]);
    setAvailableBase(null);
  }, [fromPropertyId, toPropertyId]);

  useEffect(() => {
    if (sharedLocations.length === 1) {
      setStockLocationId(sharedLocations[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fromPropertyId, toPropertyId, sharedKey]);

  useEffect(() => {
    if (!stockLocationId) {
      setSkus([]);
      setSkuId("");
      return;
    }
    skusApi
      .getAll({ stockLocationId })
      .then((rows) => {
        const matching = supplyItemId
          ? rows.filter((sku) => sku.supplyItemId === supplyItemId)
          : rows;
        setSkus(matching);
        setSkuId(matching.length === 1 ? matching[0].id : "");
      })
      .catch(() => setSkus([]));
  }, [stockLocationId, supplyItemId]);

  const selectedSku = skus.find((s) => s.id === skuId);

  useEffect(() => {
    if (!fromPropertyId || !selectedSku?.supplyItemId) {
      setAvailableBase(null);
      return;
    }
    let cancelled = false;
    replenishmentApi
      .listUnreverted(fromPropertyId, selectedSku.supplyItemId)
      .then((result) => {
        if (!cancelled) setAvailableBase(Number(result.totalRemaining) || 0);
      })
      .catch(() => {
        if (!cancelled) setAvailableBase(0);
      });
    return () => {
      cancelled = true;
    };
  }, [fromPropertyId, selectedSku?.supplyItemId]);

  const qty = moveAll && availableBase != null ? availableBase : Number(baseQty) || 0;
  const unitRate = selectedSku ? Number(selectedSku.unitRate) || 0 : 0;
  const creditEst = estimateBillBack(qty, unitRate, fromMarkup.pct, { credit: true });
  const chargeEst = estimateBillBack(qty, unitRate, toMarkup.pct);

  const toOptions = properties.filter((p) => p.id !== fromPropertyId && !p.archivedAt);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!fromPropertyId || !toPropertyId || !stockLocationId || !skuId) {
      setError("Choose both properties, the location they both use, and the item to move.");
      return;
    }
    if (!(qty > 0)) {
      setError("Enter how many to move.");
      return;
    }
    if (!fromProperty?.clientId || !toProperty?.clientId) {
      setError("Both properties need a billing client.");
      return;
    }
    if (availableBase != null && qty > availableBase + 1e-9) {
      setError(
        `Only ${formatQty(availableBase, 2)} ${unitWord(unitCodeOf(selectedSku?.supplyItemId), availableBase)} can be moved from ${fromProperty?.name ?? "that property"}.`
      );
      return;
    }
    setLoading(true);
    try {
      await replenishmentApi.createTransfer({
        fromPropertyId,
        toPropertyId,
        stockLocationId,
        skuId,
        baseQty: qty,
      });
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Transfer failed.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <StockFlowModal
      title="Transfer between properties"
      error={error}
      loading={loading}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="inventory-form stacked-form">
        <div className="form-grid stock-modal-grid">
          <FormField label="From property" required>
            {(inputProps) => (
              <select
                {...inputProps}
                value={fromPropertyId}
                onChange={(e) => setFromPropertyId(e.target.value)}
                required
                disabled={loading || Boolean(initialFromPropertyId)}
              >
                <option value="">Select…</option>
                {properties.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {!p.clientId ? " (no client)" : ""}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <FormField label="To property" required>
            {(inputProps) => (
              <select
                {...inputProps}
                value={toPropertyId}
                onChange={(e) => setToPropertyId(e.target.value)}
                required
                disabled={loading || !fromPropertyId}
              >
                <option value="">Select…</option>
                {toOptions.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                    {!p.clientId ? " (no client)" : ""}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <FormField label="Moving through" required>
            {(inputProps) => (
              <select
                {...inputProps}
                value={stockLocationId}
                onChange={(e) => setStockLocationId(e.target.value)}
                required
                disabled={loading || !fromPropertyId || !toPropertyId}
              >
                <option value="">
                  {!fromPropertyId || !toPropertyId
                    ? "Select both properties first"
                    : sharedLocations.length === 0
                      ? "These properties don’t share a location yet"
                      : "Select…"}
                </option>
                {sharedLocations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <FormField label="Item" required>
            {(inputProps) => (
              <select
                {...inputProps}
                value={skuId}
                onChange={(e) => setSkuId(e.target.value)}
                required
                disabled={loading || !stockLocationId}
              >
                <option value="">Choose an item…</option>
                {skus.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.supplyItem?.name ?? s.name} · {packLabel(s, unitCodeOf(s.supplyItemId))}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <FormField label="How many to move?" required>
            {(inputProps) => (
              <QuantityField
                id={inputProps.id}
                aria-describedby={inputProps["aria-describedby"]}
                value={baseQty}
                onChange={(v) => {
                  setBaseQty(v);
                  setMoveAll(false);
                }}
                unitCode={selectedSku ? unitCodeOf(selectedSku.supplyItemId) ?? "ea" : undefined}
                packSize={selectedSku ? Number(selectedSku.packSize) : undefined}
                required
                disabled={loading}
              />
            )}
          </FormField>
        </div>

        {selectedSku && availableBase != null ? (
          <p className="stock-form-note">
            {fromProperty?.name ?? "This property"} has{" "}
            <strong>
              {formatQty(availableBase, 2)} {unitWord(unitCodeOf(selectedSku.supplyItemId), availableBase)}
            </strong>
            {selectedSku.supplyItem ? ` of ${selectedSku.supplyItem.name}` : ""} that can be moved.{" "}
            {availableBase > 0 ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={loading}
                onClick={() => {
                  setBaseQty(toInputString(availableBase));
                  setMoveAll(true);
                }}
              >
                Move all
              </Button>
            ) : null}
          </p>
        ) : null}

        {qty > 0 && selectedSku ? (
          <div className="stock-form-note" aria-live="polite">
            <div>
              Credit to {fromProperty?.name ?? "the first property"}’s client: {formatMoney(creditEst)} · Markup: {fromMarkup.label}
            </div>
            <div>
              Charge to {toProperty?.name ?? "the second property"}’s client: {formatMoney(chargeEst)} · Markup: {toMarkup.label}
            </div>
          </div>
        ) : null}

        <div className="form-actions">
          <Button type="button" variant="secondary" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button type="submit" disabled={loading}>
            {loading ? "Transferring…" : "Confirm transfer"}
          </Button>
        </div>
      </form>
    </StockFlowModal>
  );
};
