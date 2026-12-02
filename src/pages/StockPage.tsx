import React, { useCallback, useEffect, useState } from "react";
import { Navigate, useLocation, useParams } from "react-router-dom";
import type { StockLocation, SupplyItem, UnitOfMeasure } from "../types";
import { stockLocationsApi, unitsOfMeasureApi } from "../services/stockLocationsApi";
import { supplyItemsApi } from "../services/catalogueApi";
import { LocationListView } from "./stock/LocationListView";
import { LocationStockView } from "./stock/LocationStockView";

/**
 * /stock           → location picker (or straight into the only location)
 * /stock/:locationId → the single-screen stock view for that location
 */
export const StockPage: React.FC = () => {
  const { locationId } = useParams<{ locationId?: string }>();
  const { search } = useLocation();

  const [locations, setLocations] = useState<StockLocation[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [units, setUnits] = useState<UnitOfMeasure[]>([]);
  const [supplyItems, setSupplyItems] = useState<SupplyItem[]>([]);

  const refreshLocations = useCallback(async () => {
    try {
      const locs = await stockLocationsApi.getAll();
      setLocations(locs);
      return locs;
    } catch {
      setLocations([]);
      return [] as StockLocation[];
    } finally {
      setLoaded(true);
    }
  }, []);

  useEffect(() => {
    void refreshLocations();
    unitsOfMeasureApi.getAll().then(setUnits).catch(() => setUnits([]));
  }, [refreshLocations]);

  // Only the picker needs team-wide items (category summaries).
  useEffect(() => {
    if (locationId) return;
    supplyItemsApi.getAll().then(setSupplyItems).catch(() => setSupplyItems([]));
  }, [locationId]);

  if (!locationId) {
    if (loaded && locations.length === 1) {
      // One location: skip the picker. Keep query params (e.g. ?receive=1 from Home).
      return <Navigate to={`/stock/${locations[0].id}${search}`} replace />;
    }
    return (
      <LocationListView
        locations={locations}
        loaded={loaded}
        supplyItems={supplyItems}
        onLocationsChanged={refreshLocations}
      />
    );
  }

  if (!loaded) {
    return (
      <div className="inventory-page">
        <p className="stock-page-loading">Loading…</p>
      </div>
    );
  }

  const location = locations.find((l) => l.id === locationId);
  if (!location) return <Navigate to="/stock" replace />;

  return (
    <LocationStockView
      key={location.id}
      location={location}
      locations={locations}
      units={units}
      onLocationsChanged={refreshLocations}
    />
  );
};
