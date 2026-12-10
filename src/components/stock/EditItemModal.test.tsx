import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EditItemModal } from "./EditItemModal";
import type { Sku, SupplyItem, UnitOfMeasure } from "../../types";

const getSkusMock = vi.fn();
const upsertMock = vi.fn();
const updateItemMock = vi.fn();

vi.mock("../../services/catalogueApi", () => ({
  skusApi: { getAll: (...a: unknown[]) => getSkusMock(...a) },
  supplyItemsApi: { update: (...a: unknown[]) => updateItemMock(...a) },
  locationSupplyThresholdsApi: { upsert: (...a: unknown[]) => upsertMock(...a) },
}));

const units = [
  { id: "uom_ea", code: "ea", name: "Each" },
  { id: "uom_ml", code: "ml", name: "Millilitre" },
] as UnitOfMeasure[];

const item = (over: Partial<SupplyItem> = {}): SupplyItem =>
  ({
    id: "item-tp",
    name: "Toilet paper",
    category: "Bathroom",
    baseUnitId: "uom_ea",
    baseUnit: { id: "uom_ea", code: "ea", name: "Each" },
    ...over,
  }) as SupplyItem;

const pack = (packSize: string, id = `sku-${packSize}`): Sku =>
  ({ id, supplyItemId: "item-tp", name: `Pack ${packSize}`, packSize, brand: null }) as Sku;

const renderModal = (supplyItem = item()) =>
  render(
    <EditItemModal
      supplyItem={supplyItem}
      units={units}
      existingItems={[supplyItem]}
      locationId="loc-1"
      locationName="Central supply"
      existingThreshold={null}
      onClose={vi.fn()}
      onSaved={vi.fn()}
    />
  );

describe("EditItemModal: low-stock alert", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    updateItemMock.mockResolvedValue({});
    upsertMock.mockResolvedValue({});
  });

  it("explains that the alert counts single items, with the number to type for 2 packs of 24", async () => {
    getSkusMock.mockResolvedValue([pack("24")]);
    renderModal();
    expect(await screen.findByText(/A pack of 24 counts as 24/)).toHaveTextContent(
      "to be told when you’re down to 2 packs, enter 48."
    );
    expect(screen.getByText(/not packs/)).toBeInTheDocument();
  });

  it("uses the biggest pack when there are several sizes", async () => {
    getSkusMock.mockResolvedValue([pack("12"), pack("40")]);
    renderModal();
    expect(await screen.findByText(/A pack of 40 counts as 40/)).toHaveTextContent("enter 80.");
  });

  it("gives no pack example for singles or measured items", async () => {
    getSkusMock.mockResolvedValue([pack("1")]);
    const { unmount } = renderModal();
    await screen.findByText(/not packs/);
    expect(screen.queryByText(/counts as/)).not.toBeInTheDocument();
    unmount();

    getSkusMock.mockResolvedValue([pack("2250")]);
    renderModal(
      item({ baseUnitId: "uom_ml", baseUnit: { id: "uom_ml", code: "ml", name: "Millilitre", dimension: "volume" } })
    );
    await screen.findByText(/not packs/);
    expect(screen.queryByText(/counts as/)).not.toBeInTheDocument();
  });

  it("saves the alert for this location in single items", async () => {
    const user = userEvent.setup();
    getSkusMock.mockResolvedValue([pack("24")]);
    renderModal();
    await user.type(await screen.findByLabelText(/Tell me when I have fewer than/), "48");
    await user.click(screen.getByRole("button", { name: /^Save/ }));
    expect(upsertMock).toHaveBeenCalledWith("loc-1", {
      supplyItemId: "item-tp",
      reorderPoint: 48,
      reorderQuantity: 0,
    });
  });
});
