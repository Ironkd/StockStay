import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { apiRequest } from "../config/api";
import {
  skusApi,
  stockTransactionsApi,
} from "../services/catalogueApi";
import { stockLocationsApi } from "../services/stockLocationsApi";
import type {
  LocationSupplyThreshold,
  Sku,
  StockLocation,
  StockTransaction,
} from "../types";
import { Button, EmptyState, SectionHeader } from "../components/ui";
import { useSupplyItemUnits } from "../hooks/useSupplyItemUnits";
import { formatQty, toInputString } from "../utils/format";
import { unitWord } from "../utils/units";

const formatDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

const TRANSACTION_TYPE_OPTIONS: { value: string; label: string }[] = [
  { value: "", label: "All types" },
  { value: "receipt", label: "Stock received" },
  { value: "adjustment", label: "Adjustment" },
  { value: "replenishment_out", label: "Sent to property" },
  { value: "replenishment_in", label: "Returned from property" },
  { value: "invoice", label: "Invoice" },
];

const transactionTypeLabel: Record<string, string> = {
  receipt: "Stock received",
  adjustment: "Adjustment",
  replenishment_out: "Sent to property",
  replenishment_in: "Returned from property",
  invoice: "Invoice",
};

const REFERENCE_TYPE_LABEL: Record<string, string> = {
  replenishment: "Sent to property",
  stock_intake: "Received",
  transfer_compensation: "Transfer correction",
};

/** Plain-language "why" for a stock movement (never the raw reference type or its id). */
const referenceLabel = (transaction: StockTransaction): string => {
  if (transaction.referenceType && REFERENCE_TYPE_LABEL[transaction.referenceType]) {
    return REFERENCE_TYPE_LABEL[transaction.referenceType];
  }
  return transaction.reason || "—";
};

const REPORT_TRANSACTION_LIMIT = 1000;

const getTransactionBusinessDate = (transaction: StockTransaction) =>
  transaction.effectiveAt || transaction.createdAt;

const listAllLocationSupplyThresholds = async (): Promise<LocationSupplyThreshold[]> =>
  apiRequest<LocationSupplyThreshold[]>("/stock-location-supply-thresholds");

