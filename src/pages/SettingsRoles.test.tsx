import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { SettingsPage } from "./SettingsPage";

let teamRole = "owner";
let canManageMembers = true;
let memberships: { teamId: string; teamName: string }[] = [{ teamId: "t1", teamName: "Beach Co" }];
const getTeamMock = vi.fn();
const createInvitationMock = vi.fn();
const updateMemberMock = vi.fn();
const updateInvitationMock = vi.fn();

vi.mock("../contexts/useAuth", () => ({
  useAuth: () => ({
    user: {
      id: "u1",
      email: "owner@example.com",
      name: "Owner",
      teamName: "Beach Co",
      teamRole,
      isOrgOwner: teamRole === "owner",
      memberships,
      permissions: { canManageMembers, canSeeMoney: true, canWrite: true },
    },
    updateUser: vi.fn(),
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
    createInvitation: (...a: unknown[]) => createInvitationMock(...a),
    updateMember: (...a: unknown[]) => updateMemberMock(...a),
    updateInvitation: (...a: unknown[]) => updateInvitationMock(...a),
  },
}));
vi.mock("../services/propertiesApi", () => ({
  propertiesApi: {
    getAll: vi.fn(async () => [
      { id: "p1", name: "Beach House" },
      { id: "p2", name: "Mountain Cabin" },
    ]),
  },
}));
vi.mock("../services/authApi", () => ({ authApi: {} }));
vi.mock("../components/AddressAutocomplete", () => ({ AddressAutocomplete: () => <input aria-label="Address" /> }));
vi.mock("../config/api", () => ({ apiRequest: vi.fn(async () => ({})) }));
vi.mock("../lib/analytics", () => ({ track: vi.fn() }));

function teamData() {
  return {
    team: {
      id: "t1",
      name: "Beach Co",
      ownerId: "u1",
      plan: "pro",
      effectivePlan: "pro",
      maxProperties: 10,
      propertyCount: 2,
      billingInterval: null,
      isOnTrial: false,
      trialEndsAt: null,
      billingPortalAvailable: false,
      billingTimezone: "America/Toronto",
      unitSystem: "both",
      currency: "USD",
      organizationId: "o1",
    },
    members: [
      { id: "u1", email: "owner@example.com", name: "Owner", teamRole: "owner", allowedPropertyIds: null },
      { id: "u2", email: "cleaner@example.com", name: "Cleaner", teamRole: "housekeeper", allowedPropertyIds: ["p1"] },
      { id: "u3", email: "old@example.com", name: "Old", teamRole: "member", allowedPropertyIds: null },
    ],
    invitations: [
      { id: "i1", email: "new@example.com", teamRole: "stock_manager", allowedPropertyIds: null, token: "tok-1" },
    ],
  };
}

async function openMembers() {
  const user = userEvent.setup();
  render(
    <MemoryRouter>
      <SettingsPage />
    </MemoryRouter>
  );
  await user.click(await screen.findByRole("tab", { name: /Company & Team/ }));
  await screen.findByText("Team members");
  return user;
}

beforeEach(() => {
  vi.clearAllMocks();
  teamRole = "owner";
  canManageMembers = true;
  memberships = [{ teamId: "t1", teamName: "Beach Co" }];
  getTeamMock.mockResolvedValue(teamData());
  createInvitationMock.mockResolvedValue({
    id: "i2",
    email: "hk@example.com",
    teamRole: "housekeeper",
    allowedPropertyIds: null,
    token: "tok-2",
  });
});

describe("Settings: roles", () => {
  it("shows friendly role names, with old Members as Property Managers", async () => {
    await openMembers();
    expect(screen.getByText("Housekeeper")).toBeInTheDocument();
    expect(screen.getByText("Stock Manager")).toBeInTheDocument();
    expect(screen.getByText("Property Manager")).toBeInTheDocument();
    expect(screen.queryByText("member")).not.toBeInTheDocument();
    expect(screen.queryByText(/Pages this person can open/)).not.toBeInTheDocument();
  });

  it("offers the five roles you can give someone (no Owner), each explained", async () => {
    const user = await openMembers();
    await user.click(screen.getByRole("button", { name: /Invite member/ }));
    const select = await screen.findByLabelText(/Role/);
    const labels = within(select).getAllByRole("option").map((o) => o.textContent);
    expect(labels).toEqual(["Choose a role…", "Admin", "Property Manager", "Stock Manager", "Housekeeper", "View only"]);
    // Nothing is preselected, so nobody gets access by accident.
    expect(select).toHaveValue("");
    await user.selectOptions(select, "housekeeper");
    expect(screen.getByText(/Doesn’t see prices or billing|Doesn't see prices or billing/)).toBeInTheDocument();
  });

  it("only asks about properties for roles that can be limited, and sends the role without any pages", async () => {
    const user = await openMembers();
    await user.click(screen.getByRole("button", { name: /Invite member/ }));
    await user.type(await screen.findByLabelText(/Email/), "hk@example.com");
    const select = screen.getByLabelText(/Role/);

    await user.selectOptions(select, "admin");
    expect(screen.queryByText("Only some properties?")).not.toBeInTheDocument();
    await user.selectOptions(select, "stock_manager");
    expect(screen.queryByText("Only some properties?")).not.toBeInTheDocument();

    await user.selectOptions(select, "housekeeper");
    expect(screen.getByText("Only some properties?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Beach House" }));
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Send invitation" }));

    await waitFor(() => expect(createInvitationMock).toHaveBeenCalledTimes(1));
    const payload = createInvitationMock.mock.calls[0][0];
    expect(payload).toEqual({ email: "hk@example.com", teamRole: "housekeeper", allowedPropertyIds: ["p1"] });
    expect(payload).not.toHaveProperty("allowedPages");
  });

  it("doesn't send a property limit for a role that sees every property", async () => {
    const user = await openMembers();
    await user.click(screen.getByRole("button", { name: /Invite member/ }));
    await user.type(await screen.findByLabelText(/Email/), "a@example.com");
    const select = screen.getByLabelText(/Role/);
    await user.selectOptions(select, "housekeeper");
    await user.click(screen.getByRole("button", { name: "Beach House" }));
    // Switching to a role with no limit drops the choice rather than hiding it.
    await user.selectOptions(select, "admin");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Send invitation" }));
    await waitFor(() => expect(createInvitationMock).toHaveBeenCalled());
    expect(createInvitationMock.mock.calls[0][0]).toEqual({
      email: "a@example.com",
      teamRole: "admin",
      allowedPropertyIds: null,
    });
  });

  it("edits a member's role and shows the server's reason when it can't be saved", async () => {
    const user = await openMembers();
    const row = screen.getByText("cleaner@example.com").closest("li") as HTMLElement;
    updateMemberMock.mockRejectedValueOnce(new Error("Your plan allows 5 people."));
    await user.click(within(row).getByRole("button", { name: "Edit" }));
    expect(await screen.findByRole("heading", { name: "Edit role" })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(/Role/), "viewer");
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Your plan allows 5 people.")).toBeInTheDocument();

    updateMemberMock.mockResolvedValueOnce({ id: "u2", teamRole: "viewer", allowedPropertyIds: null });
    await user.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(updateMemberMock).toHaveBeenCalledTimes(2));
    expect(updateMemberMock.mock.calls[1][1]).not.toHaveProperty("allowedPages");
    expect(updateMemberMock.mock.calls[1][1].teamRole).toBe("viewer");
  });

  it("never offers Edit or Remove on the owner or on yourself", async () => {
    await openMembers();
    const ownerRow = screen.getByText("owner@example.com").closest("li") as HTMLElement;
    expect(within(ownerRow).queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(within(ownerRow).queryByRole("button", { name: "Remove" })).not.toBeInTheDocument();
  });

  it("hides inviting and editing from roles that can't manage people", async () => {
    teamRole = "property_manager";
    canManageMembers = false;
    await openMembers();
    expect(screen.queryByRole("button", { name: /Invite member/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
  });
});

describe("Settings: teams stay out of sight until needed", () => {
  it("shows the team details straight away, with no team list or Create team, for a single team", async () => {
    await openMembers();
    expect(screen.queryByText("Create team")).not.toBeInTheDocument();
    expect(screen.queryByText(/\d+ teams/)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Back/ })).not.toBeInTheDocument();
  });

  it("still shows the teams list when someone belongs to more than one team", async () => {
    memberships = [
      { teamId: "t1", teamName: "Beach Co" },
      { teamId: "t2", teamName: "Ski Co" },
    ];
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <SettingsPage />
      </MemoryRouter>
    );
    await user.click(await screen.findByRole("tab", { name: /Company & Team/ }));
    expect((await screen.findAllByText("Create team")).length).toBeGreaterThan(0);
  });
});
