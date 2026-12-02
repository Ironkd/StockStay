import React, { useCallback, useEffect, useRef, useState } from "react";
import { loadPlacesLibrary, onGoogleMapsAuthFailure } from "../utils/loadGoogleMaps";
import {
  normalizeNewComponents,
  parseAddressComponents,
  type AddressComponent,
  type AddressResult,
  type NewAddressComponent,
} from "../utils/addressParsing";
import { Combobox, type ComboboxOption } from "./ui/Combobox";

export type { AddressResult } from "../utils/addressParsing";

type AddressAutocompleteProps = {
  /** Current street address value (controlled). */
  value: string;
  /** Called when user types in the street address field. */
  onChange: (value: string) => void;
  /** Called when user selects an address from the dropdown; use to fill city, province, postal, etc. */
  onSelect: (address: AddressResult) => void;
  placeholder?: string;
  id?: string;
  className?: string;
  /** Label for the field (e.g. "Street address"). */
  label?: string;
  /** Optional: restrict to country (e.g. "ca" for Canada). */
  componentRestrictions?: { country: string | string[] };
  /** Inline styles for the wrapper label. */
  style?: React.CSSProperties;
  /** Whether the field is required (HTML required attribute). */
  required?: boolean;
  /** Hide the built-in label so a parent FormField can provide it. */
  hideLabel?: boolean;
  /** Optional aria-describedby id from a parent field wrapper. */
  describedBy?: string;
};

/* Minimal types for the Google Places library (loaded at runtime). */
type NewPlace = {
  addressComponents?: NewAddressComponent[] | null;
  fetchFields: (req: { fields: string[] }) => Promise<unknown>;
};
type PlacePrediction = {
  text: { toString: () => string };
  mainText?: { toString: () => string } | null;
  secondaryText?: { toString: () => string } | null;
  toPlace: () => NewPlace;
};
type LegacyPlaceResult = { place_id?: string; address_components?: AddressComponent[] };
type LegacyAutocomplete = {
  getPlace: () => LegacyPlaceResult;
  addListener: (event: string, fn: () => void) => void;
};
type PlacesLib = {
  /** Places API (New) */
  AutocompleteSuggestion?: {
    fetchAutocompleteSuggestions: (req: Record<string, unknown>) => Promise<{
      suggestions: { placePrediction?: PlacePrediction | null }[];
    }>;
  };
  AutocompleteSessionToken?: new () => unknown;
  /** Legacy Places API (closed to new Google Cloud customers since March 2025) */
  Autocomplete?: new (input: HTMLInputElement, opts?: unknown) => LegacyAutocomplete;
  PlacesService?: new (div: HTMLDivElement) => {
    getDetails: (
      req: { placeId: string; fields?: string[] },
      cb: (place: LegacyPlaceResult | null, status: string) => void
    ) => void;
  };
};

/**
 * "new"    – Places API (New): our own suggestion list (works for current Google Cloud projects)
 * "legacy" – legacy Google Autocomplete widget (only for older projects that still have it)
 * "manual" – plain text input (no key, Google rejected the key, or the script failed to load)
 */
type Mode = "loading" | "new" | "legacy" | "manual";

type Suggestion = ComboboxOption & { prediction: PlacePrediction };

const API_KEY = import.meta.env.VITE_GOOGLE_MAPS_API_KEY as string | undefined;
const MIN_QUERY_LENGTH = 3;
const DEBOUNCE_MS = 250;
const LOG = "[AddressAutocomplete]";

