import React, { useEffect, useMemo, useState } from "react";
import type { Client, Property, Sku, StockLocation } from "../types";
import { stockLocationsApi } from "../services/stockLocationsApi";
import { skusApi } from "../services/catalogueApi";
import { replenishmentApi } from "../services/replenishmentApi";
import { propertySupplyItemsApi } from "../services/propertySupplyItemsApi";
import { effectiveMarkup, estimateBillBack, formatMoney } from "../utils/billBack";
import { StockFlowModal } from "./StockFlowModal";
import { Button, FormField, Icon } from "./ui";
import { QuantityField } from "./stock/QuantityField";
import { useSupplyItemUnits } from "../hooks/useSupplyItemUnits";
import { formatQty } from "../utils/format";
import { usePermissions } from "../hooks/usePermissions";
import { packLabel, unitWord } from "../utils/units";

type LineDraft = {
  id: string;
  skuId: string;
  baseQty: string;
};

type Props = {
  properties: Property[];
  clients?: Client[];
  /** When provided, skip refetching locations */
  stockLocations?: StockLocation[];
  initialPropertyId?: string;
  initialSupplyItemId?: string;
  onClose: () => void;
  onSuccess: () => void;
};

const newLine = (): LineDraft => ({
  id: crypto.randomUUID(),
  skuId: "",
  baseQty: "",
});

function packQtyPreview(baseQty: number, packSize: number): string {
  if (!(packSize > 0) || !(baseQty > 0)) return "—";
  return formatQty(baseQty / packSize);
}

