import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** Fresh module state (script promise, auth-failure flag) for every test. */
async function freshLoader() {
  vi.resetModules();
  return import("./loadGoogleMaps");
}

describe("loadGoogleMaps", () => {
  beforeEach(() => {
    document.head.innerHTML = "";
    delete window.google;
    delete window.gm_authFailure;
    delete window.__googleMapsReady;
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("injects the async Maps script with the key and resolves when Google calls back", async () => {
    const { loadGoogleMapsScript } = await freshLoader();
    const promise = loadGoogleMapsScript("my key");

    const script = document.head.querySelector("script") as HTMLScriptElement;
    expect(script.src).toContain("https://maps.googleapis.com/maps/api/js?key=my%20key");
    expect(script.src).toContain("loading=async");
    expect(script.src).toContain("callback=__googleMapsReady");

    window.google = { maps: { importLibrary: vi.fn() } };
    window.__googleMapsReady?.();
    await expect(promise).resolves.toBeUndefined();
  });

  it("rejects without a key", async () => {
    const { loadGoogleMapsScript } = await freshLoader();
    await expect(loadGoogleMapsScript("")).rejects.toThrow(/Missing API key/);
  });

  it("rejects when the script fails to load", async () => {
    const { loadGoogleMapsScript } = await freshLoader();
    const promise = loadGoogleMapsScript("k");
    (document.head.querySelector("script") as HTMLScriptElement).onerror?.(new Event("error"));
    await expect(promise).rejects.toThrow(/Failed to load/);
  });

  it("loads the places library through importLibrary", async () => {
    const { loadPlacesLibrary } = await freshLoader();
    const places = { AutocompleteSuggestion: {} };
    window.google = { maps: { importLibrary: vi.fn().mockResolvedValue(places) } };
    await expect(loadPlacesLibrary("k")).resolves.toBe(places);
    expect(window.google.maps?.importLibrary).toHaveBeenCalledWith("places");
  });

  it("logs a clear console error and notifies listeners when Google rejects the key", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const { loadGoogleMapsScript, onGoogleMapsAuthFailure, AUTH_FAILURE_MESSAGE } = await freshLoader();
    const listener = vi.fn();
    onGoogleMapsAuthFailure(listener);
    void loadGoogleMapsScript("bad-key").catch(() => {});

    window.gm_authFailure?.();

    expect(error).toHaveBeenCalledWith(AUTH_FAILURE_MESSAGE);
    expect(AUTH_FAILURE_MESSAGE).toMatch(/Places API \(New\)/);
    expect(AUTH_FAILURE_MESSAGE).toMatch(/referrer/);
    expect(listener).toHaveBeenCalledTimes(1);

    // Late subscribers are told straight away.
    const late = vi.fn();
    onGoogleMapsAuthFailure(late);
    expect(late).toHaveBeenCalledTimes(1);
  });
});
