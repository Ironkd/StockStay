-- A SKU no longer needs a price until its first receipt.
ALTER TABLE "Sku" ALTER COLUMN "purchasePrice" DROP NOT NULL;
ALTER TABLE "Sku" ALTER COLUMN "unitRate" DROP NOT NULL;
