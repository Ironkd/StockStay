import { describe, expect, it } from "vitest";
import { ROLE_CHOICES, resourceOptions, validateRoleBeforeSave } from "../../admin.js";
import { ROLES } from "../../roles.js";

describe("AdminJS role field", () => {
  it("offers exactly the six roles, shown by their names in the app", () => {
    expect(ROLE_CHOICES.map((c) => c.value).sort()).toEqual(Object.keys(ROLES).sort());
    expect(ROLE_CHOICES.map((c) => c.label)).toEqual(
      expect.arrayContaining(["Owner", "Admin", "Property Manager", "Stock Manager", "Housekeeper", "View only"])
    );
  });

  it("is a dropdown on memberships and invitations only", () => {
    for (const name of ["UserMembership", "Invitation"]) {
      expect(resourceOptions(name).properties.teamRole.availableValues).toBe(ROLE_CHOICES);
    }
    expect(resourceOptions("Team").properties).toBeUndefined();
  });

  it("refuses a role the app doesn't know, including the retired 'member'", () => {
    for (const bad of ["member", "Admin ", "superuser", ""]) {
      expect(() => validateRoleBeforeSave({ method: "post", payload: { teamRole: bad } }), bad).toThrow();
    }
  });

  it("lets valid roles through, and leaves forms that don't send a role (and page loads) alone", () => {
    for (const role of Object.keys(ROLES)) {
      const req = { method: "post", payload: { teamRole: role } };
      expect(validateRoleBeforeSave(req)).toBe(req);
    }
    const noRole = { method: "post", payload: { allowedPropertyIds: null } };
    expect(validateRoleBeforeSave(noRole)).toBe(noRole);
    const load = { method: "get" };
    expect(validateRoleBeforeSave(load)).toBe(load);
  });
});
