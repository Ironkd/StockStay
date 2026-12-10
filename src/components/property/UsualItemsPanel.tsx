import React, { useMemo, useState } from "react";
import type { Property, PropertySupplyItem, SupplyItem } from "../../types";
import { propertySupplyItemsApi } from "../../services/propertySupplyItemsApi";
import { useToast } from "../../contexts/useToast";
import { Button, Card, ConfirmDialog, EmptyState, FormField, SectionHeader } from "../ui";
import { QuantityField } from "../stock/QuantityField";
import { BulkStockedItemsModal } from "./BulkStockedItemsModal";
import { formatQty, toInputString } from "../../utils/format";
import { unitWord } from "../../utils/units";

type Props = {
  propertyId: string;
  propertyName: string;
  items: PropertySupplyItem[];
  allSupplyItems: SupplyItem[];
  otherProperties: Property[];
  /** Can add, edit and remove (writer, property not archived). */
  canManage: boolean;
  onChanged: () => void | Promise<void>;
};

const collator = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "base" });

/**
 * The items a property normally carries, with an optional "keep stocked at" amount for each.
 * Lives in property Settings: sending stock lists these first, but nothing forces you to use them.
 */
export const UsualItemsPanel: React.FC<Props> = ({
  propertyId,
  propertyName,
  items,
  allSupplyItems,
  otherProperties,
  canManage,
  onChanged,
}) => {
  const toast = useToast();
  const [addId, setAddId] = useState("");
  const [addPar, setAddPar] = useState("");
  const [addBusy, setAddBusy] = useState(false);
  const [error, setError] = useState("");
  const [editId, setEditId] = useState("");
  const [editValue, setEditValue] = useState("");
  const [busyId, setBusyId] = useState("");
  const [removeTarget, setRemoveTarget] = useState<PropertySupplyItem | null>(null);
  const [showBulk, setShowBulk] = useState(false);

  const unitCodeOf = (supplyItemId: string) =>
    allSupplyItems.find((s) => s.id === supplyItemId)?.baseUnit?.code ?? "ea";

  const sorted = useMemo(
    () => [...items].sort((a, b) => collator(a.supplyItem?.name || "", b.supplyItem?.name || "")),
    [items]
  );
  const existingIds = useMemo(() => new Set(items.map((i) => i.supplyItemId)), [items]);
  const available = useMemo(
    () =>
      allSupplyItems
        .filter((s) => !s.archivedAt && !existingIds.has(s.id))
        .sort((a, b) => collator(a.name, b.name)),
    [allSupplyItems, existingIds]
  );

  const addOne = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!addId) {
      setError("Choose an item to add.");
      return;
    }
    if (addPar !== "" && !(Number(addPar) >= 0)) {
      setError("“Keep stocked at” must be zero or more.");
      return;
    }
    setAddBusy(true);
    setError("");
    try {
      await propertySupplyItemsApi.upsert(propertyId, addId, { parQuantity: addPar === "" ? 0 : Number(addPar) });
      setAddId("");
      setAddPar("");
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t add that item.");
    } finally {
      setAddBusy(false);
    }
  };

  const savePar = async (row: PropertySupplyItem) => {
    if (editValue !== "" && !(Number(editValue) >= 0)) {
      setError("“Keep stocked at” must be zero or more.");
      return;
    }
    setBusyId(row.id);
    setError("");
    try {
      await propertySupplyItemsApi.upsert(propertyId, row.supplyItemId, {
        parQuantity: editValue === "" ? 0 : Number(editValue),
      });
      setEditId("");
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t save that change.");
    } finally {
      setBusyId("");
    }
  };

  const confirmRemove = async () => {
    if (!removeTarget) return;
    setBusyId(removeTarget.id);
    try {
      await propertySupplyItemsApi.remove(propertyId, removeTarget.supplyItemId);
      setRemoveTarget(null);
      await onChanged();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t remove that item.");
      setRemoveTarget(null);
    } finally {
      setBusyId("");
    }
  };

  const addUnit = addId ? unitCodeOf(addId) : undefined;

  return (
    <Card>
      <SectionHeader
        title="Usual items"
        description="The items this property normally carries. They’re listed first when you send stock. “Keep stocked at” is the amount you aim to have there."
        compact
        actions={
          canManage ? (
            <Button type="button" variant="secondary" size="sm" onClick={() => setShowBulk(true)}>
              Add several…
            </Button>
          ) : null
        }
      />

      {sorted.length === 0 ? (
        <EmptyState
          title="No usual items yet"
          body="Add the items this property normally carries. You can still send any item from Overview."
          primaryLabel={canManage ? "Add several items" : undefined}
          onPrimary={canManage ? () => setShowBulk(true) : undefined}
        />
      ) : (
        <div className="table-wrapper">
          <table className="inventory-table usual-items-table">
            <thead>
              <tr>
                <th>Item</th>
                <th>Keep stocked at</th>
                <th>
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {sorted.map((row) => {
                const unit = unitCodeOf(row.supplyItemId);
                const editing = editId === row.id;
                return (
                  <tr key={row.id}>
                    <td>{row.supplyItem?.name || "Item"}</td>
                    <td>
                      {editing ? (
                        <div className="usual-items-edit">
                          <QuantityField
                            compact
                            value={editValue}
                            onChange={setEditValue}
                            unitCode={unit}
                            aria-describedby={undefined}
                          />
                          <Button
                            type="button"
                            variant="secondary"
                            size="sm"
                            onClick={() => void savePar(row)}
                            disabled={busyId === row.id}
                          >
                            Save
                          </Button>
                          <Button type="button" variant="ghost" size="sm" onClick={() => setEditId("")}>
                            Cancel
                          </Button>
                        </div>
                      ) : canManage ? (
                        <button
                          type="button"
                          className="property-supply-card-par-value"
                          aria-label={`Change keep stocked at for ${row.supplyItem?.name || "item"}`}
                          onClick={() => {
                            setEditId(row.id);
                            setEditValue(toInputString(row.parQuantity));
                            setError("");
                          }}
                        >
                          {Number(row.parQuantity) > 0
                            ? `${formatQty(row.parQuantity)} ${unitWord(unit, Number(row.parQuantity))}`
                            : "Not set"}
                        </button>
                      ) : Number(row.parQuantity) > 0 ? (
                        `${formatQty(row.parQuantity)} ${unitWord(unit, Number(row.parQuantity))}`
                      ) : (
                        "Not set"
                      )}
                    </td>
                    <td>
                      {canManage ? (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          onClick={() => setRemoveTarget(row)}
                          aria-label={`Remove ${row.supplyItem?.name || "item"}`}
                        >
                          Remove
                        </Button>
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {canManage ? (
        <form className="property-add-item-form" onSubmit={addOne}>
          <FormField label="Add an item" className="property-add-item-field">
            {(inputProps) => (
              <select {...inputProps} value={addId} onChange={(e) => setAddId(e.target.value)}>
                <option value="">
                  {available.length === 0 ? "All items already added" : "Choose an item…"}
                </option>
                {available.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
          </FormField>
          <FormField
            label="Keep stocked at (optional)"
            help="The amount you aim to have at this property."
            className="property-add-item-field"
          >
            {(inputProps) => (
              <QuantityField
                compact
                id={inputProps.id}
                aria-describedby={inputProps["aria-describedby"]}
                value={addPar}
                onChange={setAddPar}
                unitCode={addUnit}
                placeholder="Optional"
              />
            )}
          </FormField>
          <Button type="submit" variant="secondary" size="sm" disabled={addBusy || !addId}>
            {addBusy ? "Adding…" : "Add item"}
          </Button>
        </form>
      ) : null}
      {error ? <p className="property-form-error">{error}</p> : null}

      <ConfirmDialog
        open={Boolean(removeTarget)}
        title="Remove usual item"
        message={
          removeTarget
            ? `Remove ${removeTarget.supplyItem?.name || "this item"} from ${propertyName}'s usual items? You can still send it later.`
            : ""
        }
        confirmLabel="Remove"
        danger
        busy={Boolean(removeTarget && busyId === removeTarget.id)}
        onConfirm={() => void confirmRemove()}
        onCancel={() => {
          if (!busyId) setRemoveTarget(null);
        }}
      />

      {showBulk ? (
        <BulkStockedItemsModal
          propertyId={propertyId}
          propertyName={propertyName}
          allSupplyItems={allSupplyItems}
          existingIds={existingIds}
          otherProperties={otherProperties}
          onClose={() => setShowBulk(false)}
          onSaved={async (result) => {
            setShowBulk(false);
            await onChanged();
            toast.success(
              `Added ${result.added} ${result.added === 1 ? "item" : "items"}${
                result.updated ? ` and updated ${result.updated}` : ""
              }`
            );
          }}
        />
      ) : null}
    </Card>
  );
};
