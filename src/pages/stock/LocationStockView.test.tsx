import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { LocationStockView } from "./LocationStockView";
import type {
  LocationSupplyThreshold,
  Sku,
  StockLocation,
  SupplyItem,
  UnitOfMeasure,
} from "../../types";

const getItemsMock = vi.fn();
const getSkusMock = vi.fn();
const getThresholdsMock = vi.fn();
const getTransactionsMock = vi.fn();
const adjustMock = vi.fn();
let canWrite = true;

vi.mock("../../services/catalogueApi", () => ({
  supplyItemsApi: {
    getAll: (...a: unknown[]) => getItemsMock(...a),
    create: vi.fn(),
    createBulk: vi.fn(),
    update: vi.fn(),
  },
  skusApi: {
    getAll: (...a: unknown[]) => getSkusMock(...a),
    create: vi.fn(),
    update: vi.fn(),
    adjust: (...a: unknown[]) => adjustMock(...a),
  },
  locationSupplyThresholdsApi: {
    listByLocation: (...a: unknown[]) => getThresholdsMock(...a),
    upsert: vi.fn(),
  },
  stockTransactionsApi: { getAll: (...a: unknown[]) => getTransactionsMock(...a) },
  stockIntakeApi: { receive: vi.fn() },
}));

vi.mock("../../services/teamApi", () => ({
  teamApi: {
    getTeamLimits: vi.fn(async () => ({
      resources: { supplyItems: { used: 0, max: null, overLimit: false, atLimit: false } },
    })),
  },
}));

vi.mock("../../contexts/useAuth", () => ({
  useAuth: () => ({ canWrite }),
}));

vi.mock("../../contexts/useToast", () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

const eachUnit = { id: "uom_ea", code: "ea", name: "Each", dimension: "count" } as UnitOfMeasure;
const mlUnit = { id: "uom_ml", code: "ml", name: "Millilitre", dimension: "volume" } as UnitOfMeasure;

const location: StockLocation = {
  id: "loc-1",
  teamId: "t1",
  name: "Central supply",
  address: "1 Main St",
  tags: [],
  visibleCategories: null,
  showUncategorized: true,
  archivedAt: null,
  createdAt: "",
  updatedAt: "",
};

function item(id: string, name: string, category: string, unit = eachUnit): SupplyItem {
  return {
    id,
    teamId: "t1",
    name,
    category,
    baseUnitId: unit.id,
    baseUnit: unit,
    defaultReorderPoint: "0",
    defaultReorderQuantity: "0",
    archivedAt: null,
    createdAt: "",
    updatedAt: "",
  } as SupplyItem;
}

function sku(id: string, itemId: string, packSize: number, qty: number, price: string | null): Sku {
  return {
    id,
    supplyItemId: itemId,
    name: `${id} name`,
    supplier: null,
    packSize: String(packSize),
    purchasePrice: price,
    unitRate: price == null ? null : String(Number(price) / packSize),
    stockOnHand: { id: `soh-${id}`, skuId: id, stockLocationId: "loc-1", quantity: String(qty) },
    stockOnHands: [],
  } as unknown as Sku;
}

const items = [
  item("i-sponge", "Sponges", "Cleaning"),
  item("i-bleach", "Bleach", "Cleaning", mlUnit),
  item("i-pods", "Coffee pods", "Kitchen"),
  item("i-misc", "Mystery item", ""),
];
const skus = [
  sku("s-sponge", "i-sponge", 10, 3, "2.0000"),
  sku("s-pods", "i-pods", 50, 1, null), // never priced
];
const thresholds = [
  { id: "t1", stockLocationId: "loc-1", supplyItemId: "i-sponge", reorderPoint: "40", reorderQuantity: "100" },
] as LocationSupplyThreshold[];

function renderView(path = "/stock/loc-1") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <LocationStockView
        location={location}
        locations={[location]}
        units={[eachUnit, mlUnit]}
        onLocationsChanged={async () => [location]}
      />
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  canWrite = true;
  getItemsMock.mockResolvedValue(items);
  getSkusMock.mockResolvedValue(skus);
  getThresholdsMock.mockResolvedValue(thresholds);
  getTransactionsMock.mockResolvedValue([]);
});

