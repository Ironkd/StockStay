import React, { useEffect, useMemo, useState } from "react";
import type { LocationSupplyThreshold, Sku, SupplyItem, UnitOfMeasure } from "../../types";
import {
  locationSupplyThresholdsApi,
  skusApi,
  supplyItemsApi,
} from "../../services/catalogueApi";
import { Button, ConfirmDialog, EmptyState, FormField, Modal } from "../ui";
import { CategoryCombobox } from "./CategoryCombobox";
import { CountingField } from "./CountingField";
import { formatCurrency, toInputString } from "../../utils/format";
import { isMeasured, packLabel, packSizeHelp, packTotal, sameBrand, unitShort } from "../../utils/units";
import { PackContentsField } from "./PackContentsField";

type PackDraft = {
  id?: string;
  /** Brand or product, e.g. "Kirkland". Tells same-sized packs apart. */
  brand: string;
  /** Counted items: items per pack. Measured items: containers per pack (blank = 1). */
  packSize: string;
  /** Measured items only: size of each container. */
  each: string;
  single: boolean;
  purchasePrice: string;
};

type Props = {
  supplyItem: SupplyItem;
  units: UnitOfMeasure[];
  /** All supply items, used for category suggestions. */
  existingItems: SupplyItem[];
  /** When set, show and save location-specific reorder thresholds. */
  locationId?: string | null;
  locationName?: string | null;
  existingThreshold?: LocationSupplyThreshold | null;
  /** Open with the "add a pack" form already showing. */
  startWithNewPack?: boolean;
  onClose: () => void;
  /** Called after any change is saved so the page can refresh behind the modal. */
  onSaved: () => void | Promise<void>;
};

function emptyDraft(): PackDraft {
  return { brand: "", packSize: "", each: "", single: false, purchasePrice: "" };
}

