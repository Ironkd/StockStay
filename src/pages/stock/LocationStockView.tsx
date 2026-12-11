import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type {
  LocationSupplyThreshold,
  Sku,
  StockLocation,
  SupplyItem,
  UnitOfMeasure,
} from "../../types";
import {
  locationSupplyThresholdsApi,
  skusApi,
  supplyItemsApi,
} from "../../services/catalogueApi";
import { useAuth } from "../../contexts/useAuth";
import { usePermissions } from "../../hooks/usePermissions";
import { useToast } from "../../contexts/useToast";
import { ActionMenu, Badge, Button, EmptyState, Icon } from "../../components/ui";
import { EditStockLocationModal } from "../../components/EditStockLocationModal";
import { AddSupplyItemModal } from "../../components/stock/AddSupplyItemModal";
import { EditItemModal } from "../../components/stock/EditItemModal";
import { CommonItemsModal } from "../../components/stock/CommonItemsModal";
import {
  BulkReceiveModal,
  type BulkReceivePrefill,
} from "../../components/stock/BulkReceiveModal";
import { ActivityModal } from "../../components/stock/ActivityModal";
import { AdjustStockModal } from "../../components/stock/AdjustStockModal";
import { isCategoryVisible } from "../../utils/stockLocationVisibility";
import { packLabel, unitWord } from "../../utils/units";
import { formatCurrency, formatQty } from "../../utils/format";

export const UNCATEGORIZED_LABEL = "Uncategorized items";

type ItemRowData = {
  item: SupplyItem;
  unitCode: string;
  skus: Sku[];
  packs: number;
  base: number;
  reorderPoint: number;
  isLow: boolean;
  stocked: boolean;
};

type Props = {
  location: StockLocation;
  locations: StockLocation[];
  units: UnitOfMeasure[];
  onLocationsChanged: () => Promise<StockLocation[]>;
};

const collator = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

/**
 * One screen per stock location: everything you hold, grouped by category, with receive,
 * add and edit a click away. (Replaces the old On hand / Catalogue / Activity tabs.)
 */
