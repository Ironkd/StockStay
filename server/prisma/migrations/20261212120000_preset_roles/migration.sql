-- Preset roles: "member" becomes one of property_manager / stock_manager / housekeeper / viewer.
-- What a person can do now follows from their role (see server/roles.js); the old per-person
-- page list (allowedPages) is no longer read, so convert in a way that never widens access:
--   * no real pages at all                         -> viewer (least access)
--   * had Clients or Billing                       -> property_manager
--   * limited to some properties (no Clients/Billing) -> housekeeper, the only stock role that keeps a property limit
--   * anyone else                                  -> stock_manager (no Clients or Billing)
-- Anyone with no page limit (null or empty) was unrestricted -> property_manager.
-- "owner" and "viewer" rows are untouched. Safe to run again: only "member" rows change.

UPDATE "UserMembership"
SET "teamRole" = CASE
  WHEN "allowedPages" IS NULL OR "allowedPages" IN ('', '[]', 'null') THEN 'property_manager'
  WHEN "allowedPages" NOT LIKE '%"inventory"%'
   AND "allowedPages" NOT LIKE '%"shopping-list"%'
   AND "allowedPages" NOT LIKE '%"clients"%'
   AND "allowedPages" NOT LIKE '%"invoices"%'
   AND "allowedPages" NOT LIKE '%"reports"%' THEN 'viewer'
  WHEN "allowedPages" LIKE '%"clients"%' OR "allowedPages" LIKE '%"invoices"%' THEN 'property_manager'
  WHEN "allowedPropertyIds" IS NOT NULL
   AND "allowedPropertyIds" NOT IN ('', '[]', 'null') THEN 'housekeeper'
  ELSE 'stock_manager'
END
WHERE "teamRole" = 'member';

UPDATE "Invitation"
SET "teamRole" = CASE
  WHEN "allowedPages" IS NULL OR "allowedPages" IN ('', '[]', 'null') THEN 'property_manager'
  WHEN "allowedPages" NOT LIKE '%"inventory"%'
   AND "allowedPages" NOT LIKE '%"shopping-list"%'
   AND "allowedPages" NOT LIKE '%"clients"%'
   AND "allowedPages" NOT LIKE '%"invoices"%'
   AND "allowedPages" NOT LIKE '%"reports"%' THEN 'viewer'
  WHEN "allowedPages" LIKE '%"clients"%' OR "allowedPages" LIKE '%"invoices"%' THEN 'property_manager'
  WHEN "allowedPropertyIds" IS NOT NULL
   AND "allowedPropertyIds" NOT IN ('', '[]', 'null') THEN 'housekeeper'
  ELSE 'stock_manager'
END
WHERE "teamRole" = 'member';

-- Property limits only mean something for some roles; clear them for the rest so a hidden
-- limit can't linger after a role is chosen that doesn't use one.
UPDATE "UserMembership" SET "allowedPropertyIds" = NULL
WHERE "teamRole" IN ('owner', 'admin', 'stock_manager') AND "allowedPropertyIds" IS NOT NULL;
UPDATE "Invitation" SET "allowedPropertyIds" = NULL
WHERE "teamRole" IN ('owner', 'admin', 'stock_manager') AND "allowedPropertyIds" IS NOT NULL;
