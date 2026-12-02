import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReplenishModal } from "./ReplenishModal";
import { TransferStockModal } from "./TransferStockModal";
import { ReturnStockModal } from "./ReturnStockModal";
import type { Property, Sku, StockLocation } from "../types";

const getSkusMock = vi.fn();
const listReplenishmentsMock = vi.fn();
const unrevertedMock = vi.fn();

vi.mock("../services/stockLocationsApi", () => ({
  stockLocationsApi: { getAll: vi.fn(async () => []) },
}));
vi.mock("../services/catalogueApi", () => ({
  skusApi: { getAll: (...a: unknown[]) => getSkusMock(...a) },
  supplyItemsApi: {
    getAll: vi.fn(async () => [
      { id: "i-cleaner", name: "Jug cleaner", baseUnit: { code: "ml" } },
      { id: "i-sponge", name: "Sponges", baseUnit: { code: "ea" } },
    ]),
  },
}));
vi.mock("../services/propertySupplyItemsApi", () => ({
  propertySupplyItemsApi: { listByProperty: vi.fn(async () => []), upsert: vi.fn() },
}));
vi.mock("../services/replenishmentApi", () => ({
  replenishmentApi: {
    create: vi.fn(),
    createTransfer: vi.fn(),
    createReturn: vi.fn(),
    list: (...a: unknown[]) => listReplenishmentsMock(...a),
    getReturnable: vi.fn(async () => ({ remaining: "500" })),
    listUnreverted: (...a: unknown[]) => unrevertedMock(...a),
  },
}));

const properties = [
  { id: "p1", name: "Beach House", clientId: "c1", markupPercentage: null },
  { id: "p2", name: "Mountain Cabin", clientId: "c1", markupPercentage: null },
] as unknown as Property[];

const location = {
  id: "loc-1",
  name: "Central supply",
  properties: [{ propertyId: "p1" }, { propertyId: "p2" }],
} as unknown as StockLocation;

const jugSku = {
  id: "s-jug",
  supplyItemId: "i-cleaner",
  name: "Jug cleaner (2250 ml pack)",
  brand: "Method",
  packSize: "2250",
  unitRate: "0.004",
  purchasePrice: "9",
  supplyItem: { id: "i-cleaner", name: "Jug cleaner" },
  stockOnHand: { quantity: "2", lastUnitRate: "0.004" },
} as unknown as Sku;

beforeEach(() => {
  vi.clearAllMocks();
  getSkusMock.mockResolvedValue([jugSku]);
  unrevertedMock.mockResolvedValue({ totalRemaining: "750" });
  listReplenishmentsMock.mockResolvedValue([
    {
      id: "r1",
      propertyId: "p1",
      direction: "replenish",
      createdAt: "2026-12-01T00:00:00Z",
      property: { name: "Beach House" },
      lines: [
        {
          id: "l1",
          supplyItemId: "i-cleaner",
          supplyItem: { name: "Jug cleaner" },
          baseQtyDeployed: "750",
          billBackAmount: "3.30",
        },
      ],
    },
  ]);
});

const JARGON = [/\bSKU\b/, /base qty/i, /base units?\b/i, /unreverted/i];
function expectNoJargon() {
  const text = document.body.textContent ?? "";
  for (const word of JARGON) expect(text).not.toMatch(word);
}

