import {
  propertyOps,
  organizationOps,
  teamOps,
  clientOps,
  stockLocationOps,
  ensureDefaultStockLocation,
} from "../db.js";
import {
  assertPropertyAccess,
  filterByPropertyAccess,
} from "../middleware/propertyScope.js";
import {
  canCreateProperty,
  canCreateResource,
  getPlanLimits,
  isTrialExpired,
  toPlanLimitResponse,
} from "../trialManager.js";
import { propertySupplyItemOps, LedgerValidationError } from "../stockLedger.js";
import { can } from "../roles.js";
import {
  createPropertiesBatch,
  PropertyBulkValidationError,
  PropertyBulkLimitError,
  PropertyBulkRequestError,
} from "../propertyBulk.js";
import { mapStockDomainError } from "../middleware/catalogueAuth.js";

/**
 * @param {import("express").Express} app
 * @param {object} deps
 */
export function registerPropertyRoutes(app, deps) {
  const {
    authenticateToken,
    loadCurrentUser,
    userHasPageAccess,
    requireInventoryRead,
    requireInventoryWrite,
    requirePropertyManage,
  } = deps;


function isUniqueConstraintError(error) {
  return error?.code === "P2002";
}

// ==================== PROPERTY ROUTES ====================

// Get current team's properties
app.get("/api/properties", authenticateToken, async (req, res) => {
  try {
    const currentUser = await loadCurrentUser(req);
    if (!currentUser || !currentUser.teamId) {
      return res.status(400).json({ message: "Your account isn't part of a team yet." });
    }
    if (!userHasPageAccess(currentUser, "inventory")) {
      return res.status(403).json({ message: "You don't have access to Stock." });
    }

    const properties = await propertyOps.findAllByTeam(currentUser.teamId);
    res.json(filterByPropertyAccess(currentUser, properties));
  } catch (error) {
    console.error("Error fetching properties:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

// Create a new property for the current team,
// enforcing plan-based maxProperties limits.
app.post("/api/properties", authenticateToken, async (req, res) => {
  try {
    const currentUser = await loadCurrentUser(req);

    if (!currentUser || !currentUser.teamId) {
      return res.status(400).json({ message: "Your account isn't part of a team yet." });
    }

    if (!userHasPageAccess(currentUser, "inventory")) {
      return res.status(403).json({ message: "You don't have access to Stock." });
    }

    // Owners, admins and property managers manage properties (see roles.js)
    if (!can(currentUser, "canManageProperties")) {
      return res
        .status(403)
        .json({ message: "Your role can't create properties. Ask an owner, admin or property manager." });
    }

    const team = await teamOps.findById(currentUser.teamId);
    if (!team) {
      return res.status(404).json({ message: "We couldn't find your account." });
    }

    let organization = await organizationOps.findById(team.organizationId);
    if (!organization) {
      return res.status(404).json({ message: "We couldn't find your account." });
    }

    // Check if trial has expired and downgrade if needed
    if (organization.isOnTrial && isTrialExpired(organization)) {
      const freeLimits = getPlanLimits("free");
      await organizationOps.update(organization.id, {
        plan: "free",
        isOnTrial: false,
        trialEndsAt: null,
        trialPlan: null,
        maxProperties: freeLimits.maxProperties ?? 1,
      });
      organization = await organizationOps.findById(organization.id);
      console.log(`[TRIAL] Auto-downgraded organization ${organization.id} from expired trial`);
    }

    // Use trial manager to check property limits (org plan, team property count)
    const currentCount = await propertyOps.countByTeam(team.id);
    const propertyCheck = canCreateProperty(organization, currentCount);

    if (!propertyCheck.canCreate) {
      return res.status(403).json(
        toPlanLimitResponse(
          propertyCheck,
          propertyCheck.plan === "free"
            ? "You've reached your plan's limit for properties. Upgrade to add more."
            : undefined
        )
      );
    }

    const { name, location, clientId, markupPercentage, stockLocationIds } = req.body;
    if (!name || typeof name !== "string") {
      return res.status(400).json({ message: "Property name is required." });
    }

    if (clientId) {
      const client = await clientOps.findById(clientId);
      if (!client || client.teamId !== currentUser.teamId) {
        return res.status(400).json({ message: "We couldn't find that client." });
      }
    }

    const property = await propertyOps.createForTeam(currentUser.teamId, {
      name,
      location,
      clientId: clientId || null,
      markupPercentage:
        markupPercentage === undefined || markupPercentage === "" || markupPercentage === null
          ? null
          : markupPercentage,
    });

    // Link to stock locations (default: ensure Central supply exists and link it)
    let locationIds = Array.isArray(stockLocationIds)
      ? stockLocationIds.filter((id) => typeof id === "string" && id)
      : [];
    if (locationIds.length === 0) {
      const defaultLoc = await ensureDefaultStockLocation(currentUser.teamId);
      if (defaultLoc?.id) locationIds = [defaultLoc.id];
    }
    for (const locId of locationIds) {
      const loc = await stockLocationOps.findById(locId);
      if (!loc || loc.teamId !== currentUser.teamId || loc.archivedAt) {
        continue;
      }
      try {
        await stockLocationOps.linkProperty(locId, property.id);
      } catch (linkErr) {
        // Ignore unique conflicts (already linked)
        if (!isUniqueConstraintError(linkErr)) {
          console.warn("Failed to link property to stock location:", linkErr);
        }
      }
    }

    res.status(201).json(property);
  } catch (error) {
    console.error("Error creating property:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.put("/api/properties/:id", authenticateToken, async (req, res) => {
  try {
    const currentUser = await loadCurrentUser(req);
    if (!currentUser?.teamId) {
      return res.status(400).json({ message: "Your account isn't part of a team yet." });
    }
    if (!userHasPageAccess(currentUser, "inventory")) {
      return res.status(403).json({ message: "You don't have access to Stock." });
    }
    if (!can(currentUser, "canManageProperties")) {
      return res.status(403).json({ message: "Your role can't update properties. Ask an owner, admin or property manager." });
    }
    const teamProperties = await propertyOps.findAllByTeam(currentUser.teamId);
    const property = teamProperties.find((w) => w.id === req.params.id);
    if (!property) {
      return res.status(404).json({ message: "We couldn't find that property." });
    }
    if (!assertPropertyAccess(res, currentUser, property.id)) return;
    if (property.archivedAt) {
      return res.status(409).json({ message: "Archived properties can't be edited.", code: "PROPERTY_ARCHIVED" });
    }
    const { name, location, clientId, markupPercentage } = req.body;
    if (clientId) {
      const client = await clientOps.findById(clientId);
      if (!client || client.teamId !== currentUser.teamId) {
        return res.status(400).json({ message: "We couldn't find that client." });
      }
    }
    const updated = await propertyOps.update(req.params.id, {
      name: typeof name === "string" ? name : property.name,
      location: typeof location === "string" ? location : property.location ?? "",
      ...(clientId !== undefined ? { clientId: clientId || null } : {}),
      ...(markupPercentage !== undefined
        ? {
            markupPercentage:
              markupPercentage === "" || markupPercentage === null ? null : markupPercentage,
          }
        : {}),
    });
    res.json(updated);
  } catch (error) {
    console.error("Error updating property:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.post("/api/properties/:id/archive", authenticateToken, async (req, res) => {
  try {
    const currentUser = await loadCurrentUser(req);
    if (!currentUser?.teamId) {
      return res.status(400).json({ message: "Your account isn't part of a team yet." });
    }
    if (!userHasPageAccess(currentUser, "inventory")) {
      return res.status(403).json({ message: "You don't have access to Stock." });
    }
    if (!can(currentUser, "canManageProperties")) {
      return res.status(403).json({ message: "Your role can't archive properties. Ask an owner, admin or property manager." });
    }
    const teamProperties = await propertyOps.findAllByTeam(currentUser.teamId);
    const property = teamProperties.find((row) => row.id === req.params.id);
    if (!property) {
      return res.status(404).json({ message: "We couldn't find that property." });
    }
    if (!assertPropertyAccess(res, currentUser, property.id)) return;
    const archived = property.archivedAt
      ? property
      : await propertyOps.setArchived(property.id, true);
    res.json(archived);
  } catch (error) {
    console.error("Error archiving property:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.post("/api/properties/:id/restore", authenticateToken, async (req, res) => {
  try {
    const currentUser = await loadCurrentUser(req);
    if (!currentUser?.teamId) {
      return res.status(400).json({ message: "Your account isn't part of a team yet." });
    }
    if (!userHasPageAccess(currentUser, "inventory")) {
      return res.status(403).json({ message: "You don't have access to Stock." });
    }
    if (!can(currentUser, "canManageProperties")) {
      return res.status(403).json({ message: "Your role can't restore properties. Ask an owner, admin or property manager." });
    }
    const teamProperties = await propertyOps.findAllByTeam(currentUser.teamId);
    const property = teamProperties.find((row) => row.id === req.params.id);
    if (!property) {
      return res.status(404).json({ message: "We couldn't find that property." });
    }
    if (!assertPropertyAccess(res, currentUser, property.id)) return;
    const restored = property.archivedAt
      ? await propertyOps.setArchived(property.id, false)
      : property;
    res.json(restored);
  } catch (error) {
    console.error("Error restoring property:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.delete("/api/properties/:id", authenticateToken, async (req, res) => {
  try {
    const currentUser = await loadCurrentUser(req);
    if (!currentUser?.teamId) {
      return res.status(400).json({ message: "Your account isn't part of a team yet." });
    }
    if (!userHasPageAccess(currentUser, "inventory")) {
      return res.status(403).json({ message: "You don't have access to Stock." });
    }
    if (!can(currentUser, "canManageProperties")) {
      return res.status(403).json({ message: "Your role can't delete properties. Ask an owner, admin or property manager." });
    }
    const teamProperties = await propertyOps.findAllByTeam(currentUser.teamId);
    const property = teamProperties.find((w) => w.id === req.params.id);
    if (!property) {
      return res.status(404).json({ message: "We couldn't find that property." });
    }
    if (!assertPropertyAccess(res, currentUser, property.id)) return;
    if (property.archivedAt) {
      return res.status(409).json({ message: "Archived properties can't be changed.", code: "PROPERTY_ARCHIVED" });
    }
    try {
      await propertyOps.delete(req.params.id);
    } catch (err) {
      if (err?.code === "HAS_HISTORY") {
        return res.status(409).json({ message: err.message, code: "HAS_HISTORY" });
      }
      throw err;
    }
    res.json({ message: "Property deleted successfully" });
  } catch (error) {
    console.error("Error deleting property:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

// Create several properties at once (all-or-nothing), enforcing the plan limit for the whole batch.
app.post("/api/properties/bulk", authenticateToken, async (req, res) => {
  try {
    const currentUser = await loadCurrentUser(req);
    if (!currentUser || !currentUser.teamId) {
      return res.status(400).json({ message: "Your account isn't part of a team yet." });
    }
    if (!userHasPageAccess(currentUser, "inventory")) {
      return res.status(403).json({ message: "You don't have access to Stock." });
    }
    if (!can(currentUser, "canManageProperties")) {
      return res.status(403).json({ message: "Your role can't create properties. Ask an owner, admin or property manager." });
    }
    const team = await teamOps.findById(currentUser.teamId);
    if (!team) return res.status(404).json({ message: "We couldn't find your account." });
    let organization = await organizationOps.findById(team.organizationId);
    if (!organization) return res.status(404).json({ message: "We couldn't find your account." });
    if (organization.isOnTrial && isTrialExpired(organization)) {
      const freeLimits = getPlanLimits("free");
      await organizationOps.update(organization.id, {
        plan: "free",
        isOnTrial: false,
        trialEndsAt: null,
        trialPlan: null,
        maxProperties: freeLimits.maxProperties ?? 1,
      });
      organization = await organizationOps.findById(organization.id);
    }

    const { created, linkedLocationIds } = await createPropertiesBatch({
      teamId: currentUser.teamId,
      rows: req.body?.properties,
      stockLocationIds: req.body?.stockLocationIds,
      checkLimit: async (newCount) => {
        const count = await propertyOps.countByTeam(team.id);
        // N more fit iff count + N - 1 is allowed (see canCreateResource).
        const check = canCreateResource(organization, "properties", count + newCount - 1);
        return {
          ...check,
          used: count,
          allowed: check.allowed,
          remaining: check.max == null ? undefined : Math.max(0, check.max - count),
        };
      },
    });
    res.status(201).json({ created, createdCount: created.length, linkedLocationIds });
  } catch (error) {
    if (error instanceof PropertyBulkValidationError) {
      return res.status(400).json({ message: error.message, code: error.code, rows: error.rows });
    }
    if (error instanceof PropertyBulkRequestError) {
      return res.status(400).json({ message: error.message, code: error.code });
    }
    if (error instanceof PropertyBulkLimitError) {
      const { check, remaining } = error;
      const room =
        remaining === 0
          ? `Your plan allows ${check.max} ${check.max === 1 ? "property" : "properties"} and you have ${check.used}. Upgrade your plan to add more.`
          : `Your plan has room for ${remaining} more ${remaining === 1 ? "property" : "properties"}, but you tried to add more. Remove some rows or upgrade your plan.`;
      return res.status(403).json({ ...toPlanLimitResponse(check, room), remaining });
    }
    console.error("Error bulk creating properties:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

// ==================== PROPERTY SUPPLY ITEM ROUTES ====================
// Standing list of supply items a property is stocked with, each with an optional
// par quantity, plus the net quantity allocated since the last invoice.

app.get(
  "/api/properties/:id/supply-items",
  authenticateToken,
  requireInventoryRead,
  async (req, res) => {
    try {
      if (!assertPropertyAccess(res, req.currentUser, req.params.id)) return;
      const rows = await propertySupplyItemOps.listByProperty(req.currentUser.teamId, req.params.id);
      if (!rows) {
        return res.status(404).json({ message: "We couldn't find that property." });
      }
      res.json(rows);
    } catch (error) {
      console.error("Error listing property supply items:", error);
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  }
);

app.post(
  "/api/properties/:id/supply-items/bulk",
  authenticateToken,
  requirePropertyManage,
  async (req, res) => {
    try {
      if (!assertPropertyAccess(res, req.currentUser, req.params.id)) return;
      const result = await propertySupplyItemOps.upsertMany(
        req.currentUser.teamId,
        req.params.id,
        req.body?.items
      );
      res.status(201).json(result);
    } catch (error) {
      if (error instanceof LedgerValidationError) {
        return res.status(400).json({
          message: error.message,
          code: error.details?.rows ? "BULK_INVALID" : error.code,
          rows: error.details?.rows,
        });
      }
      console.error("Error bulk updating property supply items:", error);
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  }
);

app.put(
  "/api/properties/:id/supply-items/:supplyItemId",
  authenticateToken,
  requirePropertyManage,
  async (req, res) => {
    try {
      if (!assertPropertyAccess(res, req.currentUser, req.params.id)) return;
      const row = await propertySupplyItemOps.upsert(
        req.currentUser.teamId,
        req.params.id,
        req.params.supplyItemId,
        { parQuantity: req.body?.parQuantity }
      );
      res.json(row);
    } catch (error) {
      if (error instanceof LedgerValidationError) {
        return res.status(400).json({ message: error.message, code: error.code });
      }
      if (mapStockDomainError(res, error)) return;
      console.error("Error updating property supply item:", error);
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  }
);

app.delete(
  "/api/properties/:id/supply-items/:supplyItemId",
  authenticateToken,
  requirePropertyManage,
  async (req, res) => {
    try {
      if (!assertPropertyAccess(res, req.currentUser, req.params.id)) return;
      const removed = await propertySupplyItemOps.remove(
        req.currentUser.teamId,
        req.params.id,
        req.params.supplyItemId
      );
      if (!removed) {
        return res.status(404).json({ message: "We couldn't find that item for this property." });
      }
      res.json({ message: "Item removed from this property." });
    } catch (error) {
      if (error instanceof LedgerValidationError) {
        return res.status(400).json({ message: error.message, code: error.code });
      }
      console.error("Error removing property supply item:", error);
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  }
);
}
