import React, { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import type { OnboardingState } from "../../types";
import { Icon } from "../ui/Icon";

type Props = {
  state: OnboardingState | null;
  onDismiss: () => void | Promise<void>;
};

/**
 * The "Getting started" list, shown on every tab until the person closes it. It only lists steps
 * their role can do and ticks them from real data. Compact by default (progress, the next step,
 * Dismiss); the full list opens with one tap, and starts open on Home.
 */
export const GettingStartedBanner: React.FC<Props> = ({ state, onDismiss }) => {
  const { pathname } = useLocation();
  const [override, setOverride] = useState<boolean | null>(null);

  if (!state || state.dismissed || state.steps.length === 0) return null;

  const total = state.steps.length;
  const next = state.steps.find((s) => !s.done);
  const expanded = override ?? pathname === "/dashboard";
  const percent = Math.round((state.doneCount / total) * 100);

  return (
    <section className="getting-started" aria-label="Getting started">
      <div className="getting-started-head">
        <div className="getting-started-title">
          <strong>{state.allDone ? "You’re all set" : "Getting started"}</strong>
          <span className="getting-started-count">
            {state.allDone ? `All ${total} steps done` : `${state.doneCount} of ${total} done`}
          </span>
        </div>
        <div
          className="getting-started-bar"
          role="progressbar"
          aria-label="Getting started progress"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={state.doneCount}
        >
          <span style={{ width: `${percent}%` }} />
        </div>
        <div className="getting-started-actions">
          {next ? (
            <Link to={next.to} className="getting-started-next">
              Next: {next.label}
              <Icon name="chevron-right" size={16} />
            </Link>
          ) : null}
          {!state.allDone ? (
            <button
              type="button"
              className="getting-started-toggle"
              aria-expanded={expanded}
              onClick={() => setOverride(!expanded)}
            >
              {expanded ? "Hide steps" : "Show steps"}
            </button>
          ) : null}
          <button type="button" className="getting-started-dismiss" onClick={() => void onDismiss()}>
            {state.allDone ? "Close" : "Dismiss"}
          </button>
        </div>
      </div>
      {expanded && !state.allDone ? (
        <ol className="getting-started-steps">
          {state.steps.map((step) => (
            <li key={step.id} className={step.done ? "is-done" : undefined}>
              <span className="getting-started-tick" aria-hidden="true">
                {step.done ? <Icon name="check" size={14} /> : null}
              </span>
              {step.done ? (
                <span>
                  <span className="sr-only">Done: </span>
                  {step.label}
                </span>
              ) : (
                <span>
                  <Link to={step.to}>{step.label}</Link>
                  <span className="getting-started-hint">{step.hint}</span>
                </span>
              )}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
};
