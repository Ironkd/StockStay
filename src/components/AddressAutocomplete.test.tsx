import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import React, { useState } from "react";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { AddressResult } from "../utils/addressParsing";

const mocks = vi.hoisted(() => ({
  loadPlacesLibrary: vi.fn(),
  onGoogleMapsAuthFailure: vi.fn(),
}));

vi.mock("../utils/loadGoogleMaps", () => ({
  loadPlacesLibrary: mocks.loadPlacesLibrary,
  onGoogleMapsAuthFailure: mocks.onGoogleMapsAuthFailure,
}));

type Props = { onSelect?: (a: AddressResult) => void; country?: string };

/** The component reads the env key at import time, so import it fresh per test. */
async function renderField({ onSelect = vi.fn(), country }: Props = {}) {
  vi.resetModules();
  const { AddressAutocomplete } = await import("./AddressAutocomplete");
  const Harness = () => {
    const [value, setValue] = useState("");
    return (
      <AddressAutocomplete
        value={value}
        onChange={setValue}
        onSelect={onSelect}
        label="Street address"
        componentRestrictions={country ? { country } : undefined}
      />
    );
  };
  render(<Harness />);
  return { onSelect };
}

const torontoComponents = [
  { longText: "123", shortText: "123", types: ["street_number"] },
  { longText: "Main Street", shortText: "Main St", types: ["route"] },
  { longText: "Toronto", shortText: "Toronto", types: ["locality", "political"] },
  { longText: "Ontario", shortText: "ON", types: ["administrative_area_level_1", "political"] },
  { longText: "Canada", shortText: "CA", types: ["country", "political"] },
  { longText: "M5V 2T6", shortText: "M5V 2T6", types: ["postal_code"] },
];

function newPlacesLib(overrides: Record<string, unknown> = {}) {
  const fetchFields = vi.fn().mockResolvedValue(undefined);
  const toPlace = vi.fn(() => ({ addressComponents: torontoComponents, fetchFields }));
  const fetchAutocompleteSuggestions = vi.fn().mockResolvedValue({
    suggestions: [
      {
        placePrediction: {
          text: { toString: () => "123 Main Street, Toronto, ON, Canada" },
          mainText: { toString: () => "123 Main Street" },
          secondaryText: { toString: () => "Toronto, ON, Canada" },
          toPlace,
        },
      },
    ],
  });
  class AutocompleteSessionToken {}
  return {
    lib: {
      AutocompleteSuggestion: { fetchAutocompleteSuggestions },
      AutocompleteSessionToken,
      ...overrides,
    },
    fetchAutocompleteSuggestions,
    fetchFields,
  };
}

