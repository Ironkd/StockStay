import React, { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import type { SupplyItem, TeamLimits, UnitOfMeasure } from "../../types";
import { supplyItemsApi } from "../../services/catalogueApi";
import { teamApi } from "../../services/teamApi";
import { Button, Icon, Modal } from "../ui";
import { COMMON_SUPPLY_ITEMS, DEFAULT_CATEGORIES } from "../../data/commonSupplyItems";
import { unitByCode } from "../../utils/units";

type Props = {
  units: UnitOfMeasure[];
  existingItems: SupplyItem[];
  onClose: () => void;
  /** Called with the items that were created. */
  onAdded: (created: SupplyItem[]) => void | Promise<void>;
};

const key = (name: string) => name.trim().toLowerCase();

export const CommonItemsModal: React.FC<Props> = ({ units, existingItems, onClose, onAdded }) => {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState("");
  const [limits, setLimits] = useState<TeamLimits | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    teamApi
      .getTeamLimits()
      .then((l) => {
        if (!cancelled) setLimits(l);
      })
      .catch(() => {
        // Limits are advisory here; the server enforces them regardless.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const existing = useMemo(() => new Set(existingItems.map((i) => key(i.name))), [existingItems]);

  const supply = limits?.resources.supplyItems;
  const remaining =
    supply && supply.max != null ? Math.max(0, supply.max - supply.used) : Number.POSITIVE_INFINITY;
  const atCap = selected.size >= remaining;

  const groups = useMemo(() => {
    const q = query.trim().toLowerCase();
    return DEFAULT_CATEGORIES.map((category) => ({
      category,
      items: COMMON_SUPPLY_ITEMS.filter(
        (i) => i.category === category && (!q || i.name.toLowerCase().includes(q))
      ),
    })).filter((g) => g.items.length > 0);
  }, [query]);

  const toggle = (name: string) => {
    setError("");
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else if (next.size < remaining) next.add(name);
      return next;
    });
  };

  const toggleCategory = (names: string[]) => {
    setError("");
    setSelected((prev) => {
      const next = new Set(prev);
      const addable = names.filter((n) => !existing.has(key(n)));
      const allOn = addable.every((n) => next.has(n));
      if (allOn) {
        addable.forEach((n) => next.delete(n));
      } else {
        for (const n of addable) {
          if (next.size >= remaining) break;
          next.add(n);
        }
      }
      return next;
    });
  };

  const submit = async () => {
    const chosen = COMMON_SUPPLY_ITEMS.filter((i) => selected.has(i.name));
    if (chosen.length === 0) {
      setError("Tick at least one item to add.");
      return;
    }
    const items = [];
    for (const c of chosen) {
      const unit = unitByCode(units, c.unit);
      if (!unit) {
        setError("Units of measure haven’t loaded. Refresh the page and try again.");
        return;
      }
      items.push({ name: c.name, category: c.category, baseUnitId: unit.id });
    }
    setBusy(true);
    setError("");
    try {
      const result = await supplyItemsApi.createBulk(items);
      await onAdded(result.created);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t add the items. Please try again.");
      setBusy(false);
    }
  };

  const capMessage =
    supply && supply.max != null
      ? `Your plan allows ${supply.max} items; you have ${supply.used}.`
      : null;

  return (
    <Modal open onClose={onClose} title="Add common items" maxWidth="760px" busy={busy}>
      <div className="inventory-form stacked-form">
        <p className="stock-form-note" style={{ margin: 0 }}>
          Tick the items you stock. You’ll enter pack sizes and prices when you receive them, so
          there’s nothing else to set up now.
        </p>

        <div className="stock-search" style={{ maxWidth: "none" }}>
          <Icon name="search" size={16} />
          <input
            type="search"
            aria-label="Search common items"
            placeholder="Search common items"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            disabled={busy}
          />
        </div>

        <div className="common-items-scroll">
          {groups.length === 0 ? (
            <p className="stock-form-note">No common items match “{query}”.</p>
          ) : (
            groups.map(({ category, items }) => {
              const addable = items.filter((i) => !existing.has(key(i.name)));
              const allOn = addable.length > 0 && addable.every((i) => selected.has(i.name));
              return (
                <section key={category} className="common-items-category">
                  <div className="common-items-category-header">
                    <h4 className="stock-section-title">{category}</h4>
                    {addable.length > 0 ? (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => toggleCategory(items.map((i) => i.name))}
                        disabled={busy}
                      >
                        {allOn ? "Clear" : "Select all"}
                      </Button>
                    ) : null}
                  </div>
                  <div className="common-items-grid">
                    {items.map((item) => {
                      const added = existing.has(key(item.name));
                      const checked = added || selected.has(item.name);
                      const blocked = !checked && atCap;
                      return (
                        <label
                          key={item.name}
                          className={added ? "common-items-option is-added" : "common-items-option"}
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            disabled={busy || added || blocked}
                            onChange={() => toggle(item.name)}
                          />
                          <span>
                            {item.name}
                            {added ? " (added)" : ""}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </section>
              );
            })
          )}
        </div>

        {Number.isFinite(remaining) && atCap ? (
          <p className="form-banner stock-form-warning">
            {capMessage} You’ve picked as many as fit. <Link to="/pricing">Upgrade</Link> to add
            more.
          </p>
        ) : null}
        {error ? (
          <p className="form-banner error" role="alert">
            {error}
          </p>
        ) : null}

        <div className="form-actions common-items-footer">
          <span className="bulk-receive-summary" aria-live="polite" style={{ marginRight: "auto" }}>
            <strong>{selected.size}</strong> selected
            {Number.isFinite(remaining) ? ` · room for ${remaining}` : ""}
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
