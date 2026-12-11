import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { BulkReceiveModal } from "./BulkReceiveModal";
import { ApiError } from "../../config/api";
import type { Sku, SupplyItem, UnitOfMeasure } from "../../types";

const getAllSkusMock = vi.fn();
const receiveMock = vi.fn();

vi.mock("../../services/catalogueApi", () => ({
  skusApi: { getAll: (...a: unknown[]) => getAllSkusMock(...a) },
  stockIntakeApi: { receive: (...a: unknown[]) => receiveMock(...a) },
  supplyItemsApi: { create: vi.fn() },
}));

const LOCATION = "loc-1";

const eachUnit = { id: "uom_ea", code: "ea", name: "Each" } as UnitOfMeasure;
const mlUnit = { id: "uom_ml", code: "ml", name: "Millilitre" } as UnitOfMeasure;

function item(id: string, name: string, unit: UnitOfMeasure): SupplyItem {
  return {
    id,
    teamId: "t1",
    name,
    category: "Cleaning",
    baseUnitId: unit.id,
    baseUnit: unit,
    defaultReorderPoint: "0",
    defaultReorderQuantity: "0",
    archivedAt: null,
    createdAt: "",
    updatedAt: "",
  } as SupplyItem;
}

const sponges = item("item-1", "Sponges", eachUnit);
const bleach = item("item-2", "Bleach", mlUnit);

const spongeSku = {
  id: "sku-1",
  supplyItemId: "item-1",
  name: "Sponges (pack of 10)",
  packSize: "10",
  purchasePrice: "2.0000",
  unitRate: "0.2",
  stockOnHands: [{ id: "soh-1", skuId: "sku-1", stockLocationId: LOCATION, quantity: "1", lastPurchasePrice: "2.5000" }],
} as unknown as Sku;

function renderModal(props: Partial<React.ComponentProps<typeof BulkReceiveModal>> = {}) {
  const onClose = vi.fn();
  const onReceived = vi.fn();
  render(
    <MemoryRouter>
      <BulkReceiveModal
        locationId={LOCATION}
        locationName="Central supply"
        items={[sponges, bleach]}
        units={[eachUnit, mlUnit]}
        existingItems={[sponges, bleach]}
        onClose={onClose}
        onReceived={onReceived}
        {...props}
      />
    </MemoryRouter>
  );
  return { onClose, onReceived };
}

async function waitForGrid() {
  await screen.findByRole("table", { name: "Stock to receive" });
}

beforeEach(() => {
  vi.clearAllMocks();
  getAllSkusMock.mockResolvedValue([spongeSku]);
  receiveMock.mockResolvedValue({ postingId: "p1", received: 1, createdSkus: 0 });
});