describe("LocationStockView (single screen)", () => {
  it("shows catalogue and on-hand together, grouped by category, with no tabs", async () => {
    renderView();
    expect(await screen.findByText("Sponges")).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(screen.queryByRole("tablist")).not.toBeInTheDocument();

    for (const heading of ["Cleaning", "Kitchen", "Uncategorized Items"]) {
      expect(screen.getByRole("heading", { name: heading })).toBeInTheDocument();
    }
    // Items with no stock here still appear, marked as such.
    expect(screen.getAllByText("Not stocked yet")).toHaveLength(2);
    // Stocked item shows base units and pack breakdown.
    expect(screen.getByText(/30 items/)).toBeInTheDocument();
    expect(screen.getByText(/3 × pack of 10/)).toBeInTheDocument();
  });

  it("flags items at or below their reorder point and can filter to them", async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText("Sponges");
    expect(screen.getByText("Low")).toBeInTheDocument(); // 30 on hand <= reorder at 40

    await user.click(screen.getByRole("checkbox", { name: /Low stock only/ }));
    expect(screen.getByText("Sponges")).toBeInTheDocument();
    expect(screen.queryByText("Bleach")).not.toBeInTheDocument();
  });

  it("searches by name and offers to add a missing item", async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText("Sponges");

    await user.type(screen.getByRole("searchbox", { name: "Search items" }), "bleach");
    expect(screen.getByText("Bleach")).toBeInTheDocument();
    expect(screen.queryByText("Sponges")).not.toBeInTheDocument();

    await user.clear(screen.getByRole("searchbox", { name: "Search items" }));
    await user.type(screen.getByRole("searchbox", { name: "Search items" }), "zzz");
    await user.click(screen.getByRole("button", { name: "Add “zzz” as a new item" }));
    expect(screen.getByRole("dialog", { name: "Add item" })).toBeInTheDocument();
    expect(screen.getByLabelText(/Name/)).toHaveValue("zzz");
  });

  it("expands an item to show its packs, with a clear 'No price yet' state", async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText("Coffee pods");

    await user.click(screen.getByRole("button", { name: /Coffee pods, show packs/ }));
    expect(screen.getByText("pack of 50")).toBeInTheDocument();
    expect(screen.getByText("No price yet")).toBeInTheDocument();
  });

  it("opens Activity from the menu with a single request for the location", async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText("Sponges");

    await user.click(screen.getByText("More"));
    await user.click(screen.getByRole("menuitem", { name: "Activity" }));

    const dialog = await screen.findByRole("dialog", { name: /Activity/ });
    expect(within(dialog).getByText("No activity yet")).toBeInTheDocument();
    expect(getTransactionsMock).toHaveBeenCalledTimes(1);
    expect(getTransactionsMock).toHaveBeenCalledWith({ stockLocationId: "loc-1", limit: 200 });
  });

  it("opens the receive grid from the deep link used by the Home checklist", async () => {
    renderView("/stock/loc-1?receive=1");
    expect(await screen.findByRole("dialog", { name: /Receive stock/ })).toBeInTheDocument();
  });

  it("hides write actions from read-only users", async () => {
    canWrite = false;
    renderView();
    await screen.findByText("Sponges");
    expect(screen.queryByRole("button", { name: "Receive stock" })).not.toBeInTheDocument();
    expect(screen.queryByText("Add item")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Receive" })).not.toBeInTheDocument();
  });

  it("guides a brand-new team to common items", async () => {
    getItemsMock.mockResolvedValue([]);
    getSkusMock.mockResolvedValue([]);
    getThresholdsMock.mockResolvedValue([]);
    const user = userEvent.setup();
    renderView();

    expect(await screen.findByText("Let’s stock this location")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Start with common items" }));
    expect(await screen.findByRole("dialog", { name: "Add common items" })).toBeInTheDocument();
  });

  it("shows a retry state when loading fails instead of an empty list", async () => {
    getItemsMock.mockRejectedValueOnce(new Error("boom"));
    renderView();
    expect(await screen.findByText("Couldn’t load your stock")).toBeInTheDocument();
    expect(screen.getByText("boom")).toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.getByText("Sponges")).toBeInTheDocument());
  });

  it("keeps brands of the same size apart, each with its own stock", async () => {
    getSkusMock.mockResolvedValue([
      { ...sku("s-k", "i-sponge", 40, 2, "25.0000"), brand: "Kirkland" },
      { ...sku("s-c", "i-sponge", 40, 3, "30.0000"), brand: "Cashmere" },
    ]);
    const user = userEvent.setup();
    renderView();
    await screen.findByText("Sponges");

    // Collapsed summary names how many packs, not a merged guess.
    expect(screen.getByText(/2 packs/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: /Sponges, show packs/ }));
    const rows = screen.getAllByRole("row").map((r) => r.textContent ?? "");
    const kirkland = rows.find((r) => r.includes("Kirkland · pack of 40"));
    const cashmere = rows.find((r) => r.includes("Cashmere · pack of 40"));
    expect(kirkland).toMatch(/2 packs/);
    expect(cashmere).toMatch(/3 packs/);
    // Sorted by brand.
    expect(rows.indexOf(cashmere!)).toBeLessThan(rows.indexOf(kirkland!));
  });

  it("lets you correct a count from the pack row, and refreshes afterwards", async () => {
    adjustMock.mockResolvedValue({});
    const user = userEvent.setup();
    renderView();
    await screen.findByText("Sponges");
    await user.click(screen.getByRole("button", { name: /Sponges, show packs/ }));

    await user.click(screen.getByRole("button", { name: "Adjust pack of 10" }));
    const dialog = await screen.findByRole("dialog", { name: /Adjust stock · Sponges/ });
    await user.type(within(dialog).getByLabelText(/How many packs are there now/), "2");
    await user.click(within(dialog).getByRole("button", { name: "Update stock" }));

    await waitFor(() =>
      expect(adjustMock).toHaveBeenCalledWith("s-sponge", {
        stockLocationId: "loc-1",
        quantityDelta: -1,
        reason: "Recounted the shelf",
      })
    );
    await waitFor(() => expect(screen.queryByRole("dialog", { name: /Adjust stock/ })).not.toBeInTheDocument());
    // Reloaded the list after saving.
    expect(getSkusMock.mock.calls.length).toBeGreaterThan(1);
  });

  it("offers Adjust stock in the item menu only when there is stock", async () => {
    const user = userEvent.setup();
    renderView();
    await screen.findByText("Sponges");
    await user.click(document.querySelector('summary[aria-label="Actions for Sponges"]')!);
    expect(screen.getAllByRole("menuitem", { name: "Adjust stock" }).length).toBe(1);

    await user.click(document.querySelector('summary[aria-label="Actions for Bleach"]')!);
    // Bleach has no stock here, so it has no Adjust entry.
    const bleachMenu = document.querySelector('summary[aria-label="Actions for Bleach"]')!.parentElement!;
    expect(within(bleachMenu as HTMLElement).queryByRole("menuitem", { name: "Adjust stock" })).not.toBeInTheDocument();
  });

  it("hides Adjust from read-only users", async () => {
    canWrite = false;
    const user = userEvent.setup();
    renderView();
    await screen.findByText("Sponges");
    await user.click(screen.getByRole("button", { name: /Sponges, show packs/ }));
    expect(screen.queryByRole("button", { name: /Adjust/ })).not.toBeInTheDocument();
  });
});
