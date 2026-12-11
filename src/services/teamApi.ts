import { apiRequest } from "../config/api";
import type { TeamData, TeamInvitationInfo, TeamMemberInfo, InvoiceStyle, TeamLimits } from "../types";

export const teamApi = {
  getTeam: async (): Promise<TeamData> => {
    return apiRequest<TeamData>("/team");
  },

  /** Team usage vs plan limits (no settings access required – banner / create flows) */
  getTeamLimits: async (): Promise<TeamLimits> => {
    return apiRequest<TeamLimits>("/team/limits");
  },

  /** Current team name only (no settings access – use from header so name updates everywhere) */
  getTeamName: async (): Promise<{ name: string }> => {
    return apiRequest<{ name: string }>("/team/name");
  },

  updateTeamName: async (name: string): Promise<{ team: { id: string; name: string } }> => {
    return apiRequest<{ team: { id: string; name: string } }>("/team", {
      method: "PATCH",
      body: JSON.stringify({ name }),
    });
  },

  /** Update organization name (org owner only). */
  updateOrganizationName: async (
    organizationName: string
  ): Promise<{ organization: { id: string; name: string }; team: { organizationName: string } }> => {
    return apiRequest("/team", {
      method: "PATCH",
      body: JSON.stringify({ organizationName }),
    });
  },

  /** Update invoice email style and logo (org owner only). */
  updateInvoiceStyle: async (params: {
    invoiceLogoUrl?: string | null;
    invoiceStyle?: InvoiceStyle | null;
  }): Promise<{ team: { id: string; name: string; invoiceLogoUrl: string | null; invoiceStyle: InvoiceStyle | null } }> => {
    return apiRequest("/team", {
      method: "PATCH",
      body: JSON.stringify({
        invoiceLogoUrl: params.invoiceLogoUrl ?? undefined,
        invoiceStyle: params.invoiceStyle ?? undefined,
      }),
    });
  },

  /** Update team billing timezone (team owner only). */
  updateBillingTimezone: async (
    billingTimezone: string
  ): Promise<{ team: { id: string; name: string; billingTimezone: string } }> => {
    return apiRequest("/team", {
      method: "PATCH",
      body: JSON.stringify({ billingTimezone }),
    });
  },

  /** Update the team's measurement units and/or currency (team owner only). */
  updateRegional: async (params: {
    unitSystem?: "metric" | "us" | "both";
    currency?: "USD" | "CAD";
  }): Promise<{ team: { id: string; unitSystem: "metric" | "us" | "both"; currency: "USD" | "CAD" } }> => {
    return apiRequest("/team", {
      method: "PATCH",
      body: JSON.stringify(params),
    });
  },

  acceptInvitation: async (token: string): Promise<{ message: string; user?: import("./authApi").AuthUser }> => {
    return apiRequest("/team/invitations/accept", {
      method: "POST",
      body: JSON.stringify({ token }),
    });
  },

  createInvitation: async (params: {
    email: string;
    teamRole: string;
    allowedPropertyIds?: string[] | null;
  }): Promise<TeamInvitationInfo> => {
    return apiRequest<TeamInvitationInfo>("/team/invitations", {
      method: "POST",
      body: JSON.stringify({
        email: params.email,
        teamRole: params.teamRole,
        allowedPropertyIds: params.allowedPropertyIds ?? null,
      }),
    });
  },

  updateInvitation: async (
    invitationId: string,
    params: {
      teamRole?: string;
      allowedPropertyIds?: string[] | null;
    }
  ): Promise<TeamInvitationInfo> => {
    return apiRequest<TeamInvitationInfo>(`/team/invitations/${invitationId}`, {
      method: "PATCH",
      body: JSON.stringify(params),
    });
  },

  revokeInvitation: async (invitationId: string): Promise<{ message: string }> => {
    return apiRequest<{ message: string }>(`/team/invitations/${invitationId}`, {
      method: "DELETE",
    });
  },

  updateMember: async (
    userId: string,
    params: {
      teamRole?: string;
      allowedPropertyIds?: string[] | null;
    }
  ): Promise<TeamMemberInfo> => {
    return apiRequest<TeamMemberInfo>(`/team/members/${userId}`, {
      method: "PATCH",
      body: JSON.stringify(params),
    });
  },

  removeMember: async (userId: string): Promise<{ message: string }> => {
    return apiRequest<{ message: string }>(`/team/members/${userId}`, {
      method: "DELETE",
    });
  },

  createOrganizationTeam: async (
    organizationId: string,
    name: string
  ): Promise<{
    team: { id: string; name: string; organizationId: string };
    user: import("./authApi").AuthUser;
  }> => {
    return apiRequest(`/organizations/${organizationId}/teams`, {
      method: "POST",
      body: JSON.stringify({ name }),
    });
  },

  getBillingPortalUrl: async (returnUrl?: string): Promise<{ url: string }> => {
    return apiRequest<{ url: string }>("/billing/customer-portal", {
      method: "POST",
      body: JSON.stringify(returnUrl ? { returnUrl } : {}),
    });
  },

  /** Start Stripe Checkout for a new subscription on the chosen plan and billing period. */
  createCheckoutSession: async (params: {
    plan: "pro" | "starter";
    billingPeriod: "monthly" | "annual";
  }): Promise<{ url: string }> => {
    return apiRequest<{ url: string }>("/billing/create-checkout-session", {
      method: "POST",
      body: JSON.stringify({ plan: params.plan, billingPeriod: params.billingPeriod }),
    });
  },

  /** Switch an existing subscription to another plan and/or billing period (prorated, in place). */
  changePlan: async (params: {
    plan: "pro" | "starter";
    billingPeriod: "monthly" | "annual";
  }): Promise<{ plan: string; billingPeriod: string; extraUserSlots: number }> => {
    return apiRequest("/billing/change-plan", {
      method: "POST",
      body: JSON.stringify({ plan: params.plan, billingPeriod: params.billingPeriod }),
    });
  },

  /** Set extra user slots (Starter: 0–2, Pro: 0–3). $5/mo per slot. Owner only. */
  updateExtraUserSlots: async (quantity: number): Promise<{ extraUserSlots: number }> => {
    return apiRequest<{ extraUserSlots: number }>("/billing/extra-user", {
      method: "PATCH",
      body: JSON.stringify({ quantity }),
    });
  },
};