describe("Replenish dialog wording", () => {
  it("speaks in items and units, not SKUs and base quantities", async () => {
    const user = userEvent.setup();
    render(
      <ReplenishModal
        properties={properties}
        stockLocations={[location]}
        initialPropertyId="p1"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );
    expect(screen.getByLabelText("Item")).toBeInTheDocument();
    expect(screen.getByText("What are you sending?")).toBeInTheDocument();
    await waitFor(() => expect(getSkusMock).toHaveBeenCalled());

    const select = screen.getByLabelText("Item");
    await waitFor(() => expect(select.querySelectorAll("option").length).toBeGreaterThan(1));
    // Stock is shown in the unit people think in (ml), not "2.00 packs".
    expect(screen.getByRole("option", { name: /Jug cleaner · Method · 2,250 ml pack · 4,500 ml in stock/ })).toBeInTheDocument();

    await user.selectOptions(select, "s-jug");
    await user.type(screen.getByLabelText("How many ml?"), "750");
    expect(screen.getByText(/Uses 0\.3333 of a pack/)).toBeInTheDocument();
    expect(screen.getByText(/Estimated charge to client/)).toBeInTheDocument();
    // Money has exactly one currency sign ("$2.40", not "$$2.40").
    expect(document.body.textContent).not.toMatch(/\$\$/);
    expect(document.body.textContent).toMatch(/Est\. charge \$\d/);
    expectNoJargon();
  });

  it("asks for an item rather than a SKU when nothing was chosen", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    render(
      <ReplenishModal
        properties={properties}
        stockLocations={[location]}
        initialPropertyId="p1"
        onClose={onClose}
        onSuccess={vi.fn()}
      />
    );
    await waitFor(() => expect(getSkusMock).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: "Confirm replenish" }));
    expect(await screen.findByText("Choose at least one item and enter how many to send.")).toBeInTheDocument();
  });
});

describe("Transfer dialog wording", () => {
  it("uses plain labels and says who has how much", async () => {
    const user = userEvent.setup();
    render(
      <TransferStockModal
        properties={properties}
        stockLocations={[location]}
        initialFromPropertyId="p1"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );
    await user.selectOptions(screen.getByLabelText(/To property/), "p2");
    expect(screen.getByLabelText(/Via stock location/)).toBeInTheDocument();
    await waitFor(() => expect(getSkusMock).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByLabelText(/^Item/).querySelectorAll("option").length).toBeGreaterThan(1)
    );
    await user.selectOptions(screen.getByLabelText(/^Item/), "s-jug");

    expect(screen.getByLabelText(/How many ml to move/)).toBeInTheDocument();
    expect(await screen.findByText(/Beach House has/)).toHaveTextContent("750 ml");
    expectNoJargon();
  });

  it("explains the limit in plain words", async () => {
    const user = userEvent.setup();
    render(
      <TransferStockModal
        properties={properties}
        stockLocations={[location]}
        initialFromPropertyId="p1"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );
    await user.selectOptions(screen.getByLabelText(/To property/), "p2");
    await waitFor(() =>
      expect(screen.getByLabelText(/^Item/).querySelectorAll("option").length).toBeGreaterThan(1)
    );
    await user.selectOptions(screen.getByLabelText(/^Item/), "s-jug");
    await screen.findByText(/Beach House has/);
    await user.type(screen.getByLabelText(/How many ml to move/), "900");
    await user.click(screen.getByRole("button", { name: "Confirm transfer" }));
    expect(await screen.findByText("Only 750 ml can be moved from Beach House.")).toBeInTheDocument();
  });
});

describe("Return dialog wording", () => {
  it("talks about deliveries and what's left to return", async () => {
    const user = userEvent.setup();
    render(<ReturnStockModal propertyId="p1" onClose={vi.fn()} onSuccess={vi.fn()} />);
    expect(await screen.findByText(/Which delivery are you returning from/)).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.getByLabelText(/Which delivery/).querySelectorAll("option").length).toBeGreaterThan(1)
    );
    expect(
      screen.getByRole("option", { name: /Jug cleaner · Beach House · 750 ml left to return/ })
    ).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Which delivery/), "l1");
    expect(await screen.findByLabelText(/How many ml are you returning/)).toBeInTheDocument();
    expect(screen.getByText(/Originally sent 750 ml/)).toHaveTextContent(/500 ml can still be returned/);
    expectNoJargon();
  });

  it("has a friendly empty state", async () => {
    listReplenishmentsMock.mockResolvedValue([]);
    render(<ReturnStockModal propertyId="p1" onClose={vi.fn()} onSuccess={vi.fn()} />);
    expect(await screen.findByText("Nothing to return yet")).toBeInTheDocument();
  });
});