export const LocationStockView: React.FC<Props> = ({
  location,
  locations,
  units,
  onLocationsChanged,
}) => {
  const { canWrite: canWriteAnything } = useAuth();
  // Housekeepers send stock to properties but don't receive stock or edit items and locations.
  const { canManageStock, canSeeMoney } = usePermissions();
  const canWrite = canWriteAnything && canManageStock;
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [items, setItems] = useState<SupplyItem[]>([]);
  const [skus, setSkus] = useState<Sku[]>([]);
  const [thresholds, setThresholds] = useState<LocationSupplyThreshold[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");

  const [query, setQuery] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [lowOnly, setLowOnly] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  const [addItem, setAddItem] = useState<{ name: string } | null>(null);
  const [editItem, setEditItem] = useState<{ item: SupplyItem; newPack?: boolean } | null>(null);
  const [showCommon, setShowCommon] = useState(false);
  const [receive, setReceive] = useState<{ prefill?: BulkReceivePrefill[] } | null>(null);
  const [activity, setActivity] = useState<{ itemId?: string } | null>(null);
  const [adjust, setAdjust] = useState<{ row: ItemRowData; skuId?: string } | null>(null);
  const [editingLocation, setEditingLocation] = useState<StockLocation | null>(null);

  const reload = useCallback(async () => {
    try {
      const [itemRows, skuRows, thresholdRows] = await Promise.all([
        supplyItemsApi.getAll(),
        skusApi.getAll({ stockLocationId: location.id }),
        locationSupplyThresholdsApi.listByLocation(location.id),
      ]);
      setItems(itemRows);
      setSkus(skuRows);
      setThresholds(thresholdRows);
      setLoadError("");
      return itemRows;
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Couldn’t load stock.");
      return null;
    } finally {
      setLoading(false);
    }
  }, [location.id]);

  useEffect(() => {
    setLoading(true);
    void reload();
  }, [reload]);

  // Deep link: /stock/:id?receive=1 opens the receive grid (used by the Home checklist).
  useEffect(() => {
    if (!loading && searchParams.get("receive") === "1") {
      if (canWrite) setReceive({});
      const next = new URLSearchParams(searchParams);
      next.delete("receive");
      setSearchParams(next, { replace: true });
    }
  }, [loading, searchParams, setSearchParams, canWrite]);

  const unitCodeOf = useCallback(
    (item: SupplyItem) => item.baseUnit?.code || units.find((u) => u.id === item.baseUnitId)?.code || "ea",
    [units]
  );

  const visibleItems = useMemo(
    () => items.filter((i) => isCategoryVisible(i.category, location)),
    [items, location]
  );

  const thresholdByItem = useMemo(() => {
    const map = new Map<string, LocationSupplyThreshold>();
    for (const t of thresholds) map.set(t.supplyItemId, t);
    return map;
  }, [thresholds]);

  const rowData = useMemo((): ItemRowData[] => {
    const skusByItem = new Map<string, Sku[]>();
    for (const sku of skus) {
      const list = skusByItem.get(sku.supplyItemId) || [];
      list.push(sku);
      skusByItem.set(sku.supplyItemId, list);
    }
    return visibleItems.map((item) => {
      const itemSkus = (skusByItem.get(item.id) || []).sort(
        (a, b) =>
          (a.brand || "").localeCompare(b.brand || "", undefined, { sensitivity: "base" }) ||
          Number(a.packSize) - Number(b.packSize)
      );
      let packs = 0;
      let base = 0;
      for (const s of itemSkus) {
        const q = Number(s.stockOnHand?.quantity) || 0;
        packs += q;
        base += q * (Number(s.packSize) || 0);
      }
      const reorderPoint = Number(thresholdByItem.get(item.id)?.reorderPoint) || 0;
      return {
        item,
        unitCode: unitCodeOf(item),
        skus: itemSkus,
        packs,
        base,
        reorderPoint,
        isLow: reorderPoint > 0 && base <= reorderPoint,
        stocked: itemSkus.length > 0,
      };
    });
  }, [visibleItems, skus, thresholdByItem, unitCodeOf]);

  const lowCount = rowData.filter((r) => r.isLow).length;

  const categoryOptions = useMemo(() => {
    const set = new Set<string>();
    for (const r of rowData) set.add((r.item.category || "").trim() || UNCATEGORIZED_LABEL);
    return [...set].sort((a, b) => {
      if (a === UNCATEGORIZED_LABEL) return 1;
      if (b === UNCATEGORIZED_LABEL) return -1;
      return collator(a, b);
    });
  }, [rowData]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return rowData.filter((r) => {
      const cat = (r.item.category || "").trim() || UNCATEGORIZED_LABEL;
      if (categoryFilter && cat !== categoryFilter) return false;
      if (lowOnly && !r.isLow) return false;
      if (q && !r.item.name.toLowerCase().includes(q) && !cat.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [rowData, query, categoryFilter, lowOnly]);

  const grouped = useMemo(() => {
    const map = new Map<string, ItemRowData[]>();
    for (const r of filtered) {
      const key = (r.item.category || "").trim() || UNCATEGORIZED_LABEL;
      map.set(key, [...(map.get(key) || []), r]);
    }
    return [...map.entries()]
      .sort(([a], [b]) => {
        if (a === UNCATEGORIZED_LABEL) return 1;
        if (b === UNCATEGORIZED_LABEL) return -1;
        return collator(a, b);
      })
      .map(([category, rows]) => ({
        category,
        rows: rows.sort((a, b) => collator(a.item.name, b.item.name)),
      }));
  }, [filtered]);

  const toggleExpanded = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const openReceive = (prefill?: BulkReceivePrefill[]) => setReceive({ prefill });

  const handleItemCreated = async (created: SupplyItem, opts: { receive: boolean }) => {
    setAddItem(null);
    await reload();
    toast.success(`Added ${created.name}`);
    if (opts.receive) {
      if (isCategoryVisible(created.category, location)) {
        openReceive([{ supplyItemId: created.id }]);
      } else {
        toast.info(`${created.name} is hidden at this location by its category filters.`);
      }
    }
  };

  const handleCommonAdded = async (created: SupplyItem[]) => {
    setShowCommon(false);
    await reload();
    if (created.length === 0) {
      toast.info("Those items were already in your list.");
      return;
    }
    toast.success(`Added ${created.length} ${created.length === 1 ? "item" : "items"}`);
    const visible = created.filter((i) => isCategoryVisible(i.category, location));
    if (visible.length > 0) openReceive(visible.map((i) => ({ supplyItemId: i.id })));
  };

  const handleReceived = async (result: { received: number; createdSkus: number }) => {
    setReceive(null);
    await reload();
    toast.success(
      `Received ${result.received} ${result.received === 1 ? "item" : "items"} into ${location.name}`
    );
  };

  const handleAdjusted = async () => {
    setAdjust(null);
    await reload();
    toast.success("Stock updated");
  };

  const renderQty = (r: ItemRowData) => {
    if (!r.stocked) return <span className="stock-group-meta-muted">Not stocked yet</span>;
    const only = r.skus.length === 1 ? r.skus[0] : null;
    return (
      <>
        {formatQty(r.base)} {unitWord(r.unitCode, r.base)}
        <small>
          {only
            ? `${formatQty(r.packs)} × ${packLabel(only, r.unitCode)}`
            : `${r.skus.length} packs`}
          {r.reorderPoint > 0 ? ` · low-stock alert at ${formatQty(r.reorderPoint)}` : ""}
        </small>
      </>
    );
  };

  const hasItems = visibleItems.length > 0;

  return (
    <div className="inventory-page">
      {locations.length > 1 ? (
        <div className="stock-page-backlink-row">
          <Link to="/stock" className="stock-page-backlink">
            <Icon name="back" size={14} />
            All locations
          </Link>
        </div>
      ) : null}

      <div className="stock-page-detail-header">
        <h2 className="stock-page-title">{location.name}</h2>
        <div className="stock-header-actions">
          {canWrite ? (
            <>
              <Button onClick={() => openReceive()}>Receive stock</Button>
              <ActionMenu
                label="Add item"
                ariaLabel="Add item"
                items={[
                  { label: "Add a single item", onSelect: () => setAddItem({ name: "" }) },
                  { label: "Add common items…", onSelect: () => setShowCommon(true) },
                ]}
              />
            </>
          ) : null}
          <ActionMenu
            label="More"
            ariaLabel={`More actions for ${location.name}`}
            items={[
              { label: "Activity", onSelect: () => setActivity({}) },
              ...(canWrite
                ? [{ label: "Edit storage location", onSelect: () => setEditingLocation(location) }]
                : []),
            ]}
          />
        </div>
      </div>
      {location.address ? <p className="stock-page-description">{location.address}</p> : null}

      {loading ? (
        <p className="stock-page-loading">Loading…</p>
      ) : loadError ? (
        <EmptyState
          title="Couldn’t load your stock"
          body={loadError}
          error
          primaryLabel="Try again"
          onPrimary={() => {
            setLoading(true);
            void reload();
          }}
        />
      ) : !hasItems ? (
        items.length === 0 ? (
          <section className="panel">
            <EmptyState
              title="Let’s stock this location"
              body="Start with a ready-made list of common items, then enter how many you have. You can also add your own items."
              primaryLabel={canWrite ? "Start with common items" : undefined}
              onPrimary={canWrite ? () => setShowCommon(true) : undefined}
              secondaryLabel={canWrite ? "Add an item" : undefined}
              onSecondary={canWrite ? () => setAddItem({ name: "" }) : undefined}
            />
          </section>
        ) : (
          <section className="panel">
            <EmptyState
              title="No visible stock"
              body="Nothing matches this location’s category filters."
              primaryLabel={canWrite ? "Edit storage location" : undefined}
              onPrimary={canWrite ? () => setEditingLocation(location) : undefined}
            />
          </section>
        )
      ) : (
        <>
          <div className="stock-toolbar">
            <div className="stock-search">
              <Icon name="search" size={16} />
              <input
                type="search"
                aria-label="Search items"
                placeholder="Search items"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            </div>
            {categoryOptions.length > 1 ? (
              <select
                aria-label="Filter by category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
              >
                <option value="">All categories</option>
                {categoryOptions.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            ) : null}
            {lowCount > 0 || lowOnly ? (
              <label className="stock-toggle">
                <input
                  type="checkbox"
                  checked={lowOnly}
                  onChange={(e) => setLowOnly(e.target.checked)}
                />
                Low stock only <Badge tone="warning">{lowCount}</Badge>
              </label>
            ) : null}
          </div>

          {grouped.length === 0 ? (
            <section className="panel">
              <EmptyState
                title={query.trim() ? `No items match “${query.trim()}”` : "No items match these filters"}
                primaryLabel={canWrite && query.trim() ? `Add “${query.trim()}” as a new item` : undefined}
                onPrimary={
                  canWrite && query.trim() ? () => setAddItem({ name: query.trim() }) : undefined
                }
                secondaryLabel="Clear filters"
                onSecondary={() => {
                  setQuery("");
                  setCategoryFilter("");
                  setLowOnly(false);
                }}
              />
            </section>
          ) : (
            <div className="stock-onhand-groups">
              {grouped.map(({ category, rows }) => (
                <div key={category} className="stock-category-section">
                  <h4 className="stock-category-title">{category}</h4>
                  <div className="stock-items">
                    {rows.map((r) => {
                      const open = expanded.has(r.item.id);
                      const cls = ["stock-item"];
                      if (open) cls.push("is-open");
                      if (r.isLow) cls.push("is-low");
                      return (
                        <div key={r.item.id} className={cls.join(" ")}>
                          <div className="stock-item-row">
                            <button
                              type="button"
                              className="stock-item-toggle"
                              aria-expanded={open}
                              aria-label={`${r.item.name}, ${open ? "hide" : "show"} packs`}
                              onClick={() => toggleExpanded(r.item.id)}
                            >
                              <Icon name="chevron-right" size={16} />
                              <span className="stock-item-name">{r.item.name}</span>
                              {r.isLow ? (
                                <span title="Running low: you are at or below your low-stock alert">
                                  <Badge tone="warning">Low</Badge>
                                </span>
                              ) : null}
                            </button>
                            <div className="stock-item-qty">{renderQty(r)}</div>
                            <div className="stock-item-actions">
                              {canWrite ? (
                                <Button
                                  type="button"
                                  variant="secondary"
                                  size="sm"
                                  onClick={() => openReceive([{ supplyItemId: r.item.id }])}
                                >
                                  Receive
                                </Button>
                              ) : null}
                              <ActionMenu
                                label="⋯"
                                ariaLabel={`Actions for ${r.item.name}`}
                                items={[
                                  ...(canWrite
                                    ? [
                                        {
                                          label: "Edit item",
                                          onSelect: () => setEditItem({ item: r.item }),
                                        },
                                        {
                                          label: "Add a pack",
                                          onSelect: () => setEditItem({ item: r.item, newPack: true }),
                                        },
                                        ...(r.stocked
                                          ? [
                                              {
                                                label: "Adjust stock",
                                                onSelect: () => setAdjust({ row: r }),
                                              },
                                            ]
                                          : []),
                                      ]
                                    : []),
                                  {
                                    label: "History",
                                    onSelect: () => setActivity({ itemId: r.item.id }),
                                  },
                                ]}
                              />
                            </div>
                          </div>
                          {open ? (
                            <div className="stock-item-detail">
                              {r.skus.length === 0 ? (
                                <p className="stock-item-empty">
                                  No stock here yet.
                                  {canWrite ? " Use Receive to add some." : ""}
                                </p>
                              ) : (
                                <>
                                <p className="stock-form-note">
                                  A pack is how this item is purchased: a brand and a size, for example “Kirkland · pack
                                  of 40”.
                                </p>
                                <table className="inventory-table">
                                  <thead>
                                    <tr>
                                      <th>Pack</th>
                                      <th>In stock</th>
                                      {canSeeMoney ? <th>Price per pack</th> : null}
                                      <th></th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {r.skus.map((sku) => {
                                      const packs = Number(sku.stockOnHand?.quantity) || 0;
                                      const size = Number(sku.packSize) || 0;
                                      return (
                                        <tr key={sku.id}>
                                          <td>
                                            {packLabel(sku, r.unitCode)}
                                          </td>
                                          <td>
                                            {formatQty(packs)} packs
                                            <div className="checklist-label-meta">
                                              {formatQty(packs * size)} {unitWord(r.unitCode, packs * size)}
                                            </div>
                                          </td>
                                          {canSeeMoney ? (
                                            <td>
                                              {sku.purchasePrice == null ? (
                                                <span className="stock-no-price">No price yet</span>
                                              ) : (
                                                formatCurrency(sku.purchasePrice)
                                              )}
                                            </td>
                                          ) : null}
                                          <td>
                                            {canWrite ? (
                                              <div className="section-header-actions">
                                                <Button
                                                  type="button"
                                                  variant="secondary"
                                                  size="sm"
                                                  onClick={() =>
                                                    openReceive([
                                                      { supplyItemId: r.item.id, skuId: sku.id },
                                                    ])
                                                  }
                                                >
                                                  Receive
                                                </Button>
                                                <Button
                                                  type="button"
                                                  variant="secondary"
                                                  size="sm"
                                                  aria-label={`Adjust ${packLabel(sku, r.unitCode)}`}
                                                  onClick={() => setAdjust({ row: r, skuId: sku.id })}
                                                >
                                                  Adjust
                                                </Button>
                                              </div>
                                            ) : null}
                                          </td>
                                        </tr>
                                      );
                                    })}
                                  </tbody>
                                </table>
                                </>
                              )}
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {addItem ? (
        <AddSupplyItemModal
          units={units}
          existingItems={items}
          initialName={addItem.name}
          onClose={() => setAddItem(null)}
          onCreated={handleItemCreated}
        />
      ) : null}

      {editItem ? (
        <EditItemModal
          supplyItem={editItem.item}
          units={units}
          existingItems={items}
          locationId={location.id}
          locationName={location.name}
          existingThreshold={thresholdByItem.get(editItem.item.id) || null}
          startWithNewPack={editItem.newPack}
          onClose={() => setEditItem(null)}
          onSaved={async () => {
            await reload();
          }}
        />
      ) : null}

      {showCommon ? (
        <CommonItemsModal
          units={units}
          existingItems={items}
          onClose={() => setShowCommon(false)}
          onAdded={handleCommonAdded}
        />
      ) : null}

      {receive ? (
        <BulkReceiveModal
          locationId={location.id}
          locationName={location.name}
          items={visibleItems}
          units={units}
          existingItems={items}
          prefill={receive.prefill}
          onClose={() => setReceive(null)}
          onReceived={handleReceived}
          onItemCreated={async () => {
            await reload();
          }}
        />
      ) : null}

      {adjust ? (
        <AdjustStockModal
          item={adjust.row.item}
          unitCode={adjust.row.unitCode}
          locationId={location.id}
          locationName={location.name}
          skus={adjust.row.skus}
          initialSkuId={adjust.skuId}
          onClose={() => setAdjust(null)}
          onAdjusted={handleAdjusted}
        />
      ) : null}

      {activity ? (
        <ActivityModal
          locationId={location.id}
          locationName={location.name}
          items={items}
          skus={skus}
          initialItemId={activity.itemId}
          onClose={() => setActivity(null)}
        />
      ) : null}

      {editingLocation ? (
        <EditStockLocationModal
          location={editingLocation}
          supplyItems={items}
          canWrite={canWrite}
          onClose={() => setEditingLocation(null)}
          onSaved={async () => {
            const locs = await onLocationsChanged();
            const updated = locs.find((l) => l.id === editingLocation.id);
            if (updated) setEditingLocation(updated);
          }}
        />
      ) : null}
    </div>
  );
};
