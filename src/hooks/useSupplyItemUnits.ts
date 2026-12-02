import { useEffect, useMemo, useState } from "react";
import { supplyItemsApi } from "../services/catalogueApi";

/**
 * Looks up the unit code ("ea", "ml", ...) each supply item is counted in, so stock dialogs can say
 * "items" or "ml" instead of the jargon "base units". Falls back to undefined (read as "items")
 * until loaded or if the lookup fails.
 */
export function useSupplyItemUnits() {
  const [map, setMap] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    let cancelled = false;
    supplyItemsApi
      .getAll({ includeArchived: true })
      .then((rows) => {
        if (cancelled) return;
        setMap(new Map(rows.map((r) => [r.id, r.baseUnit?.code ?? "ea"])));
      })
      .catch(() => {
        /* labels fall back to "items" */
      });
    return () => {
      cancelled = true;
    };
  }, []);

  return useMemo(() => ({ unitCodeOf: (supplyItemId?: string | null) => (supplyItemId ? map.get(supplyItemId) : undefined) }), [map]);
}
