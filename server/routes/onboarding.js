import {
  prisma,
  propertyOps,
  clientOps,
  membershipOps,
  stockLocationOps,
  ensureDefaultStockLocation,
} from "../db.js";
import { buildOnboarding, countTeamProgress } from "../onboarding.js";
import { can } from "../roles.js";
import { canCreateProperty, toPlanLimitResponse } from "../trialManager.js";
import { createSupplyItemsBatch, SupplyItemBulkError } from "../supplyItemBulk.js";

const MAX_NAME_LENGTH = 200;
const norm = (s) => (typeof s === "string" ? s.trim().replace(/\s+/g, " ") : "");

/**
 * @param {import("express").Express} app
 * @param {object} deps
 */
export function registerOnboardingRoutes(app, deps) {
  const { authenticateToken, ensureMembershipContext, userHasPageAccess } = deps;

  async function context(req, res) {
    const ctx = await ensureMembershipContext(req.user.id);
    if (!ctx?.user?.teamId || !ctx.membership) {
      res.status(400).json({ message: "Your account isn't part of a team yet." });
      return null;
    }
    return ctx;
  }

  // The Getting started list for this person: only steps their role can do, ticked from real data.
  app.get("/api/onboarding", authenticateToken, async (req, res) => {
    try {
      const ctx = await context(req, res);
      if (!ctx) return;
      const counts = await countTeamProgress(ctx.user.teamId);
      res.json(buildOnboarding(ctx.user, ctx.membership, counts));
    } catch (error) {
      console.error("Error loading onboarding:", error);
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  });

  // Close the Getting started list for this person on this team (remembered on the server).
  app.post("/api/onboarding/dismiss", authenticateToken, async (req, res) => {
    try {
      const ctx = await context(req, res);
      if (!ctx) return;
      if (!ctx.membership.onboardingDismissedAt) {
        await membershipOps.update(ctx.membership.id, { onboardingDismissedAt: new Date() });
      }
      res.json({ dismissed: true });
    } catch (error) {
      console.error("Error dismissing onboarding:", error);
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  });

  // The person skipped the setup wizard: don't offer it again.
  app.post("/api/onboarding/wizard-done", authenticateToken, async (req, res) => {
    try {
      const ctx = await context(req, res);
      if (!ctx) return;
      if (!ctx.membership.setupWizardDoneAt) {
        await membershipOps.update(ctx.membership.id, { setupWizardDoneAt: new Date() });
      }
      res.json({ done: true });
    } catch (error) {
      console.error("Error finishing setup wizard:", error);
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  });

  /**
   * The setup wizard in one call: a first property, optionally the client it's billed to, and a
   * starter list of items that the property is stocked with. Safe to run twice: a property with
   * the same name is reused, a client with the same email is reused, items with the same name are
   * skipped. Everything that can fail on a rule (plan limits, bad input) is checked before
   * anything is created.
   */
  app.post("/api/onboarding/setup", authenticateToken, async (req, res) => {
    try {
      const ctx = await context(req, res);
      if (!ctx) return;
      const { user, team, organization, membership } = ctx;
      if (!userHasPageAccess(user, "inventory")) {
        return res.status(403).json({ message: "You don't have access to Stock." });
      }
      if (!can(user, "canManageProperties") || !can(user, "canManageStock")) {
        return res.status(403).json({
          message: "Your role can't set up properties and items. Ask an owner or admin.",
        });
      }
      if (!organization) {
        return res.status(404).json({ message: "We couldn't find your account." });
      }

      const propertyName = norm(req.body?.propertyName);
      if (!propertyName) {
        return res.status(400).json({ message: "Give your property a name." });
      }
      if (propertyName.length > MAX_NAME_LENGTH) {
        return res.status(400).json({ message: "That property name is too long." });
      }

      let clientInput = null;
      if (req.body?.client !== undefined && req.body?.client !== null) {
        const name = norm(req.body.client?.name);
        const email = norm(req.body.client?.email).toLowerCase();
        if (!name || name.length > MAX_NAME_LENGTH) {
          return res.status(400).json({ message: "Give your client a name." });
        }
        if (!/^\S+@\S+\.\S+$/.test(email)) {
          return res.status(400).json({ message: "Enter your client's email address, like name@example.com." });
        }
        const rawMarkup = req.body.client?.defaultMarkupPercentage;
        const markup = rawMarkup === undefined || rawMarkup === null || rawMarkup === "" ? 0 : Number(rawMarkup);
        if (!Number.isFinite(markup) || markup < 0 || markup > 1000) {
          return res.status(400).json({ message: "Enter the markup as a number, like 15." });
        }
        clientInput = { name, email, defaultMarkupPercentage: markup };
      }

      const items = Array.isArray(req.body?.items) ? req.body.items : [];

      // Rules first, so nothing is half done: is there room for the property?
      const teamId = team.id;
      const properties = await propertyOps.findAllByTeam(teamId);
      let property = properties.find(
        (p) => !p.archivedAt && p.name.trim().toLowerCase() === propertyName.toLowerCase()
      );
      if (!property) {
        const activeCount = properties.filter((p) => !p.archivedAt).length;
        const check = canCreateProperty(organization, activeCount);
        if (!check.canCreate) {
          return res
            .status(403)
            .json(
              toPlanLimitResponse(
                check,
                "You've reached your plan's limit for properties. Upgrade to add more."
              )
            );
        }
      }

      // Items next: this checks the plan's room for the whole list before creating any.
      const itemResult =
        items.length > 0
          ? await createSupplyItemsBatch({ teamId, organization, items })
          : { created: [], skipped: [], existing: [] };

      // Client: reuse the one with this email if there is one.
      let client = null;
      if (clientInput) {
        const clients = await clientOps.findAll(teamId);
        client = clients.find((c) => (c.email || "").trim().toLowerCase() === clientInput.email) || null;
        if (!client) {
          client = await clientOps.create({
            teamId,
            name: clientInput.name,
            email: clientInput.email,
            defaultMarkupPercentage: clientInput.defaultMarkupPercentage,
            billingFrequency: "monthly_eom",
          });
        }
      }

      // Property: reuse by name; link it to Central supply when it is new.
      const reusedProperty = Boolean(property);
      if (!property) {
        property = await propertyOps.createForTeam(teamId, {
          name: propertyName,
          location: "",
          clientId: client?.id ?? null,
        });
        const location = await ensureDefaultStockLocation(teamId);
        if (location?.id) {
          try {
            await stockLocationOps.linkProperty(location.id, property.id);
          } catch (linkError) {
            if (linkError?.code !== "P2002") throw linkError;
          }
        }
      } else if (client && !property.clientId) {
        property = await propertyOps.update(property.id, { clientId: client.id });
      }

      // The property is stocked with the chosen items (new or already there). Items it already has
      // are left alone so a second run never resets anything.
      const chosen = [...itemResult.created, ...itemResult.existing];
      let linked = 0;
      if (chosen.length > 0) {
        const have = new Set(
          (
            await prisma.propertySupplyItem.findMany({
              where: { propertyId: property.id },
              select: { supplyItemId: true },
            })
          ).map((r) => r.supplyItemId)
        );
        const toLink = chosen.filter((i) => !have.has(i.id));
        if (toLink.length > 0) {
          await prisma.propertySupplyItem.createMany({
            data: toLink.map((i) => ({ propertyId: property.id, supplyItemId: i.id, parQuantity: 0 })),
            skipDuplicates: true,
          });
          linked = toLink.length;
        }
      }

      if (!membership.setupWizardDoneAt) {
        await membershipOps.update(membership.id, { setupWizardDoneAt: new Date() });
      }

      res.status(201).json({
        property,
        client,
        reusedProperty,
        itemsCreated: itemResult.created.length,
        itemsAlreadyThere: itemResult.skipped.length,
        itemsLinked: linked,
      });
    } catch (error) {
      if (error instanceof SupplyItemBulkError) {
        return res.status(error.status).json(error.body);
      }
      console.error("Error running setup wizard:", error);
      res.status(500).json({ message: "Something went wrong. Please try again." });
    }
  });
}
