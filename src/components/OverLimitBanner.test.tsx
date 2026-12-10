import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { OverLimitBanner } from "./OverLimitBanner";

vi.mock("../services/teamApi", () => ({
  teamApi: {
    getTeamLimits: vi.fn(async () => ({
      effectivePlan: "free",
      overLimit: true,
      resources: {
        supplyItems: { used: 12, max: 10, overLimit: true, atLimit: true },
        skus: { used: 16, max: 15, overLimit: true, atLimit: true },
        inventoryItems: { used: 0, max: 30, overLimit: false, atLimit: false },
      },
    })),
  },
}));

describe("OverLimitBanner wording", () => {
  it("talks about item types and brands & sizes, not SKUs", async () => {
    render(
      <MemoryRouter>
        <OverLimitBanner />
      </MemoryRouter>
    );
    const banner = await screen.findByRole("status");
    expect(banner).toHaveTextContent("item types (12/10)");
    expect(banner).toHaveTextContent("brands & sizes (16/15)");
    expect(banner.textContent).not.toMatch(/SKU|supply items|pack types/);
  });
});
