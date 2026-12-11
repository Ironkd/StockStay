import { describe, it, expect } from "vitest";
import { buildOnboarding, shouldShowWizard } from "../../onboarding.js";
import { ROLES, permissionsFor } from "../../roles.js";

const userFor = (role) => ({
  teamRole: role,
  permissions: permissionsFor(role),
  allowedPages: ROLES[role].pages,
});
const none = { properties: 0, items: 0, received: 0, clients: 0, sent: 0 };

describe("buildOnboarding", () => {
  it("offers every role only what it can do", () => {
    const ids = (role) => buildOnboarding(userFor(role), null, none).steps.map((s) => s.id);
    expect(ids("owner")).toEqual(["property", "items", "receive", "client", "send"]);
    expect(ids("admin")).toEqual(["property", "items", "receive", "client", "send"]);
    expect(ids("property_manager")).toEqual(["property", "items", "receive", "client", "send"]);
    expect(ids("stock_manager")).toEqual(["items", "receive", "send"]);
    expect(ids("housekeeper")).toEqual(["send"]);
    expect(ids("viewer")).toEqual([]);
  });

  it("is never 'all done' with no steps (so View only never sees a finished list)", () => {
    const res = buildOnboarding(userFor("viewer"), null, { properties: 1, items: 1, received: 1, clients: 1, sent: 1 });
    expect(res.allDone).toBe(false);
  });

  it("is done only when every step this role has is done", () => {
    const partial = buildOnboarding(userFor("stock_manager"), null, { ...none, items: 3 });
    expect(partial.doneCount).toBe(1);
    expect(partial.allDone).toBe(false);
    const full = buildOnboarding(userFor("stock_manager"), null, { ...none, items: 3, received: 1, sent: 1 });
    expect(full.allDone).toBe(true);
  });

  it("reports dismissal from the person's own record", () => {
    expect(buildOnboarding(userFor("owner"), { onboardingDismissedAt: new Date() }, none).dismissed).toBe(true);
    expect(buildOnboarding(userFor("owner"), {}, none).dismissed).toBe(false);
  });

  it("an unknown role gets nothing", () => {
    const res = buildOnboarding({ teamRole: null, permissions: permissionsFor(null), allowedPages: [] }, null, none);
    expect(res.steps).toEqual([]);
    expect(res.showWizard).toBe(false);
  });
});

describe("shouldShowWizard", () => {
  it("is for an owner with no property who hasn't finished or skipped it", () => {
    expect(shouldShowWizard(userFor("owner"), {}, none)).toBe(true);
    expect(shouldShowWizard(userFor("owner"), { setupWizardDoneAt: new Date() }, none)).toBe(false);
    expect(shouldShowWizard(userFor("owner"), {}, { ...none, properties: 1 })).toBe(false);
  });

  it("is never for anyone who isn't the owner", () => {
    for (const role of ["admin", "property_manager", "stock_manager", "housekeeper", "viewer"]) {
      expect(shouldShowWizard(userFor(role), {}, none), role).toBe(false);
    }
  });
});
