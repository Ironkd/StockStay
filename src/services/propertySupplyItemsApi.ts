import { apiRequest } from "../config/api";
import type { PropertySupplyItem } from "../types";

/** The standing list of supply items a property is stocked with (par quantity + recent activity). */
export const propertySupplyItemsApi = {
  listByProperty: async (propertyId: string): Promise<PropertySupplyItem[]> => {
    return apiRequest<PropertySupplyItem[]>(`/properties/${propertyId}/supply-items`);
  },

  upsert: async (
    propertyId: string,
    supplyItemId: string,
    values: { parQuantity: number | string }
  ): Promise<PropertySupplyItem> => {
    return apiRequest<PropertySupplyItem>(
      `/properties/${propertyId}/supply-items/${supplyItemId}`,
      {
        method: "PUT",
        body: JSON.stringify(values),
      }
    );
  },

  /** Add or update several usual items at once (all-or-nothing). */
  upsertBulk: async (
    propertyId: string,
    items: { supplyItemId: string; parQuantity?: number | string }[]
  ): Promise<{ added: number; updated: number }> => {
    return apiRequest<{ added: number; updated: number }>(
      `/properties/${propertyId}/supply-items/bulk`,
      {
        method: "POST",
        body: JSON.stringify({ items }),
      }
    );
  },

  remove: async (propertyId: string, supplyItemId: string): Promise<{ message: string }> => {
    return apiRequest<{ message: string }>(
      `/properties/${propertyId}/supply-items/${supplyItemId}`,
      { method: "DELETE" }
    );
  },
};
