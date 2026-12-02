import React, { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

export type ComboboxOption = {
  value: string;
  label: string;
  /** Secondary text shown muted beside the label. */
  hint?: string;
};

type ComboboxProps = {
  /** Text shown in the input. */
  inputValue: string;
  onInputChange: (text: string) => void;
  options: ComboboxOption[];
  onSelect: (option: ComboboxOption) => void;
  /** Show a "Create “text”" row when the text matches no option. */
  allowCreate?: boolean;
  onCreate?: (text: string) => void;
  /** Label for the create row; receives the typed text. */
  createLabel?: (text: string) => string;
  placeholder?: string;
  disabled?: boolean;
  required?: boolean;
  invalid?: boolean;
  id?: string;
  "aria-label"?: string;
  "aria-describedby"?: string;
  /** Shown when nothing matches and creating is not allowed. */
  emptyText?: string;
  /**
   * Filter `options` by the typed text (default). Turn off when the options are
   * already the result of a search for that text (e.g. address suggestions).
   */
  filter?: boolean;
  className?: string;
  onBlur?: () => void;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
  inputRef?: React.Ref<HTMLInputElement>;
};

const CREATE_VALUE = "__create__";

/**
 * Accessible text input with a filtered dropdown (ARIA 1.2 combobox pattern).
 * The listbox is portalled and fixed-positioned so it is never clipped by a modal.
 */
export const Combobox: React.FC<ComboboxProps> = ({
  inputValue,
  onInputChange,
  options,
  onSelect,
  allowCreate = false,
  onCreate,
  createLabel = (text) => `Create “${text}”`,
  placeholder,
  disabled,
  required,
  invalid,
  id,
  "aria-label": ariaLabel,
  "aria-describedby": ariaDescribedBy,
  emptyText = "No matches",
  filter = true,
  className,
  onBlur,
  onKeyDown,
  inputRef,
}) => {
  const reactId = useId();
  const listId = `${reactId}-list`;
  const wrapRef = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [rect, setRect] = useState<{ left: number; top: number; width: number } | null>(null);

  const typed = inputValue.trim();
  const filtered = useMemo(() => {
    const q = typed.toLowerCase();
    return filter && q ? options.filter((o) => o.label.toLowerCase().includes(q)) : options;
  }, [options, typed, filter]);

  const exactMatch = options.some((o) => o.label.toLowerCase() === typed.toLowerCase());
  const showCreate = allowCreate && typed.length > 0 && !exactMatch;
  const rows: ComboboxOption[] = showCreate
    ? [...filtered, { value: CREATE_VALUE, label: createLabel(typed) }]
    : filtered;

  useLayoutEffect(() => {
    if (!open) return;
    const update = () => {
      const el = wrapRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      setRect({ left: r.left, top: r.bottom + 4, width: r.width });
    };
    update();
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (wrapRef.current?.contains(target)) return;
      if ((target as HTMLElement).closest?.(`[data-combobox-list="${listId}"]`)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open, listId]);

  const choose = (row: ComboboxOption) => {
    if (row.value === CREATE_VALUE) {
      onCreate?.(typed);
      if (!onCreate) onInputChange(typed);
    } else {
      onSelect(row);
    }
    setOpen(false);
    setActive(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    onKeyDown?.(e);
    if (e.defaultPrevented) return;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(rows.length > 0 ? 0 : -1);
      } else {
        setActive((i) => (rows.length === 0 ? -1 : (i + 1) % rows.length));
      }
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!open) {
        setOpen(true);
        setActive(rows.length - 1);
      } else {
        setActive((i) => (rows.length === 0 ? -1 : (i - 1 + rows.length) % rows.length));
      }
    } else if (e.key === "Enter") {
      // Only intercept Enter when the user has highlighted an option; otherwise let forms submit.
      if (open && active >= 0 && rows[active]) {
        e.preventDefault();
        choose(rows[active]);
      }
    } else if (e.key === "Escape") {
      if (open) {
        // Close the list without also closing a surrounding modal.
        e.preventDefault();
        e.nativeEvent.stopImmediatePropagation();
        setOpen(false);
        setActive(-1);
      }
    } else if (e.key === "Tab") {
      setOpen(false);
    }
  };

  const activeId = open && active >= 0 ? `${listId}-opt-${active}` : undefined;
  const classes = ["combobox"];
  if (className) classes.push(className);

  return (
    <div className={classes.join(" ")} ref={wrapRef}>
      <input
        ref={inputRef}
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-autocomplete="list"
        aria-activedescendant={activeId}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-invalid={invalid || undefined}
        autoComplete="off"
        value={inputValue}
        placeholder={placeholder}
        disabled={disabled}
        required={required}
        onChange={(e) => {
          onInputChange(e.target.value);
          setOpen(true);
          setActive(-1);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={() => onBlur?.()}
        onKeyDown={handleKeyDown}
      />
      {open && rect
        ? createPortal(
            <ul
              id={listId}
              role="listbox"
              className="combobox-list"
              data-combobox-list={listId}
              style={{ left: rect.left, top: rect.top, minWidth: rect.width }}
              onMouseDown={(e) => e.preventDefault()}
            >
              {rows.length === 0 ? (
                <li className="combobox-empty" role="presentation">
                  {emptyText}
                </li>
              ) : (
                rows.map((row, i) => (
                  <li
                    key={row.value}
                    id={`${listId}-opt-${i}`}
                    role="option"
                    aria-selected={i === active}
                    className={[
                      "combobox-option",
                      i === active ? "is-active" : "",
                      row.value === CREATE_VALUE ? "is-create" : "",
                    ]
                      .filter(Boolean)
                      .join(" ")}
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose(row)}
                  >
                    <span>{row.label}</span>
                    {row.hint ? <span className="combobox-hint">{row.hint}</span> : null}
                  </li>
                ))
              )}
            </ul>,
            document.body
          )
        : null}
    </div>
  );
};