export const EditItemModal: React.FC<Props> = ({
  supplyItem,
  units,
  existingItems,
  locationId,
  locationName,
  existingThreshold,
  startWithNewPack = false,
  onClose,
  onSaved,
}) => {
  const [name, setName] = useState(supplyItem.name);
  const [category, setCategory] = useState(supplyItem.category || "");
  const [unitId, setUnitId] = useState(supplyItem.baseUnitId);
  const [reorderPoint, setReorderPoint] = useState(
    existingThreshold ? toInputString(existingThreshold.reorderPoint) : ""
  );
  const [reorderQuantity, setReorderQuantity] = useState(
    existingThreshold ? toInputString(existingThreshold.reorderQuantity) : ""
  );

  const [skus, setSkus] = useState<Sku[]>([]);
  const [skusLoading, setSkusLoading] = useState(true);
  const [draft, setDraft] = useState<PackDraft | null>(startWithNewPack ? emptyDraft() : null);
  const [archiving, setArchiving] = useState<Sku | null>(null);

  const [busy, setBusy] = useState(false);
  const [packBusy, setPackBusy] = useState(false);
  const [error, setError] = useState("");
  const [packError, setPackError] = useState("");

  const unitCode =
    units.find((u) => u.id === unitId)?.code || supplyItem.baseUnit?.code || undefined;
  const categories = useMemo(
    () => existingItems.map((i) => i.category).filter(Boolean),
    [existingItems]
  );

  // The alert counts single items, but people think in packs ("tell me at 2 packs of 24"): say so,
  // with the number to type, whenever this item comes in packs of more than one.
  const alertPackSize = useMemo(() => {
    if (isMeasured(unitCode)) return null;
    const sizes = skus.map((s) => Number(s.packSize)).filter((n) => Number.isFinite(n) && n > 1);
    return sizes.length > 0 ? Math.max(...sizes) : null;
  }, [skus, unitCode]);

  useEffect(() => {
    let cancelled = false;
    skusApi
      .getAll({ supplyItemId: supplyItem.id })
      .then((rows) => {
        if (!cancelled) setSkus(rows);
      })
      .catch((err) => {
        if (!cancelled) setPackError(err instanceof Error ? err.message : "Couldn't load packs.");
      })
      .finally(() => {
        if (!cancelled) setSkusLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [supplyItem.id]);

  const sortedSkus = useMemo(
    () =>
      [...skus].sort(
        (a, b) =>
          (a.brand || "").localeCompare(b.brand || "", undefined, { sensitivity: "base" }) ||
          Number(a.packSize) - Number(b.packSize)
      ),
    [skus]
  );

  const reloadSkus = async () => {
    const rows = await skusApi.getAll({ supplyItemId: supplyItem.id });
    setSkus(rows);
    await onSaved();
  };

  const saveDetails = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Give the item a name.");
      return;
    }
    const trimmed = name.trim().toLowerCase();
    if (existingItems.some((i) => i.id !== supplyItem.id && i.name.trim().toLowerCase() === trimmed)) {
      setError(`You already have an item called “${name.trim()}”.`);
      return;
    }
    let point = 0;
    let qty = 0;
    if (locationId) {
      point = Number(reorderPoint === "" ? 0 : reorderPoint);
      qty = Number(reorderQuantity === "" ? 0 : reorderQuantity);
      if (!Number.isFinite(point) || point < 0) {
        setError("“Tell me when I have fewer than” must be zero or more.");
        return;
      }
      if (!Number.isFinite(qty) || qty < 0) {
        setError("“Usually buy” must be zero or more.");
        return;
      }
    }
    setBusy(true);
    setError("");
    try {
      await supplyItemsApi.update(supplyItem.id, {
        name: name.trim(),
        category: category.trim(),
        baseUnitId: unitId,
      });
      if (locationId) {
        await locationSupplyThresholdsApi.upsert(locationId, {
          supplyItemId: supplyItem.id,
          reorderPoint: point,
          reorderQuantity: qty,
        });
      }
      await onSaved();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const openEditPack = (sku: Sku) => {
    setPackError("");
    setDraft({
      id: sku.id,
      brand: sku.brand || "",
      // We only store the total, so an existing measured pack shows as 1 × total.
      packSize: isMeasured(unitCode) ? "" : toInputString(sku.packSize, 4),
      each: isMeasured(unitCode) ? toInputString(sku.packSize, 4) : "",
      single: !isMeasured(unitCode) && Number(sku.packSize) === 1,
      purchasePrice: toInputString(sku.purchasePrice, 4),
    });
  };

  const savePack = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!draft) return;
    const size = draft.single ? 1 : packTotal(unitCode, draft.packSize, draft.each);
    if (size == null) {
      setPackError(
        isMeasured(unitCode)
          ? `Enter the size of each container, in ${unitShort(unitCode)}.`
          : "Enter how many items are in each pack (or tick “Sold individually”)."
      );
      return;
    }
    if (draft.purchasePrice !== "" && !(Number(draft.purchasePrice) >= 0)) {
      setPackError("Price must be zero or more, or leave it blank.");
      return;
    }
    if (
      skus.some(
        (s) => s.id !== draft.id && Number(s.packSize) === size && sameBrand(s.brand, draft.brand)
      )
    ) {
      setPackError(
        `You already have this pack (${packLabel({ brand: draft.brand, packSize: size }, unitCode)}). Edit that one instead.`
      );
      return;
    }
    setPackBusy(true);
    setPackError("");
    try {
      if (draft.id) {
        await skusApi.update(draft.id, {
          brand: draft.brand.trim() || null,
          packSize: size,
          // Blank clears the price back to "not priced yet".
          purchasePrice: draft.purchasePrice === "" ? null : Number(draft.purchasePrice),
        });
      } else {
        await skusApi.create({
          supplyItemId: supplyItem.id,
          stockLocationId: locationId || undefined,
          brand: draft.brand.trim() || null,
          packSize: size,
          purchasePrice: draft.purchasePrice === "" ? undefined : Number(draft.purchasePrice),
        });
      }
      setDraft(null);
      await reloadSkus();
    } catch (err) {
      setPackError(err instanceof Error ? err.message : "Couldn't save this pack.");
    } finally {
      setPackBusy(false);
    }
  };

  const archivePack = async () => {
    if (!archiving) return;
    setPackBusy(true);
    setPackError("");
    try {
      await skusApi.update(archiving.id, { archived: true });
      setArchiving(null);
      await reloadSkus();
    } catch (err) {
      setPackError(err instanceof Error ? err.message : "Couldn't archive this pack.");
      setArchiving(null);
    } finally {
      setPackBusy(false);
    }
  };

  const unitLocked = skus.length > 0;
  const formId = `edit-item-${supplyItem.id}`;

  return (
    <>
      <Modal
        open
        onClose={onClose}
        title={`Edit ${supplyItem.name}`}
        maxWidth="640px"
        busy={busy || packBusy}
      >
        <form id={formId} className="inventory-form stacked-form" onSubmit={saveDetails}>
          <div className="stock-form-section">
            <h4 className="stock-section-title">Details</h4>
            <div className="form-grid stock-modal-grid">
              <FormField label="Name" required>
                {(inputProps) => (
                  <input
                    {...inputProps}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    disabled={busy}
                  />
                )}
              </FormField>
              <FormField label="Category">
                {(inputProps) => (
                  <CategoryCombobox
                    {...inputProps}
                    value={category}
                    onChange={setCategory}
                    existingCategories={categories}
                    disabled={busy}
                  />
                )}
              </FormField>
            </div>
            <CountingField
              units={units}
              unitId={unitId}
              onChange={setUnitId}
              disabled={busy || unitLocked}
              lockedHint="Remove this item’s packs first if you need to change how it’s counted."
            />
          </div>

          {locationId ? (
            <div className="stock-form-section">
              <h4 className="stock-section-title">Low-stock alert at {locationName || "this location"}</h4>
              <div className="form-grid stock-modal-grid">
                <FormField label="Tell me when I have fewer than">
                  {(inputProps) => (
                    <input
                      {...inputProps}
                      type="number"
                      min="0"
                      step="any"
                      value={reorderPoint}
                      onChange={(e) => setReorderPoint(e.target.value)}
                      placeholder="0 (no alert)"
                      disabled={busy}
                    />
                  )}
                </FormField>
                <FormField label="Usually buy">
                  {(inputProps) => (
                    <input
                      {...inputProps}
                      type="number"
                      min="0"
                      step="any"
                      value={reorderQuantity}
                      onChange={(e) => setReorderQuantity(e.target.value)}
                      placeholder="0"
                      disabled={busy}
                    />
                  )}
                </FormField>
              </div>
              <p className="stock-form-note">
                Both in {unitCode === "ea" || !unitCode ? "single items" : unitShort(unitCode)}, not packs. You’ll see
                a “Low” tag, and this item will show on Home, when stock drops to the first number or
                below. “Usually buy” is how much you normally order when it does.
                {alertPackSize ? (
                  <>
                    {" "}
                    A pack of {alertPackSize} counts as {alertPackSize}, so to be told when you’re down to 2
                    packs, enter {alertPackSize * 2}.
                  </>
                ) : null}
              </p>
            </div>
          ) : null}

        </form>

        <div className="stock-form-section">
          <h4 className="stock-section-title">Packs you buy</h4>
          <p className="stock-form-note">
            A pack is how this item is purchased: a brand and a size, for example “Kirkland · pack
            of 40”. Each pack has its own stock. Packs and prices save as soon as you add or edit
            them.
          </p>

          {skusLoading ? (
            <p className="stock-form-note">Loading packs…</p>
          ) : sortedSkus.length === 0 && !draft ? (
            <EmptyState
              title="No packs yet"
              body="You can add one now, or just receive stock and we’ll set it up for you."
              primaryLabel="Add a pack"
              onPrimary={() => setDraft(emptyDraft())}
            />
          ) : sortedSkus.length === 0 ? null : (
            <table className="inventory-table">
              <thead>
                <tr>
                  <th>Pack</th>
                  <th>Price</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {sortedSkus.map((sku) => (
                  <tr key={sku.id}>
                    <td>
                      {packLabel(sku, unitCode)}
                    </td>
                    <td>
                      {sku.purchasePrice == null ? (
                        <span className="stock-no-price">No price yet</span>
                      ) : (
                        formatCurrency(sku.purchasePrice)
                      )}
                    </td>
                    <td>
                      <div className="section-header-actions">
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => openEditPack(sku)}
                          disabled={packBusy}
                        >
                          Edit
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          size="sm"
                          onClick={() => setArchiving(sku)}
                          disabled={packBusy}
                        >
                          Archive
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {draft ? (
            <form className="inventory-form stacked-form" onSubmit={savePack}>
              <h4 className="stock-section-title">{draft.id ? "Edit pack" : "New pack"}</h4>
              <div className="form-grid stock-modal-grid">
                <div className="field">
                  <span className="field-label" id="pack-contents-label">
                    {isMeasured(unitCode) ? "What’s in each pack? *" : "Items in each pack *"}
                  </span>
                  <PackContentsField
                    unitCode={unitCode}
                    count={draft.single ? "1" : draft.packSize}
                    each={draft.each}
                    disabled={packBusy || draft.single}
                    autoFocus
                    onChange={({ count, each }) => setDraft({ ...draft, packSize: count, each })}
                  />
                </div>
                <FormField label="Price per pack">
                  {(inputProps) => (
                    <input
                      {...inputProps}
                      type="number"
                      min="0"
                      step="any"
                      value={draft.purchasePrice}
                      onChange={(e) => setDraft({ ...draft, purchasePrice: e.target.value })}
                      placeholder="Optional"
                      disabled={packBusy}
                    />
                  )}
                </FormField>
              </div>
              {isMeasured(unitCode) ? null : (
                <label className="stock-toggle">
                  <input
                    type="checkbox"
                    checked={draft.single}
                    onChange={(e) => setDraft({ ...draft, single: e.target.checked })}
                    disabled={packBusy}
                  />
                  Sold individually (a pack of 1)
                </label>
              )}
              <p className="stock-form-note">
                {packSizeHelp(unitCode)} You can leave the price blank and enter it when you receive
                stock.
              </p>
              <FormField label="Brand or product">
                {(inputProps) => (
                  <input
                    {...inputProps}
                    value={draft.brand}
                    onChange={(e) => setDraft({ ...draft, brand: e.target.value })}
                    placeholder="e.g. Kirkland, Cashmere"
                    disabled={packBusy}
                  />
                )}
              </FormField>
              <p className="stock-form-note">
                Add this if you buy the same item from more than one brand, so each brand’s stock is
                tracked separately. Where you bought it from is recorded when you receive stock.
              </p>
              {packError ? (
                <p className="form-banner error" role="alert">
                  {packError}
                </p>
              ) : null}
              <div className="form-actions">
                <Button
                  type="button"
                  variant="secondary"
                  onClick={() => {
                    setDraft(null);
                    setPackError("");
                  }}
                  disabled={packBusy}
                >
                  Cancel
                </Button>
                <Button type="submit" disabled={packBusy}>
                  {packBusy ? "Saving…" : draft.id ? "Save pack" : "Add pack"}
                </Button>
              </div>
            </form>
          ) : (
            <>
              {packError ? (
                <p className="form-banner error" role="alert">
                  {packError}
                </p>
              ) : null}
              {sortedSkus.length > 0 ? (
                <div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setPackError("");
                      setDraft(emptyDraft());
                    }}
                  >
                    Add a pack
                  </Button>
                </div>
              ) : null}
            </>
          )}
        </div>

        {error ? (
          <p className="form-banner error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="form-actions">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" form={formId} disabled={busy || packBusy}>
            {busy ? "Saving…" : "Save changes"}
          </Button>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(archiving)}
        title="Archive this pack?"
        message={
          archiving
            ? `“${archiving.name}” will be hidden. Existing stock history is kept.`
            : ""
        }
        confirmLabel="Archive"
        danger
        busy={packBusy}
        onConfirm={() => void archivePack()}
        onCancel={() => setArchiving(null)}
      />
    </>
  );
};
