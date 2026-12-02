import React, { useMemo } from "react";
import { Combobox } from "../ui/Combobox";
import { buildCategoryOptions } from "../../utils/categories";

type Props = {
  value: string;
  onChange: (value: string) => void;
  /** Categories already used by the team's supply items. */
  existingCategories: string[];
  id?: string;
  disabled?: boolean;
  placeholder?: string;
  "aria-describedby"?: string;
};

export const CategoryCombobox: React.FC<Props> = ({
  value,
  onChange,
  existingCategories,
  id,
  disabled,
  placeholder = "Choose or type a category",
  "aria-describedby": describedBy,
}) => {
  const categories = useMemo(() => buildCategoryOptions(existingCategories), [existingCategories]);
  const options = useMemo(() => categories.map((c) => ({ value: c, label: c })), [categories]);

  return (
    <Combobox
      id={id}
      inputValue={value}
      onInputChange={onChange}
      options={options}
      onSelect={(o) => onChange(o.label)}
      allowCreate
      onCreate={(text) => onChange(text)}
      createLabel={(text) => `Create category “${text}”`}
      placeholder={placeholder}
      disabled={disabled}
      aria-describedby={describedBy}
      // Typing "cleaning" snaps to the existing "Cleaning" when focus leaves.
      onBlur={() => {
        const match = categories.find((c) => c.toLowerCase() === value.trim().toLowerCase());
        if (match && match !== value) onChange(match);
      }}
    />
  );
};