function escapeCsvCell(value: string | number): string {
  const s = String(value ?? "");
  if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function downloadCsv(filename: string, rows: string[][]) {
  const csv = rows.map((row) => row.map(escapeCsvCell).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

type LocationOnHandRow = {
  key: string;
  stockLocationId: string;
  locationName: string;
  supplyItemId: string;
  supplyItemName: string;
  category: string;
  onHandBase: number;
  reorderPoint: number;
  status: "OK" | "Low stock" | "Out of stock";
};

function statusFor(onHand: number, reorderPoint: number): LocationOnHandRow["status"] {
  if (onHand <= 0) return "Out of stock";
  if (reorderPoint > 0 && onHand <= reorderPoint) return "Low stock";
  return "OK";
}

export const ReportsPage: React.FC = () => {
  const { unitCodeOf } = useSupplyItemUnits();
  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [skus, setSkus] = useState<Sku[]>([]);
  const [thresholdsByLocation, setThresholdsByLocation] = useState<
    Map<string, LocationSupplyThreshold[]>
  >(new Map());
  const [transactions, setTransactions] = useState<StockTransaction[]>([]);
  const [loadingStocks, setLoadingStocks] = useState(true);
  const [loadingTransactions, setLoadingTransactions] = useState(true);
  const [stockError, setStockError] = useState<string | null>(null);
  const [transactionsError, setTransactionsError] = useState<string | null>(null);

  const [locationFilter, setLocationFilter] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [stockStatusFilter, setStockStatusFilter] = useState("");

  const [transactionTypeFilter, setTransactionTypeFilter] = useState("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const isMountedRef = useRef(true);
  const stockRequestIdRef = useRef(0);
  const transactionRequestIdRef = useRef(0);

  useEffect(() => {
    // Re-arm on every mount: React StrictMode (dev) mounts, unmounts, then mounts again, and a guard
    // that is only ever cleared would ignore every response and leave the page "Loading…" forever.
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      stockRequestIdRef.current += 1;
      transactionRequestIdRef.current += 1;
    };
  }, []);

  const loadStocks = useCallback(() => {
    const requestId = ++stockRequestIdRef.current;
    setLoadingStocks(true);
    setStockError(null);

    Promise.all([stockLocationsApi.getAll(), skusApi.getAll(), listAllLocationSupplyThresholds()])
      .then(([locs, allSkus, thresholds]) => {
        if (!isMountedRef.current || requestId !== stockRequestIdRef.current) {
          return;
        }
        setLocations(locs);
        setSkus(allSkus);
        const entries = new Map<string, LocationSupplyThreshold[]>();
        for (const loc of locs) {
          entries.set(loc.id, []);
        }
        for (const row of thresholds) {
          const current = entries.get(row.stockLocationId) || [];
          current.push(row);
          entries.set(row.stockLocationId, current);
        }
        for (const [locationId, rows] of entries) {
          rows.sort((a, b) => {
            const aName = a.supplyItem?.name || "";
            const bName = b.supplyItem?.name || "";
            return aName.localeCompare(bName, undefined, { sensitivity: "base" });
          });
          entries.set(locationId, rows);
        }
        setThresholdsByLocation(entries);
      })
      .catch(() => {
        if (!isMountedRef.current || requestId !== stockRequestIdRef.current) {
          return;
        }
        setLocations([]);
        setSkus([]);
        setThresholdsByLocation(new Map());
        setStockError("Couldn’t load your stock levels. Please try again.");
      })
      .finally(() => {
        if (!isMountedRef.current || requestId !== stockRequestIdRef.current) {
          return;
        }
        setLoadingStocks(false);
      });
  }, []);

  useEffect(() => {
    loadStocks();
  }, [loadStocks]);

  const loadTransactions = useCallback(() => {
    const requestId = ++transactionRequestIdRef.current;
    setLoadingTransactions(true);
    setTransactionsError(null);
    stockTransactionsApi
      .getAll({
        transactionType: transactionTypeFilter || undefined,
        fromDate: fromDate || undefined,
        toDate: toDate || undefined,
        limit: REPORT_TRANSACTION_LIMIT,
      })
      .then((rows) => {
        if (!isMountedRef.current || requestId !== transactionRequestIdRef.current) {
          return;
        }
        setTransactions(rows);
      })
      .catch(() => {
        if (!isMountedRef.current || requestId !== transactionRequestIdRef.current) {
          return;
        }
        setTransactions([]);
        setTransactionsError("Couldn’t load the stock activity. Please try again.");
      })
      .finally(() => {
        if (!isMountedRef.current || requestId !== transactionRequestIdRef.current) {
          return;
        }
        setLoadingTransactions(false);
      });
  }, [transactionTypeFilter, fromDate, toDate]);

  useEffect(() => {
    loadTransactions();
  }, [loadTransactions]);

  const skuByStockOnHandId = useMemo(() => {
    const map = new Map<string, { sku: Sku; locationName: string }>();
    for (const sku of skus) {
      const hands = sku.stockOnHands?.length
        ? sku.stockOnHands
        : sku.stockOnHand
          ? [sku.stockOnHand]
          : [];
      for (const soh of hands) {
        map.set(soh.id, {
          sku,
          locationName: soh.stockLocation?.name || "Location",
        });
      }
    }
    return map;
  }, [skus]);

  const describeEntity = (row: StockTransaction): string => {
    if (row.entityType === "property_stock") {
      return "Old property record";
    }
    const hit = skuByStockOnHandId.get(row.entityId);
    if (hit) return `${hit.sku.name}, ${hit.locationName}`;
    return "Stock";
  };

  const locationOnHandRows = useMemo((): LocationOnHandRow[] => {
    const agg = new Map<
      string,
      {
        stockLocationId: string;
        locationName: string;
        supplyItemId: string;
        supplyItemName: string;
        category: string;
        onHandBase: number;
      }
    >();

    for (const sku of skus) {
      const supplyItemId = sku.supplyItemId || sku.supplyItem?.id;
      if (!supplyItemId) continue;
      const hands = sku.stockOnHands?.length
        ? sku.stockOnHands
        : sku.stockOnHand
          ? [sku.stockOnHand]
          : [];
      for (const soh of hands) {
        const locId = soh.stockLocationId;
        const key = `${locId}::${supplyItemId}`;
        const packs = Number(soh.quantity) || 0;
        const packSize = Number(sku.packSize) || 0;
        const base = packs * packSize;
        const existing = agg.get(key);
        if (existing) {
          existing.onHandBase += base;
        } else {
          agg.set(key, {
            stockLocationId: locId,
            locationName:
              soh.stockLocation?.name ||
              locations.find((l) => l.id === locId)?.name ||
              "Location",
            supplyItemId,
            supplyItemName: sku.supplyItem?.name || "Item",
            category: (sku.supplyItem?.category || "").trim(),
            onHandBase: base,
          });
        }
      }
    }

    for (const [locId, thresholds] of thresholdsByLocation) {
      for (const t of thresholds) {
        const key = `${locId}::${t.supplyItemId}`;
        if (!agg.has(key)) {
          agg.set(key, {
            stockLocationId: locId,
            locationName:
              t.stockLocation?.name ||
              locations.find((l) => l.id === locId)?.name ||
              "Location",
            supplyItemId: t.supplyItemId,
            supplyItemName: t.supplyItem?.name || "Item",
            category: (t.supplyItem?.category || "").trim(),
            onHandBase: Number(t.onHandBase) || 0,
          });
        }
      }
    }

    let rows: LocationOnHandRow[] = Array.from(agg.entries()).map(([key, row]) => {
      const thresholds = thresholdsByLocation.get(row.stockLocationId) || [];
      const thr = thresholds.find((t) => t.supplyItemId === row.supplyItemId);
      const reorderPoint = Number(thr?.reorderPoint) || 0;
      return {
        key,
        ...row,
        reorderPoint,
        status: statusFor(row.onHandBase, reorderPoint),
      };
    });

    if (locationFilter) rows = rows.filter((r) => r.stockLocationId === locationFilter);
    if (categoryFilter) rows = rows.filter((r) => r.category === categoryFilter);
    if (stockStatusFilter === "low") rows = rows.filter((r) => r.status === "Low stock");
    if (stockStatusFilter === "out") rows = rows.filter((r) => r.status === "Out of stock");
    return rows.sort((a, b) =>
      `${a.locationName}${a.supplyItemName}`.localeCompare(
        `${b.locationName}${b.supplyItemName}`,
        undefined,
        { sensitivity: "base" }
      )
    );
  }, [skus, locations, thresholdsByLocation, locationFilter, categoryFilter, stockStatusFilter]);

  const allCategories = useMemo(
    () =>
      [...new Set(locationOnHandRows.map((r) => r.category).filter(Boolean))].sort(),
    [locationOnHandRows]
  );

  return (
    <div className="reports-page">
      <SectionHeader title="Reports" />

      <section className="report-section">
        <SectionHeader
          compact
          title="Stock by location"
          actions={
            locationOnHandRows.length > 0 ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const rows = [
                    [
                      "Location",
                      "Item",
                      "Category",
                      "In stock",
                      "Unit",
                      "Low-stock alert at",
                      "Status",
                    ],
                    ...locationOnHandRows.map((r) => [
                      r.locationName,
                      r.supplyItemName,
                      r.category || "—",
                      toInputString(r.onHandBase),
                      unitWord(unitCodeOf(r.supplyItemId), 2),
                      toInputString(r.reorderPoint),
                      r.status,
                    ]),
                  ];
                  downloadCsv(
                    `location-stock-${new Date().toISOString().slice(0, 10)}.csv`,
                    rows
                  );
                }}
              >
                Download spreadsheet (CSV)
              </Button>
            ) : undefined
          }
        />
        <div className="report-filters">
          <label>
            <span>Location</span>
            <select
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
              className="report-filter-select"
            >
              <option value="">All locations</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Category</span>
            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="report-filter-select"
            >
              <option value="">All categories</option>
              {allCategories.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>Stock status</span>
            <select
              value={stockStatusFilter}
              onChange={(e) => setStockStatusFilter(e.target.value)}
              className="report-filter-select"
            >
              <option value="">All</option>
              <option value="low">Low stock only</option>
              <option value="out">Out of stock only</option>
            </select>
          </label>
        </div>
        {loadingStocks ? (
          <EmptyState title="Loading stock levels…" />
        ) : stockError ? (
          <EmptyState title="Couldn't load stock levels" body={stockError} error primaryLabel="Retry" onPrimary={loadStocks} />
        ) : (
          <div className="table-wrapper">
            <table className="reports-movements-table">
              <thead>
                <tr>
                  <th>Location</th>
                  <th>Item</th>
                  <th>Category</th>
                  <th>In stock</th>
                  <th>Low-stock alert at</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {locationOnHandRows.map((r) => (
                  <tr key={r.key}>
                    <td>{r.locationName}</td>
                    <td>{r.supplyItemName}</td>
                    <td>{r.category || "—"}</td>
                    <td>
                      {formatQty(r.onHandBase, 2)} {unitWord(unitCodeOf(r.supplyItemId), r.onHandBase)}
                    </td>
                    <td>
                      {r.reorderPoint > 0
                        ? `${formatQty(r.reorderPoint, 2)} ${unitWord(unitCodeOf(r.supplyItemId), r.reorderPoint)}`
                        : "—"}
                    </td>
                    <td>
                      <span
                        className={
                          r.status === "Out of stock"
                            ? "movement-out"
                            : r.status === "Low stock"
                              ? "report-low"
                              : ""
                        }
                      >
                        {r.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!loadingStocks && !stockError && locationOnHandRows.length === 0 && (
          <EmptyState title="No stock matches the filters." />
        )}
      </section>

      <section className="report-section">
        <SectionHeader
          compact
          title="Recent stock transactions"
          actions={
            transactions.length > 0 ? (
              <Button
                variant="secondary"
                size="sm"
                onClick={() => {
                  const rows = [
                    ["Date", "Type", "Item", "Change", "Reference"],
                    ...transactions.map((t) => [
                      formatDate(getTransactionBusinessDate(t)),
                      transactionTypeLabel[t.transactionType] ?? t.transactionType,
                      describeEntity(t),
                      toInputString(t.quantityDelta),
                      referenceLabel(t),
                    ]),
                  ];
                  downloadCsv(
                    `stock-transactions-${new Date().toISOString().slice(0, 10)}.csv`,
                    rows
                  );
                }}
              >
                Download spreadsheet (CSV)
              </Button>
            ) : undefined
          }
        />
        <div className="report-filters">
          <label>
            <span>Transaction type</span>
            <select
              value={transactionTypeFilter}
              onChange={(e) => setTransactionTypeFilter(e.target.value)}
              className="report-filter-select"
            >
              {TRANSACTION_TYPE_OPTIONS.map((opt) => (
                <option key={opt.value || "all"} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>From date</span>
            <input
              type="date"
              value={fromDate}
              onChange={(e) => setFromDate(e.target.value)}
              className="report-filter-input"
            />
          </label>
          <label>
            <span>To date</span>
            <input
              type="date"
              value={toDate}
              onChange={(e) => setToDate(e.target.value)}
              className="report-filter-input"
            />
          </label>
        </div>
        {loadingTransactions ? (
          <EmptyState title="Loading transactions…" />
        ) : transactionsError ? (
          <EmptyState title="Couldn't load transactions" body={transactionsError} error primaryLabel="Retry" onPrimary={loadTransactions} />
        ) : transactions.length === 0 ? (
          <EmptyState
            title="No transactions found"
          />
        ) : (
          <div className="table-wrapper">
            <table className="reports-movements-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Type</th>
                  <th>Item</th>
                  <th>Change</th>
                  <th>Reference</th>
                </tr>
              </thead>
              <tbody>
                {transactions.map((t) => (
                  <tr key={t.id}>
                    <td>{formatDate(getTransactionBusinessDate(t))}</td>
                    <td>{transactionTypeLabel[t.transactionType] ?? t.transactionType}</td>
                    <td>{describeEntity(t)}</td>
                    <td>
                      <span
                        className={
                          Number(t.quantityDelta) >= 0 ? "movement-in" : "movement-out"
                        }
                      >
                        {Number(t.quantityDelta) >= 0 ? "+" : ""}
                        {formatQty(t.quantityDelta)}
                      </span>
                    </td>
                    <td>{referenceLabel(t)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
};
