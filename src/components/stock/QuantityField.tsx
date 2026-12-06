import React, { useId } from "react";
import { formatQty } from "../../utils/format";
import { isMeasured, unitNameLong, unitWord } from "../../utils/units";

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** Unit the item is counted in ("ea", "ml", "l", "g", "kg"). Undefined until an item is chosen. */
  unitCode?: string;
  /** Total contents of the selected pack in the item's unit (24 items, 2250 ml). Enables the pack hints. */
  packSize?: number;
  id?: string;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  "aria-describedby"?: string;
  placeholder?: string;
  /** Hide the helper line (for dense lists). The unit suffix still shows. */
  compact?: boolean;
};

/**
 * A quantity box that says what it counts: the unit sits inside the box ("750 ml", "2 items") and a
 * helper line explains it ("Counted in millilitres. One pack is 2,250 ml in total."), so "1" is never
 * a guess between a litre, a bottle or a pack.
 */
export const QuantityField: React.FC<Props> = ({
  value,
  onChange,
  unitCode,
  packSize,
  id,
  disabled,
  required,
  invalid,
  "aria-describedby": outerDescribedBy,
  placeholder,
  compact = false,
}) => {
  const helpId = useId();
  const n = Number(value);
  const hasQty = value !== "" && Number.isFinite(n) && n > 0;

  let help: string;
  if (!unitCode) {
    help = "Choose an item first.";
  } else if (isMeasured(unitCode)) {
    help = `Counted in ${unitNameLong(unitCode)}.`;
    if (packSize && packSize > 0) {
      help += ` One pack is ${formatQty(packSize)} ${unitWord(unitCode, packSize)} in total.`;
      if (hasQty) {
        const packs = n / packSize;
        help += packs < 1 ? ` That’s ${formatQty(packs)} of a pack.` : ` That’s ${formatQty(packs)} ${packs === 1 ? "pack" : "packs"}.`;
      }
    }
  } else {
    help = "Counted as single items.";
    if (packSize && packSize > 1) help += ` Each pack holds ${formatQty(packSize)}.`;
  }

  return (
    <div className="quantity-field">
      <div className="quantity-input">
        <input
          id={id}
          type="number"
          min="0"
          step="any"
          inputMode="decimal"
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          disabled={disabled}
          required={required}
          aria-invalid={invalid || undefined}
          aria-describedby={[outerDescribedBy, compact ? "" : helpId].filter(Boolean).join(" ") || undefined}
        />
        {unitCode ? (
          <span className="quantity-unit" aria-hidden="true">
            {unitWord(unitCode, hasQty ? n : 2)}
          </span>
        ) : null}
      </div>
      {compact ? null : (
        <span className="quantity-help" id={helpId}>
          {help}
        </span>
      )}
    </div>
  );
};
