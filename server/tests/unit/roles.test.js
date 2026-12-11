import { describe, it, expect } from "vitest";
import {
  ASSIGNABLE_ROLES,
  MONEY_KEYS,
  ROLES,
  can,
  effectivePages,
  normalizePropertyLimit,
  normalizeRole,
  permissionsFor,
} from "../../roles.js";
import { stripMoney } from "../../middleware/hideMoney.js";

describe("roles", () => {
  it("has the six preset roles, and owner is never assignable", () => {
    expect(Object.keys(ROLES)).toEqual(["owner", "admin", "property_manager", "stock_manager", "housekeeper", "viewer"]);
    expect(ASSIGNABLE_ROLES).not.toContain("owner");
    expect(ASSIGNABLE_ROLES).toHaveLength(5);
  });

  it("treats the old 'member' as Property Manager and unknown roles as no role", () => {
    expect(normalizeRole("member")).toBe("property_manager");
    expect(normalizeRole("viewer")).toBe("viewer");
    expect(normalizeRole("bogus")).toBeNull();
    expect(normalizeRole(undefined)).toBeNull();
    expect(effectivePages("bogus")).toEqual([]);
    expect(permissionsFor("bogus")).toEqual({
      canWrite: false,
      canSeeMoney: false,
      canManageProperties: false,
      canManageStock: false,
      canManageMembers: false,
      usesPropertyLimit: false,
    });
  });

  it("only the roles meant to see Clients and Billing have those pages", () => {
    for (const [key, role] of Object.entries(ROLES)) {
      const hasMoneyPages = role.pages.includes("clients") || role.pages.includes("invoices");
      expect(hasMoneyPages, key).toBe(["owner", "admin", "property_manager", "viewer"].includes(key));
    }
  });

  it("only the owner and admin manage people, and only Housekeeper can't see money among the working roles", () => {
    expect(Object.keys(ROLES).filter((k) => ROLES[k].canManageMembers)).toEqual(["owner", "admin"]);
    expect(Object.keys(ROLES).filter((k) => !ROLES[k].canSeeMoney)).toEqual(["housekeeper"]);
    expect(can({ permissions: permissionsFor("viewer") }, "canWrite")).toBe(false);
    expect(can(null, "canWrite")).toBe(false);
  });

  it("keeps a property limit only for roles that use one", () => {
    expect(normalizePropertyLimit("housekeeper", ["a", "a", "b"])).toEqual(["a", "b"]);
    expect(normalizePropertyLimit("housekeeper", [])).toBeNull();
    expect(normalizePropertyLimit("housekeeper", null)).toBeNull();
    expect(normalizePropertyLimit("admin", ["a"])).toBeNull();
    expect(normalizePropertyLimit("owner", ["a"])).toBeNull();
    expect(normalizePropertyLimit("stock_manager", ["a"])).toBeNull();
    expect(normalizePropertyLimit("member", ["a"])).toEqual(["a"]);
  });
});

describe("stripMoney", () => {
  it("removes every money field at any depth without changing the original", () => {
    const original = {
      name: "Pods",
      purchasePrice: "12.00",
      skus: [{ id: "s", unitRate: "1.2", stockOnHand: [{ qty: 3, lastPurchasePrice: "9" }] }],
      nested: { billBackAmount: "5", keep: 1, markupPercentage: 10 },
      when: new Date("2026-01-01T00:00:00Z"),
    };
    const out = stripMoney(original);
    expect(out).toEqual({
      name: "Pods",
      skus: [{ id: "s", stockOnHand: [{ qty: 3 }] }],
      nested: { keep: 1 },
      when: original.when,
    });
    expect(original.purchasePrice).toBe("12.00");
  });

  it("passes plain values through", () => {
    expect(stripMoney(null)).toBeNull();
    expect(stripMoney("x")).toBe("x");
    expect(stripMoney([1, 2])).toEqual([1, 2]);
  });

  it("covers the money fields the API returns", () => {
    for (const key of ["purchasePrice", "unitRate", "lastPurchasePrice", "lastUnitRate", "unitPrice", "billBackAmount", "markupPercentage"]) {
      expect(MONEY_KEYS.has(key), key).toBe(true);
    }
  });
});
