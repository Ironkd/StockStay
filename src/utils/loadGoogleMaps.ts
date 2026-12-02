/**
 * Load the Google Maps JavaScript API (async loading) and expose the Places library.
 * Also installs Google's `gm_authFailure` hook so a rejected key is logged clearly
 * instead of silently leaving the address field in manual mode.
 */
declare global {
  interface Window {
    google?: { maps?: { importLibrary?: (name: string) => Promise<unknown> } };
    __googleMapsReady?: () => void;
    gm_authFailure?: () => void;
  }
}

let loadPromise: Promise<void> | null = null;
const authFailureListeners = new Set<() => void>();
let authFailed = false;

export const AUTH_FAILURE_MESSAGE =
  "[AddressAutocomplete] Google rejected the Maps API key (gm_authFailure). Check that: " +
  "(1) 'Maps JavaScript API' and 'Places API (New)' are enabled for the key's Google Cloud project, " +
  "(2) the key's API restrictions include them, and " +
  "(3) the key's HTTP referrer restrictions include this site (localhost, the staging domain and the production domain). " +
  "Address fields fall back to manual entry. See ADDRESS_AUTOCOMPLETE_SETUP.md.";

/** Subscribe to Google rejecting the key. Fires immediately if it already did. Returns an unsubscribe. */
export function onGoogleMapsAuthFailure(listener: () => void): () => void {
  if (authFailed) {
    listener();
    return () => {};
  }
  authFailureListeners.add(listener);
  return () => authFailureListeners.delete(listener);
}

function installAuthFailureHook(): void {
  window.gm_authFailure = () => {
    authFailed = true;
    console.error(AUTH_FAILURE_MESSAGE);
    authFailureListeners.forEach((l) => l());
    authFailureListeners.clear();
  };
}

export function loadGoogleMapsScript(apiKey: string): Promise<void> {
  if (typeof window === "undefined" || !apiKey) {
    return Promise.reject(new Error("Missing API key or not in browser"));
  }
  if (window.google?.maps?.importLibrary) {
    return Promise.resolve();
  }
  if (loadPromise) return loadPromise;

  installAuthFailureHook();

  loadPromise = new Promise<void>((resolve, reject) => {
    const callbackName = "__googleMapsReady";
    window[callbackName] = () => {
      delete window[callbackName];
      if (window.google?.maps?.importLibrary) {
        resolve();
      } else {
        reject(new Error("Google Maps loaded without importLibrary"));
      }
    };
    const script = document.createElement("script");
    script.async = true;
    script.defer = true;
    script.src =
      `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}` +
      `&v=weekly&loading=async&callback=${callbackName}`;
    script.onerror = () => {
      delete window[callbackName];
      loadPromise = null;
      reject(new Error("Failed to load Google Maps script"));
    };
    document.head.appendChild(script);
  });

  return loadPromise;
}

/** Load the script, then the `places` library (both the new and legacy classes live on it). */
export async function loadPlacesLibrary<T = unknown>(apiKey: string): Promise<T> {
  await loadGoogleMapsScript(apiKey);
  const importLibrary = window.google?.maps?.importLibrary;
  if (!importLibrary) throw new Error("Google Maps importLibrary unavailable");
  return (await importLibrary("places")) as T;
}
