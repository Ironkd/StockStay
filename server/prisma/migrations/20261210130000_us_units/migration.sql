-- US customary units. fl_oz (volume) and oz (weight) are separate codes so they can't be confused.
-- Safe to run twice: existing rows are left alone.
INSERT INTO "UnitOfMeasure" ("id", "code", "name", "dimension", "createdAt", "updatedAt") VALUES
  ('uom_fl_oz', 'fl_oz', 'Fluid ounce', 'volume', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('uom_gal',   'gal',   'Gallon',      'volume', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('uom_oz',    'oz',    'Ounce',       'mass',   CURRENT_TIMESTAMP, CURRENT_TIMESTAMP),
  ('uom_lb',    'lb',    'Pound',       'mass',   CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
ON CONFLICT ("code") DO NOTHING;