describe("BulkReceiveModal", () => {
  it("prefills the last price paid here and sends an existing-pack row", async () => {
    const user = userEvent.setup();
    const { onReceived } = renderModal({ prefill: [{ supplyItemId: "item-1" }] });
    await waitForGrid();

    expect(screen.getByLabelText("Price per pack, row 1")).toHaveValue(2.5);
    await user.type(screen.getByLabelText("How many bought, row 1"), "3");
    await user.click(screen.getByRole("button", { name: "Receive stock" }));

    await waitFor(() => expect(receiveMock).toHaveBeenCalledOnce());
    expect(receiveMock).toHaveBeenCalledWith({
      stockLocationId: LOCATION,
      purchasedAt: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/),
      rows: [{ skuId: "sku-1", quantity: 3, purchasePrice: 2.5 }],
    });
    await waitFor(() => expect(onReceived).toHaveBeenCalledWith({ received: 1, createdSkus: 0 }));
  });

  it("asks for a pack size and price on a brand-new item, and sends nothing until both are given", async () => {
    const user = userEvent.setup();
    renderModal();
    await waitForGrid();

    await user.click(screen.getByLabelText("Item, row 1"));
    await user.type(screen.getByLabelText("Item, row 1"), "ble");
    await user.click(await screen.findByRole("option", { name: /Bleach/ }));

    await user.type(screen.getByLabelText("How many bought, row 1"), "2");
    await user.click(screen.getByRole("button", { name: "Receive stock" }));

    expect(receiveMock).not.toHaveBeenCalled();
    expect(screen.getByText("Enter the size of each container, in ml.")).toBeInTheDocument();
    expect(screen.getByText("Enter the price you paid.")).toBeInTheDocument();

    // Containers default to 1, so a single 1000 ml bottle is just the size.
    await user.type(screen.getByLabelText("Size of each container in ml, row 1"), "1000");
    await user.type(screen.getByLabelText("Price per pack, row 1"), "6.4");
    await user.click(screen.getByRole("button", { name: "Receive stock" }));

    await waitFor(() => expect(receiveMock).toHaveBeenCalledOnce());
    expect(receiveMock.mock.calls[0][0].rows).toEqual([
      { supplyItemId: "item-2", packSize: 1000, quantity: 2, purchasePrice: 6.4 },
    ]);
  });

  it("refuses a pack size that already exists for the item", async () => {
    const user = userEvent.setup();
    renderModal();
    await waitForGrid();

    await user.click(screen.getByLabelText("Item, row 1"));
    await user.type(screen.getByLabelText("Item, row 1"), "spon");
    await user.click(await screen.findByRole("option", { name: /Sponges/ }));
    await user.selectOptions(screen.getByLabelText("Pack, row 1"), "new");
    await user.type(screen.getByLabelText(/Items in each pack, row 1/), "10");
    await user.type(screen.getByLabelText("How many bought, row 1"), "1");
    await user.click(screen.getByRole("button", { name: "Receive stock" }));

    expect(receiveMock).not.toHaveBeenCalled();
    expect(screen.getByText(/You already have this pack \(pack of 10\)/)).toBeInTheDocument();
  });

  it("ignores prefilled rows that were never filled in", async () => {
    const user = userEvent.setup();
    renderModal({ prefill: [{ supplyItemId: "item-1" }, { supplyItemId: "item-2" }] });
    await waitForGrid();

    await user.type(screen.getByLabelText("How many bought, row 1"), "2");
    expect(screen.getByRole("button", { name: "Receive stock" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Receive stock" }));

    await waitFor(() => expect(receiveMock).toHaveBeenCalledOnce());
    expect(receiveMock.mock.calls[0][0].rows).toHaveLength(1);
  });

  it("disables receive until something is filled in", async () => {
    renderModal({ prefill: [{ supplyItemId: "item-1" }] });
    await waitForGrid();
    expect(screen.getByRole("button", { name: "Receive stock" })).toBeDisabled();
  });

  it("shows server-side row errors against the right cell and keeps the entries", async () => {
    const user = userEvent.setup();
    receiveMock.mockRejectedValueOnce(
      new ApiError("1 row needs attention", 400, {
        code: "INTAKE_INVALID",
        rows: [{ index: 0, field: "purchasePrice", message: "Price must be zero or more." }],
      })
    );
    renderModal({ prefill: [{ supplyItemId: "item-1" }] });
    await waitForGrid();

    await user.type(screen.getByLabelText("How many bought, row 1"), "2");
    await user.click(screen.getByRole("button", { name: "Receive stock" }));

    expect(await screen.findByText("Price must be zero or more.")).toBeInTheDocument();
    expect(screen.getByLabelText("How many bought, row 1")).toHaveValue(2);
  });

  it("explains plan limits with a link to plans", async () => {
    const user = userEvent.setup();
    receiveMock.mockRejectedValueOnce(
      new ApiError("You've reached your plan's limit of 15 brands & sizes. Upgrade to add more.", 403, {
        code: "PLAN_LIMIT",
      })
    );
    renderModal({ prefill: [{ supplyItemId: "item-1" }] });
    await waitForGrid();

    await user.type(screen.getByLabelText("How many bought, row 1"), "2");
    await user.click(screen.getByRole("button", { name: "Receive stock" }));

    expect(await screen.findByText(/reached your plan's limit of 15 brands & sizes/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See plans" })).toHaveAttribute("href", "/settings?tab=billing");
  });

  it("confirms before discarding typed stock, but not when nothing was typed", async () => {
    const user = userEvent.setup();
    const first = renderModal({ prefill: [{ supplyItemId: "item-1" }] });
    await waitForGrid();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(first.onClose).toHaveBeenCalledOnce();
  });

  it("asks for confirmation when closing with entries", async () => {
    const user = userEvent.setup();
    const { onClose } = renderModal({ prefill: [{ supplyItemId: "item-1" }] });
    await waitForGrid();

    await user.type(screen.getByLabelText("How many bought, row 1"), "2");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Discard these rows?")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("always keeps an empty row at the end to type into", async () => {
    const user = userEvent.setup();
    renderModal({ prefill: [{ supplyItemId: "item-1" }] });
    await waitForGrid();
    expect(screen.getAllByLabelText(/^Item, row/)).toHaveLength(2);

    await user.click(screen.getByLabelText("Item, row 2"));
    await user.type(screen.getByLabelText("Item, row 2"), "ble");
    await user.click(await screen.findByRole("option", { name: /Bleach/ }));
    expect(screen.getAllByLabelText(/^Item, row/)).toHaveLength(3);
  });

  it("treats the same size from a different brand as a new pack, and sends the brand", async () => {
    const user = userEvent.setup();
    renderModal();
    await waitForGrid();

    await user.click(screen.getByLabelText("Item, row 1"));
    await user.type(screen.getByLabelText("Item, row 1"), "spon");
    await user.click(await screen.findByRole("option", { name: /Sponges/ }));
    await user.selectOptions(screen.getByLabelText("Pack, row 1"), "new");
    await user.type(screen.getByLabelText(/Items in each pack, row 1/), "10");
    await user.type(screen.getByLabelText("Brand or product, row 1"), "Scotch-Brite");
    await user.type(screen.getByLabelText("How many bought, row 1"), "1");
    await user.type(screen.getByLabelText("Price per pack, row 1"), "4");
    await user.click(screen.getByRole("button", { name: "Receive stock" }));

    await waitFor(() => expect(receiveMock).toHaveBeenCalledOnce());
    expect(receiveMock.mock.calls[0][0].rows).toEqual([
      { supplyItemId: "item-1", packSize: 10, brand: "Scotch-Brite", quantity: 1, purchasePrice: 4 },
    ]);
  });

  it("still blocks the same brand and size, ignoring case", async () => {
    const user = userEvent.setup();
    getAllSkusMock.mockResolvedValue([{ ...spongeSku, brand: "Scotch-Brite" }]);
    renderModal();
    await waitForGrid();

    await user.click(screen.getByLabelText("Item, row 1"));
    await user.type(screen.getByLabelText("Item, row 1"), "spon");
    await user.click(await screen.findByRole("option", { name: /Sponges/ }));
    await user.selectOptions(screen.getByLabelText("Pack, row 1"), "new");
    await user.type(screen.getByLabelText(/Items in each pack, row 1/), "10");
    await user.type(screen.getByLabelText("Brand or product, row 1"), "scotch-brite");
    await user.type(screen.getByLabelText("How many bought, row 1"), "1");
    await user.type(screen.getByLabelText("Price per pack, row 1"), "4");
    await user.click(screen.getByRole("button", { name: "Receive stock" }));

    expect(receiveMock).not.toHaveBeenCalled();
    expect(screen.getByText(/You already have this pack \(scotch-brite · pack of 10\)/)).toBeInTheDocument();
  });

  it("lists existing packs by brand so they can be told apart", async () => {
    getAllSkusMock.mockResolvedValue([
      { ...spongeSku, id: "sku-a", brand: "Scotch-Brite" },
      { ...spongeSku, id: "sku-b", brand: "Generic", packSize: "10" },
    ]);
    renderModal({ prefill: [{ supplyItemId: "item-1" }] });
    await waitForGrid();
    const options = screen.getByLabelText("Pack, row 1").querySelectorAll("option");
    expect([...options].map((o) => o.textContent)).toEqual([
      "Scotch-Brite · pack of 10",
      "Generic · pack of 10",
      "New pack size…",
    ]);
  });

  it("sends 'bought from' once for the whole receipt", async () => {
    const user = userEvent.setup();
    renderModal({ prefill: [{ supplyItemId: "item-1" }] });
    await waitForGrid();
    await user.type(screen.getByLabelText(/Bought from/), "Costco");
    await user.type(screen.getByLabelText("How many bought, row 1"), "2");
    await user.click(screen.getByRole("button", { name: "Receive stock" }));

    await waitFor(() => expect(receiveMock).toHaveBeenCalledOnce());
    expect(receiveMock.mock.calls[0][0].supplier).toBe("Costco");
  });

  it("turns '3 bottles of 750 ml' into a 2,250 ml pack and shows the maths", async () => {
    const user = userEvent.setup();
    renderModal();
    await waitForGrid();

    await user.click(screen.getByLabelText("Item, row 1"));
    await user.type(screen.getByLabelText("Item, row 1"), "ble");
    await user.click(await screen.findByRole("option", { name: /Bleach/ }));

    expect(screen.getByText(/e\.g\. 3 bottles of 750 ml/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Number of containers in each pack, row 1"), "3");
    await user.type(screen.getByLabelText("Size of each container in ml, row 1"), "750");
    expect(screen.getByText("3 × 750 ml = 2,250 ml per pack")).toBeInTheDocument();

    await user.type(screen.getByLabelText("How many bought, row 1"), "2");
    await user.type(screen.getByLabelText("Price per pack, row 1"), "9");
    await user.click(screen.getByRole("button", { name: "Receive stock" }));

    await waitFor(() => expect(receiveMock).toHaveBeenCalledOnce());
    expect(receiveMock.mock.calls[0][0].rows).toEqual([
      { supplyItemId: "item-2", packSize: 2250, quantity: 2, purchasePrice: 9 },
    ]);
  });

  it("keeps counted items to a single number (no multiplication)", async () => {
    const user = userEvent.setup();
    renderModal();
    await waitForGrid();
    await user.click(screen.getByLabelText("Item, row 1"));
    await user.type(screen.getByLabelText("Item, row 1"), "spon");
    await user.click(await screen.findByRole("option", { name: /Sponges/ }));
    await user.selectOptions(screen.getByLabelText("Pack, row 1"), "new");
    expect(screen.getByLabelText("Items in each pack, row 1")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Size of each container/)).not.toBeInTheDocument();
  });

  it("says what the quantity counts, so 12 singles aren't mistaken for 12 cases", async () => {
    const user = userEvent.setup();
    getAllSkusMock.mockResolvedValue([
      spongeSku,
      { ...spongeSku, id: "sku-single", brand: "Loose", packSize: "1", stockOnHands: [] },
    ]);
    renderModal({ prefill: [{ supplyItemId: "item-1" }] });
    await waitForGrid();

    // Default pack is the one stocked here: a pack of 10.
    expect(screen.getByText("packs of 10")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Pack, row 1"), "sku-single");
    expect(screen.getByText("singles")).toBeInTheDocument();
    expect(screen.queryByText("Packs received")).not.toBeInTheDocument();
  });
});
