import React, { useRef, useState } from "react";
import { Link } from "react-router-dom";
import type { BulkPropertyRow, Client, StockLocation } from "../../types";
import { propertiesApi } from "../../services/propertiesApi";
import { ApiError } from "../../config/api";
import { Button, ConfirmDialog, Icon, Modal } from "../ui";

type Field = "name" | "clientId" | "markup";

type Row = {
  key: string;
  name: string;
  location: string;
  clientId: string;
  markup: string;
  errors: Partial<Record<Field, string>>;
};

type Props = {
  clients: Client[];
  stockLocations: StockLocation[];
  /** Names of properties that already exist (case-insensitive duplicates are flagged). */
  existingNames: string[];
  /** How many more properties the plan allows, if known. */
  remaining?: number | null;
  onClose: () => void;
  onCreated: (count: number) => void | Promise<void>;
};

let rowSeq = 0;
function blankRow(): Row {
  rowSeq += 1;
  return { key: `prop-row-${rowSeq}`, name: "", location: "", clientId: "", markup: "", errors: {} };
}

function isBlank(r: Row): boolean {
  return !r.name.trim() && !r.location.trim() && !r.clientId && !r.markup.trim();
}

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Add many properties at once: one row each, a shared choice of stock location(s), one Save.
 * Everything is created together or not at all, so a typo never leaves half a list behind.
 */
