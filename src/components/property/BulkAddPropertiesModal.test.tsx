import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { BulkAddPropertiesModal } from "./BulkAddPropertiesModal";
import { ApiError } from "../../config/api";
import type { Client, StockLocation } from "../../types";

const createBulkMock = vi.fn();

vi.mock("../../services/propertiesApi", () => ({
  propertiesApi: { createBulk: (...a: unknown[]) => createBulkMock(...a) },
}));

const clients = [{ id: "c1", name: "Acme Owners" }] as unknown as Client[];
const locations = [
  { id: "loc-1", name: "Central supply" },
  { id: "loc-2", name: "Garage" },
] as unknown as StockLocation[];

function renderModal(props: Partial<React.ComponentProps<typeof BulkAddPropertiesModal>> = {}) {
  const onClose = vi.fn();
  const onCreated = vi.fn();
  render(
    <MemoryRouter>
      <BulkAddPropertiesModal
        clients={clients}
        stockLocations={locations}
        existingNames={["Existing Villa"]}
        remaining={null}
        onClose={onClose}
        onCreated={onCreated}
        {...props}
      />
    </MemoryRouter>
  );
  return { onClose, onCreated };
}

beforeEach(() => {
  vi.clearAllMocks();
  createBulkMock.mockResolvedValue({ created: [], createdCount: 2, linkedLocationIds: ["loc-1"] });
});

describe("BulkAddPropertiesModal", () => {
  it("only needs a name per row; extras are optional and sent only when filled", async () => {
    const user = userEvent.setup();
    const { onCreated } = renderModal();

    await user.type(screen.getByLabelText("Property name, row 1"), "Cabin 1");
    await user.type(screen.getByLabelText("Address, row 1"), "1 Lake Rd");
    await user.selectOptions(screen.getByLabelText("Billing client, row 1"), "c1");
    await user.type(screen.getByLabelText("Markup for this property, row 1"), "12.5");
    await user.type(screen.getByLabelText("Property name, row 2"), "Cabin 2");
    await user.click(screen.getByRole("button", { name: "Add 2 properties" }));

    await waitFor(() => expect(createBulkMock).toHaveBeenCalledOnce());
    expect(createBulkMock).toHaveBeenCalledWith({
      properties: [
        { name: "Cabin 1", location: "1 Lake Rd", clientId: "c1", markupPercentage: 12.5 },
        { name: "Cabin 2" },
      ],
      stockLocationIds: ["loc-1"], // first location is pre-selected
    });
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(2));
  });

  it("lets you choose which stock locations the new properties are linked to", async () => {
    const user = userEvent.setup();
    renderModal();
    await user.type(screen.getByLabelText("Property name, row 1"), "Cabin 1");
    await user.click(screen.getByRole("checkbox", { name: "Central supply" }));
    await user.click(screen.getByRole("checkbox", { name: "Garage" }));
    await user.click(screen.getByRole("button", { name: "Add property" }));
    await waitFor(() => expect(createBulkMock).toHaveBeenCalledOnce());
    expect(createBulkMock.mock.calls[0][0].stockLocationIds).toEqual(["loc-2"]);
  });

  it("flags missing, duplicate and existing names before sending anything", async () => {
    const user = userEvent.setup();
    renderModal();
    await user.type(screen.getByLabelText("Address, row 1"), "Somewhere"); // address but no name
    await user.type(screen.getByLabelText("Property name, row 2"), "Cabin");
    await user.type(screen.getByLabelText("Property name, row 3"), " cabin ");
    await user.type(screen.getByLabelText("Property name, row 4"), "existing villa");
    await user.click(screen.getByRole("button", { name: /^Add \d+ properties$/ }));

    expect(createBulkMock).not.toHaveBeenCalled();
    expect(screen.getByText("Give this property a name.")).toBeInTheDocument();
    expect(screen.getByText("Same name as row 2.")).toBeInTheDocument();
    expect(screen.getByText("You already have a property with this name.")).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Some rows need attention");
  });

  it("keeps a blank row at the end to type into", async () => {
    const user = userEvent.setup();
    renderModal();
    const before = screen.getAllByLabelText(/^Property name, row/).length;
    await user.type(screen.getByLabelText(`Property name, row ${before}`), "Last row");
    expect(screen.getAllByLabelText(/^Property name, row/).length).toBe(before + 1);
  });

  it("shows how many more the plan allows and refuses to send too many", async () => {
    const user = userEvent.setup();
    renderModal({ remaining: 1 });
    expect(screen.getByText(/room for 1 on your plan/)).toBeInTheDocument();
    await user.type(screen.getByLabelText("Property name, row 1"), "A");
    await user.type(screen.getByLabelText("Property name, row 2"), "B");
    expect(screen.getByText(/\(too many\)/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Add 2 properties" }));

    expect(createBulkMock).not.toHaveBeenCalled();
    expect(screen.getByRole("alert")).toHaveTextContent("room for 1 more property");
    expect(screen.getByRole("link", { name: "See plans" })).toHaveAttribute("href", "/settings?tab=billing");
  });

  it("puts server row errors against the right row and keeps what was typed", async () => {
    const user = userEvent.setup();
    createBulkMock.mockRejectedValueOnce(
      new ApiError("1 row needs attention", 400, {
        code: "BULK_INVALID",
        rows: [{ index: 1, field: "name", message: "You already have a property called “Cabin 2”." }],
      })
    );
    renderModal();
    await user.type(screen.getByLabelText("Property name, row 1"), "Cabin 1");
    await user.type(screen.getByLabelText("Property name, row 2"), "Cabin 2");
    await user.click(screen.getByRole("button", { name: "Add 2 properties" }));

    expect(await screen.findByText("You already have a property called “Cabin 2”.")).toBeInTheDocument();
    expect(screen.getByLabelText("Property name, row 1")).toHaveValue("Cabin 1");
    expect(screen.getByLabelText("Property name, row 2")).toHaveValue("Cabin 2");
  });

  it("explains a plan-limit refusal from the server", async () => {
    const user = userEvent.setup();
    createBulkMock.mockRejectedValueOnce(
      new ApiError("Your plan has room for 1 more property, but you tried to add more.", 403, { code: "PLAN_LIMIT" })
    );
    renderModal();
    await user.type(screen.getByLabelText("Property name, row 1"), "A");
    await user.click(screen.getByRole("button", { name: "Add property" }));
    expect(await screen.findByText(/room for 1 more property/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See plans" })).toBeInTheDocument();
  });

  it("asks before discarding typed rows, but not when nothing was typed", async () => {
    const user = userEvent.setup();
    const first = renderModal();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(first.onClose).toHaveBeenCalledOnce();
  });

  it("confirms before throwing away entries", async () => {
    const user = userEvent.setup();
    const { onClose } = renderModal();
    await user.type(screen.getByLabelText("Property name, row 1"), "Cabin 1");
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Discard these properties?")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Keep editing" }));
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard" }));
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("removing a row takes it out of the count", async () => {
    const user = userEvent.setup();
    renderModal();
    await user.type(screen.getByLabelText("Property name, row 1"), "A");
    await user.type(screen.getByLabelText("Property name, row 2"), "B");
    expect(screen.getByRole("button", { name: "Add 2 properties" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Remove row 2" }));
    expect(screen.getByRole("button", { name: "Add property" })).toBeInTheDocument();
  });
});
