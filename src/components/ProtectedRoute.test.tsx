import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { ProtectedRoute } from "./ProtectedRoute";

let authUser: { teamRole: string; allowedPages: string[] } | null = null;

vi.mock("../contexts/useAuth", () => ({
  useAuth: () => ({ user: authUser, isAuthenticated: Boolean(authUser), loading: false }),
}));

// The server decides which pages each role gets (server/roles.js) and sends them as allowedPages.
const PAGES: Record<string, string[]> = {
  owner: ["home", "inventory", "shopping-list", "clients", "invoices", "reports", "settings"],
  admin: ["home", "inventory", "shopping-list", "clients", "invoices", "reports", "settings"],
  property_manager: ["home", "inventory", "shopping-list", "clients", "invoices", "reports"],
  stock_manager: ["home", "inventory", "shopping-list", "reports"],
  housekeeper: ["home", "inventory"],
  viewer: ["home", "inventory", "shopping-list", "clients", "invoices", "reports"],
};

function renderAt(pageKey: string) {
  render(
    <MemoryRouter initialEntries={["/page"]}>
      <Routes>
        <Route path="/dashboard" element={<div>Home screen</div>} />
        <Route
          path="/page"
          element={
            <ProtectedRoute pageKey={pageKey}>
              <div>The page</div>
            </ProtectedRoute>
          }
        />
      </Routes>
    </MemoryRouter>
  );
}

describe("ProtectedRoute by role", () => {
  const cases: [string, string, boolean][] = [
    ["housekeeper", "inventory", true],
    ["housekeeper", "invoices", false],
    ["housekeeper", "clients", false],
    ["housekeeper", "settings", false],
    ["stock_manager", "shopping-list", true],
    ["stock_manager", "clients", false],
    ["stock_manager", "invoices", false],
    ["property_manager", "invoices", true],
    ["property_manager", "settings", false],
    ["viewer", "clients", true],
    ["viewer", "settings", false],
    ["admin", "settings", true],
    ["owner", "settings", true],
  ];

  it.each(cases)("%s opening %s: allowed = %s", (role, pageKey, allowed) => {
    authUser = { teamRole: role, allowedPages: PAGES[role] };
    renderAt(pageKey);
    if (allowed) {
      expect(screen.getByText("The page")).toBeInTheDocument();
    } else {
      expect(screen.queryByText("The page")).not.toBeInTheDocument();
      expect(screen.getByText("Home screen")).toBeInTheDocument();
    }
  });

  it("always lets anyone signed in see Home", () => {
    authUser = { teamRole: "housekeeper", allowedPages: [] };
    renderAt("home");
    expect(screen.getByText("The page")).toBeInTheDocument();
  });

  it("sends signed-out visitors to log in", () => {
    authUser = null;
    render(
      <MemoryRouter initialEntries={["/page"]}>
        <Routes>
          <Route path="/login" element={<div>Log in</div>} />
          <Route path="/page" element={<ProtectedRoute pageKey="inventory"><div>The page</div></ProtectedRoute>} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText("Log in")).toBeInTheDocument();
  });
});
