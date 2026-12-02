import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { ShoppingListPage } from "./ShoppingListPage";

const listLowStockMock = vi.fn();

vi.mock("../services/catalogueApi", () => ({
  locationSupplyThresholdsApi: { listLowStock: (...a: unknown[]) => listLowStockMock(...a) },
}));

beforeEach(() => {
  vi.clearAllMocks();
  listLowStockMock.mockResolvedValue([
    {
      id: "r1",
      stockLocationId: "loc-1",
      supplyItemId: "i1",
      reorderPoint: "10",
      reorderQuantity: "20",
      onHandBase: "2",
      suggestedBuyBase: "8",
      stockLocation: { id: "loc-1", name: "Central supply" },
      supplyItem: { id: "i1", name: "Sponges", category: "Cleaning", baseUnit: { code: "ea" } },
    },
    {
      id: "r2",
      stockLocationId: "loc-1",
      supplyItemId: "i2",
      reorderPoint: "1000",
      reorderQuantity: "3000",
      onHandBase: "250.5",
      suggestedBuyBase: "2749.5",
      stockLocation: { id: "loc-1", name: "Central supply" },
      supplyItem: { id: "i2", name: "Jug cleaner", category: "Cleaning", baseUnit: { code: "ml" } },
    },
  ]);
});

describe("ShoppingListPage wording", () => {
  it("shows quantities in readable units, not unit codes like 'ea'", async () => {
    render(
      <MemoryRouter>
        <ShoppingListPage />
      </MemoryRouter>
    );
    const sponges = (await screen.findByText("Sponges")).closest("li") as HTMLElement;
    expect(sponges).toHaveTextContent("On hand: 2 items");
    expect(sponges).toHaveTextContent("Reorder when below 10");
    expect(sponges).toHaveTextContent("Need 8 items");
    expect(sponges.textContent).not.toMatch(/\bea\b|Reorder at/);

    const jug = screen.getByText("Jug cleaner").closest("li") as HTMLElement;
    expect(jug).toHaveTextContent("On hand: 250.5 ml");
    expect(jug).toHaveTextContent("Need 2,749.5 ml");
  });
});