export const ReplenishModal: React.FC<Props> = ({
  properties,
  clients = [],
  stockLocations: stockLocationsProp,
  initialPropertyId,
  initialSupplyItemId,
  onClose,
  onSuccess,
}) => {
  const { canSeeMoney } = usePermissions();
  const [propertyId, setPropertyId] = useState(initialPropertyId || "");
  const [stockLocationId, setStockLocationId] = useState("");
  const [locations, setLocations] = useState<StockLocation[]>(stockLocationsProp || []);
  const [skus, setSkus] = useState<Sku[]>([]);
  const [lines, setLines] = useState<LineDraft[]>([newLine()]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [stockedSupplyItemIds, setStockedSupplyItemIds] = useState<Set<string>>(new Set());
  /** Names of this property's usual items, to explain the ones that aren't in stock at the chosen location. */
  const [usualNames, setUsualNames] = useState<Map<string, string>>(new Map());
  const { unitCodeOf } = useSupplyItemUnits();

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

  const linkedLocations = useMemo(() => {
    if (!propertyId) return [];
    return locations.filter((loc) =>
      (loc.properties || []).some((p) => p.propertyId === propertyId)
    );
  }, [locations, propertyId]);

  const selectedProperty = properties.find((p) => p.id === propertyId);
  const billingClient = clients.find((c) => c.id === selectedProperty?.clientId);
  const markupInfo = useMemo(
    () => effectiveMarkup(selectedProperty, billingClient, clients),
    [selectedProperty, billingClient, clients]
  );

  const linkedLocationKey = linkedLocations.map((l) => l.id).join(",");

  useEffect(() => {
    setSkus([]);
    setLines([newLine()]);
    setStockLocationId("");
  }, [propertyId]);

  useEffect(() => {
    if (!propertyId) return;
    if (linkedLocations.length === 1) {
      setStockLocationId(linkedLocations[0].id);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- key captures link set for this property
  }, [propertyId, linkedLocationKey]);

  useEffect(() => {
    if (!stockLocationId) {
      setSkus([]);
      return;
    }
    skusApi
      .getAll({ stockLocationId })
      .then(setSkus)
      .catch(() => setSkus([]));
  }, [stockLocationId]);

  useEffect(() => {
    if (!propertyId) {
      setStockedSupplyItemIds(new Set());
      setUsualNames(new Map());
      return;
    }
    propertySupplyItemsApi
      .listByProperty(propertyId)
      .then((rows) => {
        setStockedSupplyItemIds(new Set(rows.map((r) => r.supplyItemId)));
        setUsualNames(new Map(rows.map((r) => [r.supplyItemId, r.supplyItem?.name ?? "Item"])));
      })
      .catch(() => {
        setStockedSupplyItemIds(new Set());
        setUsualNames(new Map());
      });
  }, [propertyId]);

  const estimatedTotal = useMemo(() => {
    return lines.reduce((sum, line) => {
      const sku = skus.find((s) => s.id === line.skuId);
      const base = Number(line.baseQty) || 0;
      if (!sku || !(base > 0)) return sum;
      return sum + estimateBillBack(base, Number(sku.unitRate) || 0, markupInfo.pct);
    }, 0);
  }, [lines, skus, markupInfo.pct]);

  const updateLine = (id: string, patch: Partial<LineDraft>) => {
    setLines((prev) => prev.map((l) => (l.id === id ? { ...l, ...patch } : l)));
  };

  const skuOptionLabel = (s: Sku) => {
    const code = unitCodeOf(s.supplyItemId);
    const inStock = s.stockOnHand ? Number(s.stockOnHand.quantity) * Number(s.packSize) : null;
    return `${s.supplyItem?.name ?? s.name} · ${packLabel(s, code)}${
      inStock != null ? ` · ${formatQty(inStock)} ${unitWord(code, inStock)} in stock` : ""
    }`;
  };

  const offeredSkus = useMemo(
    () => skus.filter((s) => !initialSupplyItemId || s.supplyItemId === initialSupplyItemId),
    [skus, initialSupplyItemId]
  );
  /** Usual items with nothing in stock at the chosen location (so they can't be offered). */
  const usualOutOfStock = useMemo(() => {
    if (!stockLocationId) return [];
    const available = new Set(skus.map((s) => s.supplyItemId));
    return [...usualNames.entries()]
      .filter(([supplyItemId]) => !available.has(supplyItemId))
      .map(([, name]) => name)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
  }, [stockLocationId, skus, usualNames]);

  const usualSkus = useMemo(
    () => offeredSkus.filter((s) => stockedSupplyItemIds.has(s.supplyItemId)),
    [offeredSkus, stockedSupplyItemIds]
  );
  const otherSkus = useMemo(
    () => offeredSkus.filter((s) => !stockedSupplyItemIds.has(s.supplyItemId)),
    [offeredSkus, stockedSupplyItemIds]
  );

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!propertyId || !stockLocationId) {
      setError("Choose where to send from. If none is listed, connect one in this property’s Settings.");
      return;
    }
    if (!selectedProperty?.clientId) {
      setError("This property needs a billing client before you can send stock. Add one in its Settings.");
      return;
    }
    const payloadLines = lines
      .map((l) => ({
        skuId: l.skuId,
        baseQty: Number(l.baseQty),
      }))
      .filter((l) => l.skuId && l.baseQty > 0);
    if (payloadLines.length === 0) {
      setError("Choose at least one item and enter how many to send.");
      return;
    }
    setLoading(true);
    try {
      await replenishmentApi.create({
        propertyId,
        stockLocationId,
        lines: payloadLines,
      });
      const newSupplyItemIds = new Set(
        payloadLines
          .map((l) => skus.find((s) => s.id === l.skuId)?.supplyItemId)
          .filter((sid): sid is string => Boolean(sid) && !stockedSupplyItemIds.has(sid!))
      );
      await Promise.all(
        Array.from(newSupplyItemIds).map((supplyItemId) =>
          propertySupplyItemsApi.upsert(propertyId, supplyItemId, { parQuantity: 0 }).catch(() => undefined)
        )
      );
      onSuccess();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t send the stock. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <StockFlowModal
      title="Send stock to a property"
      error={error}
      loading={loading}
      maxWidth={640}
      onClose={onClose}
    >
      <form onSubmit={handleSubmit} className="inventory-form stacked-form">
        <div className="form-grid">
          {initialPropertyId ? (
            <div className="stock-flow-context">
              <span>Property</span>
              <strong>{selectedProperty?.name || "Selected property"}</strong>
            </div>
          ) : (
            <FormField label="Property" required>
              {(inputProps) => (
                <select
                  {...inputProps}
                  value={propertyId}
                  onChange={(e) => setPropertyId(e.target.value)}
                  required
                >
                  <option value="">Select property…</option>
                  {properties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                      {!p.clientId ? " (no billing client)" : ""}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
          )}
          <FormField
            label="Send from"
            required
            help="The storage location the stock comes from."
          >
            {(inputProps) => (
              <select
                {...inputProps}
                value={stockLocationId}
                onChange={(e) => setStockLocationId(e.target.value)}
                required
                disabled={!propertyId}
              >
                <option value="">
                  {!propertyId
                    ? "Select a property first"
                    : linkedLocations.length === 0
                      ? "No locations connected"
                      : "Select location…"}
                </option>
                {linkedLocations.map((loc) => (
                  <option key={loc.id} value={loc.id}>
                    {loc.name}
                  </option>
                ))}
              </select>
            )}
          </FormField>
        </div>

        {selectedProperty && canSeeMoney && (
          <p className="stock-form-note">
            Markup: {markupInfo.label}
            {billingClient ? ` · Client ${billingClient.name}` : ""}
            <br />
            Markup is the percentage added to what you paid when billing the client.
          </p>
        )}

        {selectedProperty && !selectedProperty.clientId && (
          <p className="form-banner stock-form-warning">
            This property has no billing client. Add one in its Settings (Details) before sending stock.
          </p>
        )}

        {selectedProperty && linkedLocations.length === 0 && (
          <p className="form-banner stock-form-warning">
            No storage location is connected to this property yet. Connect one in its Settings (Where this property’s supplies come from) so you can send stock from it.
          </p>
        )}

        {usualOutOfStock.length > 0 ? (
          <p className="stock-form-note" data-testid="usual-out-of-stock">
            Not in stock at {locations.find((l) => l.id === stockLocationId)?.name ?? "this location"} right now, so
            not listed: {usualOutOfStock.join(", ")}.
          </p>
        ) : null}

        <div className="stock-flow-section">
          <div className="stock-flow-section-header">
            <strong>What are you sending?</strong>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => setLines((prev) => [...prev, newLine()])}
              disabled={!stockLocationId}
            >
              Add another item
            </Button>
          </div>
          {lines.map((line) => {
            const sku = skus.find((s) => s.id === line.skuId);
            const base = Number(line.baseQty) || 0;
            const packSize = sku ? Number(sku.packSize) : 0;
            const unitRate = sku ? Number(sku.unitRate) : 0;
            const onHand = sku?.stockOnHand ? Number(sku.stockOnHand.quantity) : null;
            const lineBill = estimateBillBack(base, unitRate, markupInfo.pct);
            return (
              <div key={line.id} className="stock-flow-line">
                <FormField label="Item" className="stock-flow-line-field">
                  {(inputProps) => (
                    <select
                      {...inputProps}
                      value={line.skuId}
                      onChange={(e) => updateLine(line.id, { skuId: e.target.value })}
                      disabled={!stockLocationId}
                    >
                      <option value="">Choose an item…</option>
                      {usualSkus.length > 0 ? (
                        <optgroup label="Usual items for this property">
                          {usualSkus.map((s) => (
                            <option key={s.id} value={s.id}>
                              {skuOptionLabel(s)}
                            </option>
                          ))}
                        </optgroup>
                      ) : null}
                      {otherSkus.length > 0 ? (
                        <optgroup label={usualSkus.length > 0 ? "Other items" : "Items in stock here"}>
                          {otherSkus.map((s) => (
                            <option key={s.id} value={s.id}>
                              {skuOptionLabel(s)}
                            </option>
                          ))}
                        </optgroup>
                      ) : null}
                    </select>
                  )}
                </FormField>
                <FormField label="How many?" className="stock-flow-line-qty">
                  {(inputProps) => (
                    <QuantityField
                      id={inputProps.id}
                      aria-describedby={inputProps["aria-describedby"]}
                      value={line.baseQty}
                      onChange={(v) => updateLine(line.id, { baseQty: v })}
                      unitCode={sku ? unitCodeOf(sku.supplyItemId) ?? "ea" : undefined}
                      packSize={sku ? packSize : undefined}
                    />
                  )}
                </FormField>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="stock-flow-remove-button"
                  onClick={() =>
                    setLines((prev) => (prev.length <= 1 ? prev : prev.filter((l) => l.id !== line.id)))
                  }
                  disabled={lines.length <= 1}
                  aria-label="Remove line"
                >
                  <Icon name="close" size={16} />
                </Button>
                {sku && base > 0 && (
                  <div className="stock-flow-line-summary">
                    Uses {packQtyPreview(base, packSize)} of a pack
                    {onHand != null
                      ? ` · ${formatQty(onHand * packSize, 2)} ${unitWord(unitCodeOf(sku.supplyItemId), onHand * packSize)} in stock`
                      : ""}
                    {canSeeMoney ? (
                      <>
                        {" · "}
                        {sku.unitRate == null && sku.stockOnHand?.lastUnitRate == null ? (
                          <span className="stock-no-price">
                            No price yet. Receive stock with a price before billing this item.
                          </span>
                        ) : (
                          <>Est. charge {formatMoney(lineBill)} (your cost plus markup)</>
                        )}
                      </>
                    ) : null}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {canSeeMoney ? (
          <p className="stock-flow-total">
            Estimated charge to client: {formatMoney(estimatedTotal)}
          </p>
        ) : null}

        <div className="form-actions">
          <Button type="button" variant="secondary" onClick={onClose} disabled={loading}>
            Cancel
          </Button>
          <Button type="submit" disabled={loading}>
            {loading ? "Sending…" : "Send stock"}
          </Button>
        </div>
      </form>
    </StockFlowModal>
  );
};
