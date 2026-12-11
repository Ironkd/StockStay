import React, { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import type { TeamLimits, UnitOfMeasure } from "../../types";
import { onboardingApi } from "../../services/onboardingApi";
import { teamApi } from "../../services/teamApi";
import { unitsOfMeasureApi } from "../../services/stockLocationsApi";
import {
  COMMON_SUPPLY_ITEMS,
  DEFAULT_CATEGORIES,
  STARTER_DEFAULT_NAMES,
  defaultStarterSelection,
} from "../../data/commonSupplyItems";
import { unitByCode } from "../../utils/units";
import { Button, ChoiceGroup, FormField, Modal } from "../ui";

type Props = {
  /** Closed for now (Escape, the X): ask again next visit. */
  onLater: () => void;
  /** Finished, or "Skip setup": never offer it again. */
  onFinished: () => void;
};

type Step = 1 | 2 | 3 | "done";

/** Starter items in the order "Select all" should pick them: the essentials first. */
const PRIORITY_ORDER: string[] = [
  ...STARTER_DEFAULT_NAMES,
  ...COMMON_SUPPLY_ITEMS.map((i) => i.name).filter((n) => !STARTER_DEFAULT_NAMES.includes(n)),
];

/**
 * First-property setup for the person who created the account: name a property, optionally add
 * the client it's billed to, tick the starter items, finish. Skippable on every screen. It makes
 * one call that is safe to repeat, so a second run never creates duplicates.
 */
export const SetupWizard: React.FC<Props> = ({ onLater, onFinished }) => {
  const navigate = useNavigate();
  const [step, setStep] = useState<Step>(1);
  const [propertyName, setPropertyName] = useState("");
  const [billing, setBilling] = useState<"later" | "now">("later");
  const [clientName, setClientName] = useState("");
  const [clientEmail, setClientEmail] = useState("");
  const [markup, setMarkup] = useState("0");
  const [selected, setSelected] = useState<Set<string> | null>(null);
  const [limits, setLimits] = useState<TeamLimits | null>(null);
  const [units, setUnits] = useState<UnitOfMeasure[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<{ property: string; items: number } | null>(null);

  useEffect(() => {
    let cancelled = false;
    teamApi
      .getTeamLimits()
      .then((l) => {
        if (!cancelled) setLimits(l);
      })
      .catch(() => {
        // Advisory only: the server checks the limits when we finish.
      });
    unitsOfMeasureApi
      .getAll()
      .then((u) => {
        if (!cancelled) setUnits(u);
      })
      .catch(() => {
        if (!cancelled) setUnits([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const supply = limits?.resources?.supplyItems;
  const planLabel = limits?.effectivePlan
    ? limits.effectivePlan.charAt(0).toUpperCase() + limits.effectivePlan.slice(1)
    : "current";
  const room =
    supply && supply.max != null ? Math.max(0, supply.max - supply.used) : Number.POSITIVE_INFINITY;
  const hasCap = Number.isFinite(room);

  // Start with the sensible defaults, cut to what the plan has room for.
  const chosen = selected ?? new Set(defaultStarterSelection(room));
  const atCap = chosen.size >= room;

  const groups = useMemo(
    () =>
      DEFAULT_CATEGORIES.map((category) => ({
        category,
        items: COMMON_SUPPLY_ITEMS.filter((i) => i.category === category),
      })).filter((g) => g.items.length > 0),
    []
  );

  const toggle = (name: string) => {
    setError("");
    const next = new Set(chosen);
    if (next.has(name)) next.delete(name);
    else if (next.size < room) next.add(name);
    setSelected(next);
  };

  const selectAll = () => {
    setError("");
    setSelected(new Set(PRIORITY_ORDER.slice(0, Number.isFinite(room) ? room : PRIORITY_ORDER.length)));
  };
  const selectNone = () => {
    setError("");
    setSelected(new Set());
  };

  const goNext = (e?: React.FormEvent) => {
    e?.preventDefault();
    setError("");
    if (step === 1) {
      if (!propertyName.trim()) {
        setError("Give your property a name to continue.");
        return;
      }
      setStep(2);
    } else if (step === 2) {
      if (billing === "now") {
        if (!clientName.trim()) {
          setError("Give your client a name, or choose “I’ll add a client later”.");
          return;
        }
        if (!/^\S+@\S+\.\S+$/.test(clientEmail.trim())) {
          setError("Enter your client’s email address, like name@example.com.");
          return;
        }
        const n = Number(markup);
        if (markup.trim() === "" || !Number.isFinite(n) || n < 0) {
          setError("Enter the markup as a number, like 15. Use 0 to bill at cost.");
          return;
        }
      }
      setStep(3);
    }
  };

  const skipForever = () => {
    onFinished();
  };

  const finish = async () => {
    setError("");
    const items = [];
    for (const item of COMMON_SUPPLY_ITEMS.filter((i) => chosen.has(i.name))) {
      const unit = unitByCode(units, item.unit);
      if (!unit) {
        setError("We couldn’t load the counting options. Please refresh the page and try again.");
        return;
      }
      items.push({ name: item.name, category: item.category, baseUnitId: unit.id });
    }
    setBusy(true);
    try {
      const res = await onboardingApi.setup({
        propertyName: propertyName.trim(),
        client:
          billing === "now"
            ? {
                name: clientName.trim(),
                email: clientEmail.trim(),
                defaultMarkupPercentage: Number(markup) || 0,
              }
            : null,
        items,
      });
      setResult({ property: res.property.name, items: res.itemsCreated + res.itemsAlreadyThere });
      setStep("done");
    } catch (err) {
      setError(err instanceof Error ? err.message : "We couldn’t finish the setup. Please try again.");
    } finally {
      setBusy(false);
    }
  };

  const title =
    step === "done"
      ? "You’re set up"
      : step === 1
        ? "Let’s set up your first property"
        : step === 2
          ? "Who do you bill?"
          : "What do you keep stocked?";

  return (
    <Modal
      open
      onClose={step === "done" ? onFinished : onLater}
      title={title}
      maxWidth="680px"
      busy={busy}
      className="modal-content setup-wizard"
    >
      {step !== "done" ? (
        <p className="setup-wizard-progress" aria-live="polite">
          Step {step} of 3
        </p>
      ) : null}

      {step === 1 ? (
        <form className="stacked-form" onSubmit={goNext} noValidate>
          <p className="stock-form-note" style={{ margin: 0 }}>
            A property is a place you keep supplies stocked for, like a rental home. You can add its
            address and more properties later.
          </p>
          <FormField label="Property name" required>
            {(inputProps) => (
              <input
                {...inputProps}
                value={propertyName}
                onChange={(e) => setPropertyName(e.target.value)}
                placeholder="e.g. Beach House"
                maxLength={200}
                autoComplete="off"
              />
            )}
          </FormField>
          {error ? (
            <p className="form-banner error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="form-actions setup-wizard-actions">
            <Button type="button" variant="ghost" onClick={skipForever} className="setup-wizard-skip">
              Skip setup. I’ll do it myself
            </Button>
            <Button type="submit">Next</Button>
          </div>
        </form>
      ) : null}

      {step === 2 ? (
        <form className="stacked-form" onSubmit={goNext} noValidate>
          <p className="stock-form-note" style={{ margin: 0 }}>
            If you bill someone for the supplies you send to {propertyName.trim() || "this property"}, add
            them now. You can skip this and add clients later.
          </p>
          <ChoiceGroup
            aria-label="Do you bill a client for this property?"
            value={billing}
            onChange={(v) => {
              setError("");
              setBilling(v as "later" | "now");
            }}
            options={[
              { value: "later", label: "I’ll add a client later" },
              { value: "now", label: "Add a client now" },
            ]}
          />
          {billing === "now" ? (
            <div className="form-grid property-form-fields">
              <FormField label="Client name" required>
                {(inputProps) => (
                  <input
                    {...inputProps}
                    value={clientName}
                    onChange={(e) => setClientName(e.target.value)}
                    placeholder="Client or company name"
                    autoComplete="off"
                  />
                )}
              </FormField>
              <FormField label="Client email" required>
                {(inputProps) => (
                  <input
                    {...inputProps}
                    type="email"
                    value={clientEmail}
                    onChange={(e) => setClientEmail(e.target.value)}
                    placeholder="billing@example.com"
                    autoComplete="off"
                  />
                )}
              </FormField>
              <FormField
                label="Markup (%)"
                help="Added to what you paid when you bill this client. 0 means you bill at cost. This property uses it unless you set a different markup for the property."
              >
                {(inputProps) => (
                  <input
                    {...inputProps}
                    type="number"
                    step="any"
                    min="0"
                    value={markup}
                    onChange={(e) => setMarkup(e.target.value)}
                  />
                )}
              </FormField>
            </div>
          ) : null}
          {error ? (
            <p className="form-banner error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="form-actions setup-wizard-actions">
            <Button type="button" variant="ghost" onClick={skipForever} className="setup-wizard-skip">
              Skip setup. I’ll do it myself
            </Button>
            <Button type="button" variant="secondary" onClick={() => setStep(1)}>
              Back
            </Button>
            <Button type="submit">Next</Button>
          </div>
        </form>
      ) : null}

      {step === 3 ? (
        <div className="stacked-form">
          <p className="stock-form-note" style={{ margin: 0 }}>
            Tick what you keep for your guests. We’ve ticked the most common ones. You’ll enter pack
            sizes and prices when you receive stock, so there’s nothing else to set up now.
          </p>
          <div className="setup-wizard-selectbar">
            <Button type="button" variant="secondary" size="sm" onClick={selectAll} disabled={busy}>
              Select all
            </Button>
            <Button type="button" variant="secondary" size="sm" onClick={selectNone} disabled={busy}>
              Select none
            </Button>
            <span className="bulk-receive-summary" aria-live="polite">
              <strong>{chosen.size}</strong> selected
              {hasCap ? ` · room for ${room}` : ""}
            </span>
          </div>
          {hasCap ? (
            <p className="form-banner stock-form-warning">
              Your {planLabel} plan has room for {room} item types, so that’s the most
              you can pick now. You can upgrade later to add more.
            </p>
          ) : null}
          <div className="setup-wizard-items">
            {groups.map(({ category, items }) => (
              <section key={category} className="common-items-category">
                <h4 className="stock-section-title">{category}</h4>
                <div className="common-items-grid">
                  {items.map((item) => {
                    const checked = chosen.has(item.name);
                    return (
                      <label key={item.name} className="common-items-option">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={busy || (!checked && atCap)}
                          onChange={() => toggle(item.name)}
                        />
                        <span>{item.name}</span>
                      </label>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
          {error ? (
            <p className="form-banner error" role="alert">
              {error}
            </p>
          ) : null}
          <div className="form-actions setup-wizard-actions">
            <Button type="button" variant="ghost" onClick={skipForever} disabled={busy} className="setup-wizard-skip">
              Skip setup. I’ll do it myself
            </Button>
            <Button type="button" variant="secondary" onClick={() => setStep(2)} disabled={busy}>
              Back
            </Button>
            <Button type="button" onClick={() => void finish()} disabled={busy}>
              {busy ? "Setting up…" : "Finish setup"}
            </Button>
          </div>
        </div>
      ) : null}

      {step === "done" && result ? (
        <div className="stacked-form">
          <p style={{ margin: 0 }}>
            <strong>{result.property}</strong> is ready
            {result.items > 0
              ? ` with ${result.items} ${result.items === 1 ? "item" : "items"} it’s stocked with`
              : ""}
            . Next, record the stock you’ve bought so Stock Stay knows what’s in stock.
          </p>
          <div className="form-actions setup-wizard-actions">
            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                onFinished();
                navigate("/dashboard");
              }}
            >
              Go to Home
            </Button>
            <Button
              type="button"
              onClick={() => {
                onFinished();
                navigate("/stock?receive=1");
              }}
            >
              Receive stock
            </Button>
          </div>
        </div>
      ) : null}
    </Modal>
  );
};
