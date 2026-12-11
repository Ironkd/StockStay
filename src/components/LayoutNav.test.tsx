import { describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { Layout } from "./Layout";

let teamRole = "owner";
let allowedPages: string[] = [];
const memberships: unknown[] = [];

vi.mock("../contexts/useAuth", () => ({
  useAuth: () => ({
    user: { id: "u1", email: "a@example.com", name: "A", teamId: "t1", teamRole, allowedPages, memberships },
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
vi.mock("../config/api", () => ({ apiRequest: vi.fn(), invalidateApiCache: vi.fn() }));
vi.mock("../services/contactApi", () => ({ CONTACT_SENT_MESSAGE: "ok", sendContactMessage: vi.fn() }));
vi.mock("../lib/analytics", () => ({ track: vi.fn() }));
vi.mock("./OverLimitBanner", () => ({ OverLimitBanner: () => null }));

async function navLabels(role: string, pages: string[]) {
  teamRole = role;
  allowedPages = pages;
  const { unmount } = render(
    <MemoryRouter>
      <Layout>
        <div>child</div>
      </Layout>
    </MemoryRouter>
  );
  const names = ["Home", "Stock", "Properties", "Clients", "Shopping List", "Billing", "Reports"];
  await waitFor(() => expect(screen.getAllByRole("link", { name: /Home/ }).length).toBeGreaterThan(0));
  const visible = names.filter((n) => screen.queryAllByRole("link", { name: new RegExp(`^${n}$`) }).length > 0);
  unmount();
  return visible;
}

describe("Navigation follows the role's pages", () => {
  it("Housekeeper: Home, Stock and Properties only", async () => {
    expect(await navLabels("housekeeper", ["home", "inventory"])).toEqual(["Home", "Stock", "Properties"]);
  });

  it("Stock Manager: no Clients or Billing", async () => {
    expect(await navLabels("stock_manager", ["home", "inventory", "shopping-list", "reports"])).toEqual([
      "Home",
      "Stock",
      "Properties",
      "Shopping List",
      "Reports",
    ]);
  });

  it("Property Manager: everything except Settings", async () => {
    expect(
      await navLabels("property_manager", ["home", "inventory", "shopping-list", "clients", "invoices", "reports"])
    ).toEqual(["Home", "Stock", "Properties", "Clients", "Shopping List", "Billing", "Reports"]);
  });
});