export const AddressAutocomplete: React.FC<AddressAutocompleteProps> = ({
  value,
  onChange,
  onSelect,
  placeholder = "123 Main St or start typing to search",
  id,
  className,
  label = "Street address",
  componentRestrictions,
  style,
  required,
  hideLabel = false,
  describedBy,
}) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const onSelectRef = useRef(onSelect);
  const onChangeRef = useRef(onChange);
  const placesRef = useRef<PlacesLib | null>(null);
  const sessionTokenRef = useRef<unknown>(null);
  const searchSeqRef = useRef(0);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [mode, setMode] = useState<Mode>(API_KEY ? "loading" : "manual");
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [searching, setSearching] = useState(false);

  onSelectRef.current = onSelect;
  onChangeRef.current = onChange;

  // Callers often pass an inline object; key on the value so effects don't re-run every render.
  const countryKey = JSON.stringify(componentRestrictions?.country ?? null);

  // Load Google Maps + Places and decide which mode to use.
  useEffect(() => {
    if (!API_KEY) {
      console.info(`${LOG} VITE_GOOGLE_MAPS_API_KEY is not set; address autocomplete is off (manual entry).`);
      return;
    }
    let cancelled = false;
    const unsubscribe = onGoogleMapsAuthFailure(() => {
      if (!cancelled) setMode("manual");
    });
    loadPlacesLibrary<PlacesLib>(API_KEY)
      .then((places) => {
        if (cancelled) return;
        placesRef.current = places;
        if (places.AutocompleteSuggestion && places.AutocompleteSessionToken) {
          sessionTokenRef.current = new places.AutocompleteSessionToken();
          setMode("new");
        } else if (places.Autocomplete) {
          setMode("legacy");
        } else {
          console.warn(`${LOG} Google Places library has no autocomplete classes; using manual entry.`);
          setMode("manual");
        }
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.warn(`${LOG} Could not load Google Maps; using manual entry.`, err);
        setMode("manual");
      });
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, []);

  // Places API (New) failed at runtime (e.g. not enabled for the key): try the legacy widget, then manual.
  const fallBack = useCallback((reason: unknown) => {
    const places = placesRef.current;
    if (places?.Autocomplete) {
      console.warn(`${LOG} Places API (New) request failed; trying the legacy autocomplete widget.`, reason);
      setMode("legacy");
    } else {
      console.warn(
        `${LOG} Places API (New) request failed (is "Places API (New)" enabled for this key?); using manual entry.`,
        reason
      );
      setMode("manual");
    }
    setSuggestions([]);
  }, []);

  useEffect(() => () => clearTimeout(debounceRef.current), []);

  // --- Places API (New) mode -------------------------------------------------------------

  const runSearch = useCallback(
    async (text: string) => {
      const places = placesRef.current;
      const seq = ++searchSeqRef.current;
      if (!places?.AutocompleteSuggestion) return;
      setSearching(true);
      try {
        const request: Record<string, unknown> = { input: text, sessionToken: sessionTokenRef.current };
        const country = componentRestrictions?.country;
        if (country) request.includedRegionCodes = Array.isArray(country) ? country : [country];
        const { suggestions: raw } = await places.AutocompleteSuggestion.fetchAutocompleteSuggestions(request);
        if (seq !== searchSeqRef.current) return; // a newer search superseded this one
        setSuggestions(
          raw
            .map((s) => s.placePrediction)
            .filter((p): p is PlacePrediction => !!p)
            .map((prediction, i) => ({
              value: String(i),
              label: prediction.mainText?.toString() ?? prediction.text.toString(),
              hint: prediction.secondaryText?.toString() || undefined,
              prediction,
            }))
        );
      } catch (err) {
        if (seq !== searchSeqRef.current) return;
        fallBack(err);
      } finally {
        if (seq === searchSeqRef.current) setSearching(false);
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- countryKey stands in for componentRestrictions
    [countryKey, fallBack]
  );

  const handleInput = (text: string) => {
    onChangeRef.current(text);
    clearTimeout(debounceRef.current);
    searchSeqRef.current++;
    if (text.trim().length < MIN_QUERY_LENGTH) {
      setSuggestions([]);
      setSearching(false);
      return;
    }
    debounceRef.current = setTimeout(() => void runSearch(text.trim()), DEBOUNCE_MS);
  };

  const handleChoose = async (option: ComboboxOption) => {
    const picked = suggestions.find((s) => s.value === option.value);
    if (!picked) return;
    clearTimeout(debounceRef.current);
    searchSeqRef.current++;
    setSuggestions([]);
    const places = placesRef.current;
    try {
      const place = picked.prediction.toPlace();
      await place.fetchFields({ fields: ["addressComponents"] });
      const addr = parseAddressComponents(normalizeNewComponents(place.addressComponents));
      onChangeRef.current(addr.streetAddress || option.label);
      onSelectRef.current(addr);
    } catch (err) {
      console.warn(`${LOG} Could not load place details; keeping the selected text.`, err);
      onChangeRef.current(picked.prediction.text.toString());
    } finally {
      // A session ends when details are fetched; start a fresh one for the next search.
      if (places?.AutocompleteSessionToken) sessionTokenRef.current = new places.AutocompleteSessionToken();
    }
  };

  // --- Legacy widget mode ----------------------------------------------------------------

  useEffect(() => {
    if (mode !== "legacy") return;
    const places = placesRef.current;
    const input = inputRef.current;
    if (!places?.Autocomplete || !input) return;
    let cancelled = false;

    const opts: { types: string[]; componentRestrictions?: { country: string | string[] } } = {
      types: ["address"],
    };
    if (componentRestrictions?.country) {
      opts.componentRestrictions = { country: componentRestrictions.country };
    }
    const autocomplete = new places.Autocomplete(input, opts);

    const apply = (components: AddressComponent[] | undefined) => {
      const addr = parseAddressComponents(components);
      onChangeRef.current(addr.streetAddress);
      onSelectRef.current(addr);
    };

    autocomplete.addListener("place_changed", () => {
      const place = autocomplete.getPlace();
      if (!place.address_components?.length && place.place_id && places.PlacesService) {
        const service = new places.PlacesService(document.createElement("div"));
        service.getDetails({ placeId: place.place_id, fields: ["address_components"] }, (detail, status) => {
          if (cancelled) return;
          apply(status === "OK" && detail ? detail.address_components : place.address_components);
        });
      } else {
        apply(place.address_components);
      }
    });

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- countryKey stands in for componentRestrictions
  }, [mode, countryKey]);

  // --- Rendering -------------------------------------------------------------------------

  const inputStyle = {
    width: "100%",
    padding: "8px 12px",
    borderRadius: "8px",
    border: "1px solid rgba(148, 163, 184, 0.7)",
    fontSize: "14px",
  } as const;

  const inputNode =
    mode === "new" ? (
      <>
        <Combobox
          id={id}
          className={className}
          aria-label={label}
          aria-describedby={describedBy}
          inputValue={value}
          onInputChange={handleInput}
          options={suggestions}
          onSelect={(o) => void handleChoose(o)}
          filter={false}
          placeholder={placeholder}
          required={required}
          emptyText={
            searching
              ? "Searching…"
              : value.trim().length < MIN_QUERY_LENGTH
                ? "Keep typing to search addresses"
                : "No matching addresses. You can keep typing the address by hand."
          }
        />
        <span style={{ display: "block", fontSize: "11px", color: "#94a3b8", marginTop: "2px" }}>
          Powered by Google
        </span>
      </>
    ) : (
      <input
        // Legacy mode needs the DOM node to attach the Google widget to.
        ref={mode === "legacy" ? inputRef : undefined}
        type="text"
        id={id}
        className={className}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        autoComplete={mode === "legacy" ? "off" : undefined}
        required={required}
        aria-describedby={describedBy}
        style={inputStyle}
      />
    );

  if (hideLabel) {
    return inputNode;
  }

  return (
    <label style={{ display: "block", marginBottom: "8px", ...style }}>
      <span style={{ fontSize: "13px", color: "#64748b", display: "block", marginBottom: "4px" }}>{label}</span>
      {inputNode}
    </label>
  );
};
