import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { AdjustStockModal } from "./AdjustStockModal";
import type { Sku, SupplyItem } from "../../types";

const adjustMock = vi.fn();

vi.mock("../../services/catalogueApi", () => ({
  skusApi: { adjust: (...a: unknown[]) => adjustMock(...a) },
}));

const item = { id: "i1", name: "Sponges" } as SupplyItem;

function sku(id: string, packSize: number, packs: number, brand: string | null = null): Sku {
  return {
    id,
    supplyItemId: "i1",
    name: id,
    brand,
    packSize: String(packSize),
    stockOnHand: { id: `soh-${id}`, quantity: String(packs) },
  } as unknown as Sku;
}

function renderModal(skus: Sku[] = [sku("s1", 10, 3)]) {
  const onAdjusted = vi.fn();
  const onClose = vi.fn();
  render(
    <AdjustStockModal
      item={item}
      unitCode="ea"
      locationId="loc-1"
      locationName="Central supply"
      skus={skus}
      onClose={onClose}
      onAdjusted={onAdjusted}
    />
  );
  return { onAdjusted, onClose };
}

beforeEach(() => {
  vi.clearAllMocks();
  adjustMock.mockResolvedValue({});
});

describe("AdjustStockModal", () => {
  it("shows what's there now and previews the change before saving", async () => {
    const user = userEvent.setup();
    renderModal();
    expect(screen.getByText(/currently has/)).toHaveTextContent("3 packs (30 items)");
    await user.type(screen.getByLabelText(/How many packs are there now/), "2.5");
    expect(screen.getByText(/Stock will change from/)).toHaveTextContent(
      "from 3 packs (30 items) to 2.5 packs (25 items)"
    );
  });

  it("recount sets the shelf count by sending the difference, with a reason", async () => {
    const user = userEvent.setup();
    renderModal();
    await user.type(screen.getByLabelText(/How many packs are there now/), "2.5");
    await user.click(screen.getByRole("button", { name: "Update stock" }));
    await waitFor(() => expect(adjustMock).toHaveBeenCalledOnce());
    expect(adjustMock).toHaveBeenCalledWith("s1", {
      stockLocationId: "loc-1",
      quantityDelta: -0.5,
      reason: "Recounted the shelf",
    });
  });

  it("remove subtracts, add adds, and the reason options follow the choice", async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(screen.getByRole("radio", { name: /Remove some/ }));
    expect(screen.getByRole("option", { name: "Damaged or expired" })).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText(/Why/), "Damaged or expired");
    await user.type(screen.getByLabelText(/How many packs to remove/), "1");
    await user.type(screen.getByLabelText(/Note/), "water damage");
    await user.click(screen.getByRole("button", { name: "Update stock" }));
    await waitFor(() => expect(adjustMock).toHaveBeenCalledOnce());
    expect(adjustMock.mock.calls[0][1]).toEqual({
      stockLocationId: "loc-1",
      quantityDelta: -1,
      reason: "Damaged or expired: water damage",
    });
  });

  it("adds stock", async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(screen.getByRole("radio", { name: /Add some/ }));
    await user.type(screen.getByLabelText(/How many packs to add/), "2");
    await user.click(screen.getByRole("button", { name: "Update stock" }));
    await waitFor(() => expect(adjustMock.mock.calls[0][1].quantityDelta).toBe(2));
  });

  it("won't remove more than is there, and sends nothing", async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(screen.getByRole("radio", { name: /Remove some/ }));
    await user.type(screen.getByLabelText(/How many packs to remove/), "5");
    await user.click(screen.getByRole("button", { name: "Update stock" }));
    expect(adjustMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent(/only have 3 packs/);
  });

  it("refuses a no-op and a blank amount", async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(screen.getByRole("button", { name: "Update stock" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/how many you actually have/);

    await user.type(screen.getByLabelText(/How many packs are there now/), "3");
    await user.click(screen.getByRole("button", { name: "Update stock" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/same as what’s there now/);
    expect(adjustMock).not.toHaveBeenCalled();
  });

  it("lets people count loose items for an opened pack", async () => {
    const user = userEvent.setup();
    renderModal();
    await user.click(screen.getByRole("checkbox", { name: /Count in items instead/ }));
    await user.type(screen.getByLabelText(/How many items are there now/), "25");
    await user.click(screen.getByRole("button", { name: "Update stock" }));
    await waitFor(() => expect(adjustMock).toHaveBeenCalledOnce());
    expect(adjustMock.mock.calls[0][1].quantityDelta).toBeCloseTo(-0.5);
  });

  it("hides the items toggle for single-item packs", () => {
    renderModal([sku("s1", 1, 4)]);
    expect(screen.queryByRole("checkbox", { name: /Count in items/ })).not.toBeInTheDocument();
  });

  it("lets you choose between brands when an item has several packs", async () => {
    const user = userEvent.setup();
    renderModal([sku("a", 40, 2, "Kirkland"), sku("b", 40, 5, "Cashmere")]);
    expect(screen.getByLabelText("Which pack?")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Which pack?"), "b");
    expect(screen.getByText(/currently has/)).toHaveTextContent("5 packs");
    await user.type(screen.getByLabelText(/How many packs are there now/), "4");
    await user.click(screen.getByRole("button", { name: "Update stock" }));
    await waitFor(() => expect(adjustMock).toHaveBeenCalledOnce());
    expect(adjustMock.mock.calls[0][0]).toBe("b");
    expect(adjustMock.mock.calls[0][1].quantityDelta).toBe(-1);
  });

  it("shows an error from the server and stays open", async () => {
    const user = userEvent.setup();
    adjustMock.mockRejectedValueOnce(new Error("There isn't enough in stock for that."));
    const { onAdjusted } = renderModal();
    await user.type(screen.getByLabelText(/How many packs are there now/), "1");
    await user.click(screen.getByRole("button", { name: "Update stock" }));
    expect(await screen.findByText("There isn't enough in stock for that.")).toBeInTheDocument();
    expect(onAdjusted).not.toHaveBeenCalled();
  });
});
