import { apiRequest } from "../config/api";
import type { OnboardingState, SetupWizardInput, SetupWizardResult } from "../types";

export const onboardingApi = {
  /** The Getting started list for this person: only their role's steps, ticked from real data. */
  get: async (): Promise<OnboardingState> => apiRequest<OnboardingState>("/onboarding"),

  /** Close the list for this person on this team (remembered on the server). */
  dismiss: async (): Promise<{ dismissed: boolean }> =>
    apiRequest("/onboarding/dismiss", { method: "POST", body: "{}" }),

  /** The person skipped the setup wizard: don't offer it again. */
  wizardDone: async (): Promise<{ done: boolean }> =>
    apiRequest("/onboarding/wizard-done", { method: "POST", body: "{}" }),

  /** First property, optional client and starter items in one safe-to-repeat call. */
  setup: async (input: SetupWizardInput): Promise<SetupWizardResult> =>
    apiRequest("/onboarding/setup", { method: "POST", body: JSON.stringify(input) }),
};
