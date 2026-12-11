import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { apiRequest } from "./api";

describe("apiRequest tells the app when something was saved", () => {
  const changed = vi.fn();
  beforeEach(() => {
    changed.mockClear();
    window.addEventListener("data-changed", changed);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true }) }))
    );
  });
  afterEach(() => {
    window.removeEventListener("data-changed", changed);
    vi.unstubAllGlobals();
  });

  it("after a successful save", async () => {
    await apiRequest("/properties", { method: "POST", body: "{}" });
    expect(changed).toHaveBeenCalledTimes(1);
  });

  it("not after a read", async () => {
    await apiRequest("/properties");
    expect(changed).not.toHaveBeenCalled();
  });

  it("not for the onboarding calls themselves (that would loop)", async () => {
    await apiRequest("/onboarding/dismiss", { method: "POST", body: "{}" });
    expect(changed).not.toHaveBeenCalled();
  });

  it("not when the save failed", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: false, status: 400, json: async () => ({ message: "Nope" }) }))
    );
    await expect(apiRequest("/properties", { method: "POST", body: "{}" })).rejects.toThrow("Nope");
    expect(changed).not.toHaveBeenCalled();
  });
});
