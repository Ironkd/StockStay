import React from "react";
import { Client, Property, PropertyFormValues, StockLocation } from "../types";
import { Button, ChoiceGroup, FormField } from "./ui";

type Props = {
  initialValues?: Property;
  clients?: Client[];
  stockLocations?: StockLocation[];
  /** Pre-select location ids when creating (default: first location) */
  defaultStockLocationIds?: string[];
  onSubmit: (values: PropertyFormValues) => void | Promise<void>;
  onCancel?: () => void;
};

const defaultValues: PropertyFormValues = {
  name: "",
  location: "",
  clientId: null,
  markupPercentage: null,
  stockLocationIds: [],
  newClient: null,
};

export const PropertyForm: React.FC<Props> = ({
  initialValues,
  clients = [],
  stockLocations = [],
  defaultStockLocationIds,
  onSubmit,
  onCancel,
}) => {
  const [values, setValues] = React.useState<PropertyFormValues>(() =>
    initialValues
      ? {
          name: initialValues.name,
          location: initialValues.location,
          clientId: initialValues.clientId ?? null,
          markupPercentage:
            initialValues.markupPercentage != null
              ? String(initialValues.markupPercentage)
              : "",
          stockLocationIds: [],
          newClient: null,
        }
      : {
          ...defaultValues,
          stockLocationIds:
            defaultStockLocationIds?.length
              ? [...defaultStockLocationIds]
              : stockLocations[0]
                ? [stockLocations[0].id]
                : [],
        }
  );
  // Which markup applies: the client's (default) or one set on this property alone.
  const [markupMode, setMarkupMode] = React.useState<"client" | "own">(
    initialValues?.markupPercentage != null && String(initialValues.markupPercentage) !== ""
      ? "own"
      : "client"
  );
  const [creatingClient, setCreatingClient] = React.useState(false);
  const [newClientName, setNewClientName] = React.useState("");
  const [newClientEmail, setNewClientEmail] = React.useState("");
  const [newClientMarkup, setNewClientMarkup] = React.useState("0");
  const [busy, setBusy] = React.useState(false);

  React.useEffect(() => {
    if (initialValues) return;
    if (values.stockLocationIds?.length) return;
    if (defaultStockLocationIds?.length) {
      setValues((prev) => ({ ...prev, stockLocationIds: [...defaultStockLocationIds] }));
      return;
    }
    if (stockLocations[0]) {
      setValues((prev) => ({ ...prev, stockLocationIds: [stockLocations[0].id] }));
    }
  }, [stockLocations, defaultStockLocationIds, initialValues, values.stockLocationIds?.length]);

  const handleChange = (
    e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>
  ) => {
    const { name, value } = e.target;
    if (name === "clientId") {
      setCreatingClient(false);
      setValues((prev) => ({ ...prev, clientId: value || null, newClient: null }));
      return;
    }
    setValues((prev) => ({ ...prev, [name]: value }));
  };

  const toggleLocation = (id: string) => {
    setValues((prev) => {
      const current = prev.stockLocationIds || [];
      const next = current.includes(id)
        ? current.filter((x) => x !== id)
        : [...current, id];
      return { ...prev, stockLocationIds: next };
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!values.name.trim()) {
      alert("Property name is required.");
      return;
    }
    if (!values.location.trim()) {
      alert("Property location is required.");
      return;
    }
    // "Use the client's markup" sends nothing, so the property follows the client.
    const markupRaw = markupMode === "own" ? values.markupPercentage : "";
    const markup = markupRaw === "" || markupRaw == null ? null : Number(markupRaw);
    if (markupMode === "own" && markup == null) {
      alert("Enter the markup for this property, e.g. 15, or choose to use the client’s markup.");
      return;
    }
    if (markup != null && !Number.isFinite(markup)) {
      alert("Enter the markup as a number, e.g. 15.");
      return;
    }

    let clientId = values.clientId || null;
    let newClient: PropertyFormValues["newClient"] = null;
    if (creatingClient) {
      if (!newClientName.trim() || !newClientEmail.trim()) {
        alert("New client needs a name and email.");
        return;
      }
      newClient = {
        name: newClientName.trim(),
        email: newClientEmail.trim(),
        defaultMarkupPercentage: Number(newClientMarkup) || 0,
      };
      clientId = null;
    }

    setBusy(true);
    try {
      await onSubmit({
        name: values.name.trim(),
        location: values.location.trim(),
        clientId,
        markupPercentage: markup,
        stockLocationIds: initialValues ? undefined : values.stockLocationIds || [],
        newClient,
      });
      if (!initialValues) {
        setValues({
          ...defaultValues,
          stockLocationIds: stockLocations[0] ? [stockLocations[0].id] : [],
        });
        setCreatingClient(false);
        setMarkupMode("client");
        setNewClientName("");
        setNewClientEmail("");
        setNewClientMarkup("0");
      }
    } finally {
      setBusy(false);
    }
  };

  /** The markup the client has (live for a client being created), shown so it's clear what applies. */
  const clientMarkupLabel = (() => {
    if (creatingClient) {
      const n = Number(newClientMarkup);
      return `${Number.isFinite(n) ? n : 0}%`;
    }
    const picked = clients.find((c) => c.id === values.clientId);
    if (!picked) return null;
    return `${Number(picked.defaultMarkupPercentage ?? 0)}%`;
  })();

  return (
    <form className="inventory-form" onSubmit={handleSubmit}>
      <div className="form-grid property-form-fields">
        <FormField label="Property name" required>
          {(inputProps) => (
            <input
              {...inputProps}
              name="name"
              value={values.name}
              onChange={handleChange}
              placeholder="e.g. Main Property"
              required
            />
          )}
        </FormField>

        <FormField label="Location" required>
          {(inputProps) => (
            <input
              {...inputProps}
              name="location"
              value={values.location}
              onChange={handleChange}
              placeholder="e.g. 123 Main St, City, State"
              required
            />
          )}
        </FormField>

        <FormField label="Billing client">
          {(inputProps) => (
            <select
              {...inputProps}
              name="clientId"
              value={creatingClient ? "__new__" : values.clientId || ""}
              onChange={(e) => {
                if (e.target.value === "__new__") {
                  setCreatingClient(true);
                  setValues((prev) => ({ ...prev, clientId: null }));
                  return;
                }
                handleChange(e);
              }}
            >
              <option value="">None (needed before you can send stock)</option>
              <option value="__new__">Create new client…</option>
              {clients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
        </FormField>

      </div>

      {creatingClient && (
        <div className="form-grid property-form-fields property-form-new-client">
          <FormField label="Client name" required>
            {(inputProps) => (
              <input
                {...inputProps}
                value={newClientName}
                onChange={(e) => setNewClientName(e.target.value)}
                placeholder="Client or company name"
                required
              />
            )}
          </FormField>
          <FormField label="Client email" required>
            {(inputProps) => (
              <input
                {...inputProps}
                type="email"
                value={newClientEmail}
                onChange={(e) => setNewClientEmail(e.target.value)}
                placeholder="billing@example.com"
                required
              />
            )}
          </FormField>
          <FormField
            label="Client’s markup (%)"
            help="Added to what you paid when you bill this client. 0 means you bill at cost. Their properties use it unless you set a different markup for a property."
          >
            {(inputProps) => (
              <input
                {...inputProps}
                type="number"
                step="any"
                value={newClientMarkup}
                onChange={(e) => setNewClientMarkup(e.target.value)}
              />
            )}
          </FormField>
        </div>
      )}

      <fieldset className="property-form-markup">
        <legend className="property-form-section-title">Markup for this property</legend>
        <p className="property-form-section-copy">
          Markup is a percentage added to what you paid when you bill the client for stock sent here.
        </p>
        <ChoiceGroup
          aria-label="Which markup applies to this property"
          value={markupMode}
          onChange={(v) => setMarkupMode(v as "client" | "own")}
          options={[
            {
              value: "client",
              label: clientMarkupLabel
                ? `Use the client’s markup (${clientMarkupLabel})`
                : "Use the client’s markup",
              hint: clientMarkupLabel
                ? "Recommended. Change it once on the client and every property follows."
                : "Applies once you choose a billing client above.",
            },
            {
              value: "own",
              label: "Set a different markup for this property",
              hint: "Only this property. It replaces the client’s markup here.",
            },
          ]}
        />
        {markupMode === "own" ? (
          <FormField label="Markup for this property (%)">
            {(inputProps) => (
              <input
                {...inputProps}
                name="markupPercentage"
                type="number"
                step="any"
                value={values.markupPercentage ?? ""}
                onChange={handleChange}
                placeholder="e.g. 15"
              />
            )}
          </FormField>
        ) : null}
      </fieldset>

      {!initialValues && stockLocations.length > 0 && (
        <fieldset className="property-form-linked-locations">
          <legend className="property-form-section-title">Connect storage locations</legend>
          <p className="property-form-section-copy">
            We’ll connect this to Central supply so you can start sending stock right away.
          </p>
          <div className="property-form-location-list">
            {stockLocations.map((loc) => (
              <label key={loc.id} className="property-form-location-option">
                <input
                  type="checkbox"
                  checked={(values.stockLocationIds || []).includes(loc.id)}
                  onChange={() => toggleLocation(loc.id)}
                />
                <span>{loc.name}</span>
              </label>
            ))}
          </div>
        </fieldset>
      )}

      <div className="form-actions">
        {onCancel && (
          <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>
            Cancel
          </Button>
        )}
        <Button type="submit" disabled={busy}>
          {busy ? "Saving…" : initialValues ? "Save changes" : "Add property"}
        </Button>
      </div>
    </form>
  );
};
