import React, { useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { StockLocation, SupplyItem } from "../../types";
import { stockLocationsApi } from "../../services/stockLocationsApi";
import { useAuth } from "../../contexts/useAuth";
import { usePermissions } from "../../hooks/usePermissions";
import { EditStockLocationModal } from "../../components/EditStockLocationModal";
import { OverflowNameList } from "../../components/OverflowNameList";
import { ActionMenu, Button, EmptyState, FormField, Modal } from "../../components/ui";
import { UNCATEGORIZED_LABEL } from "./LocationStockView";

type Props = {
  locations: StockLocation[];
  loaded: boolean;
  supplyItems: SupplyItem[];
  onLocationsChanged: () => Promise<StockLocation[]>;
};

/** Teams with more than one stock location pick one here; single-location teams skip straight in. */
export const LocationListView: React.FC<Props> = ({
  locations,
  loaded,
  supplyItems,
  onLocationsChanged,
}) => {
  const { canWrite: canWriteAnything } = useAuth();
  // Housekeepers send stock to properties but don't receive stock or edit items and locations.
  const { canManageStock } = usePermissions();
  const canWrite = canWriteAnything && canManageStock;
  const navigate = useNavigate();
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState<StockLocation | null>(null);

  const summaries = useMemo(() => {
    const named = [...new Set(supplyItems.map((s) => (s.category || "").trim()).filter(Boolean))].sort(
      (a, b) => a.localeCompare(b, undefined, { sensitivity: "base" })
    );
    const result = new Map<string, { categories: string[]; propertyNames: string[] }>();
    for (const loc of locations) {
      const categories =
        loc.visibleCategories == null
          ? [...named]
          : loc.visibleCategories
              .map((c) => c.trim())
              .filter(Boolean)
              .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
      if (loc.showUncategorized !== false) categories.push(UNCATEGORIZED_LABEL);
      const propertyNames = (loc.properties || [])
        .map((p) => p.property?.name?.trim() || "")
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
      result.set(loc.id, { categories, propertyNames });
    }
    return result;
  }, [locations, supplyItems]);

  const openCreate = () => {
    setName("");
    setAddress("");
    setError("");
    setShowCreate(true);
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError("Give the location a name.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const created = await stockLocationsApi.create({
        name: name.trim(),
        address: address.trim() || null,
      });
      setShowCreate(false);
      await onLocationsChanged();
      navigate(`/stock/${created.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t create the location.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="inventory-page">
      <div className="stock-page-header">
        <h2 className="stock-page-title">Storage locations</h2>
        {canWrite && <Button onClick={openCreate}>New location</Button>}
      </div>

      <section className="panel">
        {!loaded ? (
          <p className="stock-page-loading">Loading…</p>
        ) : locations.length === 0 ? (
          <EmptyState
            title="No storage locations yet"
            primaryLabel={canWrite ? "New location" : undefined}
            onPrimary={canWrite ? openCreate : undefined}
          />
        ) : (
          <div className="table-wrapper">
            <table className="inventory-table">
              <thead>
                <tr>
                  <th>Location</th>
                  <th>Address</th>
                  <th>Properties</th>
                  <th>Categories</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {locations.map((loc) => {
                  const summary = summaries.get(loc.id);
                  return (
                    <tr
                      key={loc.id}
                      className="stock-location-row"
                      onClick={() => navigate(`/stock/${loc.id}`)}
                    >
                      <td>
                        <strong>{loc.name}</strong>
                      </td>
                      <td>{loc.address || "—"}</td>
                      <td className="overflow-name-cell">
                        <OverflowNameList names={summary?.propertyNames || []} />
                      </td>
                      <td className="overflow-name-cell">
                        <OverflowNameList names={summary?.categories || []} />
                      </td>
                      <td>
                        <div
                          className="row-actions stock-row-actions"
                          onClick={(e) => e.stopPropagation()}
                        >
                          <ActionMenu
                            ariaLabel={`Manage ${loc.name}`}
                            items={[
                              { label: "Edit storage location", onSelect: () => setEditing(loc) },
                            ]}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        open={showCreate}
        onClose={() => setShowCreate(false)}
        title="Add storage location"
        maxWidth="420px"
        busy={busy}
      >
        <form className="inventory-form stacked-form" onSubmit={create}>
          <FormField label="Name" required>
            {(inputProps) => (
              <input
                {...inputProps}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Central Supply"
                required
              />
            )}
          </FormField>
          <FormField label="Address">
            {(inputProps) => (
              <input
                {...inputProps}
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Optional"
              />
            )}
          </FormField>
          {error ? (
            <p className="form-banner error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="form-actions">
            <Button
              type="button"
              variant="secondary"
              onClick={() => setShowCreate(false)}
              disabled={busy}
            >
              Cancel
            </Button>
            <Button type="submit" disabled={busy}>
              {busy ? "Saving…" : "Create"}
            </Button>
          </div>
        </form>
      </Modal>

      {editing ? (
        <EditStockLocationModal
          location={editing}
          supplyItems={supplyItems}
          canWrite={canWrite}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            const locs = await onLocationsChanged();
            const updated = locs.find((l) => l.id === editing.id);
            if (updated) setEditing(updated);
          }}
        />
      ) : null}
    </div>
  );
};
