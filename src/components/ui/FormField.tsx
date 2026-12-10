import React, { useId } from "react";

type FormFieldProps = {
  label: string;
  error?: string;
  required?: boolean;
  /** One short plain-language line under the control, e.g. what a percentage is applied to. */
  help?: string;
  children: (inputProps: { id: string; "aria-describedby"?: string }) => React.ReactNode;
  className?: string;
};

/**
 * Wraps a single form control with a consistent label and optional error.
 * Pass a render function so the field can inject a matching `id` into the input/select/textarea.
 */
export const FormField: React.FC<FormFieldProps> = ({
  label,
  error,
  required,
  help,
  children,
  className,
}) => {
  const id = useId();
  const describedBy = [help ? `${id}-help` : null, error ? `${id}-error` : null].filter(Boolean).join(" ") || undefined;
  const classes = ["field"];
  if (className) classes.push(className);
  return (
    <div className={classes.join(" ")}>
      <label className="field-label" htmlFor={id}>
        {label}
        {required ? " *" : ""}
      </label>
      {children({ id, "aria-describedby": describedBy })}
      {help ? (
        <span className="field-help" id={`${id}-help`}>
          {help}
        </span>
      ) : null}
      {error ? (
        <span className="field-error" id={`${id}-error`}>
          {error}
        </span>
      ) : null}
    </div>
  );
};
