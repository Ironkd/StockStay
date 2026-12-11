import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { PricingPage } from "./PricingPage";
import type { PlansConfig } from "../types";

let signedIn = false;
let plansConfig: PlansConfig;
let plansFail = false;

vi.mock("../contexts/useAuth", () => ({
  useAuth: () => ({ user: signedIn ? { id: "u1", email: "owner@example.com" } : null }),
}));
vi.mock("../services/plansApi", () => ({
  fetchPlansConfig: vi.fn(async () => {
    if (plansFail) throw new Error("down");
    return plansConfig;
  }),
}));

function tier(id: "free" | "starter" | "pro", name: string, monthlyPrice: number, annualPrice: number, lines: string[]) {
  return {
    id,
    name,
    monthlyPrice,
    annualPrice,
    maxProperties: 1,
    maxUsers: null,
    baseMaxUsers: null,
    maxExtraUserSlots: 0,
    maxInventoryItems: null,
    maxStockLocations: 1,
    maxSupplyItems: null,
    maxSkus: null,
    features: [],
    marketingFeatures: lines,
  };
}

function LocationProbe() {
  const location = useLocation();
  return <div data-testid="location">{location.pathname + location.search}</div>;
}

function renderPage() {
  return render(
    <MemoryRouter initialEntries={["/pricing"]}>
      <Routes>
        <Route path="/pricing" element={<PricingPage />} />
        <Route path="*" element={<LocationProbe />} />
      </Routes>
    </MemoryRouter>
  );
}

beforeEach(() => {
  signedIn = false;
  plansFail = false;
  plansConfig = {
    currency: "USD",
    extraUserPrice: 7,
    trialDays: 21,
    includedInEveryPlan: ["Stock tracking across your properties", "Client billing and invoices"],
    plans: {
      free: tier("free", "Free", 0, 0, ["1 property", "No credit card required"]),
      starter: tier("starter", "Starter", 20, 200, ["4 properties", "Up to 2 extra users at $7/mo each"]),
      pro: tier("pro", "Pro", 50, 500, ["12 properties", "Shopping list"]),
    },
  };
});

describe("/pricing reads everything from the live plan config", () => {
  it("shows the config's prices, features, trial length and what every plan includes", async () => {
    renderPage();
    expect(await screen.findByText("$20")).toBeInTheDocument();
    expect(screen.getByText("$50")).toBeInTheDocument();
    expect(screen.getByText("4 properties")).toBeInTheDocument();
    expect(screen.getByText("12 properties")).toBeInTheDocument();
    expect(screen.getByText("Up to 2 extra users at $7/mo each")).toBeInTheDocument();
    expect(screen.getAllByText(/21-day free trial/).length).toBeGreaterThan(0);
    expect(screen.getByText("Every plan includes")).toBeInTheDocument();
    expect(screen.getByText("Client billing and invoices")).toBeInTheDocument();
  });

  it("the yearly toggle shows yearly prices and the saving computed from the config", async () => {
    renderPage();
    await screen.findByText("$20");
    await userEvent.click(screen.getByRole("button", { name: /^Yearly/ }));
    const starter = screen.getByRole("heading", { name: "Starter" }).closest(".pricing-card") as HTMLElement;
    expect(within(starter).getByText("$200")).toBeInTheDocument();
    // 20 x 12 = 240, minus 200 = save $40 = 2 months free
    expect(within(starter).getByText(/Save \$40, 2 months free/)).toBeInTheDocument();
    expect(screen.getByText(/Save 17%/)).toBeInTheDocument();
  });

  it("when signed out, plan buttons lead to sign up", async () => {
    renderPage();
    await screen.findByText("$20");
    await userEvent.click(screen.getByRole("button", { name: "Start with Pro" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/login?mode=signup");
  });

  it("when signed in, plan buttons open the plan picker in Settings with that plan and period chosen", async () => {
    signedIn = true;
    renderPage();
    await screen.findByText("$20");
    await userEvent.click(screen.getByRole("button", { name: /^Yearly/ }));
    await userEvent.click(screen.getByRole("button", { name: "Choose Pro" }));
    expect(screen.getByTestId("location")).toHaveTextContent("/settings?tab=billing&plan=pro&period=annual");
  });

  it("shows an error instead of stale numbers when the plans can't load", async () => {
    plansFail = true;
    renderPage();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("$18")).not.toBeInTheDocument();
  });
});
