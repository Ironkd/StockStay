import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { BulkStockedItemsModal } from "./BulkStockedItemsModal";
import { ApiError } from "../../config/api";
import type { Property, SupplyItem } from "../../types";

const upsertBulkMock = vi.fn();
const listByPropertyMock = vi.fn();

vi.mock("../../services/propertySupplyItemsApi", () => ({
  propertySupplyItemsApi: {
    upsertBulk: (...a: unknown[]) => upsertBulkMock(...a),
    listByProperty: (...a: unknown[]) => listByPropertyMock(...a),
  },
}));

function item(id: string, name: string, category: string, code = "ea", archived = false): SupplyItem {
  return {
    id,
    name,
    category,
    archivedAt: archived ? "2026-01-01" : null,
    baseUnit: { id: `u-${code}`, code, name: code, dimension: "count" },
  } as unknown as SupplyItem;
}

const items = [
  item("soap", "Soap", "Bathroom"),
  item("shampoo", "Shampoo", "Bathroom"),
  item("cleaner", "Jug cleaner", "Cleaning", "ml"),
  item("misc", "Mystery", ""),
  item("old", "Retired item", "Bathroom", "ea", true),
];

const others = [{ id: "p2", name: "Mountain Cabin" }] as unknown as Property[];

function renderModal(props: Partial<React.ComponentProps<typeof BulkStockedItemsModal>> = {}) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  render(
    <BulkStockedItemsModal
      propertyId="p1"
      propertyName="Beach House"
      allSupplyItems={items}
      existingIds={new Set(["shampoo"])}
      otherProperties={others}
      onClose={onClose}
      onSaved={onSaved}
      {...props}
    />
  );
  return { onClose, onSaved };
}

beforeEach(() => {
  vi.clearAllMocks();
  upsertBulkMock.mockResolvedValue({ added: 2, updated: 0 });
  listByPropertyMock.mockResolvedValue([]);
});

describe("BulkStockedItemsModal", () => {
  it("groups items by category, hides archived ones, and disables items already added", () => {
    renderModal();
    for (const h of ["Bathroom", "Cleaning", "Uncategorized"]) {
      expect(screen.getByRole("heading", { name: h })).toBeInTheDocument();
    }
    expect(screen.queryByText(/Retired item/)).not.toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: /Shampoo \(already added\)/ })).toBeDisabled();
  });

  it("adds the ticked items, with optional keep-stocked-at amounts in the item's own unit", async () => {
    const user = userEvent.setup();
    const { onSaved } = renderModal();

    await user.click(screen.getByRole("checkbox", { name: "Soap" }));
    await user.click(screen.getByRole("checkbox", { name: "Jug cleaner" }));
    const cleanerRow = screen.getByRole("checkbox", { name: "Jug cleaner" }).closest(".bulk-stocked-row") as HTMLElement;
    expect(within(cleanerRow).getByText("ml")).toBeInTheDocument(); // unit shown in the box
    await user.type(within(cleanerRow).getByRole("spinbutton"), "1500");

    expect(document.querySelector(".bulk-receive-summary")).toHaveTextContent("2 selected");
    await user.click(screen.getByRole("button", { name: "Add 2 items" }));

    await waitFor(() => expect(upsertBulkMock).toHaveBeenCalledOnce());
    expect(upsertBulkMock).toHaveBeenCalledWith("p1", [
      { supplyItemId: "soap", parQuantity: 0 },
      { supplyItemId: "cleaner", parQuantity: 1500 },
    ]);
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith({ added: 2, updated: 0 }));
  });

  it("Select all / Clear works per category and skips items already added", async () => {
    const user = userEvent.setup();
    renderModal();
    const bathroom = screen.getByRole("heading", { name: "Bathroom" }).closest("section") as HTMLElement;
    await user.click(within(bathroom).getByRole("button", { name: "Select all" }));
    expect(screen.getByRole("checkbox", { name: "Soap" })).toBeChecked();
    expect(document.querySelector(".bulk-receive-summary")).toHaveTextContent("1 selected"); // Shampoo is already there
    await user.click(within(bathroom).getByRole("button", { name: "Clear" }));
    expect(screen.getByRole("checkbox", { name: "Soap" })).not.toBeChecked();
  });

  it("search narrows the list", async () => {
    const user = userEvent.setup();
    renderModal();
    await user.type(screen.getByRole("searchbox", { name: "Search items" }), "jug");
    expect(screen.getByText("Jug cleaner")).toBeInTheDocument();
    expect(screen.queryByText("Soap")).not.toBeInTheDocument();
    await user.clear(screen.getByRole("searchbox", { name: "Search items" }));
    await user.type(screen.getByRole("searchbox", { name: "Search items" }), "zzz");
    expect(screen.getByText(/No items match “zzz”/)).toBeInTheDocument();
  });

  it("copies another property's items (and amounts) as a starting point, skipping ones already added", async () => {
    const user = userEvent.setup();
    listByPropertyMock.mockResolvedValue([
      { supplyItemId: "soap", parQuantity: "3.000000" },
      { supplyItemId: "shampoo", parQuantity: "9" }, // already on this property
      { supplyItemId: "cleaner", parQuantity: "0.000000" },
      { supplyItemId: "ghost", parQuantity: "1" }, // not in the catalogue any more
    ]);
    renderModal();
    await user.selectOptions(screen.getByLabelText("Copy items from another property"), "p2");

    await waitFor(() => expect(screen.getByRole("checkbox", { name: "Soap" })).toBeChecked());
    expect(screen.getByRole("checkbox", { name: "Jug cleaner" })).toBeChecked();
    expect(document.querySelector(".bulk-receive-summary")).toHaveTextContent("2 selected");
    const soapRow = screen.getByRole("checkbox", { name: "Soap" }).closest(".bulk-stocked-row") as HTMLElement;
    expect(within(soapRow).getByRole("spinbutton")).toHaveValue(3); // "3.000000" shown as 3

    await user.click(screen.getByRole("button", { name: "Add 2 items" }));
    await waitFor(() => expect(upsertBulkMock).toHaveBeenCalledOnce());
    expect(upsertBulkMock.mock.calls[0][1]).toEqual([
      { supplyItemId: "soap", parQuantity: 3 },
      { supplyItemId: "cleaner", parQuantity: 0 },
    ]);
  });

  it("won't send an empty list or a negative amount", async () => {
    const user = userEvent.setup();
    renderModal();
    expect(screen.getByRole("button", { name: "Add items" })).toBeDisabled();

    await user.click(screen.getByRole("checkbox", { name: "Soap" }));
    const row = screen.getByRole("checkbox", { name: "Soap" }).closest(".bulk-stocked-row") as HTMLElement;
    await user.type(within(row).getByRole("spinbutton"), "-2");
    await user.click(screen.getByRole("button", { name: "Add 1 item" }));
    expect(upsertBulkMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("zero or more");
  });

  it("shows the server's message when saving fails and keeps the selection", async () => {
    const user = userEvent.setup();
    upsertBulkMock.mockRejectedValueOnce(new ApiError("Archived properties cannot be changed.", 400, {}));
    renderModal();
    await user.click(screen.getByRole("checkbox", { name: "Soap" }));
    await user.click(screen.getByRole("button", { name: "Add 1 item" }));
    expect(await screen.findByText("Archived properties cannot be changed.")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Soap" })).toBeChecked();
  });

  it("hides the copy option when there are no other properties", () => {
    renderModal({ otherProperties: [] });
    expect(screen.queryByLabelText("Copy items from another property")).not.toBeInTheDocument();
  });
});
