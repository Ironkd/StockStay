import React from "react";
import type { UnitOfMeasure } from "../../types";
import { ChoiceGroup } from "../ui";
import {
  COUNTING_OPTIONS,
  countingModeForCode,
  countingOption,
  unitByCode,
  unitChoiceLabel,
  type CountingMode,
} from "../../utils/units";

type Props = {
  units: UnitOfMeasure[];
  /** Selected unit id (empty until chosen). */
  unitId: string;
  onChange: (unitId: string) => void;
  disabled?: boolean;
  /** Explains why the choice is locked, if `disabled`. */
  lockedHint?: string;
};

/**
 * "How do you count it?" in plain language. Replaces the raw unit-of-measure dropdown
 * (which offered "Pack" next to "Each" and made the SKU pack-size field confusing).
 */
export const CountingField: React.FC<Props> = ({ units, unitId, onChange, disabled, lockedHint }) => {
  const current = units.find((u) => u.id === unitId);
  // Legacy items may use a unit we no longer offer (e.g. "pack"); show it, don't hide it.
  const mode = countingModeForCode(current?.code);
  const option = mode ? countingOption(mode) : null;

  const selectMode = (next: string) => {
    const opt = countingOption(next as CountingMode);
    const unit = unitByCode(units, opt.codes[0]);
    if (unit) onChange(unit.id);
  };

  return (
    <div className="stock-form-section">
      <span className="field-label" id="counting-label">
        How do you count it?
      </span>
      <ChoiceGroup
        aria-label="How do you count it?"
        options={COUNTING_OPTIONS.map((o) => ({ value: o.mode, label: o.label, hint: o.hint }))}
        value={mode ?? ""}
        onChange={selectMode}
        disabled={disabled}
      />
      {current && !mode ? (
        <p className="stock-form-note">
          Currently counted in <strong>{current.name}</strong>.
        </p>
      ) : null}
      {option && option.codes.length > 1 ? (
        <label className="field">
          <span className="field-label">Measured in</span>
          <select
            value={current?.code ?? option.codes[0]}
            onChange={(e) => {
              const unit = unitByCode(units, e.target.value);
              if (unit) onChange(unit.id);
            }}
            disabled={disabled}
          >
            {option.codes.map((code) => (
              <option key={code} value={code}>
                {unitChoiceLabel(code)}
              </option>
            ))}
          </select>
        </label>
      ) : null}
      {disabled && lockedHint ? <p className="stock-form-note">{lockedHint}</p> : null}
    </div>
  );
};
