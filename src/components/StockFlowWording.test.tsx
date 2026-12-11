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
const listByPropertyMock = vi.fn();
const createTransferMock = vi.fn();
const createReturnMock = vi.fn();
const getReturnableMock = vi.fn();

// Signed in as someone who can see prices (Housekeepers don't, and have their own test below).
let permissions: Record<string, boolean> = { canSeeMoney: true };
vi.mock("../contexts/useAuth", () => ({
  useAuth: () => ({ user: { id: "u1", teamRole: "owner", permissions }, canWrite: true }),
}));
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
  propertySupplyItemsApi: { listByProperty: (...a: unknown[]) => listByPropertyMock(...a), upsert: vi.fn() },
}));
vi.mock("../services/replenishmentApi", () => ({
  replenishmentApi: {
    create: vi.fn(),
    createTransfer: (...a: unknown[]) => createTransferMock(...a),
    createReturn: (...a: unknown[]) => createReturnMock(...a),
    list: (...a: unknown[]) => listReplenishmentsMock(...a),
    getReturnable: (...a: unknown[]) => getReturnableMock(...a),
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
  permissions = { canSeeMoney: true };
  getSkusMock.mockResolvedValue([jugSku]);
  listByPropertyMock.mockResolvedValue([]);
  createTransferMock.mockResolvedValue({});
  createReturnMock.mockResolvedValue({});
  getReturnableMock.mockResolvedValue({ remaining: "500" });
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

// Retired terms: the app now says "send stock", "storage location", "in stock", "low-stock alert", "not yet invoiced".
const JARGON = [
  /\bSKU\b/,
  /base qty/i,
  /base units?\b/i,
  /unreverted/i,
  /replenish/i,
  /unbilled/i,
  /stock location/i,
  /on hand/i,
  /reorder/i,
];
function expectNoJargon() {
  const text = document.body.textContent ?? "";
  for (const word of JARGON) expect(text).not.toMatch(word);
}

describe("Send stock dialog wording", () => {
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
    await user.type(screen.getByLabelText("How many?"), "750");
    // The box says what it counts, so "750" can't be mistaken for litres, bottles or packs.
    expect(screen.getByText("ml")).toBeInTheDocument();
    expect(screen.getByText(/Counted in millilitres\. One pack is 2,250 ml in total\. That’s 0\.33 of a pack\./)).toBeInTheDocument();
    expect(screen.getByText(/Uses 0\.33 of a pack/)).toBeInTheDocument();
    expect(screen.getByText(/Estimated charge to client/)).toBeInTheDocument();
    // Money has exactly one currency sign ("$2.40", not "$$2.40").
    expect(document.body.textContent).not.toMatch(/\$\$/);
    expect(document.body.textContent).toMatch(/Est\. charge \$\d/);
    expectNoJargon();
  });

  it("shows no prices or estimated charge to someone who can't see money (Housekeeper)", async () => {
    permissions = { canSeeMoney: false };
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
    await waitFor(() => expect(getSkusMock).toHaveBeenCalled());
    const select = screen.getByLabelText("Item");
    await waitFor(() => expect(select.querySelectorAll("option").length).toBeGreaterThan(1));
    await user.selectOptions(select, "s-jug");
    await user.type(screen.getByLabelText("How many?"), "750");
    expect(screen.getByText(/Uses 0\.33 of a pack/)).toBeInTheDocument();
    expect(screen.queryByText(/Estimated charge to client/)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Est\. charge/);
    expect(document.body.textContent).not.toMatch(/No price yet/);
    expect(document.body.textContent).not.toMatch(/markup/i);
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
    await user.click(screen.getByRole("button", { name: "Send stock" }));
    expect(await screen.findByText("Choose at least one item and enter how many to send.")).toBeInTheDocument();
  });

  it("uses everyday words for the title, the location and the markup", async () => {
    render(
      <ReplenishModal
        properties={properties}
        stockLocations={[location]}
        initialPropertyId="p1"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );
    expect(screen.getByText("Send stock to a property")).toBeInTheDocument();
    expect(screen.getByLabelText(/Send from/)).toBeInTheDocument();
    expect(screen.getByText(/Markup is the percentage added to what you paid/)).toBeInTheDocument();
    expectNoJargon();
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
    expect(screen.getByLabelText(/Moving through/)).toBeInTheDocument();
    await waitFor(() => expect(getSkusMock).toHaveBeenCalled());
    await waitFor(() =>
      expect(screen.getByLabelText(/^Item/).querySelectorAll("option").length).toBeGreaterThan(1)
    );
    await user.selectOptions(screen.getByLabelText(/^Item/), "s-jug");

    expect(screen.getByLabelText(/How many to move/)).toBeInTheDocument();
    expect(screen.getByText(/Counted in millilitres/)).toBeInTheDocument();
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
    await user.type(screen.getByLabelText(/How many to move/), "900");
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
    expect(await screen.findByLabelText(/How many are you returning/)).toBeInTheDocument();
    expect(screen.getByText(/Counted in millilitres/)).toBeInTheDocument();
    expect(screen.getByText(/Originally sent 750 ml/)).toHaveTextContent(/500 ml can still be returned/);
    expectNoJargon();
  });

  it("has a friendly empty state", async () => {
    listReplenishmentsMock.mockResolvedValue([]);
    render(<ReturnStockModal propertyId="p1" onClose={vi.fn()} onSuccess={vi.fn()} />);
    expect(await screen.findByText("Nothing to return yet")).toBeInTheDocument();
  });
});

describe("Replenish: usual items and counted items", () => {
  const spongeSku = {
    id: "s-sponge",
    supplyItemId: "i-sponge",
    name: "Sponges (pack of 24)",
    brand: null,
    packSize: "24",
    unitRate: "0.5",
    purchasePrice: "12",
    supplyItem: { id: "i-sponge", name: "Sponges" },
    stockOnHand: { quantity: "3", lastUnitRate: "0.5" },
  } as unknown as Sku;

  it("lists this property's usual items first, then everything else", async () => {
    getSkusMock.mockResolvedValue([jugSku, spongeSku]);
    listByPropertyMock.mockResolvedValue([{ supplyItemId: "i-sponge" }]);
    render(
      <ReplenishModal
        properties={properties}
        stockLocations={[location]}
        initialPropertyId="p1"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );
    const select = screen.getByLabelText("Item") as HTMLSelectElement;
    await waitFor(() => expect(select.querySelectorAll("option").length).toBeGreaterThan(2));
    const groups = [...select.querySelectorAll("optgroup")].map((g) => ({
      label: g.getAttribute("label"),
      options: [...g.querySelectorAll("option")].map((o) => o.textContent),
    }));
    expect(groups[0].label).toBe("Usual items for this property");
    expect(groups[0].options[0]).toMatch(/Sponges/);
    expect(groups[1].label).toBe("Other items");
    expect(groups[1].options[0]).toMatch(/Jug cleaner/);
  });

  it("says which usual items aren't listed because there's no stock of them here", async () => {
    getSkusMock.mockResolvedValue([jugSku]);
    listByPropertyMock.mockResolvedValue([
      { supplyItemId: "i-cleaner", supplyItem: { name: "Jug cleaner" } },
      { supplyItemId: "i-bars", supplyItem: { name: "Bar soap" } },
      { supplyItemId: "i-wash", supplyItem: { name: "Body wash" } },
    ]);
    render(
      <ReplenishModal
        properties={properties}
        stockLocations={[location]}
        initialPropertyId="p1"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );
    const note = await screen.findByTestId("usual-out-of-stock");
    expect(note).toHaveTextContent("Not in stock at Central supply right now, so not listed: Bar soap, Body wash.");
    expect(note.textContent).not.toMatch(/Jug cleaner/); // that one is in stock and offered
  });

  it("doesn't mention missing usual items when all of them are available", async () => {
    getSkusMock.mockResolvedValue([jugSku]);
    listByPropertyMock.mockResolvedValue([{ supplyItemId: "i-cleaner", supplyItem: { name: "Jug cleaner" } }]);
    render(
      <ReplenishModal
        properties={properties}
        stockLocations={[location]}
        initialPropertyId="p1"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );
    await waitFor(() => expect(screen.getByLabelText("Item").querySelectorAll("option").length).toBeGreaterThan(1));
    expect(screen.queryByTestId("usual-out-of-stock")).not.toBeInTheDocument();
  });

  it("explains counted items: a 1 means one single item, and what a pack holds", async () => {
    const user = userEvent.setup();
    getSkusMock.mockResolvedValue([spongeSku]);
    render(
      <ReplenishModal
        properties={properties}
        stockLocations={[location]}
        initialPropertyId="p1"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );
    const select = screen.getByLabelText("Item");
    await waitFor(() => expect(select.querySelectorAll("option").length).toBeGreaterThan(1));
    expect(screen.getByText("Choose an item first.")).toBeInTheDocument();
    await user.selectOptions(select, "s-sponge");
    expect(screen.getByText("Counted as single items. Each pack holds 24.")).toBeInTheDocument();
    expect(screen.getByText("items")).toBeInTheDocument();
  });

  it("no longer points at menus that don't exist ('Add new', 'property tab')", async () => {
    const noClient = [{ ...properties[0], clientId: null }] as unknown as Property[];
    render(
      <ReplenishModal
        properties={noClient}
        stockLocations={[]}
        initialPropertyId="p1"
        onClose={vi.fn()}
        onSuccess={vi.fn()}
      />
    );
    expect(document.body.textContent).not.toMatch(/Add new|property tab/);
    expect(screen.getByText(/Add one in its Settings/)).toBeInTheDocument();
  });
});

describe("'All' buttons send the exact remainder", () => {
  it("Move all fills the rounded number but sends the exact amount", async () => {
    const user = userEvent.setup();
    unrevertedMock.mockResolvedValue({ totalRemaining: "0.333333" });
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
    await user.click(await screen.findByRole("button", { name: "Move all" }));
    expect(screen.getByLabelText(/How many to move/)).toHaveValue(0.33);

    await user.click(screen.getByRole("button", { name: "Confirm transfer" }));
    await waitFor(() => expect(createTransferMock).toHaveBeenCalledOnce());
    expect(createTransferMock.mock.calls[0][0].baseQty).toBeCloseTo(0.333333, 6);
  });

  it("typing a number after Move all uses what was typed", async () => {
    const user = userEvent.setup();
    unrevertedMock.mockResolvedValue({ totalRemaining: "750" });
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
    await user.click(await screen.findByRole("button", { name: "Move all" }));
    const box = screen.getByLabelText(/How many to move/);
    await user.clear(box);
    await user.type(box, "100");
    await user.click(screen.getByRole("button", { name: "Confirm transfer" }));
    await waitFor(() => expect(createTransferMock).toHaveBeenCalledOnce());
    expect(createTransferMock.mock.calls[0][0].baseQty).toBe(100);
  });

  it("Return all sends the exact remainder even when the box shows a rounded value", async () => {
    const user = userEvent.setup();
    getReturnableMock.mockResolvedValue({ remaining: "0.333333" });
    render(<ReturnStockModal propertyId="p1" onClose={vi.fn()} onSuccess={vi.fn()} />);
    await waitFor(() =>
      expect(screen.getByLabelText(/Which delivery/).querySelectorAll("option").length).toBeGreaterThan(1)
    );
    await user.selectOptions(screen.getByLabelText(/Which delivery/), "l1");
    await user.click(await screen.findByRole("button", { name: /Return all \(0\.33 ml\)/ }));
    expect(screen.getByLabelText(/How many are you returning/)).toHaveValue(0.33);

    await user.click(screen.getByRole("button", { name: "Confirm return" }));
    await waitFor(() => expect(createReturnMock).toHaveBeenCalledOnce());
    expect(createReturnMock.mock.calls[0][0].baseQty).toBeCloseTo(0.333333, 6);
    expect(createReturnMock.mock.calls[0][0].reversesLineId).toBe("l1");
  });
});

