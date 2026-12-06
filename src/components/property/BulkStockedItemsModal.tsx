import React, { useMemo, useState } from "react";
import type { Property, SupplyItem } from "../../types";
import { propertySupplyItemsApi } from "../../services/propertySupplyItemsApi";
import { ApiError } from "../../config/api";
import { Button, FormField, Icon, Modal } from "../ui";
import { QuantityField } from "../stock/QuantityField";
import { toInputString } from "../../utils/format";

type Props = {
  propertyId: string;
  propertyName: string;
  allSupplyItems: SupplyItem[];
  /** Supply item ids this property already carries. */
  existingIds: Set<string>;
  /** Other properties whose usual items can be copied. */
  otherProperties: Property[];
  onClose: () => void;
  onSaved: (result: { added: number; updated: number }) => void | Promise<void>;
};

const UNCATEGORIZED = "Uncategorized";
const collator = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

/**
 * Pick many items a property usually carries in one go. Optionally set "keep stocked at" for each,
 * or copy another property's list as a starting point.
 */
export const BulkStockedItemsModal: React.FC<Props> = ({
  propertyId,
  propertyName,
  allSupplyItems,
  existingIds,
  otherProperties,
  onClose,
  onSaved,
}) => {
  /** supplyItemId -> keep-stocked-at as typed ("" = none) */
  const [selected, setSelected] = useState<Map<string, string>>(new Map());
  const [query, setQuery] = useState("");
  const [copyFrom, setCopyFrom] = useState("");
  const [copying, setCopying] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const items = useMemo(
    () => allSupplyItems.filter((i) => !i.archivedAt),
    [allSupplyItems]
  );

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    const map = new Map<string, SupplyItem[]>();
    for (const item of items) {
      const cat = item.category?.trim() || UNCATEGORIZED;
      if (q && !item.name.toLowerCase().includes(q) && !cat.toLowerCase().includes(q)) continue;
      map.set(cat, [...(map.get(cat) || []), item]);
    }
    return [...map.entries()]
      .sort(([a], [b]) => {
        if (a === UNCATEGORIZED) return 1;
        if (b === UNCATEGORIZED) return -1;
        return collator(a, b);
      })
      .map(([category, list]) => ({ category, list: list.sort((x, y) => collator(x.name, y.name)) }));
  }, [items, query]);

  const toggle = (id: string) => {
    setError("");
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(id)) next.delete(id);
      else next.set(id, "");
      return next;
    });
  };

  const toggleCategory = (list: SupplyItem[]) => {
    const addable = list.filter((i) => !existingIds.has(i.id));
    setSelected((prev) => {
      const next = new Map(prev);
      const allOn = addable.every((i) => next.has(i.id));
      for (const i of addable) {
        if (allOn) next.delete(i.id);
        else if (!next.has(i.id)) next.set(i.id, "");
      }
      return next;
    });
  };

  const setPar = (id: string, value: string) =>
    setSelected((prev) => new Map(prev).set(id, value));

  const copyList = async (propertyIdToCopy: string) => {
    setCopyFrom(propertyIdToCopy);
    if (!propertyIdToCopy) return;
    setCopying(true);
    setError("");
    try {
      const rows = await propertySupplyItemsApi.listByProperty(propertyIdToCopy);
      setSelected((prev) => {
        const next = new Map(prev);
        for (const row of rows) {
          if (existingIds.has(row.supplyItemId)) continue;
          if (!items.some((i) => i.id === row.supplyItemId)) continue;
          if (!next.has(row.supplyItemId)) {
            const par = Number(row.parQuantity) > 0 ? toInputString(row.parQuantity) : "";
            next.set(row.supplyItemId, par);
          }
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t load that property’s items.");
    } finally {
      setCopying(false);
    }
  };

  const submit = async () => {
    if (selected.size === 0) {
      setError("Tick at least one item to add.");
      return;
    }
    for (const [, par] of selected) {
      if (par !== "" && !(Number(par) >= 0)) {
        setError("“Keep stocked at” must be zero or more.");
        return;
      }
    }
    setBusy(true);
    setError("");
    try {
      const result = await propertySupplyItemsApi.upsertBulk(
        propertyId,
        [...selected.entries()].map(([supplyItemId, par]) => ({
          supplyItemId,
          parQuantity: par === "" ? 0 : Number(par),
        }))
      );
      await onSaved(result);
    } catch (err) {
      setError(
        err instanceof ApiError || err instanceof Error
          ? err.message
          : "Couldn’t add the items. Please try again."
      );
      setBusy(false);
    }
  };

  return (
    <Modal
      open
      onClose={onClose}
      title={`Add usual items · ${propertyName}`}
      maxWidth="760px"
      busy={busy}
    >
      <div className="inventory-form stacked-form">
        <p className="stock-form-note" style={{ margin: 0 }}>
          Tick the items this property normally carries. They’re listed first when you send stock.
          “Keep stocked at” is optional: the amount you aim to have there.
        </p>

        <div className="bulk-stocked-toolbar">
          <div className="stock-search is-block">
            <Icon name="search" size={16} />
            <input
              type="search"
              aria-label="Search items"
              placeholder="Search items"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              disabled={busy}
            />
          </div>
          {otherProperties.length > 0 ? (
            <FormField label="Copy items from another property" className="bulk-stocked-copy">
              {(inputProps) => (
                <select
                  {...inputProps}
                  value={copyFrom}
                  onChange={(e) => void copyList(e.target.value)}
                  disabled={busy || copying}
                >
                  <option value="">Choose a property…</option>
                  {otherProperties.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
            </FormField>
          ) : null}
        </div>

        {items.length === 0 ? (
          <p className="stock-form-note">
            You haven’t added any items yet. Add items on the Stock page first.
          </p>
        ) : groups.length === 0 ? (
          <p className="stock-form-note">No items match “{query}”.</p>
        ) : (
          groups.map(({ category, list }) => {
            const addable = list.filter((i) => !existingIds.has(i.id));
            const allOn = addable.length > 0 && addable.every((i) => selected.has(i.id));
            return (
              <section key={category} className="common-items-category">
                <div className="common-items-category-header">
                  <h4 className="stock-section-title">{category}</h4>
                  {addable.length > 0 ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => toggleCategory(list)}
                      disabled={busy}
                    >
                      {allOn ? "Clear" : "Select all"}
                    </Button>
                  ) : null}
                </div>
                <div className="bulk-stocked-list">
                  {list.map((item) => {
                    const already = existingIds.has(item.id);
                    const on = selected.has(item.id);
                    const unitCode = item.baseUnit?.code ?? "ea";
                    return (
                      <div key={item.id} className={already ? "bulk-stocked-row is-added" : "bulk-stocked-row"}>
                        <label className="common-items-option">
                          <input
                            type="checkbox"
                            checked={already || on}
                            disabled={busy || already}
                            onChange={() => toggle(item.id)}
                          />
                          <span>
                            {item.name}
                            {already ? " (already added)" : ""}
                          </span>
                        </label>
                        {on ? (
                          <div className="bulk-stocked-par">
                            <QuantityField
                              compact
                              value={selected.get(item.id) ?? ""}
                              onChange={(v) => setPar(item.id, v)}
                              unitCode={unitCode}
                              placeholder="Keep at"
                              aria-describedby={undefined}
                              disabled={busy}
                            />
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })
        )}

        {error ? (
          <p className="form-banner error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="form-actions common-items-footer">
          <span className="bulk-receive-summary" aria-live="polite" style={{ marginRight: "auto" }}>
            <strong>{selected.size}</strong> selected
          </span>
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="button" onClick={() => void submit()} disabled={busy || selected.size === 0}>
            {busy
              ? "Adding…"
              : selected.size === 0
                ? "Add items"
                : `Add ${selected.size} ${selected.size === 1 ? "item" : "items"}`}
          </Button>
        </div>
      </div>
    </Modal>
  );
};
