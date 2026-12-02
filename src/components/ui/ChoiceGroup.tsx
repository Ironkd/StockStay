import React from "react";

export type ChoiceOption = { value: string; label: string; hint?: string };

type Props = {
  options: ChoiceOption[];
  value: string;
  onChange: (value: string) => void;
  "aria-label": string;
  disabled?: boolean;
};

/** Large, tappable single-choice buttons (radio semantics) for short, plain-language choices. */
export const ChoiceGroup: React.FC<Props> = ({
  options,
  value,
  onChange,
  disabled,
  "aria-label": ariaLabel,
}) => (
  <div className="choice-group" role="radiogroup" aria-label={ariaLabel}>
    {options.map((o) => (
      <button
        key={o.value}
        type="button"
        role="radio"
        aria-checked={o.value === value}
        className={o.value === value ? "choice is-selected" : "choice"}
        disabled={disabled}
        onClick={() => onChange(o.value)}
      >
        <span className="choice-label">{o.label}</span>
        {o.hint ? <span className="choice-hint">{o.hint}</span> : null}
      </button>
    ))}
  </div>
);
