import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { Layout } from "../components/Layout";

vi.mock("../contexts/useAuth", () => ({
  useAuth: () => ({
    user: {
      id: "u1",
      email: "owner@example.com",
      name: "Owner",
      teamId: "t1",
      teamRole: "owner",
      memberships: [],
    },
    login: vi.fn(),
    logout: vi.fn(),
    isAuthenticated: true,
    loading: false,
    canWrite: true,
    updateUser: vi.fn(),
    refreshUser: vi.fn(),
    switchTeam: vi.fn(),
  }),
}));

vi.mock("../services/teamApi", () => ({
  teamApi: {
    getTeamName: vi.fn(async () => ({ name: "Test Team" })),
    getTeamLimits: vi.fn(async () => ({ effectivePlan: "pro" })),
  },
}));

vi.mock("../config/api", () => ({
  apiRequest: vi.fn(),
  invalidateApiCache: vi.fn(),
}));

const sendContactMessageMock = vi.fn();
vi.mock("../services/contactApi", () => ({
  CONTACT_SENT_MESSAGE: "Message sent. We'll get back to you soon.",
  sendContactMessage: (...args: unknown[]) => sendContactMessageMock(...args),
}));

vi.mock("../lib/analytics", () => ({
  track: vi.fn(),
}));

vi.mock("./OverLimitBanner", () => ({
  OverLimitBanner: () => null,
}));

describe("E1-10 Layout Send feedback + legal links", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("opens feedback modal and links to Terms/Privacy", async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter>
        <Layout>
          <div>child</div>
        </Layout>
      </MemoryRouter>
    );

    expect(screen.getByRole("link", { name: /Terms/i })).toHaveAttribute("href", "/terms");
    expect(screen.getByRole("link", { name: /Privacy/i })).toHaveAttribute("href", "/privacy");

    await user.click(screen.getByRole("button", { name: /Send feedback/i }));
    expect(await screen.findByRole("heading", { name: /Send feedback/i })).toBeInTheDocument();
    expect(screen.getByDisplayValue("owner@example.com")).toBeInTheDocument();
  });

  const openFeedbackAndWrite = async (user: ReturnType<typeof userEvent.setup>) => {
    render(
      <MemoryRouter>
        <Layout>
          <div>child</div>
        </Layout>
      </MemoryRouter>
    );
    await user.click(screen.getByRole("button", { name: /Send feedback/i }));
    await user.type(await screen.findByLabelText(/^Message/), "Please add dark mode");
  };

  it("tells the sender their feedback was sent", async () => {
    const user = userEvent.setup();
    sendContactMessageMock.mockResolvedValue(undefined);
    await openFeedbackAndWrite(user);
    await user.click(screen.getByRole("button", { name: /^Send$|Send message/i }));

    expect(await screen.findByText("Message sent. We'll get back to you soon.")).toBeInTheDocument();
    expect(sendContactMessageMock).toHaveBeenCalledWith({
      name: "Owner",
      email: "owner@example.com",
      message: "Please add dark mode",
    });
  });

  it("shows a clear error, and keeps what they typed, when the feedback couldn't be sent", async () => {
    const user = userEvent.setup();
    sendContactMessageMock.mockRejectedValue(
      new Error("We couldn't send your message right now. Please try again in a little while.")
    );
    await openFeedbackAndWrite(user);
    await user.click(screen.getByRole("button", { name: /^Send$|Send message/i }));

    expect(await screen.findByText(/couldn't send your message right now/i)).toBeInTheDocument();
    expect(screen.queryByText(/Message sent/i)).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Message/)).toHaveValue("Please add dark mode");
  });

  it.each([
    ["/properties/property-1", "Properties"],
    ["/stock/location-1", "Stock"],
    ["/billing/invoice-1", "Billing"],
  ])("keeps the %s parent section active on a nested route", async (path, label) => {
    render(
      <MemoryRouter initialEntries={[path]}>
        <Layout>
          <div>child</div>
        </Layout>
      </MemoryRouter>
    );

    const sectionLink = await screen.findByRole("link", {
      name: new RegExp(`^${label}$`),
    });
    expect(sectionLink).toHaveClass("active");
  });
});
