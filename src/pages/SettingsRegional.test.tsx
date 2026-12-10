import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { SettingsPage } from "./SettingsPage";

let teamRole: "owner" | "member" = "owner";
const updateUser = vi.fn();
const updateRegionalMock = vi.fn();
const getTeamMock = vi.fn();

vi.mock("../contexts/useAuth", () => ({
  useAuth: () => ({
    user: {
      id: "u1",
      email: "owner@example.com",
      name: "Owner",
      teamName: "Beach Co",
      teamRole,
      isOrgOwner: teamRole === "owner",
    },
    updateUser,
    refreshUser: vi.fn(),
    switchTeam: vi.fn(),
  }),
}));
vi.mock("../contexts/useToast", () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));
vi.mock("../services/teamApi", () => ({
  teamApi: {
    getTeam: (...a: unknown[]) => getTeamMock(...a),
    updateRegional: (...a: unknown[]) => updateRegionalMock(...a),
  },
}));
vi.mock("../services/propertiesApi", () => ({ propertiesApi: { getAll: vi.fn(async () => []) } }));
vi.mock("../services/authApi", () => ({ authApi: {} }));
vi.mock("../components/AddressAutocomplete", () => ({ AddressAutocomplete: () => <input aria-label="Address" /> }));
vi.mock("../config/api", () => ({ apiRequest: vi.fn(async () => ({})) }));
vi.mock("../lib/analytics", () => ({ track: vi.fn() }));

function teamData(overrides: Record<string, unknown> = {}) {
  return {
    team: {
      id: "t1",
      name: "Beach Co",
      ownerId: "u1",
      plan: "pro",
      effectivePlan: "pro",
      maxProperties: 10,
      propertyCount: 1,
      billingInterval: null,
      isOnTrial: false,
      trialEndsAt: null,
      billingPortalAvailable: false,
      billingTimezone: "America/Toronto",
      unitSystem: "both",
      currency: "USD",
      ...overrides,
    },
    members: [],
    invitations: [],
  };
}

async function openCompanyTab() {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <SettingsPage />
    </MemoryRouter>
  );
  await user.click(await screen.findByRole("tab", { name: /Company & Team/ }));
  // Measurements and currency sit with the other team details (timezone), one click in.
  await user.click(await screen.findByRole("button", { name: /Beach Co/ }));
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  teamRole = "owner";
  getTeamMock.mockResolvedValue(teamData());
  updateRegionalMock.mockImplementation(async (params: { unitSystem?: string; currency?: string }) => ({
    team: { id: "t1", unitSystem: params.unitSystem, currency: params.currency },
  }));
});

describe("Settings: measurements and currency", () => {
  it("shows the team's current choices, with a plain explanation that nothing is converted", async () => {
    getTeamMock.mockResolvedValue(teamData({ unitSystem: "us", currency: "CAD" }));
    await openCompanyTab();
    expect(await screen.findByLabelText("Measurements")).toHaveValue("us");
    expect(screen.getByLabelText("Currency")).toHaveValue("CAD");
    expect(screen.getByText(/Nothing is converted/)).toBeInTheDocument();
    expect(screen.getByText(/existing invoices keep their currency/)).toBeInTheDocument();
  });

  it("saves only when something changed, then tells the rest of the app", async () => {
    const user = await openCompanyTab();
    const save = await screen.findByRole("button", { name: "Save" });
    expect(save).toBeDisabled();

    await user.selectOptions(screen.getByLabelText("Measurements"), "us");
    await user.selectOptions(screen.getByLabelText("Currency"), "CAD");
    expect(save).toBeEnabled();
    await user.click(save);

    await waitFor(() => expect(updateRegionalMock).toHaveBeenCalledWith({ unitSystem: "us", currency: "CAD" }));
    await waitFor(() => expect(updateUser).toHaveBeenCalledWith({ unitSystem: "us", currency: "CAD" }));
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeDisabled());
  });

  it("shows the server's message and keeps the old choice when saving fails", async () => {
    updateRegionalMock.mockRejectedValueOnce(new Error("Choose metric, US or both."));
    const user = await openCompanyTab();
    await user.selectOptions(await screen.findByLabelText("Measurements"), "metric");
    await user.click(screen.getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Choose metric, US or both.")).toBeInTheDocument();
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("is read-only for anyone who isn't the team owner", async () => {
    teamRole = "member";
    await openCompanyTab();
    expect(await screen.findByLabelText("Measurements")).toBeDisabled();
    expect(screen.getByLabelText("Currency")).toBeDisabled();
    expect(screen.queryByRole("button", { name: "Save" })).not.toBeInTheDocument();
  });
});
