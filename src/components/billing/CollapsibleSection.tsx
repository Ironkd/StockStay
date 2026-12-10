import React from "react";
import { Card } from "../ui";

type Props = {
  title: React.ReactNode;
  open: boolean;
  onToggle: () => void;
  controls?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
};

/** A card whose body can be folded away by clicking its heading. */
export const CollapsibleSection: React.FC<Props> = ({ title, open, onToggle, controls, children, className }) => (
  <Card className={className}>
    <div className="invoice-section-header" onClick={onToggle}>
      <h3>{title}</h3>
      <div className="invoice-section-header-actions" onClick={(e) => e.stopPropagation()}>
        {controls}
        <button
          type="button"
          className="collapse-toggle"
          onClick={onToggle}
          title={open ? "Hide section" : "Show section"}
          aria-label={open ? "Collapse section" : "Expand section"}
          aria-expanded={open}
        >
          <span className="sr-only">{open ? "Collapse section" : "Expand section"}</span>
        </button>
      </div>
    </div>
    {open ? children : null}
  </Card>
);
