/**
 * Catalogue / inventory auth middleware and unified stock domain error mapping.
 * Attach req.currentUser after authenticateToken.
 */

import {
  InsufficientStockError,
  LedgerValidationError,
} from "../stockLedger.js";
import { can } from "../roles.js";

export const VIEW_ONLY_MESSAGE = "Your role is view only, so you can look but not make changes.";

export function userCanAccessCatalogue(user, userHasPageAccess) {
  return (
    userHasPageAccess(user, "inventory") ||
    userHasPageAccess(user, "shopping-list") ||
    userHasPageAccess(user, "settings")
  );
}

export function userCanWriteCatalogue(user, userHasPageAccess) {
  if (!userCanAccessCatalogue(user, userHasPageAccess)) return false;
  return can(user, "canWrite");
}

/**
 * @param {{ loadCurrentUser: Function, userHasPageAccess: Function }} deps
 */
export function createCatalogueAuth({ loadCurrentUser, userHasPageAccess }) {
  async function attachUser(req, res) {
    const currentUser = await loadCurrentUser(req);
    if (!currentUser?.teamId) {
      res.status(400).json({ message: "Your account isn't part of a team yet." });
      return null;
    }
    req.currentUser = currentUser;
    return currentUser;
  }

  async function requireCatalogueRead(req, res, next) {
    try {
      const user = await attachUser(req, res);
      if (!user) return;
      if (!userCanAccessCatalogue(user, userHasPageAccess)) {
        return res.status(403).json({ message: "You don't have access to stock items." });
      }
      next();
    } catch (err) {
      next(err);
    }
  }

  async function requireCatalogueWrite(req, res, next) {
    try {
      const user = await attachUser(req, res);
      if (!user) return;
      if (!userCanWriteCatalogue(user, userHasPageAccess)) {
        const isViewer = !can(user, "canWrite");
        return res.status(403).json({
          code: isViewer ? "VIEWER_READ_ONLY" : undefined,
          message: isViewer
            ? VIEW_ONLY_MESSAGE
            : "You don't have permission to change stock items.",
        });
      }
      // Receiving stock and editing items, locations and alerts is for stock managers and up.
      // (Housekeepers send stock to properties through the replenishment routes instead.)
      if (!can(user, "canManageStock")) {
        return res.status(403).json({
          code: "ROLE_CANNOT_MANAGE_STOCK",
          message: "Your role can send stock to properties but can't change stock items or locations.",
        });
      }
      next();
    } catch (err) {
      next(err);
    }
  }

  async function requireInventoryRead(req, res, next) {
    try {
      const user = await attachUser(req, res);
      if (!user) return;
      if (!userHasPageAccess(user, "inventory")) {
        return res.status(403).json({ message: "You don't have access to Stock." });
      }
      next();
    } catch (err) {
      next(err);
    }
  }

  async function requireInventoryWrite(req, res, next) {
    try {
      const user = await attachUser(req, res);
      if (!user) return;
      if (!userHasPageAccess(user, "inventory")) {
        return res.status(403).json({ message: "You don't have access to Stock." });
      }
      if (!userCanWriteCatalogue(user, userHasPageAccess)) {
        return res.status(403).json({
          code: "VIEWER_READ_ONLY",
          message: VIEW_ONLY_MESSAGE,
        });
      }
      next();
    } catch (err) {
      next(err);
    }
  }

  /** Changing which items a property carries (its setup): Property Manager and up. */
  async function requirePropertyManage(req, res, next) {
    try {
      const user = await attachUser(req, res);
      if (!user) return;
      if (!userHasPageAccess(user, "inventory")) {
        return res.status(403).json({ message: "You don't have access to Stock." });
      }
      if (!can(user, "canWrite")) {
        return res.status(403).json({ code: "VIEWER_READ_ONLY", message: VIEW_ONLY_MESSAGE });
      }
      if (!can(user, "canManageProperties")) {
        return res.status(403).json({
          code: "ROLE_CANNOT_MANAGE_PROPERTIES",
          message: "Your role can't change a property's setup.",
        });
      }
      next();
    } catch (err) {
      next(err);
    }
  }

  return {
    requireCatalogueRead,
    requireCatalogueWrite,
    requireInventoryRead,
    requireInventoryWrite,
    requirePropertyManage,
  };
}

/**
 * Map ledger / replenishment domain errors to HTTP responses.
 * @returns {boolean} true if response was sent
 */
export function mapStockDomainError(res, error) {
  if (error instanceof InsufficientStockError) {
    res.status(409).json({
      message: error.message,
      code: error.code,
      details: error.details,
      transferGroupId: error.transferGroupId || error.details?.transferGroupId,
    });
    return true;
  }
  if (error instanceof LedgerValidationError) {
    res.status(400).json({
      message: error.message,
      code: error.code,
      details: error.details,
    });
    return true;
  }
  // Duck-type to avoid circular imports with replenishment.js
  if (error?.name === "ReplenishmentError") {
    const status =
      error.code === "NOT_FOUND"
        ? 404
        : error.code === "INSUFFICIENT" ||
          error.code === "PROPERTY_ARCHIVED" ||
          error.code === "PRICE_MISSING"
          ? 409
          : 400;
    res.status(status).json({
      message: error.message,
      code: error.code,
      details: error.details,
      transferGroupId: error.transferGroupId || error.details?.transferGroupId,
    });
    return true;
  }
  return false;
}