export const BulkAddPropertiesModal: React.FC<Props> = ({
  clients,
  stockLocations,
  existingNames,
  remaining,
  onClose,
  onCreated,
}) => {
  const [rows, setRows] = useState<Row[]>([blankRow(), blankRow(), blankRow()]);
  const [locationIds, setLocationIds] = useState<Set<string>>(
    () => new Set(stockLocations[0] ? [stockLocations[0].id] : [])
  );
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [planLimit, setPlanLimit] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const gridRef = useRef<HTMLTableElement>(null);

  const filled = rows.filter((r) => !isBlank(r));
  const overLimit = remaining != null && filled.length > remaining;
  const dirty = filled.length > 0;

  const updateRow = (key: string, patch: Partial<Row>, clear: Field[] = []) => {
    setRows((prev) => {
      const next = prev.map((r) => {
        if (r.key !== key) return r;
        const errors = { ...r.errors };
        for (const f of clear) delete errors[f];
        return { ...r, ...patch, errors };
      });
      return isBlank(next[next.length - 1]) ? next : [...next, blankRow()];
    });
    setError("");
    setPlanLimit(false);
  };

  const removeRow = (key: string) =>
    setRows((prev) => {
      const next = prev.filter((r) => r.key !== key);
      if (next.length === 0 || !isBlank(next[next.length - 1])) next.push(blankRow());
      return next;
    });

  const requestClose = () => {
    if (busy) return;
    if (dirty) setConfirmDiscard(true);
    else onClose();
  };

  /** Enter moves to the next box like a spreadsheet; Cmd/Ctrl+Enter saves. */
  const onGridKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.defaultPrevented) return;
    const target = e.target as HTMLElement;
    if (target.tagName !== "INPUT" && target.tagName !== "SELECT") return;
    e.preventDefault();
    const inputs = Array.from(gridRef.current?.querySelectorAll<HTMLElement>("[data-grid-input]") ?? []);
    const idx = inputs.indexOf(target);
    if (idx >= 0 && idx < inputs.length - 1) inputs[idx + 1].focus();
  };

  const toggleLocation = (id: string) =>
    setLocationIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const submit = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (busy) return;
    setError("");
    setPlanLimit(false);

    const taken = new Set(existingNames.map(norm));
    const seen = new Map<string, number>();
    let valid = true;
    const checked = rows.map((r, i) => {
      if (isBlank(r)) return r;
      const errors: Partial<Record<Field, string>> = {};
      const name = norm(r.name);
      if (!name) errors.name = "Give this property a name.";
      else if (taken.has(name)) errors.name = "You already have a property with this name.";
      else if (seen.has(name)) errors.name = `Same name as row ${(seen.get(name) ?? 0) + 1}.`;
      else seen.set(name, i);
      if (r.markup.trim() !== "" && !(Number(r.markup) >= 0)) errors.markup = "Must be 0 or more.";
      if (Object.keys(errors).length) valid = false;
      return { ...r, errors };
    });
    setRows(checked);
    if (!valid) {
      setError("Some rows need attention. They’re marked in red.");
      return;
    }
    const included = checked.filter((r) => !isBlank(r));
    if (included.length === 0) {
      setError("Add at least one property.");
      return;
    }
    if (overLimit) {
      setPlanLimit(true);
      setError(
        remaining === 0
          ? "Your plan has no room for more properties."
          : `Your plan has room for ${remaining} more ${remaining === 1 ? "property" : "properties"}. Remove some rows or upgrade your plan.`
      );
      return;
    }

    const payload: BulkPropertyRow[] = included.map((r) => ({
      name: r.name.trim(),
      ...(r.location.trim() ? { location: r.location.trim() } : {}),
      ...(r.clientId ? { clientId: r.clientId } : {}),
      ...(r.markup.trim() !== "" ? { markupPercentage: Number(r.markup) } : {}),
    }));
    const keys = included.map((r) => r.key);

    setBusy(true);
    try {
      const result = await propertiesApi.createBulk({
        properties: payload,
        ...(locationIds.size > 0 ? { stockLocationIds: [...locationIds] } : {}),
      });
      await onCreated(result.createdCount);
    } catch (err) {
      if (err instanceof ApiError && err.code === "BULK_INVALID") {
        const serverRows = (err.body.rows as { index: number; field: string; message: string }[] | undefined) ?? [];
        const fieldFor: Record<string, Field> = { name: "name", clientId: "clientId", markupPercentage: "markup" };
        setRows((prev) =>
          prev.map((r) => {
            const index = keys.indexOf(r.key);
            const mine = serverRows.filter((x) => x.index === index);
            if (mine.length === 0) return r;
            const errors: Partial<Record<Field, string>> = {};
            for (const m of mine) errors[fieldFor[m.field] ?? "name"] = m.message;
            return { ...r, errors };
          })
        );
        setError("Some rows need attention. They’re marked in red.");
      } else if (err instanceof ApiError && err.code === "PLAN_LIMIT") {
        setPlanLimit(true);
        setError(err.message);
      } else {
        setError(err instanceof Error ? err.message : "Couldn’t add the properties. Please try again.");
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Modal open onClose={requestClose} title="Add several properties" maxWidth="1020px" busy={busy}>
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
          <p className="stock-form-note" style={{ margin: 0 }}>
            One row per property. Only the name is required: you can add the billing client later in
            each property’s Settings. Press <kbd>Enter</kbd> to move to the next box.
            Markup is the percentage added to what you paid when billing the client; leave it blank to use
            the client’s standard markup.
          </p>

          {stockLocations.length > 0 ? (
            <fieldset className="bulk-property-locations">
              <legend className="field-label">Connect these storage locations to the new properties</legend>
              {stockLocations.map((loc) => (
                <label key={loc.id} className="stock-toggle">
                  <input
                    type="checkbox"
                    checked={locationIds.has(loc.id)}
                    onChange={() => toggleLocation(loc.id)}
                    disabled={busy}
                  />
                  {loc.name}
                </label>
              ))}
            </fieldset>
          ) : null}

          <div className="bulk-grid-wrapper">
            <table className="bulk-grid" ref={gridRef} aria-label="Properties to add">
              <thead>
                <tr>
                  <th style={{ width: "26%" }}>Name</th>
                  <th style={{ width: "32%" }}>Address</th>
                  <th style={{ width: "24%" }}>Billing client</th>
                  <th style={{ width: "14%" }}>Markup %</th>
                  <th style={{ width: "4%" }}>
                    <span className="sr-only">Remove</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r, idx) => (
                  <tr key={r.key}>
                    <td className="cell-item" data-label="Name">
                      <input
                        data-grid-input
                        aria-label={`Property name, row ${idx + 1}`}
                        placeholder="e.g. Cabin 1"
                        value={r.name}
                        onChange={(e) => updateRow(r.key, { name: e.target.value }, ["name"])}
                        aria-invalid={r.errors.name ? true : undefined}
                        disabled={busy}
                      />
                      {r.errors.name ? <span className="bulk-cell-error">{r.errors.name}</span> : null}
                    </td>
                    <td className="cell-pack" data-label="Address">
                      <input
                        data-grid-input
                        aria-label={`Address, row ${idx + 1}`}
                        placeholder="Optional"
                        value={r.location}
                        onChange={(e) => updateRow(r.key, { location: e.target.value })}
                        disabled={busy}
                      />
                    </td>
                    <td className="cell-qty" data-label="Billing client">
                      <select
                        data-grid-input
                        aria-label={`Billing client, row ${idx + 1}`}
                        value={r.clientId}
                        onChange={(e) => updateRow(r.key, { clientId: e.target.value }, ["clientId"])}
                        disabled={busy}
                      >
                        <option value="">Add later</option>
                        {clients.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.name}
                          </option>
                        ))}
                      </select>
                      {r.errors.clientId ? <span className="bulk-cell-error">{r.errors.clientId}</span> : null}
                    </td>
                    <td className="cell-price" data-label="Markup %">
                      <input
                        data-grid-input
                        type="number"
                        min="0"
                        step="any"
                        inputMode="decimal"
                        aria-label={`Markup for this property, row ${idx + 1}`}
                        placeholder="Client’s standard"
                        value={r.markup}
                        onChange={(e) => updateRow(r.key, { markup: e.target.value }, ["markup"])}
                        aria-invalid={r.errors.markup ? true : undefined}
                        disabled={busy}
                      />
                      {r.errors.markup ? <span className="bulk-cell-error">{r.errors.markup}</span> : null}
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
                ))}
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
              <strong>{filled.length}</strong> {filled.length === 1 ? "property" : "properties"}
              {remaining != null ? ` · room for ${remaining} on your plan` : ""}
              {overLimit ? " (too many)" : ""}
            </span>
            <div className="form-actions" style={{ margin: 0 }}>
              <Button type="button" variant="secondary" onClick={requestClose} disabled={busy}>
                Cancel
              </Button>
              <Button type="submit" disabled={busy || filled.length === 0}>
                {busy
                  ? "Adding…"
                  : filled.length > 1
                    ? `Add ${filled.length} properties`
                    : "Add property"}
              </Button>
            </div>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={confirmDiscard}
        title="Discard these properties?"
        message="You’ve entered properties that haven’t been added yet. Closing now will lose them."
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
