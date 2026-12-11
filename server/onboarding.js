/**
 * Onboarding: the short "Getting started" list and who gets the first-property wizard.
 *
 * Steps tick themselves from real data (counts for the whole team), so nobody has to say they
 * did something. Each step is only offered to a role that can actually do it (see roles.js), so
 * a Housekeeper is never asked to add a property.
 */

import { prisma } from "./db.js";
import { can, normalizeRole } from "./roles.js";

/** The checklist, in the order a new account naturally does things. */
export const ONBOARDING_STEPS = [
  {
    id: "property",
    label: "Add your first property",
    hint: "The place you keep supplies stocked for.",
    to: "/properties",
    countKey: "properties",
    appliesTo: (user) => can(user, "canManageProperties"),
  },
  {
    id: "items",
    label: "Add the items you stock",
    hint: "Pick supplies like toilet paper and soap.",
    to: "/stock",
    countKey: "items",
    appliesTo: (user) => can(user, "canManageStock"),
  },
  {
    id: "receive",
    label: "Receive stock you've bought",
    hint: "Record what you bought so Stock Stay knows what's in stock.",
    to: "/stock?receive=1",
    countKey: "received",
    appliesTo: (user) => can(user, "canManageStock"),
  },
  {
    id: "client",
    label: "Add a client to bill",
    hint: "Who pays for the supplies you send to a property?",
    to: "/clients",
    countKey: "clients",
    appliesTo: (user) => can(user, "canWrite") && Boolean(user?.allowedPages?.includes("clients")),
  },
  {
    id: "send",
    label: "Send stock to a property",
    hint: "Open a property and choose Send stock.",
    to: "/properties",
    countKey: "sent",
    appliesTo: (user) => can(user, "canWrite") && Boolean(user?.allowedPages?.includes("inventory")),
  },
];

/** Real counts for a team. One cheap query each. */
export async function countTeamProgress(teamId) {
  const [properties, items, received, clients, sent] = await Promise.all([
    prisma.property.count({ where: { teamId, archivedAt: null } }),
    prisma.supplyItem.count({ where: { teamId, archivedAt: null } }),
    prisma.stockTransaction.count({ where: { teamId, transactionType: "receipt" } }),
    prisma.client.count({ where: { teamId } }),
    prisma.replenishment.count({ where: { teamId, direction: "replenish" } }),
  ]);
  return { properties, items, received, clients, sent };
}

/**
 * Who sees the first-property wizard: only the person who created the account (owner), who can
 * set up properties and stock, while the team has no property yet and they haven't finished or
 * skipped it. Anyone invited holds another role, so they never see it.
 */
export function shouldShowWizard(user, membership, counts) {
  if (normalizeRole(user?.teamRole) !== "owner") return false;
  if (!can(user, "canManageProperties") || !can(user, "canManageStock")) return false;
  if (membership?.setupWizardDoneAt) return false;
  return counts.properties === 0;
}

/**
 * @param {object} user enriched user (teamRole, permissions, allowedPages)
 * @param {{ onboardingDismissedAt?: Date|null, setupWizardDoneAt?: Date|null }|null} membership
 * @param {{ properties: number, items: number, received: number, clients: number, sent: number }} counts
 */
export function buildOnboarding(user, membership, counts) {
  const steps = ONBOARDING_STEPS.filter((s) => s.appliesTo(user)).map((s) => ({
    id: s.id,
    label: s.label,
    hint: s.hint,
    to: s.to,
    done: counts[s.countKey] > 0,
  }));
  return {
    steps,
    doneCount: steps.filter((s) => s.done).length,
    allDone: steps.length > 0 && steps.every((s) => s.done),
    dismissed: Boolean(membership?.onboardingDismissedAt),
    showWizard: shouldShowWizard(user, membership, counts),
  };
}
