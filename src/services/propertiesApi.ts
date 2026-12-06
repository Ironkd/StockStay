import { apiRequest } from "../config/api";
import type { BulkPropertyResult, BulkPropertyRow, Property, PropertyFormValues } from "../types";

export const propertiesApi = {
  getAll: async (): Promise<Property[]> => {
    return apiRequest<Property[]>("/properties");
  },

  create: async (values: PropertyFormValues): Promise<Property> => {
    return apiRequest<Property>("/properties", {
      method: "POST",
      body: JSON.stringify(values),
    });
  },

  /** Add several properties at once (all-or-nothing). Rejects with an ApiError carrying per-row errors. */
  createBulk: async (values: {
    properties: BulkPropertyRow[];
    stockLocationIds?: string[];
  }): Promise<BulkPropertyResult> => {
    return apiRequest<BulkPropertyResult>("/properties/bulk", {
      method: "POST",
      body: JSON.stringify(values),
    });
  },

  update: async (id: string, values: PropertyFormValues): Promise<Property> => {
    return apiRequest<Property>(`/properties/${id}`, {
      method: "PUT",
      body: JSON.stringify(values),
    });
  },

  delete: async (id: string): Promise<{ message: string }> => {
    return apiRequest<{ message: string }>(`/properties/${id}`, {
      method: "DELETE",
    });
  },

  archive: async (id: string): Promise<Property> => {
    return apiRequest<Property>(`/properties/${id}/archive`, { method: "POST" });
  },

  restore: async (id: string): Promise<Property> => {
    return apiRequest<Property>(`/properties/${id}/restore`, { method: "POST" });
  },
};
