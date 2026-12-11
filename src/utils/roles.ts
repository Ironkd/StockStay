/**
 * Team roles as the app words them. What each role can actually do is decided on the server
 * (server/roles.js) and arrives on the signed-in user as `permissions`; this file only holds the
 * names and one-line descriptions shown when choosing a role.
 */

export type TeamRole = "owner" | "admin" | "property_manager" | "stock_manager" | "housekeeper" | "viewer";

export type AssignableRole = Exclude<TeamRole, "owner">;

export type UserPermissions = {
  canWrite: boolean;
  canSeeMoney: boolean;
  canManageProperties: boolean;
  canManageStock: boolean;
  canManageMembers: boolean;
  usesPropertyLimit: boolean;
};

export type RoleOption = {
  value: AssignableRole;
  label: string;
  description: string;
  /** Whether this role can be limited to some properties. */
  usesPropertyLimit: boolean;
};

/** In the order they're offered. */
export const ROLE_OPTIONS: RoleOption[] = [
  {
    value: "admin",
    label: "Admin",
    description: "Everything day to day, including inviting people. Not the plan or invoice branding.",
    usesPropertyLimit: false,
  },
  {
    value: "property_manager",
    label: "Property Manager",
    description: "Properties, clients, invoicing and sending stock. Can’t invite people or change settings.",
    usesPropertyLimit: true,
  },
  {
    value: "stock_manager",
    label: "Stock Manager",
    description: "Receiving stock, items, locations and the shopping list. No clients or billing.",
    usesPropertyLimit: false,
  },
  {
    value: "housekeeper",
    label: "Housekeeper",
    description: "Sends stock to properties and checks stock levels. Doesn’t see prices or billing.",
    usesPropertyLimit: true,
  },
  {
    value: "viewer",
    label: "View only",
    description: "Can look at everything except Settings, but can’t change anything.",
    usesPropertyLimit: true,
  },
];

export function isAssignableRole(value: string | null | undefined): value is AssignableRole {
  return ROLE_OPTIONS.some((option) => option.value === value);
}

/** Plain name for a stored role. Older data may still say "member". */
export function roleLabel(role: string | null | undefined): string {
  if (role === "owner") return "Owner";
  if (role === "member") return "Property Manager";
  return ROLE_OPTIONS.find((option) => option.value === role)?.label ?? "No access";
}

export function roleDescription(role: string | null | undefined): string {
  if (role === "owner") return "Everything, including the plan, billing and invoice branding.";
  return ROLE_OPTIONS.find((option) => option.value === (role === "member" ? "property_manager" : role))?.description ?? "";
}

export function roleUsesPropertyLimit(role: string | null | undefined): boolean {
  const key = role === "member" ? "property_manager" : role;
  return ROLE_OPTIONS.find((option) => option.value === key)?.usesPropertyLimit ?? false;
}
