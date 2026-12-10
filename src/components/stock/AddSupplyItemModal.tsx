import React, { useMemo, useState } from "react";
import type { SupplyItem, UnitOfMeasure } from "../../types";
import { supplyItemsApi } from "../../services/catalogueApi";
import { Button, FormField, Modal } from "../ui";
import { CategoryCombobox } from "./CategoryCombobox";
import { CountingField } from "./CountingField";
import { unitByCode } from "../../utils/units";

type Props = {
  units: UnitOfMeasure[];
  existingItems: SupplyItem[];
  /** Pre-fill, e.g. from the search box. */
  initialName?: string;
  /** Hide "Save & receive" (e.g. when already inside the receive grid). */
  hideReceive?: boolean;
  onClose: () => void;
  /** Called after the item is created. `receive` is true for "Save & receive". */
  onCreated: (item: SupplyItem, opts: { receive: boolean }) => void | Promise<void>;
};

export const AddSupplyItemModal: React.FC<Props> = ({
  units,
  existingItems,
  initialName = "",
  hideReceive = false,
  onClose,
  onCreated,
}) => {
  const [name, setName] = useState(initialName);
  const [category, setCategory] = useState("");
  const [unitId, setUnitId] = useState(() => unitByCode(units, "ea")?.id ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const categories = useMemo(
    () => existingItems.map((i) => i.category).filter(Boolean),
    [existingItems]
  );

  const save = async (receive: boolean) => {
    const trimmed = name.trim();
    if (!trimmed) {
      setError("Give the item a name, e.g. “Toilet paper”.");
      return;
    }
    if (existingItems.some((i) => i.name.trim().toLowerCase() === trimmed.toLowerCase())) {
      setError(`You already have an item called “${trimmed}”.`);
      return;
    }
    if (!unitId) {
      setError("Choose how this item is counted.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const created = await supplyItemsApi.create({
        name: trimmed,
        category: category.trim() || undefined,
        baseUnitId: unitId,
      });
      await onCreated(created, { receive });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't add the item. Please try again.");
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title="Add item" maxWidth="520px" busy={busy}>
      <form
        className="inventory-form stacked-form"
        onSubmit={(e) => {
          e.preventDefault();
          void save(false);
        }}
      >
        <FormField label="Name" required>
          {(inputProps) => (
            <input
              {...inputProps}
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Toilet paper"
              disabled={busy}
              autoFocus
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
        <CountingField units={units} unitId={unitId} onChange={setUnitId} disabled={busy} />
        {units.length === 0 ? (
          <p className="form-banner stock-form-warning">
            Couldn’t load the counting options. Please refresh the page and try again, or contact support if this keeps happening.
          </p>
        ) : null}
        {error ? (
          <p className="form-banner error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="form-actions">
          <Button type="button" variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          {hideReceive ? null : (
            <Button type="button" variant="secondary" onClick={() => void save(true)} disabled={busy}>
              Save &amp; receive stock
            </Button>
          )}
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
