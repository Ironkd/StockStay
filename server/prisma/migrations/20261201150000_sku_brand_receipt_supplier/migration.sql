-- A SKU is identified by item + brand + pack size; supplier is recorded per receipt.
ALTER TABLE "Sku" ADD COLUMN "brand" TEXT;
ALTER TABLE "StockTransaction" ADD COLUMN "supplier" TEXT;
