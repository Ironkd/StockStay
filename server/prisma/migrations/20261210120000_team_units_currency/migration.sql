-- Team-level regional choices (labelling only, nothing is converted) and the
-- currency an invoice was written in. Defaults keep today's behaviour.
ALTER TABLE "Team" ADD COLUMN "unitSystem" TEXT NOT NULL DEFAULT 'both';
ALTER TABLE "Team" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'USD';
ALTER TABLE "Invoice" ADD COLUMN "currency" TEXT NOT NULL DEFAULT 'USD';
