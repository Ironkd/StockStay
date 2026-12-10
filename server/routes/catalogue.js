import {
  unitOfMeasureOps,
  stockLocationOps,
  supplyItemOps,
  skuOps,
  propertyOps,
  ensureDefaultStockLocation,
} from "../db.js";
import {
  receiveStock,
  adjustStockOnHand,
  locationSupplyThresholdOps,
  stockTransactionOps,
} from "../stockLedger.js";
import { computeUnitRate } from "../decimalUtil.js";
import { autoSkuName, normalizeBrand, sameIdentity, uniqueSkuName } from "../skuNaming.js";
import { prisma } from "../db.js";
import {
  receiveStockBatch,
  IntakeValidationError,
  IntakePlanLimitError,
} from "../stockIntake.js";
import { mapStockDomainError } from "../middleware/catalogueAuth.js";
import {
  canCreateResource,
  toPlanLimitResponse,
} from "../trialManager.js";

/**
 * @param {import("express").Express} app
 * @param {object} deps
 */
export function registerCatalogueRoutes(app, deps) {
  const {
    authenticateToken,
    requireCatalogueRead,
    requireCatalogueWrite,
    requireInventoryWrite,
    ensureMembershipContext,
  } = deps;

// ==================== CATALOGUE / STOCK LOCATION ROUTES ====================

function isUniqueConstraintError(error) {
  return error?.code === "P2002";
}

function isBlank(value) {
  return value === null || value === undefined || value === "";
}

// Plain-language names for the numeric fields (shown to users in error messages).
const FIELD_LABELS = {
  defaultReorderPoint: "The low-stock alert",
  defaultReorderQuantity: "The usual order amount",
  packSize: "Pack size",
  purchasePrice: "Price",
  quantity: "Quantity",
  quantityDelta: "Quantity",
};

function parseDecimalInput(value, fieldName) {
  if (value === null || value === undefined || value === "") {
    return { error: `${FIELD_LABELS[fieldName] || "That value"} is required.` };
  }
  const n = Number(value);
  if (!Number.isFinite(n)) {
    return { error: `${FIELD_LABELS[fieldName] || "That value"} must be a number.` };
  }
  return { value: n };
}

/**
 * Categories are free text, so "cleaning" and "Cleaning" would otherwise become
 * two categories. Reuse the spelling already in use for a case-insensitive match.
 */
async function canonicalCategory(teamId, raw) {
  const category = typeof raw === "string" ? raw.trim().replace(/\s+/g, " ") : "";
  if (!category) return "";
  const items = await supplyItemOps.findAllByTeam(teamId, { includeArchived: true });
  const match = items.find(
    (i) => i.category && i.category.toLowerCase() === category.toLowerCase()
  );
  return match ? match.category : category;
}

app.get("/api/units-of-measure", authenticateToken, requireCatalogueRead, async (req, res) => {
  try {
    const units = await unitOfMeasureOps.findAll();
    res.json(units);
  } catch (error) {
    console.error("Error fetching units of measure:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.get("/api/stock-locations", authenticateToken, requireCatalogueRead, async (req, res) => {
  try {
    const includeArchived = req.query.includeArchived === "true";
    if (!includeArchived) {
      await ensureDefaultStockLocation(req.currentUser.teamId);
    }
    const locations = await stockLocationOps.findAllByTeam(req.currentUser.teamId, { includeArchived });
    res.json(locations);
  } catch (error) {
    console.error("Error fetching stock locations:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.post("/api/stock-locations", authenticateToken, requireCatalogueWrite, async (req, res) => {
  try {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name) {
      return res.status(400).json({ message: "Give this location a name." });
    }
    const ctx = await ensureMembershipContext(req.user.id);
    if (!ctx?.organization) {
      return res.status(404).json({ message: "We couldn't find your account." });
    }
    const currentCount = await stockLocationOps.countActiveByTeam(req.currentUser.teamId);
    const check = canCreateResource(ctx.organization, "stockLocations", currentCount);
    if (!check.allowed) {
      return res.status(403).json(toPlanLimitResponse(check));
    }
    const address =
      typeof req.body?.address === "string" ? req.body.address.trim() || null : null;
    const tags = Array.isArray(req.body?.tags) ? req.body.tags : [];
    const location = await stockLocationOps.create({
      teamId: req.currentUser.teamId,
      name,
      address,
      tags,
    });
    res.status(201).json(location);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return res.status(409).json({ message: "You already have a location with this name." });
    }
    console.error("Error creating stock location:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.get("/api/stock-locations/:id", authenticateToken, requireCatalogueRead, async (req, res) => {
  try {
    const location = await stockLocationOps.findById(req.params.id);
    if (!location || location.teamId !== req.currentUser.teamId) {
      return res.status(404).json({ message: "We couldn't find that location." });
    }
    res.json(location);
  } catch (error) {
    console.error("Error fetching stock location:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.patch("/api/stock-locations/:id", authenticateToken, requireCatalogueWrite, async (req, res) => {
  try {
    const existing = await stockLocationOps.findById(req.params.id);
    if (!existing || existing.teamId !== req.currentUser.teamId) {
      return res.status(404).json({ message: "We couldn't find that location." });
    }
    const updates = {};
    if (typeof req.body?.name === "string" && req.body.name.trim()) {
      updates.name = req.body.name.trim();
    }
    if (req.body?.address !== undefined) {
      updates.address =
        req.body.address == null || req.body.address === ""
          ? null
          : String(req.body.address).trim();
    }
    if (req.body?.tags !== undefined) {
      updates.tags = Array.isArray(req.body.tags) ? req.body.tags : [];
    }
    if (req.body?.visibleCategories !== undefined) {
      if (req.body.visibleCategories === null) {
        updates.visibleCategories = null;
      } else if (Array.isArray(req.body.visibleCategories)) {
        updates.visibleCategories = req.body.visibleCategories;
      } else {
        return res.status(400).json({ message: "Choose which categories to show, or show them all." });
      }
    }
    if (req.body?.showUncategorized !== undefined) {
      updates.showUncategorized = Boolean(req.body.showUncategorized);
    }
    if (req.body?.archived === true) {
      updates.archivedAt = existing.archivedAt || new Date();
    } else if (req.body?.archived === false) {
      updates.archivedAt = null;
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: "There are no changes to save." });
    }
    const updated = await stockLocationOps.update(existing.id, updates);
    res.json(updated);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return res.status(409).json({ message: "You already have a location with this name." });
    }
    console.error("Error updating stock location:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.post("/api/stock-locations/:id/properties", authenticateToken, requireCatalogueWrite, async (req, res) => {
  try {
    const location = await stockLocationOps.findById(req.params.id);
    if (!location || location.teamId !== req.currentUser.teamId) {
      return res.status(404).json({ message: "We couldn't find that location." });
    }
    const propertyId = typeof req.body?.propertyId === "string" ? req.body.propertyId : "";
    if (!propertyId) {
      return res.status(400).json({ message: "Choose a property." });
    }
    const teamProperties = await propertyOps.findAllByTeam(req.currentUser.teamId);
    const property = teamProperties.find((p) => p.id === propertyId);
    if (!property) {
      return res.status(400).json({ message: "We couldn't find that property." });
    }
    if (property.archivedAt) {
      return res.status(409).json({ message: "Archived properties can't be changed.", code: "PROPERTY_ARCHIVED" });
    }
    const link = await stockLocationOps.linkProperty(location.id, propertyId);
    res.status(201).json(link);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return res.status(409).json({ message: "This property is already connected to that location." });
    }
    console.error("Error linking property to stock location:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.delete("/api/stock-locations/:id/properties/:propertyId", authenticateToken, requireCatalogueWrite, async (req, res) => {
  try {
    const location = await stockLocationOps.findById(req.params.id);
    if (!location || location.teamId !== req.currentUser.teamId) {
      return res.status(404).json({ message: "We couldn't find that location." });
    }
    const teamProperties = await propertyOps.findAllByTeam(req.currentUser.teamId);
    const property = teamProperties.find((p) => p.id === req.params.propertyId);
    if (!property) {
      return res.status(404).json({ message: "We couldn't find that property." });
    }
    if (property.archivedAt) {
      return res.status(409).json({ message: "Archived properties can't be changed.", code: "PROPERTY_ARCHIVED" });
    }
    await stockLocationOps.unlinkProperty(location.id, req.params.propertyId);
    res.json({ message: "Property disconnected." });
  } catch (error) {
    console.error("Error unlinking property from stock location:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.get("/api/supply-items", authenticateToken, requireCatalogueRead, async (req, res) => {
  try {
    const includeArchived = req.query.includeArchived === "true";
    const items = await supplyItemOps.findAllByTeam(req.currentUser.teamId, { includeArchived });
    res.json(items);
  } catch (error) {
    console.error("Error fetching supply items:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.post("/api/supply-items", authenticateToken, requireCatalogueWrite, async (req, res) => {
  try {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name) {
      return res.status(400).json({ message: "Give this item a name." });
    }
    const baseUnitId = typeof req.body?.baseUnitId === "string" ? req.body.baseUnitId : "";
    if (!baseUnitId) {
      return res.status(400).json({ message: "Choose how this item is counted." });
    }
    const unit = await unitOfMeasureOps.findById(baseUnitId);
    if (!unit) {
      return res.status(400).json({ message: "Choose how this item is counted." });
    }
    const ctx = await ensureMembershipContext(req.user.id);
    if (!ctx?.organization) {
      return res.status(404).json({ message: "We couldn't find your account." });
    }
    const currentCount = await supplyItemOps.countActiveByTeam(req.currentUser.teamId);
    const check = canCreateResource(ctx.organization, "supplyItems", currentCount);
    if (!check.allowed) {
      return res.status(403).json(toPlanLimitResponse(check));
    }
    const reorderPoint = parseDecimalInput(req.body?.defaultReorderPoint ?? 0, "defaultReorderPoint");
    if (reorderPoint.error) return res.status(400).json({ message: reorderPoint.error });
    const reorderQty = parseDecimalInput(
      req.body?.defaultReorderQuantity ?? 0,
      "defaultReorderQuantity"
    );
    if (reorderQty.error) return res.status(400).json({ message: reorderQty.error });
    if (reorderPoint.value < 0 || reorderQty.value < 0) {
      return res.status(400).json({ message: "The low-stock alert and usual order amount can't be negative." });
    }
    const item = await supplyItemOps.create({
      teamId: req.currentUser.teamId,
      name,
      category: await canonicalCategory(req.currentUser.teamId, req.body?.category),
      baseUnitId,
      defaultReorderPoint: reorderPoint.value,
      defaultReorderQuantity: reorderQty.value,
    });
    res.status(201).json(item);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return res.status(409).json({ message: "You already have an item with this name." });
    }
    console.error("Error creating supply item:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.post("/api/supply-items/bulk", authenticateToken, requireCatalogueWrite, async (req, res) => {
  try {
    const input = Array.isArray(req.body?.items) ? req.body.items : null;
    if (!input || input.length === 0) {
      return res.status(400).json({ message: "Choose at least one item to add." });
    }
    if (input.length > 200) {
      return res.status(400).json({ message: "You can add at most 200 items at once." });
    }
    const teamId = req.currentUser.teamId;
    const units = await unitOfMeasureOps.findAll();
    const unitIds = new Set(units.map((u) => u.id));
    const taken = new Set((await supplyItemOps.findNamesByTeam(teamId)).map((n) => n.toLowerCase()));
    const toCreate = [];
    const skipped = [];
    for (const raw of input) {
      const name = typeof raw?.name === "string" ? raw.name.trim().replace(/\s+/g, " ") : "";
      if (!name) {
        return res.status(400).json({ message: "Every item needs a name." });
      }
      if (typeof raw?.baseUnitId !== "string" || !unitIds.has(raw.baseUnitId)) {
        return res.status(400).json({ message: `Choose how ${name} is counted.` });
      }
      if (taken.has(name.toLowerCase())) {
        skipped.push({ name, reason: "exists" });
        continue;
      }
      taken.add(name.toLowerCase());
      toCreate.push({ name, category: raw.category, baseUnitId: raw.baseUnitId });
    }
    if (toCreate.length > 0) {
      const ctx = await ensureMembershipContext(req.user.id);
      if (!ctx?.organization) {
        return res.status(404).json({ message: "We couldn't find your account." });
      }
      const currentCount = await supplyItemOps.countActiveByTeam(teamId);
      // canCreateResource(count) allows one more; N more fit iff count + N - 1 is allowed.
      const check = canCreateResource(ctx.organization, "supplyItems", currentCount + toCreate.length - 1);
      if (!check.allowed) {
        const remaining = Math.max(0, check.max - currentCount);
        return res.status(403).json({
          ...toPlanLimitResponse(
            { ...check, used: currentCount },
            remaining === 0
              ? `You've reached your plan's limit of ${check.max} item types. Upgrade to add more.`
              : `Your plan has room for ${remaining} more item type${remaining === 1 ? "" : "s"}, but you selected ${toCreate.length}. Deselect some or upgrade your plan.`
          ),
          remaining,
        });
      }
      // Reuse existing category spellings (case-insensitive), including within this batch.
      const spelled = new Map();
      for (const item of await supplyItemOps.findAllByTeam(teamId, { includeArchived: true })) {
        if (item.category) spelled.set(item.category.toLowerCase(), item.category);
      }
      for (const item of toCreate) {
        const cat = typeof item.category === "string" ? item.category.trim().replace(/\s+/g, " ") : "";
        const key = cat.toLowerCase();
        if (cat && !spelled.has(key)) spelled.set(key, cat);
        item.category = cat ? spelled.get(key) : "";
      }
    }
    const created = toCreate.length > 0 ? await supplyItemOps.createMany(teamId, toCreate) : [];
    res.status(201).json({ created, skipped });
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return res.status(409).json({ message: "One of these items already exists." });
    }
    console.error("Error bulk creating supply items:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.get("/api/supply-items/:id", authenticateToken, requireCatalogueRead, async (req, res) => {
  try {
    const item = await supplyItemOps.findById(req.params.id);
    if (!item || item.teamId !== req.currentUser.teamId) {
      return res.status(404).json({ message: "We couldn't find that item." });
    }
    res.json(item);
  } catch (error) {
    console.error("Error fetching supply item:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.patch("/api/supply-items/:id", authenticateToken, requireCatalogueWrite, async (req, res) => {
  try {
    const existing = await supplyItemOps.findById(req.params.id);
    if (!existing || existing.teamId !== req.currentUser.teamId) {
      return res.status(404).json({ message: "We couldn't find that item." });
    }
    const updates = {};
    if (typeof req.body?.name === "string" && req.body.name.trim()) {
      updates.name = req.body.name.trim();
    }
    if (typeof req.body?.category === "string") {
      updates.category = await canonicalCategory(req.currentUser.teamId, req.body.category);
    }
    if (typeof req.body?.baseUnitId === "string" && req.body.baseUnitId) {
      const unit = await unitOfMeasureOps.findById(req.body.baseUnitId);
      if (!unit) {
        return res.status(400).json({ message: "Choose how this item is counted." });
      }
      updates.baseUnitId = req.body.baseUnitId;
    }
    if (req.body?.defaultReorderPoint !== undefined) {
      const parsed = parseDecimalInput(req.body.defaultReorderPoint, "defaultReorderPoint");
      if (parsed.error) return res.status(400).json({ message: parsed.error });
      if (parsed.value < 0) {
        return res.status(400).json({ message: "The low-stock alert can't be negative." });
      }
      updates.defaultReorderPoint = parsed.value;
    }
    if (req.body?.defaultReorderQuantity !== undefined) {
      const parsed = parseDecimalInput(req.body.defaultReorderQuantity, "defaultReorderQuantity");
      if (parsed.error) return res.status(400).json({ message: parsed.error });
      if (parsed.value < 0) {
        return res.status(400).json({ message: "The usual order amount can't be negative." });
      }
      updates.defaultReorderQuantity = parsed.value;
    }
    if (req.body?.archived === true) {
      updates.archivedAt = existing.archivedAt || new Date();
    } else if (req.body?.archived === false) {
      updates.archivedAt = null;
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: "There are no changes to save." });
    }
    const updated = await supplyItemOps.update(existing.id, updates);
    res.json(updated);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return res.status(409).json({ message: "You already have an item with this name." });
    }
    console.error("Error updating supply item:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.get("/api/skus", authenticateToken, requireCatalogueRead, async (req, res) => {
  try {
    const includeArchived = req.query.includeArchived === "true";
    const supplyItemId =
      typeof req.query.supplyItemId === "string" ? req.query.supplyItemId : undefined;
    const stockLocationId =
      typeof req.query.stockLocationId === "string" ? req.query.stockLocationId : undefined;
    const skus = await skuOps.findAllByTeam(req.currentUser.teamId, {
      includeArchived,
      supplyItemId,
      stockLocationId,
    });
    res.json(skus);
  } catch (error) {
    console.error("Error fetching SKUs:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.post("/api/skus", authenticateToken, requireCatalogueWrite, async (req, res) => {
  try {
    const explicitName = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    const brand = normalizeBrand(req.body?.brand);
    const supplyItemId = typeof req.body?.supplyItemId === "string" ? req.body.supplyItemId : "";
    if (!supplyItemId) {
      return res.status(400).json({ message: "Choose an item." });
    }
    const supplyItem = await supplyItemOps.findById(supplyItemId);
    if (!supplyItem || supplyItem.teamId !== req.currentUser.teamId || supplyItem.archivedAt) {
      return res.status(400).json({ message: "That item isn't available." });
    }
    const ctx = await ensureMembershipContext(req.user.id);
    if (!ctx?.organization) {
      return res.status(404).json({ message: "We couldn't find your account." });
    }
    const skuCount = await skuOps.countActiveByTeam(req.currentUser.teamId);
    const skuCheck = canCreateResource(ctx.organization, "skus", skuCount);
    if (!skuCheck.allowed) {
      return res.status(403).json(toPlanLimitResponse(skuCheck));
    }
    const inventoryCheck = canCreateResource(ctx.organization, "inventoryItems", skuCount);
    if (!inventoryCheck.allowed) {
      return res.status(403).json(toPlanLimitResponse(inventoryCheck));
    }
    const packSize = parseDecimalInput(req.body?.packSize, "packSize");
    if (packSize.error) return res.status(400).json({ message: packSize.error });
    if (!(packSize.value > 0)) {
      return res.status(400).json({ message: "Enter how many are in each pack." });
    }
    // A pack is item + brand + pack size; refuse a duplicate so stock isn't split by accident.
    const siblings = await skuOps.findAllByTeam(req.currentUser.teamId, { supplyItemId });
    if (siblings.some((s) => sameIdentity(s, { brand, packSize: packSize.value }))) {
      return res.status(409).json({
        message: "You already have this pack for this item. Edit it instead of adding it again.",
        code: "DUPLICATE_PACK",
      });
    }
    const name =
      explicitName ||
      (await uniqueSkuName(
        prisma,
        req.currentUser.teamId,
        autoSkuName(supplyItem.name, brand, packSize.value, supplyItem.baseUnit?.code)
      ));
    // Price is optional: it is set when stock is first received.
    const hasPrice = !isBlank(req.body?.purchasePrice);
    let purchasePrice = null;
    if (hasPrice) {
      const parsed = parseDecimalInput(req.body.purchasePrice, "purchasePrice");
      if (parsed.error) return res.status(400).json({ message: parsed.error });
      if (parsed.value < 0) {
        return res.status(400).json({ message: "Price can't be negative." });
      }
      purchasePrice = parsed.value;
    }
    const unitRate =
      purchasePrice === null ? null : computeUnitRate(purchasePrice, packSize.value).toString();
    const stockLocationId =
      typeof req.body?.stockLocationId === "string" ? req.body.stockLocationId.trim() : "";
    if (stockLocationId) {
      const location = await stockLocationOps.findById(stockLocationId);
      if (!location || location.teamId !== req.currentUser.teamId || location.archivedAt) {
        return res.status(400).json({ message: "That location isn't available." });
      }
    }
    const sku = await skuOps.create({
      teamId: req.currentUser.teamId,
      supplyItemId,
      name,
      supplier:
        typeof req.body?.supplier === "string" ? req.body.supplier.trim() || null : null,
      brand,
      packSize: packSize.value,
      purchasePrice,
      unitRate,
    });
    if (stockLocationId) {
      await skuOps.ensureStockOnHand(sku.id, stockLocationId);
      const withSoh = await skuOps.findById(sku.id, { stockLocationId });
      return res.status(201).json(withSoh);
    }
    res.status(201).json(sku);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return res.status(409).json({ message: "You already have a pack with this name." });
    }
    console.error("Error creating SKU:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.get("/api/skus/:id", authenticateToken, requireCatalogueRead, async (req, res) => {
  try {
    const sku = await skuOps.findById(req.params.id);
    if (!sku || sku.teamId !== req.currentUser.teamId) {
      return res.status(404).json({ message: "We couldn't find that pack." });
    }
    res.json(sku);
  } catch (error) {
    console.error("Error fetching SKU:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.patch("/api/skus/:id", authenticateToken, requireCatalogueWrite, async (req, res) => {
  try {
    const existing = await skuOps.findById(req.params.id);
    if (!existing || existing.teamId !== req.currentUser.teamId) {
      return res.status(404).json({ message: "We couldn't find that pack." });
    }
    const updates = {};
    if (typeof req.body?.name === "string" && req.body.name.trim()) {
      updates.name = req.body.name.trim();
    }
    if (req.body?.supplier !== undefined) {
      updates.supplier =
        req.body.supplier == null || req.body.supplier === ""
          ? null
          : String(req.body.supplier).trim();
    }
    let nextBrand = existing.brand ?? null;
    if (req.body?.brand !== undefined) {
      nextBrand = normalizeBrand(req.body.brand);
      updates.brand = nextBrand;
    }
    let nextPackSize = Number(existing.packSize);
    let nextPurchasePrice = existing.purchasePrice == null ? null : Number(existing.purchasePrice);
    let recomputeRate = false;
    if (req.body?.packSize !== undefined) {
      const parsed = parseDecimalInput(req.body.packSize, "packSize");
      if (parsed.error) return res.status(400).json({ message: parsed.error });
      if (!(parsed.value > 0)) {
        return res.status(400).json({ message: "Enter how many are in each pack." });
      }
      updates.packSize = parsed.value;
      nextPackSize = parsed.value;
      recomputeRate = true;
    }
    if (req.body?.purchasePrice !== undefined) {
      if (isBlank(req.body.purchasePrice)) {
        // Clearing the price puts the SKU back to "not priced yet".
        updates.purchasePrice = null;
        nextPurchasePrice = null;
      } else {
        const parsed = parseDecimalInput(req.body.purchasePrice, "purchasePrice");
        if (parsed.error) return res.status(400).json({ message: parsed.error });
        if (parsed.value < 0) {
          return res.status(400).json({ message: "Price can't be negative." });
        }
        updates.purchasePrice = parsed.value;
        nextPurchasePrice = parsed.value;
      }
      recomputeRate = true;
    }
    if (recomputeRate) {
      updates.unitRate =
        nextPurchasePrice === null
          ? null
          : computeUnitRate(nextPurchasePrice, nextPackSize).toString();
    }
    if (req.body?.archived === true) {
      updates.archivedAt = existing.archivedAt || new Date();
    } else if (req.body?.archived === false) {
      updates.archivedAt = null;
    }
    const identityChanged =
      updates.brand !== undefined || updates.packSize !== undefined;
    if (identityChanged) {
      const siblings = await skuOps.findAllByTeam(req.currentUser.teamId, {
        supplyItemId: existing.supplyItemId,
      });
      if (
        siblings.some(
          (s) => s.id !== existing.id && sameIdentity(s, { brand: nextBrand, packSize: nextPackSize })
        )
      ) {
        return res.status(409).json({
          message: "You already have this pack for this item.",
          code: "DUPLICATE_PACK",
        });
      }
      // Keep generated names in step with the brand/size unless the user named it themselves.
      const item = await supplyItemOps.findById(existing.supplyItemId);
      const itemName = item?.name;
      const unitCode = item?.baseUnit?.code;
      if (
        updates.name === undefined &&
        itemName &&
        existing.name === autoSkuName(itemName, existing.brand, existing.packSize, unitCode)
      ) {
        updates.name = await uniqueSkuName(
          prisma,
          req.currentUser.teamId,
          autoSkuName(itemName, nextBrand, nextPackSize, unitCode),
          { excludeId: existing.id }
        );
      }
    }
    if (Object.keys(updates).length === 0) {
      return res.status(400).json({ message: "There are no changes to save." });
    }
    const updated = await skuOps.update(existing.id, updates);
    res.json(updated);
  } catch (error) {
    if (isUniqueConstraintError(error)) {
      return res.status(409).json({ message: "You already have a pack with this name." });
    }
    console.error("Error updating SKU:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.post("/api/skus/:id/stock-locations/:locationId", authenticateToken, requireCatalogueWrite, async (req, res) => {
  try {
    const sku = await skuOps.findById(req.params.id);
    if (!sku || sku.teamId !== req.currentUser.teamId) {
      return res.status(404).json({ message: "We couldn't find that pack." });
    }
    const location = await stockLocationOps.findById(req.params.locationId);
    if (!location || location.teamId !== req.currentUser.teamId || location.archivedAt) {
      return res.status(400).json({ message: "That location isn't available." });
    }
    await skuOps.ensureStockOnHand(sku.id, location.id);
    const updated = await skuOps.findById(sku.id, { stockLocationId: location.id });
    res.status(201).json(updated);
  } catch (error) {
    console.error("Error stocking SKU at location:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.post("/api/skus/:id/receive", authenticateToken, requireCatalogueWrite, async (req, res) => {
  try {
    const stockLocationId =
      typeof req.body?.stockLocationId === "string" ? req.body.stockLocationId.trim() : "";
    if (!stockLocationId) {
      return res.status(400).json({ message: "Choose a storage location." });
    }
    const qty = parseDecimalInput(req.body?.quantity, "quantity");
    if (qty.error) return res.status(400).json({ message: qty.error });
    if (!(qty.value > 0)) {
      return res.status(400).json({ message: "Enter a quantity greater than zero." });
    }
    let purchasePrice = req.body?.purchasePrice;
    if (purchasePrice !== undefined && purchasePrice !== null && purchasePrice !== "") {
      const parsed = parseDecimalInput(purchasePrice, "purchasePrice");
      if (parsed.error) return res.status(400).json({ message: parsed.error });
      if (parsed.value < 0) {
        return res.status(400).json({ message: "Price can't be negative." });
      }
      purchasePrice = parsed.value;
    } else {
      purchasePrice = undefined;
    }
    const purchasedAt =
      typeof req.body?.purchasedAt === "string" && req.body.purchasedAt.trim()
        ? req.body.purchasedAt.trim()
        : undefined;
    const result = await receiveStock({
      teamId: req.currentUser.teamId,
      skuId: req.params.id,
      stockLocationId,
      packQty: qty.value,
      purchasePrice,
      purchasedAt,
      supplier: typeof req.body?.supplier === "string" ? req.body.supplier : undefined,
      userId: req.currentUser.id,
    });
    const sku = await skuOps.findById(req.params.id, { stockLocationId });
    res.status(201).json({ ...result, sku });
  } catch (error) {
    if (mapStockDomainError(res, error)) return;
    console.error("Error receiving stock:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.post("/api/stock-intake", authenticateToken, requireCatalogueWrite, async (req, res) => {
  try {
    const stockLocationId =
      typeof req.body?.stockLocationId === "string" ? req.body.stockLocationId.trim() : "";
    if (!stockLocationId) {
      return res.status(400).json({ message: "Choose a storage location." });
    }
    const teamId = req.currentUser.teamId;
    const result = await receiveStockBatch({
      teamId,
      stockLocationId,
      purchasedAt:
        typeof req.body?.purchasedAt === "string" && req.body.purchasedAt.trim()
          ? req.body.purchasedAt.trim()
          : undefined,
      supplier: typeof req.body?.supplier === "string" ? req.body.supplier : undefined,
      rows: req.body?.rows,
      userId: req.currentUser.id,
      checkSkuLimit: async (newSkuCount) => {
        const ctx = await ensureMembershipContext(req.user.id);
        if (!ctx?.organization) {
          return { allowed: false, plan: "free", resource: "skus", used: 0, max: 0 };
        }
        const count = await skuOps.countActiveByTeam(teamId);
        // N new SKUs fit iff count + N - 1 is allowed (see canCreateResource).
        const skuCheck = canCreateResource(ctx.organization, "skus", count + newSkuCount - 1);
        const inventoryCheck = canCreateResource(
          ctx.organization,
          "inventoryItems",
          count + newSkuCount - 1
        );
        const blocked = !skuCheck.allowed ? skuCheck : !inventoryCheck.allowed ? inventoryCheck : null;
        return blocked ? { ...blocked, used: count, allowed: false } : { allowed: true };
      },
    });
    res.status(201).json(result);
  } catch (error) {
    if (error instanceof IntakeValidationError) {
      return res.status(400).json({ message: error.message, code: error.code, rows: error.rows });
    }
    if (error instanceof IntakePlanLimitError) {
      return res.status(403).json(toPlanLimitResponse(error.check));
    }
    if (mapStockDomainError(res, error)) return;
    console.error("Error receiving stock batch:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.post("/api/skus/:id/adjust", authenticateToken, requireCatalogueWrite, async (req, res) => {
  try {
    const stockLocationId =
      typeof req.body?.stockLocationId === "string" ? req.body.stockLocationId.trim() : "";
    if (!stockLocationId) {
      return res.status(400).json({ message: "Choose a storage location." });
    }
    const delta = parseDecimalInput(req.body?.quantityDelta, "quantityDelta");
    if (delta.error) return res.status(400).json({ message: delta.error });
    if (delta.value === 0) {
      return res.status(400).json({ message: "Enter a quantity other than zero." });
    }
    const result = await adjustStockOnHand({
      teamId: req.currentUser.teamId,
      skuId: req.params.id,
      stockLocationId,
      quantityDelta: delta.value,
      reason: typeof req.body?.reason === "string" ? req.body.reason : null,
      userId: req.currentUser.id,
    });
    const sku = await skuOps.findById(req.params.id, { stockLocationId });
    res.json({ ...result, sku });
  } catch (error) {
    if (mapStockDomainError(res, error)) return;
    console.error("Error adjusting stock:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.get(
  "/api/stock-locations/:locationId/supply-thresholds",
  authenticateToken,
  requireCatalogueRead,
  async (req, res) => {
    try {
      const rows = await locationSupplyThresholdOps.listByLocation(
        req.currentUser.teamId,
        req.params.locationId
      );
      if (rows == null) {
        return res.status(404).json({ message: "We couldn't find that location." });
      }
      res.json(rows);
    } catch (error) {
      if (mapStockDomainError(res, error)) return;
      console.error("Error fetching supply thresholds:", error);
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  }
);

app.put(
  "/api/stock-locations/:locationId/supply-thresholds",
  authenticateToken,
  requireInventoryWrite,
  async (req, res) => {
    try {
      const { supplyItemId, reorderPoint, reorderQuantity } = req.body || {};
      if (!supplyItemId) {
        return res.status(400).json({ message: "Choose an item." });
      }
      const row = await locationSupplyThresholdOps.upsert(
        req.currentUser.teamId,
        req.params.locationId,
        supplyItemId,
        { reorderPoint, reorderQuantity }
      );
      res.json(row);
    } catch (error) {
      if (mapStockDomainError(res, error)) return;
      console.error("Error upserting supply threshold:", error);
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  }
);

app.get("/api/location-low-stock", authenticateToken, requireCatalogueRead, async (req, res) => {
  try {
    const rows = await locationSupplyThresholdOps.listLowStock(req.currentUser.teamId);
    res.json(rows);
  } catch (error) {
    if (mapStockDomainError(res, error)) return;
    console.error("Error fetching location low stock:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});

app.get(
  "/api/stock-location-supply-thresholds",
  authenticateToken,
  requireCatalogueRead,
  async (req, res) => {
    try {
      const rows = await locationSupplyThresholdOps.listByTeam(req.currentUser.teamId);
      res.json(rows);
    } catch (error) {
      if (mapStockDomainError(res, error)) return;
      console.error("Error fetching team supply thresholds:", error);
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  }
);

app.get("/api/stock-transactions", authenticateToken, requireCatalogueRead, async (req, res) => {
  try {
    const rows = await stockTransactionOps.findAllByTeam(req.currentUser.teamId, {
      entityType: typeof req.query.entityType === "string" ? req.query.entityType : undefined,
      entityId: typeof req.query.entityId === "string" ? req.query.entityId : undefined,
      skuId: typeof req.query.skuId === "string" ? req.query.skuId : undefined,
      stockLocationId:
        typeof req.query.stockLocationId === "string" ? req.query.stockLocationId : undefined,
      postingId: typeof req.query.postingId === "string" ? req.query.postingId : undefined,
      transactionType:
        typeof req.query.transactionType === "string" ? req.query.transactionType : undefined,
      fromDate: typeof req.query.fromDate === "string" ? req.query.fromDate : undefined,
      toDate: typeof req.query.toDate === "string" ? req.query.toDate : undefined,
      limit: req.query.limit ? Number(req.query.limit) : 200,
    });
    res.json(rows);
  } catch (error) {
    if (mapStockDomainError(res, error)) return;
    console.error("Error fetching stock transactions:", error);
    res.status(500).json({ message: "Something went wrong. Please try again." });
  }
});
}
