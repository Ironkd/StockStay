-- Tax rules live on the client (rate + optional name), copied onto each invoice.
ALTER TABLE "Client" ADD COLUMN "taxRate" DECIMAL(9,4);
ALTER TABLE "Client" ADD COLUMN "taxLabel" TEXT;
ALTER TABLE "Invoice" ADD COLUMN "taxLabel" TEXT;

-- A voided invoice keeps its lines as a record, but they no longer hold the charges:
-- detach them so the charges can be invoiced again.
UPDATE "InvoiceLine" il
SET "replenishmentLineId" = NULL
FROM "Invoice" i
WHERE il."invoiceId" = i."id"
  AND i."status" = 'void'
  AND il."replenishmentLineId" IS NOT NULL;

-- Free charges that are marked invoiced but no longer sit on any invoice line
-- (an invoice was deleted or voided before charges were released). Safe to re-run:
-- it only touches charges that are not on an invoice.
UPDATE "ReplenishmentLine" rl
SET "invoiced" = false
WHERE rl."invoiced" = true
  AND NOT EXISTS (SELECT 1 FROM "InvoiceLine" il WHERE il."replenishmentLineId" = rl."id");
