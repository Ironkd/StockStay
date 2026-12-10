import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import { locationSupplyThresholdsApi } from "../services/catalogueApi";
import type { LocationLowStockRow } from "../types";
import { formatQty } from "../utils/format";
import { unitWord } from "../utils/units";
import { Button, EmptyState, SectionHeader } from "../components/ui";

export const ShoppingListPage: React.FC = () => {
  const [lowStock, setLowStock] = useState<LocationLowStockRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const navigate = useNavigate();

  const refresh = async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await locationSupplyThresholdsApi.listLowStock();
      setLowStock(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t load the shopping list. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    refresh();
  }, []);

  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, []);

  const byCategory = useMemo(() => {
    const groups: Record<string, LocationLowStockRow[]> = {};
    for (const row of lowStock) {
      const cat = row.supplyItem?.category?.trim() || "Uncategorized";
      if (!groups[cat]) groups[cat] = [];
      groups[cat].push(row);
    }
    for (const cat of Object.keys(groups)) {
      groups[cat].sort((a, b) =>
        (a.supplyItem?.name || "").localeCompare(b.supplyItem?.name || "")
      );
    }
    const order = Object.keys(groups).sort((a, b) =>
      a.localeCompare(b, undefined, { sensitivity: "base" })
    );
    return { groups, order };
  }, [lowStock]);

  if (loading) {
    return (
      <div className="shopping-list-page">
        <SectionHeader title="Shopping List" />
        <EmptyState title="Loading…" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="shopping-list-page">
        <SectionHeader title="Shopping List" />
        <EmptyState error title="Couldn’t load the shopping list" body={error} />
      </div>
    );
  }

  const totalLowStock = byCategory.order.reduce(
    (sum, cat) => sum + byCategory.groups[cat].length,
    0
  );

  return (
    <div className="shopping-list-page">
      <SectionHeader
        title="Shopping List"
        actions={
          <Button variant="secondary" size="sm" onClick={() => navigate("/stock")}>
            View stock
          </Button>
        }
      />

      {totalLowStock === 0 ? (
        <EmptyState
          title="Nothing on the shopping list"
        />
      ) : (
        <div className="shopping-list-by-category">
          {byCategory.order.map((category) => {
            const list = byCategory.groups[category];
            return (
              <div key={category} className="shopping-list-category">
                <h3 className="shopping-list-category-title">{category}</h3>
                <ul className="shopping-list-items">
                  {list.map((row) => {
                    const onHand = Number(row.onHandBase);
                    const reorderPoint = Number(row.reorderPoint);
                    const need = Number(row.suggestedBuyBase) || 0;
                    const unitCode = row.supplyItem?.baseUnit?.code || "ea";
                    const isOut = onHand <= 0;
                    return (
                      <li key={row.id} className="shopping-list-item">
                        <span className="shopping-list-item-name">
                          {row.supplyItem?.name || "Unknown item"}
                        </span>
                        <span className="shopping-list-item-meta">
                          <span
                            className={
                              row.stockLocationId
                                ? "shopping-list-property is-clickable"
                                : "shopping-list-property"
                            }
                            role="link"
                            tabIndex={0}
                            onClick={() =>
                              row.stockLocationId &&
                              navigate(`/stock/${row.stockLocationId}`)
                            }
                            onKeyDown={(e) => {
                              if (
                                (e.key === "Enter" || e.key === " ") &&
                                row.stockLocationId
                              ) {
                                e.preventDefault();
                                navigate(`/stock/${row.stockLocationId}`);
                              }
                            }}
                          >
                            {row.stockLocation?.name ?? "Location"}
                          </span>
                          {" · "}
                          In stock: {formatQty(onHand, 2)} {unitWord(unitCode, onHand)}
                          {reorderPoint > 0 && (
                            <>
                              {" "}
                              · Low-stock alert at {formatQty(reorderPoint, 2)}
                            </>
                          )}
                          {need > 0 && (
                            <span
                              className={
                                isOut ? "shopping-list-need out" : "shopping-list-need"
                              }
                            >
                              {" "}
                              · Buy about {formatQty(need, 2)} {unitWord(unitCode, need)}
                            </span>
                          )}
                        </span>
                      </li>
                    );
                  })}
                </ul>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
