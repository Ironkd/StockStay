import React from "react";
import { isMeasured, packSizeShort, packTotal, packSizeLabel, unitExampleSize, unitShort } from "../../utils/units";
import { formatQty } from "../../utils/format";

type Props = {
  unitCode?: string;
  /** Counted items: items per pack. Measured items: number of containers (blank = 1). */
  count: string;
  /** Measured items only: size of each container, in the item's unit. */
  each: string;
  onChange: (next: { count: string; each: string }) => void;
  disabled?: boolean;
  invalid?: boolean;
  /** Distinguishes controls for screen readers and tests, e.g. "row 1". */
  labelSuffix?: string;
  autoFocus?: boolean;
  /** Mark inputs for the grid's Enter-to-advance behaviour. */
  gridInput?: boolean;
};

/**
 * "What's in each pack?" written the way it's printed on the box.
 * Counted items take one number. Liquids and weights take containers × size
 * (3 × 750 ml) and show the total, so nobody has to do the multiplication.
 */
export const PackContentsField: React.FC<Props> = ({
  unitCode,
  count,
  each,
  onChange,
  disabled,
  invalid,
  labelSuffix,
  autoFocus,
  gridInput,
}) => {
  const suffix = labelSuffix ? `, ${labelSuffix}` : "";
  const extra = gridInput ? { "data-grid-input": "" } : {};

  if (!isMeasured(unitCode)) {
    return (
      <input
        {...extra}
        type="number"
        min="0"
        step="any"
        inputMode="decimal"
        aria-label={`${packSizeLabel(unitCode)}${suffix}`}
        placeholder={packSizeShort(unitCode)}
        value={count}
        onChange={(e) => onChange({ count: e.target.value, each })}
        aria-invalid={invalid || undefined}
        disabled={disabled}
        autoFocus={autoFocus}
      />
    );
  }

  const total = packTotal(unitCode, count, each);
  const n = count.trim() === "" ? 1 : Number(count);
  return (
    <div className="pack-contents">
      <div className="pack-contents-inputs">
        <input
          {...extra}
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          aria-label={`Number of containers in each pack${suffix}`}
          placeholder="1"
          value={count}
          onChange={(e) => onChange({ count: e.target.value, each })}
          aria-invalid={invalid || undefined}
          disabled={disabled}
          autoFocus={autoFocus}
        />
        <span aria-hidden="true">×</span>
        <input
          {...extra}
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          aria-label={`Size of each container in ${unitShort(unitCode)}${suffix}`}
          placeholder={`size in ${unitShort(unitCode)}`}
          value={each}
          onChange={(e) => onChange({ count, each: e.target.value })}
          aria-invalid={invalid || undefined}
          disabled={disabled}
        />
      </div>
      <span className="bulk-cell-note" aria-live="polite">
        {total != null
          ? `${formatQty(n)} × ${formatQty(Number(each))} ${unitShort(unitCode)} = ${formatQty(total)} ${unitShort(unitCode)} per pack`
          : `e.g. 3 bottles of ${unitExampleSize(unitCode)} ${unitShort(unitCode)}: enter 3 × ${unitExampleSize(unitCode)}`}
      </span>
    </div>
  );
};
