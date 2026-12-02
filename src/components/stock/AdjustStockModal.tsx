import React, { useMemo, useState } from "react";
import type { Sku, SupplyItem } from "../../types";
import { skusApi } from "../../services/catalogueApi";
import { Button, ChoiceGroup, FormField, Modal } from "../ui";
import { formatQty } from "../../utils/format";
import { packLabel, unitWord } from "../../utils/units";

type Mode = "recount" | "remove" | "add";

type Props = {
  item: SupplyItem;
  unitCode: string;
  locationId: string;
  locationName: string;
  /** Packs of this item held at this location (with `stockOnHand`). */
  skus: Sku[];
  initialSkuId?: string;
  onClose: () => void;
  onAdjusted: () => void | Promise<void>;
};

const REASONS: Record<Mode, string[]> = {
  recount: ["Recounted the shelf", "Fixing a mistake I made", "Other"],
  remove: ["Used up", "Damaged or expired", "Lost or missing", "Other"],
  add: ["Found extra stock", "Fixing a mistake I made", "Other"],
};

const MODE_OPTIONS = [
  { value: "recount", label: "Recount", hint: "I counted what’s actually there" },
  { value: "remove", label: "Remove some", hint: "Used, damaged or lost" },
  { value: "add", label: "Add some", hint: "Found extra, or fix a typo" },
];

/**
 * The safety net for receive typos and real-world shrinkage: correct what the app thinks is on the shelf,
 * always with a reason, and the change is recorded in Activity.
 */
export const AdjustStockModal: React.FC<Props> = ({
  item,
  unitCode,
  locationId,
  locationName,
  skus,
  initialSkuId,
  onClose,
  onAdjusted,
}) => {
  const [skuId, setSkuId] = useState(initialSkuId || skus[0]?.id || "");
  const [mode, setMode] = useState<Mode>("recount");
  const [amount, setAmount] = useState("");
  const [inItems, setInItems] = useState(false);
  const [reason, setReason] = useState(REASONS.recount[0]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const sku = skus.find((s) => s.id === skuId);
  const packSize = Number(sku?.packSize) || 1;
  const current = Number(sku?.stockOnHand?.quantity) || 0;
  // When a pack holds more than one unit, people may prefer to count loose items (e.g. an opened pack).
  const canCountItems = packSize !== 1;
  const unitName = unitWord(unitCode, 2);

  const entered = Number(amount);
  const enteredPacks = amount === "" || Number.isNaN(entered) ? null : inItems ? entered / packSize : entered;

  const nextPacks = useMemo(() => {
    if (enteredPacks == null) return null;
    if (mode === "recount") return enteredPacks;
    if (mode === "remove") return current - enteredPacks;
    return current + enteredPacks;
  }, [mode, enteredPacks, current]);

  const delta = nextPacks == null ? null : nextPacks - current;

  const describe = (packs: number) =>
    `${formatQty(packs, 4)} ${packs === 1 ? "pack" : "packs"}${
      canCountItems ? ` (${formatQty(packs * packSize, 4)} ${unitName})` : ""
    }`;

  const chooseMode = (next: string) => {
    setMode(next as Mode);
    setReason(REASONS[next as Mode][0]);
    setError("");
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!sku) {
      setError("Choose which pack to adjust.");
      return;
    }
    if (enteredPacks == null || enteredPacks < 0 || (mode !== "recount" && !(enteredPacks > 0))) {
      setError(
        mode === "recount"
          ? "Enter how many you actually have (0 is fine)."
          : "Enter how many to " + (mode === "remove" ? "remove." : "add.")
      );
      return;
    }
    if (nextPacks == null || nextPacks < -1e-9) {
      setError(`You only have ${describe(current)}, so you can’t remove that many.`);
      return;
    }
    if (delta == null || Math.abs(delta) < 1e-9) {
      setError("That’s the same as what’s there now, so nothing needs changing.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await skusApi.adjust(sku.id, {
        stockLocationId: locationId,
        quantityDelta: Number(delta.toFixed(6)),
        reason: note.trim() ? `${reason}: ${note.trim()}` : reason,
      });
      await onAdjusted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn’t adjust the stock. Please try again.");
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Adjust stock · ${item.name}`} maxWidth="520px" busy={busy}>
      <form className="inventory-form stacked-form" onSubmit={submit}>
        {skus.length > 1 ? (
          <FormField label="Which pack?">
            {(inputProps) => (
              <select
                {...inputProps}
                value={skuId}
                onChange={(e) => {
                  setSkuId(e.target.value);
                  setError("");
                }}
                disabled={busy}
              >
                {skus.map((s) => (
                  <option key={s.id} value={s.id}>
                    {packLabel(s, unitCode)}
                  </option>
                ))}
              </select>
            )}
          </FormField>
        ) : null}

        <p className="stock-form-note" style={{ margin: 0 }}>
          {locationName} currently has <strong>{describe(current)}</strong>
          {sku && skus.length === 1 ? ` of ${packLabel(sku, unitCode)}` : ""}.
        </p>

        <ChoiceGroup
          aria-label="What do you want to do?"
          options={MODE_OPTIONS}
          value={mode}
          onChange={chooseMode}
          disabled={busy}
        />

        <div className="stock-form-section">
          <FormField
            label={
              mode === "recount"
                ? `How many ${inItems ? unitName : "packs"} are there now?`
                : mode === "remove"
                  ? `How many ${inItems ? unitName : "packs"} to remove?`
                  : `How many ${inItems ? unitName : "packs"} to add?`
            }
            required
          >
            {(inputProps) => (
              <input
                {...inputProps}
                type="number"
                min="0"
                step="any"
                inputMode="decimal"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setError("");
                }}
                disabled={busy}
                autoFocus
              />
            )}
          </FormField>
          <FormField label="Why?" required>
            {(inputProps) => (
              <select {...inputProps} value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy}>
                {REASONS[mode].map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            )}
          </FormField>
        </div>

        {canCountItems ? (
          <label className="stock-toggle">
            <input
              type="checkbox"
              checked={inItems}
              onChange={(e) => setInItems(e.target.checked)}
              disabled={busy}
            />
            Count in {unitName} instead of packs (handy for opened packs)
          </label>
        ) : null}

        <FormField label="Note (optional)">
          {(inputProps) => (
            <input
              {...inputProps}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Anything worth remembering"
              disabled={busy}
            />
          )}
        </FormField>

        {nextPacks != null && delta != null && Math.abs(delta) > 1e-9 && nextPacks >= -1e-9 ? (
          <p className="stock-form-note" aria-live="polite" style={{ margin: 0 }}>
            Stock will change from <strong>{describe(current)}</strong> to{" "}
            <strong>{describe(Math.max(0, nextPacks))}</strong>.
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
          <Button type="submit" disabled={busy}>
            {busy ? "Saving…" : "Update stock"}
          </Button>
        </div>
      </form>
    </Modal>
  );
};
