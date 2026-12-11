import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Link } from "react-router-dom";
import { Layout } from "../Layout";
import type { OnboardingState } from "../../types";

/** The list and wizard in the app shell: every tab, own role's steps, invited people, remembered dismissal. */

const getMock = vi.fn();
const dismissMock = vi.fn();
const wizardDoneMock = vi.fn();
vi.mock("../../services/onboardingApi", () => ({
  onboardingApi: {
    get: () => getMock(),
    dismiss: () => dismissMock(),
    wizardDone: () => wizardDoneMock(),
    setup: vi.fn(),
  },
}));

vi.mock("../../contexts/useAuth", () => ({
  useAuth: () => ({
    user: { id: "u1", email: "a@b.test", name: "Alex", teamId: "t1", teamRole: "owner", memberships: [] },
    logout: vi.fn(),
    switchTeam: vi.fn(),
  }),
}));
vi.mock("../../services/teamApi", () => ({
  teamApi: {
    getTeamName: vi.fn(async () => ({ name: "Test Team" })),
    getTeamLimits: vi.fn(async () => ({ effectivePlan: "pro", resources: { supplyItems: { used: 0, max: null } } })),
  },
}));
vi.mock("../../services/stockLocationsApi", () => ({
  unitsOfMeasureApi: { getAll: vi.fn(async () => []) },
}));
vi.mock("../../config/api", () => ({ apiRequest: vi.fn(), invalidateApiCache: vi.fn() }));
vi.mock("../../services/contactApi", () => ({ CONTACT_SENT_MESSAGE: "", sendContactMessage: vi.fn() }));
vi.mock("../../lib/analytics", () => ({ track: vi.fn() }));
vi.mock("../OverLimitBanner", () => ({ OverLimitBanner: () => null }));

const state = (over: Partial<OnboardingState> = {}): OnboardingState => ({
  steps: [
    { id: "property", label: "Add your first property", hint: "h", to: "/properties", done: true },
    { id: "items", label: "Add the items you stock", hint: "h", to: "/stock", done: false },
  ],
  doneCount: 1,
  allDone: false,
  dismissed: false,
  showWizard: false,
  ...over,
});

const renderLayout = (path = "/stock") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Layout>
        <p>page body</p>
        <Link to="/clients">go to clients</Link>
      </Layout>
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  getMock.mockResolvedValue(state());
  dismissMock.mockResolvedValue({ dismissed: true });
  wizardDoneMock.mockResolvedValue({ done: true });
});

describe("Getting started in the app shell", () => {
  it("shows on tabs other than Home, and stays after you move to another tab", async () => {
    const user = userEvent.setup();
    renderLayout("/stock");
    expect(await screen.findByRole("region", { name: "Getting started" })).toBeInTheDocument();
    expect(screen.getByText("1 of 2 done")).toBeInTheDocument();

    await user.click(screen.getByRole("link", { name: "go to clients" }));
    expect(screen.getByRole("region", { name: "Getting started" })).toBeInTheDocument();
    // Moving to another page checks again, so steps tick without a reload.
    await waitFor(() => expect(getMock.mock.calls.length).toBeGreaterThanOrEqual(2));
  });

  it("ticks a step soon after something is saved anywhere in the app", async () => {
    renderLayout("/stock");
    await screen.findByText("1 of 2 done");
    getMock.mockResolvedValue(
      state({
        steps: state().steps.map((s) => ({ ...s, done: true })),
        doneCount: 2,
        allDone: true,
      })
    );
    act(() => {
      window.dispatchEvent(new Event("data-changed"));
    });
    expect(await screen.findByText("You’re all set", {}, { timeout: 2000 })).toBeInTheDocument();
  });

  it("Dismiss hides it at once and tells the server so it stays hidden", async () => {
    const user = userEvent.setup();
    renderLayout("/stock");
    await user.click(await screen.findByRole("button", { name: "Dismiss" }));
    expect(screen.queryByRole("region", { name: "Getting started" })).not.toBeInTheDocument();
    expect(dismissMock).toHaveBeenCalledTimes(1);
  });

  it("doesn't show when this person already dismissed it", async () => {
    getMock.mockResolvedValue(state({ dismissed: true }));
    renderLayout("/stock");
    await waitFor(() => expect(getMock).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Getting started" })).not.toBeInTheDocument();
  });

  it("closes a list that is already complete the first time it is seen (joined a finished team)", async () => {
    getMock.mockResolvedValue(
      state({
        steps: state().steps.map((s) => ({ ...s, done: true })),
        doneCount: 2,
        allDone: true,
      })
    );
    renderLayout("/stock");
    await waitFor(() => expect(dismissMock).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole("region", { name: "Getting started" })).not.toBeInTheDocument();
  });

  it("shows an invited Housekeeper only the step they can do, and never the wizard", async () => {
    getMock.mockResolvedValue(
      state({
        steps: [{ id: "send", label: "Send stock to a property", hint: "h", to: "/properties", done: false }],
        doneCount: 0,
        showWizard: false,
      })
    );
    renderLayout("/stock");
    expect(await screen.findByText("0 of 1 done")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Next: Send stock to a property/ })).toBeInTheDocument();
    expect(screen.queryByText(/Add your first property/)).not.toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows nothing for a role with no steps (View only)", async () => {
    getMock.mockResolvedValue(state({ steps: [], doneCount: 0 }));
    renderLayout("/stock");
    await waitFor(() => expect(getMock).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Getting started" })).not.toBeInTheDocument();
  });

  it("shows nothing, and no error, if the list can't load", async () => {
    getMock.mockRejectedValue(new Error("offline"));
    renderLayout("/stock");
    await waitFor(() => expect(getMock).toHaveBeenCalled());
    expect(screen.queryByRole("region", { name: "Getting started" })).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("page body")).toBeInTheDocument();
  });
});

describe("Setup wizard in the app shell", () => {
  it("opens for a new owner, and 'Skip setup' is remembered", async () => {
    const user = userEvent.setup();
    getMock.mockResolvedValue(state({ showWizard: true, steps: [], doneCount: 0 }));
    renderLayout("/dashboard");
    expect(await screen.findByRole("heading", { name: "Let’s set up your first property" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /Skip setup/ }));
    expect(wizardDoneMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closing with Escape hides it for this visit without remembering", async () => {
    const user = userEvent.setup();
    getMock.mockResolvedValue(state({ showWizard: true }));
    renderLayout("/dashboard");
    await screen.findByRole("heading", { name: "Let’s set up your first property" });
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(wizardDoneMock).not.toHaveBeenCalled();
    // Moving around doesn't bring it straight back.
    await user.click(screen.getByRole("link", { name: "go to clients" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("isn't offered when the server says not to (invited people, or already done)", async () => {
    getMock.mockResolvedValue(state({ showWizard: false }));
    renderLayout("/dashboard");
    await screen.findByRole("region", { name: "Getting started" });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
