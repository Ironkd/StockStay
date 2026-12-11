import React, { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import type {
  Sku,
  StockIntakeRow,
  StockIntakeRowError,
  SupplyItem,
  UnitOfMeasure,
} from "../../types";
import { skusApi, stockIntakeApi } from "../../services/catalogueApi";
import { ApiError } from "../../config/api";
import { Button, Combobox, ConfirmDialog, Icon, Modal } from "../ui";
import type { ComboboxOption } from "../ui";
import { AddSupplyItemModal } from "./AddSupplyItemModal";
import { formatCurrency, formatQty } from "../../utils/format";
import { isMeasured, packLabel, packNoun, packTotal, sameBrand, unitShort } from "../../utils/units";
import { PackContentsField } from "./PackContentsField";

type Field = "item" | "pack" | "quantity" | "price";

type Row = {
  key: string;
  itemText: string;
  supplyItemId: string;
  /** An existing SKU id, or "new" for a pack size that doesn't exist yet. */
  packChoice: string;
  /** Counted items: items per pack. Measured items: containers per pack (blank = 1). */
  packSize: string;
  /** Measured items only: size of each container (e.g. 750 for 750 ml). */
  packEach: string;
  /** Brand or product for a new pack (same size, different brand = different pack). */
  brand: string;
  quantity: string;
  price: string;
  priceTouched: boolean;
  /** Added by "Add common items" / a row action. Skipped if the user never fills it in. */
  prefilled: boolean;
  errors: Partial<Record<Field, string>>;
};

export type BulkReceivePrefill = { supplyItemId: string; skuId?: string };

type Props = {
  locationId: string;
  locationName: string;
  /** Items that can be received here (already filtered by the location's category visibility). */
  items: SupplyItem[];
  units: UnitOfMeasure[];
  existingItems: SupplyItem[];
  prefill?: BulkReceivePrefill[];
  onClose: () => void;
  /** Called after a successful receive. */
  onReceived: (result: { received: number; createdSkus: number }) => void | Promise<void>;
  /** Called when a new item is created from inside the grid, so the page can refresh. */
  onItemCreated?: (item: SupplyItem) => void | Promise<void>;
};

let rowSeq = 0;
function blankRow(): Row {
  rowSeq += 1;
  return {
    key: `row-${rowSeq}`,
    itemText: "",
    supplyItemId: "",
    packChoice: "",
    packSize: "",
    packEach: "",
    brand: "",
    quantity: "",
    price: "",
    priceTouched: false,
    prefilled: false,
    errors: {},
  };
}

function isBlank(r: Row): boolean {
  return (
    !r.itemText.trim() && !r.supplyItemId && !r.quantity && !r.price && !r.packSize && !r.packEach && !r.brand
  );
}

/** A row counts toward the receipt unless it was prefilled and never filled in. */
function isIncluded(r: Row): boolean {
  if (isBlank(r)) return false;
  if (r.prefilled && !r.quantity && !r.packSize && !r.packEach && !r.brand && !r.priceTouched)
    return false;
  return true;
}

function localToday(): string {
  const d = new Date();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

/** The price we already know for a pack at a location (last paid there, else catalogue price). */
function lastKnownPrice(sku: Sku | undefined, locationId: string): number | null {
  if (!sku) return null;
  const here = sku.stockOnHands?.find((h) => h.stockLocationId === locationId);
  const raw = here?.lastPurchasePrice ?? sku.purchasePrice;
  return raw == null ? null : Number(raw);
}

/** Choose a sensible pack (and price) for an item's row. Mutates `row`. */
function applyPackDefault(row: Row, list: Sku[], locationId: string, preferredSkuId?: string) {
  const stockedHere = list.find((s) => s.stockOnHands?.some((h) => h.stockLocationId === locationId));
  const chosen = list.find((s) => s.id === preferredSkuId) || stockedHere || list[0];
  if (chosen) {
    row.packChoice = chosen.id;
    row.packSize = "";
    row.packEach = "";
    const price = lastKnownPrice(chosen, locationId);
    if (!row.priceTouched) row.price = price == null ? "" : String(price);
  } else {
    row.packChoice = "new";
    if (!row.priceTouched) row.price = "";
  }
}

function groupSkusByItem(skus: Sku[]): Map<string, Sku[]> {
  const map = new Map<string, Sku[]>();
  for (const s of skus) {
    const list = map.get(s.supplyItemId) || [];
    list.push(s);
    map.set(s.supplyItemId, list);
  }
  for (const list of map.values()) list.sort((a, b) => Number(a.packSize) - Number(b.packSize));
  return map;
}

export const BulkReceiveModal: React.FC<Props> = ({
  locationId,
  locationName,
  items: initialItems,
  units,
  existingItems,
  prefill,
  onClose,
  onReceived,
  onItemCreated,
}) => {
  const [items, setItems] = useState<SupplyItem[]>(initialItems);
  const [skus, setSkus] = useState<Sku[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [rows, setRows] = useState<Row[]>([blankRow()]);
  const [date, setDate] = useState(localToday());
  const [supplier, setSupplier] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [planLimit, setPlanLimit] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [creatingForRow, setCreatingForRow] = useState<{ key: string; name: string } | null>(null);
  const gridRef = useRef<HTMLTableElement>(null);
  const focusAfterRender = useRef<string | null>(null);

  const skusByItem = useMemo(() => groupSkusByItem(skus), [skus]);

  const itemById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const unitCodeFor = (item?: SupplyItem) =>
    item?.baseUnit?.code || units.find((u) => u.id === item?.baseUnitId)?.code;

  const knownPrice = (sku: Sku | undefined): number | null => lastKnownPrice(sku, locationId);

  const skuById = useMemo(() => new Map(skus.map((s) => [s.id, s])), [skus]);

  useEffect(() => {
    let cancelled = false;
    // Everything the first render needs (SKUs, prefilled rows, loading flag) is set in one
    // batch, so there is never a flash of an empty grid before the prefill appears.
    (async () => {
      try {
        const loaded = await skusApi.getAll();
        if (cancelled) return;
        setSkus(loaded);
        if (prefill && prefill.length > 0) {
          const byItem = groupSkusByItem(loaded);
          const prefilledRows: Row[] = [];
          for (const p of prefill) {
            const item = initialItems.find((i) => i.id === p.supplyItemId);
            if (!item) continue;
            const row = blankRow();
            row.itemText = item.name;
            row.supplyItemId = item.id;
            row.prefilled = true;
            applyPackDefault(row, byItem.get(item.id) || [], locationId, p.skuId);
            prefilledRows.push(row);
          }
          if (prefilledRows.length > 0) setRows([...prefilledRows, blankRow()]);
        }
      } catch (err) {
        if (!cancelled) setLoadError(err instanceof Error ? err.message : "Couldn't load your packs.");
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
    // Runs once on mount: the modal is remounted for each receive.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!focusAfterRender.current) return;
    const el = gridRef.current?.querySelector<HTMLElement>(
      `[data-row-key="${focusAfterRender.current}"] [data-grid-input]`
    );
    el?.focus();
    focusAfterRender.current = null;
  });

  const updateRow = (key: string, patch: Partial<Row>, clear: Field[] = []) => {
    setRows((prev) => {
      const next = prev.map((r) => {
        if (r.key !== key) return r;
        const errors = { ...r.errors };
        for (const f of clear) delete errors[f];
        return { ...r, ...patch, errors };
      });
      // Always keep one empty row at the end to type into.
      return isBlank(next[next.length - 1]) ? next : [...next, blankRow()];
    });
    setError("");
    setPlanLimit(false);
  };

  const selectItem = (key: string, itemId: string) => {
    const item = itemById.get(itemId);
    if (!item) return;
    setRows((prev) => {
      const next = prev.map((r) => {
        if (r.key !== key) return r;
        const draft: Row = {
          ...r,
          itemText: item.name,
          supplyItemId: item.id,
          priceTouched: false,
          prefilled: false,
          errors: {},
        };
        applyPackDefault(draft, skusByItem.get(item.id) || [], locationId);
        return draft;
      });
      return isBlank(next[next.length - 1]) ? next : [...next, blankRow()];
    });
  };

  const choosePack = (key: string, value: string) => {
    setRows((prev) =>
      prev.map((r) => {
        if (r.key !== key) return r;
        const draft: Row = { ...r, packChoice: value, errors: { ...r.errors, pack: undefined } };
        if (!r.priceTouched) {
          const price = value === "new" ? null : knownPrice(skuById.get(value));
          draft.price = price == null ? "" : String(price);
        }
        return draft;
      })
    );
  };

  const removeRow = (key: string) => {
    setRows((prev) => {
      const next = prev.filter((r) => r.key !== key);
      if (next.length === 0 || !isBlank(next[next.length - 1])) next.push(blankRow());
      return next;
    });
  };

  // Items alone (e.g. prefilled from "Add common items") aren't worth a discard warning;
  // typed quantities, prices and pack sizes are.
  const dirty = rows.some(
    (r) => r.quantity !== "" || r.priceTouched || r.packSize !== "" || r.packEach !== "" || r.brand !== ""
  );
  const requestClose = () => {
    if (busy) return;
    if (dirty) setConfirmDiscard(true);
    else onClose();
  };

  /** Enter moves to the next input like a spreadsheet; Cmd/Ctrl+Enter submits. */
  const onGridKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Enter") return;
    const target = e.target as HTMLElement;
    if (e.metaKey || e.ctrlKey) return; // handled by submit
    if (target.tagName !== "INPUT" && target.tagName !== "SELECT") return;
    if (e.defaultPrevented) return;
    e.preventDefault();
    const inputs = Array.from(
      gridRef.current?.querySelectorAll<HTMLElement>("[data-grid-input]") ?? []
    );
    const idx = inputs.indexOf(target);
    if (idx >= 0 && idx < inputs.length - 1) {
      inputs[idx + 1].focus();
    }
  };

  const buildPayload = () => {
    const keys: string[] = [];
    const payload: StockIntakeRow[] = [];
    let valid = true;
    const checked = rows.map((r) => {
      if (!isIncluded(r)) return r;
      const errors: Partial<Record<Field, string>> = {};
      const item = itemById.get(r.supplyItemId);
      const sku = r.packChoice && r.packChoice !== "new" ? skuById.get(r.packChoice) : undefined;
      if (!item) errors.item = r.itemText.trim() ? "Pick an item from the list." : "Choose an item.";
      if (item && r.packChoice === "new") {
        const unitCode = unitCodeFor(item);
        const size = packTotal(unitCode, r.packSize, r.packEach);
        if (size == null) {
          errors.pack = isMeasured(unitCode)
            ? `Enter the size of each container, in ${unitShort(unitCode)}.`
            : "Enter how many are in each pack.";
        } else if (
          (skusByItem.get(item.id) || []).some(
            (s) => Number(s.packSize) === size && sameBrand(s.brand, r.brand)
          )
        ) {
          errors.pack = `You already have this pack (${packLabel({ brand: r.brand, packSize: size }, unitCode)}). Choose it from the list.`;
        }
      }
      const qty = Number(r.quantity);
      if (!(qty > 0)) errors.quantity = "Enter how many you bought.";
      const priceBlank = r.price.trim() === "";
      if (!priceBlank && !(Number(r.price) >= 0)) errors.price = "Must be 0 or more.";
      if (priceBlank && item && !(sku && knownPrice(sku) != null)) {
        errors.price = "Enter the price you paid.";
      }
      if (Object.keys(errors).length > 0) {
        valid = false;
        return { ...r, errors };
      }
      keys.push(r.key);
      const row: StockIntakeRow =
        r.packChoice === "new"
          ? {
              supplyItemId: r.supplyItemId,
              packSize: packTotal(unitCodeFor(item), r.packSize, r.packEach) as number,
              ...(r.brand.trim() ? { brand: r.brand.trim() } : {}),
              quantity: qty,
            }
          : { skuId: r.packChoice, quantity: qty };
      if (!priceBlank) row.purchasePrice = Number(r.price);
      payload.push(row);
      return { ...r, errors: {} };
    });
    return { valid, checked, keys, payload };
  };

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setError("");
    setPlanLimit(false);
    const { valid, checked, keys, payload } = buildPayload();
    setRows(checked);
    if (!valid) {
      setError("Some rows need attention. They’re marked in red.");
      return;
    }
    if (payload.length === 0) {
      setError("Add at least one item to receive.");
      return;
    }
    setBusy(true);
    try {
      const result = await stockIntakeApi.receive({
        stockLocationId: locationId,
        purchasedAt: date,
        ...(supplier.trim() ? { supplier: supplier.trim() } : {}),
        rows: payload,
      });
      await onReceived({ received: result.received, createdSkus: result.createdSkus });
    } catch (err) {
      if (err instanceof ApiError && err.code === "INTAKE_INVALID") {
        const serverRows = (err.body.rows as StockIntakeRowError[] | undefined) ?? [];
        const fieldFor: Record<string, Field> = {
          skuId: "pack",
          supplyItemId: "item",
          packSize: "pack",
          quantity: "quantity",
          purchasePrice: "price",
        };
        setRows((prev) =>
          prev.map((r) => {
            const index = keys.indexOf(r.key);
            const mine = serverRows.filter((x) => x.index === index);
            if (mine.length === 0) return r;
            const errors: Partial<Record<Field, string>> = {};
            for (const m of mine) errors[fieldFor[m.field] ?? "item"] = m.message;
            return { ...r, errors };
          })
        );
        setError("Some rows need attention. They’re marked in red.");
      } else if (err instanceof ApiError && err.code === "PLAN_LIMIT") {
        setPlanLimit(true);
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : "Couldn't receive stock. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  const filled = rows.filter(isIncluded);
  const totals = useMemo(() => {
    let packs = 0;
    let cost = 0;
    let costKnown = true;
    for (const r of filled) {
      const q = Number(r.quantity);
      if (q > 0) packs += q;
      const p = Number(r.price);
      if (q > 0 && r.price.trim() !== "" && p >= 0) cost += q * p;
      else if (q > 0) costKnown = false;
    }
    return { packs, cost, costKnown };
  }, [filled]);

  const itemOptions: ComboboxOption[] = useMemo(
    () =>
      [...items]
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
        .map((i) => ({ value: i.id, label: i.name, hint: i.category || undefined })),
    [items]
  );

  return (
    <>
      <Modal
        open
        onClose={requestClose}
        title={`Receive stock · ${locationName}`}
        maxWidth="1020px"
        busy={busy}
      >
        {loading ? (
          <p className="stock-form-note">Loading your items…</p>
        ) : loadError ? (
          <p className="form-banner error" role="alert">
            {loadError}
          </p>
        ) : (
          <form
            className="inventory-form stacked-form"
            onSubmit={submit}
            onKeyDown={(e) => {
              onGridKeyDown(e);
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                void submit();
              }
            }}
          >
            <div className="bulk-receive-top">
              <p className="stock-form-note" style={{ margin: 0, flex: "1 1 260px" }}>
                Add everything you’ve just bought. Press <kbd>Enter</kbd> to move to the next box.
                Choosing a new brand or pack size sets up a new pack automatically, with its own
                stock.
              </p>
              <label className="field bulk-receive-supplier">
                <span className="field-label">Bought from (optional)</span>
                <input
                  value={supplier}
                  onChange={(e) => setSupplier(e.target.value)}
                  placeholder="e.g. Costco, Amazon"
                  disabled={busy}
                />
              </label>
              <label className="field bulk-receive-date">
                <span className="field-label">Date received</span>
                <input
                  type="date"
                  value={date}
                  max={localToday()}
                  onChange={(e) => setDate(e.target.value)}
                  disabled={busy}
                  required
                />
              </label>
            </div>

            <div className="bulk-grid-wrapper">
              <table className="bulk-grid" ref={gridRef} aria-label="Stock to receive">
                <thead>
                  <tr>
                    <th style={{ width: "26%" }}>Item</th>
                    <th style={{ width: "26%" }}>Pack</th>
                    <th style={{ width: "13%" }}>How many bought</th>
                    <th style={{ width: "15%" }}>Price per pack</th>
                    <th className="is-total" style={{ width: "12%" }}>
                      Total
                    </th>
                    <th style={{ width: "4%" }}>
                      <span className="sr-only">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r, idx) => {
                    const item = itemById.get(r.supplyItemId);
                    const list = item ? skusByItem.get(item.id) || [] : [];
                    const unitCode = unitCodeFor(item);
                    const sku = r.packChoice && r.packChoice !== "new" ? skuById.get(r.packChoice) : undefined;
                    const known = sku ? knownPrice(sku) : null;
                    const qty = Number(r.quantity);
                    const price = Number(r.price);
                    const lineTotal =
                      qty > 0 && r.price.trim() !== "" && price >= 0 ? qty * price : null;
                    return (
                      <tr key={r.key} data-row-key={r.key}>
                        <td className="cell-item" data-label="Item">
                          <Combobox
                            inputValue={r.itemText}
                            onInputChange={(text) =>
                              updateRow(
                                r.key,
                                {
                                  itemText: text,
                                  // Editing the text un-picks the item.
                                  ...(r.supplyItemId && itemById.get(r.supplyItemId)?.name !== text
                                    ? {
                                        supplyItemId: "",
                                        packChoice: "",
                                        packSize: "",
                                        packEach: "",
                                        brand: "",
                                        prefilled: false,
                                      }
                                    : {}),
                                },
                                ["item"]
                              )
                            }
                            options={itemOptions}
                            onSelect={(o) => selectItem(r.key, o.value)}
                            allowCreate
                            createLabel={(text) => `Add “${text}” as a new item`}
                            onCreate={(text) => setCreatingForRow({ key: r.key, name: text })}
                            placeholder="Search or add an item"
                            aria-label={`Item, row ${idx + 1}`}
                            invalid={Boolean(r.errors.item)}
                            disabled={busy}
                            inputRef={(el) => {
                              if (el) el.setAttribute("data-grid-input", "");
                            }}
                          />
                          {r.errors.item ? <span className="bulk-cell-error">{r.errors.item}</span> : null}
                        </td>
                        <td className="cell-pack" data-label="Pack">
                          {item ? (
                            <>
                              {list.length > 0 ? (
                                <select
                                  data-grid-input
                                  aria-label={`Pack, row ${idx + 1}`}
                                  value={r.packChoice}
                                  onChange={(e) => choosePack(r.key, e.target.value)}
                                  disabled={busy}
                                >
                                  {list.map((s) => (
                                    <option key={s.id} value={s.id}>
                                      {packLabel(s, unitCode)}
                                    </option>
                                  ))}
                                  <option value="new">New pack size…</option>
                                </select>
                              ) : null}
                              {r.packChoice === "new" ? (
                                <div style={list.length > 0 ? { marginTop: 6 } : undefined}>
                                  <PackContentsField
                                    gridInput
                                    unitCode={unitCode}
                                    count={r.packSize}
                                    each={r.packEach}
                                    labelSuffix={`row ${idx + 1}`}
                                    invalid={Boolean(r.errors.pack)}
                                    disabled={busy}
                                    onChange={({ count, each }) =>
                                      updateRow(r.key, { packSize: count, packEach: each }, ["pack"])
                                    }
                                  />
                                </div>
                              ) : null}
                              {r.packChoice === "new" ? (
                                <input
                                  data-grid-input
                                  aria-label={`Brand or product, row ${idx + 1}`}
                                  placeholder="Brand or product (optional)"
                                  value={r.brand}
                                  onChange={(e) =>
                                    updateRow(r.key, { brand: e.target.value }, ["pack"])
                                  }
                                  disabled={busy}
                                  style={{ marginTop: 6 }}
                                />
                              ) : null}
                              {r.errors.pack ? (
                                <span className="bulk-cell-error">{r.errors.pack}</span>
                              ) : null}
                            </>
                          ) : (
                            <span className="bulk-cell-note">Choose an item first</span>
                          )}
                        </td>
                        <td className="cell-qty" data-label="How many bought">
                          <input
                            data-grid-input
                            type="number"
                            min="0"
                            step="any"
                            inputMode="decimal"
                            aria-label={`How many bought, row ${idx + 1}`}
                            value={r.quantity}
                            onChange={(e) => updateRow(r.key, { quantity: e.target.value }, ["quantity"])}
                            aria-invalid={r.errors.quantity ? true : undefined}
                            disabled={busy}
                          />
                          {r.errors.quantity ? (
                            <span className="bulk-cell-error">{r.errors.quantity}</span>
                          ) : item ? (
                            <span className="bulk-cell-note">
                              {packNoun(
                                sku ? Number(sku.packSize) : packTotal(unitCode, r.packSize, r.packEach),
                                unitCode
                              )}
                            </span>
                          ) : null}
                        </td>
                        <td className="cell-price" data-label="Price per pack">
                          <input
                            data-grid-input
                            type="number"
                            min="0"
                            step="any"
                            inputMode="decimal"
                            aria-label={`Price per pack, row ${idx + 1}`}
                            placeholder={item && known == null ? "Price" : "$"}
                            value={r.price}
                            onChange={(e) =>
                              updateRow(r.key, { price: e.target.value, priceTouched: true }, ["price"])
                            }
                            aria-invalid={r.errors.price ? true : undefined}
                            disabled={busy}
                          />
                          {r.errors.price ? (
                            <span className="bulk-cell-error">{r.errors.price}</span>
                          ) : item && known == null && Number(r.quantity) > 0 && r.price === "" ? (
                            <span className="bulk-cell-note">First purchase: needs a price</span>
                          ) : null}
                        </td>
                        <td className="is-total cell-total" data-label="Total">
                          <span className="bulk-total">
                            {lineTotal == null ? "—" : formatCurrency(lineTotal)}
                          </span>
                        </td>
                        <td className="cell-remove">
                          {!isBlank(r) ? (
                            <button
                              type="button"
                              className="icon-button"
                              aria-label={`Remove row ${idx + 1}`}
                              onClick={() => removeRow(r.key)}
                              disabled={busy}
                            >
                              <Icon name="close" size={14} />
                            </button>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {error ? (
              <p className="form-banner error" role="alert">
                {error}
                {planLimit ? (
                  <>
                    {" "}
                    <Link to="/settings?tab=billing">See plans</Link>
                  </>
                ) : null}
              </p>
            ) : null}

            <div className="bulk-receive-footer">
              <span className="bulk-receive-summary" aria-live="polite">
                <strong>{filled.length}</strong> {filled.length === 1 ? "item" : "items"} ·{" "}
                <strong>{formatQty(totals.packs)}</strong> packs
                {totals.cost > 0 ? (
                  <>
                    {" "}
                    · <strong>{formatCurrency(totals.cost)}</strong>
                    {totals.costKnown ? "" : "+"}
                  </>
                ) : null}
              </span>
              <div className="form-actions" style={{ margin: 0 }}>
                <Button type="button" variant="secondary" onClick={requestClose} disabled={busy}>
                  Cancel
                </Button>
                <Button type="submit" disabled={busy || filled.length === 0}>
                  {busy
                    ? "Receiving…"
                    : filled.length > 1
                      ? `Receive ${filled.length} items`
                      : "Receive stock"}
                </Button>
              </div>
            </div>
          </form>
        )}
      </Modal>

      {creatingForRow ? (
        <AddSupplyItemModal
          units={units}
          existingItems={existingItems}
          initialName={creatingForRow.name}
          hideReceive
          onClose={() => setCreatingForRow(null)}
          onCreated={async (item) => {
            const target = creatingForRow.key;
            setItems((prev) => (prev.some((i) => i.id === item.id) ? prev : [...prev, item]));
            setCreatingForRow(null);
            setRows((prev) =>
              prev.map((r) => {
                if (r.key !== target) return r;
                const draft: Row = {
                  ...r,
                  itemText: item.name,
                  supplyItemId: item.id,
                  packChoice: "new",
                  priceTouched: false,
                  prefilled: false,
                  errors: {},
                };
                return draft;
              })
            );
            focusAfterRender.current = null;
            await onItemCreated?.(item);
          }}
        />
      ) : null}

      <ConfirmDialog
        open={confirmDiscard}
        title="Discard these rows?"
        message="You’ve entered stock that hasn’t been received yet. Closing now will lose it."
        confirmLabel="Discard"
        cancelLabel="Keep editing"
        danger
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscard(false)}
      />
    </>
  );
};
