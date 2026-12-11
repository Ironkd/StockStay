import { apiRequest } from "../config/api";
import type { TeamRole, UserPermissions } from "../utils/roles";

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  firstName?: string;
  lastName?: string;
  address?: string;
  streetAddress?: string;
  city?: string;
  province?: string;
  postalCode?: string;
  phone?: string;
  teamId?: string | null;
  activeTeamId?: string | null;
  teamName?: string | null;
  teamRole?: TeamRole | null;
  /** What this person can do, worked out on the server from their role. */
  permissions?: UserPermissions;
  organizationId?: string | null;
  isOrgOwner?: boolean;
  maxInventoryItems?: number | null;
  allowedPages?: string[] | null;
  allowedPropertyIds?: string[] | null;
  /** Which measurement units the team is offered when setting up items. */
  unitSystem?: "metric" | "us" | "both";
  /** Currency the team's amounts are labelled in. */
  currency?: "USD" | "CAD";
  memberships?: Array<{
    teamId: string;
    teamName: string | null;
    teamRole: string;
    organizationId: string | null;
    organizationName: string | null;
  }>;
}

export interface ProfileUpdatePayload {
  email?: string;
  phone?: string;
  firstName?: string;
  lastName?: string;
  streetAddress?: string;
  city?: string;
  province?: string;
  postalCode?: string;
}

export interface LoginResponse {
  user: AuthUser;
  token: string;
}

export interface SignupPayload {
  email: string;
  password: string;
  fullName: string;
  firstName?: string;
  lastName?: string;
  address?: string;
  phoneNumber?: string;
  inviteToken?: string;
}

export interface SignupResponse {
  message: string;
  joinedTeam?: boolean;
  teamName?: string;
}

export const authApi = {
  signup: async (payload: SignupPayload): Promise<SignupResponse> => {
    const response = await apiRequest<SignupResponse>("/auth/signup", {
      method: "POST",
      body: JSON.stringify(payload),
    });
    return response;
  },

  verifyEmail: async (token: string): Promise<{ message: string }> => {
    const response = await apiRequest<{ message: string }>(
      `/auth/verify-email?token=${encodeURIComponent(token)}`
    );
    return response;
  },

  login: async (email: string, password: string): Promise<LoginResponse> => {
    const response = await apiRequest<LoginResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password })
    });

    // Store token in sessionStorage (not localStorage)
    if (response.token) {
      sessionStorage.setItem("auth_token", response.token);
    }

    return response;
  },

  logout: async (): Promise<void> => {
    try {
      await apiRequest<void>("/auth/logout", {
        method: "POST"
      });
    } catch (error) {
      // Ignore errors on logout
      console.error("Logout error:", error);
    } finally {
      sessionStorage.removeItem("auth_token");
    }
  },

  getCurrentUser: async (): Promise<AuthUser> => {
    return apiRequest<AuthUser>("/auth/me");
  },

  updateProfile: async (payload: ProfileUpdatePayload): Promise<AuthUser> => {
    return apiRequest<AuthUser>("/auth/profile", {
      method: "PATCH",
      body: JSON.stringify(payload),
    });
  },

  switchActiveTeam: async (teamId: string): Promise<AuthUser> => {
    return apiRequest<AuthUser>("/me/active-team", {
      method: "POST",
      body: JSON.stringify({ teamId }),
    });
  },

  refreshToken: async (): Promise<{ token: string }> => {
    const response = await apiRequest<{ token: string }>("/auth/refresh", {
      method: "POST"
    });

    if (response.token) {
      sessionStorage.setItem("auth_token", response.token);
    }

    return response;
  },

  forgotPassword: async (email: string): Promise<{ message: string }> => {
    return apiRequest<{ message: string }>("/auth/forgot-password", {
      method: "POST",
      body: JSON.stringify({ email })
    });
  },

  resetPassword: async (token: string, password: string): Promise<{ message: string }> => {
    return apiRequest<{ message: string }>("/auth/reset-password", {
      method: "POST",
      body: JSON.stringify({ token, password })
    });
  },
};