describe("AddressAutocomplete", () => {
  beforeEach(() => {
    mocks.loadPlacesLibrary.mockReset();
    mocks.onGoogleMapsAuthFailure.mockReset().mockReturnValue(() => {});
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("is a plain text field when no API key is configured", async () => {
    vi.stubEnv("VITE_GOOGLE_MAPS_API_KEY", "");
    await renderField();
    const input = screen.getByRole("textbox");
    await userEvent.setup().type(input, "1 Main");
    expect(input).toHaveValue("1 Main");
    expect(mocks.loadPlacesLibrary).not.toHaveBeenCalled();
    expect(screen.queryByText("Powered by Google")).not.toBeInTheDocument();
  });

  it("suggests addresses via Places API (New) and fills the form on select", async () => {
    vi.stubEnv("VITE_GOOGLE_MAPS_API_KEY", "test-key");
    const { lib, fetchAutocompleteSuggestions, fetchFields } = newPlacesLib();
    mocks.loadPlacesLibrary.mockResolvedValue(lib);
    const { onSelect } = await renderField({ country: "ca" });
    const user = userEvent.setup();

    const input = await screen.findByRole("combobox", { name: "Street address" });
    await user.type(input, "123 Main");

    const option = await screen.findByRole("option", { name: /123 Main Street/ });
    expect(fetchAutocompleteSuggestions).toHaveBeenLastCalledWith(
      expect.objectContaining({ input: "123 Main", includedRegionCodes: ["ca"] })
    );
    expect(screen.getByText("Powered by Google")).toBeInTheDocument();

    await user.click(option);

    await waitFor(() => expect(onSelect).toHaveBeenCalled());
    expect(fetchFields).toHaveBeenCalledWith({ fields: ["addressComponents"] });
    expect(onSelect).toHaveBeenCalledWith({
      streetAddress: "123 Main Street",
      city: "Toronto",
      province: "ON",
      postalCode: "M5V 2T6",
      country: "Canada",
    });
    expect(input).toHaveValue("123 Main Street");
  });

  it("does not search until at least 3 characters are typed", async () => {
    vi.stubEnv("VITE_GOOGLE_MAPS_API_KEY", "test-key");
    const { lib, fetchAutocompleteSuggestions } = newPlacesLib();
    mocks.loadPlacesLibrary.mockResolvedValue(lib);
    await renderField();
    const input = await screen.findByRole("combobox");
    await userEvent.setup().type(input, "12");
    await new Promise((r) => setTimeout(r, 400));
    expect(fetchAutocompleteSuggestions).not.toHaveBeenCalled();
  });

  it("falls back to the legacy widget when Places API (New) rejects the request", async () => {
    vi.stubEnv("VITE_GOOGLE_MAPS_API_KEY", "test-key");
    const legacyCtor = vi.fn(function (this: { addListener: () => void }) {
      this.addListener = vi.fn();
    });
    const { lib } = newPlacesLib({ Autocomplete: legacyCtor });
    (lib.AutocompleteSuggestion.fetchAutocompleteSuggestions as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("PERMISSION_DENIED")
    );
    mocks.loadPlacesLibrary.mockResolvedValue(lib);
    await renderField();

    await userEvent.setup().type(await screen.findByRole("combobox"), "123 Main");

    await waitFor(() => expect(legacyCtor).toHaveBeenCalledTimes(1));
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("trying the legacy autocomplete widget"),
      expect.anything()
    );
    // The field is still a usable plain input.
    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it("falls back to manual entry when Places API (New) rejects and there is no legacy widget", async () => {
    vi.stubEnv("VITE_GOOGLE_MAPS_API_KEY", "test-key");
    const { lib } = newPlacesLib();
    (lib.AutocompleteSuggestion.fetchAutocompleteSuggestions as ReturnType<typeof vi.fn>).mockRejectedValue(
      new Error("PERMISSION_DENIED")
    );
    mocks.loadPlacesLibrary.mockResolvedValue(lib);
    await renderField();
    const user = userEvent.setup();

    await user.type(await screen.findByRole("combobox"), "123 Main");

    const input = await screen.findByRole("textbox");
    expect(console.warn).toHaveBeenCalledWith(
      expect.stringContaining("is \"Places API (New)\" enabled"),
      expect.anything()
    );
    await user.type(input, " St");
    expect(input).toHaveValue("123 Main St");
  });

  it("uses the legacy widget when only the legacy API is available", async () => {
    vi.stubEnv("VITE_GOOGLE_MAPS_API_KEY", "test-key");
    const legacyCtor = vi.fn(function (this: { addListener: () => void }) {
      this.addListener = vi.fn();
    });
    mocks.loadPlacesLibrary.mockResolvedValue({ Autocomplete: legacyCtor });
    await renderField();
    await waitFor(() => expect(legacyCtor).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });

  it("drops to manual entry (and warns) when Google cannot be loaded", async () => {
    vi.stubEnv("VITE_GOOGLE_MAPS_API_KEY", "test-key");
    mocks.loadPlacesLibrary.mockRejectedValue(new Error("Failed to load Google Maps script"));
    await renderField();
    await waitFor(() =>
      expect(console.warn).toHaveBeenCalledWith(expect.stringContaining("Could not load Google Maps"), expect.anything())
    );
    expect(screen.getByRole("textbox")).toBeInTheDocument();
  });

  it("drops to manual entry when Google rejects the key (gm_authFailure)", async () => {
    vi.stubEnv("VITE_GOOGLE_MAPS_API_KEY", "test-key");
    let rejectKey: () => void = () => {};
    mocks.onGoogleMapsAuthFailure.mockImplementation((cb: () => void) => {
      rejectKey = cb;
      return () => {};
    });
    mocks.loadPlacesLibrary.mockResolvedValue(newPlacesLib().lib);
    await renderField();
    await screen.findByRole("combobox");

    React.act(() => rejectKey());

    expect(await screen.findByRole("textbox")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).not.toBeInTheDocument();
  });
});
