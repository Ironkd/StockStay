import { useAuth } from "../contexts/useAuth";
import type { UserPermissions } from "../utils/roles";

/**
 * What the signed-in person can do, from the server's answer for their role (see server/roles.js).
 * The server enforces all of this; the app uses it to hide what someone can't use. While it isn't
 * known yet nothing is hidden, so a page never flashes empty.
 */
export function usePermissions(): UserPermissions & { canSeeBilling: boolean } {
  const { user } = useAuth();
  const p = user?.permissions;
  return {
    canWrite: p?.canWrite ?? user?.teamRole !== "viewer",
    canSeeMoney: p?.canSeeMoney ?? true,
    canManageProperties: p?.canManageProperties ?? user?.teamRole === "owner",
    canManageStock: p?.canManageStock ?? true,
    canManageMembers: p?.canManageMembers ?? user?.teamRole === "owner",
    usesPropertyLimit: p?.usesPropertyLimit ?? false,
    /** Can open the Billing page (so charges waiting to be invoiced are worth showing). */
    canSeeBilling: (p?.canSeeMoney ?? true) && (user?.allowedPages ? user.allowedPages.includes("invoices") : true),
  };
}
