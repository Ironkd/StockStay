/**
 * Preset team roles: the single place that says what each role can do.
 *
 * A person has one role per team (UserMembership.teamRole). Everything else (which pages they
 * see, whether they can change things, whether they see prices) follows from the role, so there
 * is nothing to tick per person. The only per-person setting left is an optional limit to some
 * properties (allowedPropertyIds), for roles that use it.
 *
 * The stored value for "View only" stays "viewer" (it already is in the database).
 */

export const ALL_PAGES = ["home", "inventory", "shopping-list", "clients", "invoices", "reports", "settings"];

export const ROLES = {
  owner: {
    label: "Owner",
    description: "Everything, including the plan, billing and invoice branding.",
    pages: ALL_PAGES,
    canWrite: true,
    canSeeMoney: true,
    canManageProperties: true,
    canManageStock: true,
    canManageMembers: true,
    usesPropertyLimit: false,
  },
  admin: {
    label: "Admin",
    description: "Everything day to day, including inviting people. Not the plan or invoice branding.",
    pages: ALL_PAGES,
    canWrite: true,
    canSeeMoney: true,
    canManageProperties: true,
    canManageStock: true,
    canManageMembers: true,
    usesPropertyLimit: false,
  },
  property_manager: {
    label: "Property Manager",
    description: "Properties, clients, invoicing and sending stock. Can't invite people or change settings.",
    pages: ["home", "inventory", "shopping-list", "clients", "invoices", "reports"],
    canWrite: true,
    canSeeMoney: true,
    canManageProperties: true,
    canManageStock: true,
    canManageMembers: false,
    usesPropertyLimit: true,
  },
  stock_manager: {
    label: "Stock Manager",
    description: "Receiving stock, items, locations and the shopping list. No clients or billing.",
    pages: ["home", "inventory", "shopping-list", "reports"],
    canWrite: true,
    canSeeMoney: true,
    canManageProperties: false,
    canManageStock: true,
    canManageMembers: false,
    usesPropertyLimit: false,
  },
  housekeeper: {
    label: "Housekeeper",
    description: "Sends stock to properties and checks stock levels. Doesn't see prices or billing.",
    pages: ["home", "inventory"],
    canWrite: true,
    canSeeMoney: false,
    canManageProperties: false,
    canManageStock: false,
    canManageMembers: false,
    usesPropertyLimit: true,
  },
  viewer: {
    label: "View only",
    description: "Can look at everything except Settings, but can't change anything.",
    pages: ["home", "inventory", "shopping-list", "clients", "invoices", "reports"],
    canWrite: false,
    canSeeMoney: true,
    canManageProperties: false,
    canManageStock: false,
    canManageMembers: false,
    usesPropertyLimit: true,
  },
};

/** Roles that can be given to someone else (the owner role is never assigned). */
export const ASSIGNABLE_ROLES = ["admin", "property_manager", "stock_manager", "housekeeper", "viewer"];

/** Every value a team role can hold, including owner. */
export const VALID_TEAM_ROLES = new Set(Object.keys(ROLES));

export const ASSIGNABLE_ROLE_LABELS = ASSIGNABLE_ROLES.map((key) => ROLES[key].label).join(", ");

/**
 * Older data used "member" for anyone who wasn't the owner or a viewer. Treat that as Property
 * Manager (the migration converts stored rows; this covers anything created in between).
 * Unknown or missing roles get no access at all rather than a guess.
 */
export function normalizeRole(role) {
  if (role === "member") return "property_manager";
  if (typeof role === "string" && ROLES[role]) return role;
  return null;
}

export function roleDefinition(role) {
  const key = normalizeRole(role);
  return key ? ROLES[key] : null;
}

export function effectivePages(role) {
  return roleDefinition(role)?.pages ?? [];
}

/**
 * What a signed-in person is allowed to do, in the shape the app reads.
 * @param {string|null|undefined} role
 */
export function permissionsFor(role) {
  const def = roleDefinition(role);
  return {
    canWrite: Boolean(def?.canWrite),
    canSeeMoney: Boolean(def?.canSeeMoney),
    canManageProperties: Boolean(def?.canManageProperties),
    canManageStock: Boolean(def?.canManageStock),
    canManageMembers: Boolean(def?.canManageMembers),
    usesPropertyLimit: Boolean(def?.usesPropertyLimit),
  };
}

/**
 * @param {{ permissions?: object }|null|undefined} user enriched user from getMembershipContext
 * @param {"canWrite"|"canSeeMoney"|"canManageProperties"|"canManageStock"|"canManageMembers"} capability
 */
export function can(user, capability) {
  return Boolean(user?.permissions?.[capability]);
}

/**
 * Whether a role may keep a per-person property limit. Roles that always see every property
 * never keep one (so changing someone from Housekeeper to Admin can't leave a hidden limit).
 */
export function normalizePropertyLimit(role, ids) {
  if (!roleDefinition(role)?.usesPropertyLimit) return null;
  if (!Array.isArray(ids)) return null;
  const clean = [...new Set(ids.filter((id) => typeof id === "string" && id))];
  return clean.length > 0 ? clean : null;
}

/**
 * Money fields that roles without `canSeeMoney` never receive. Add a field here when a new
 * price, cost or charge is added to an API response.
 */
export const MONEY_KEYS = new Set([
  "purchasePrice",
  "unitRate",
  "lastPurchasePrice",
  "lastUnitRate",
  "unitPrice",
  "billBackAmount",
  "markupPercentage",
  "defaultMarkupPercentage",
  "totalCost",
  "estimatedCharge",
]);
