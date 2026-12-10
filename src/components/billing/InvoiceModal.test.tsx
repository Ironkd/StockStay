import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InvoiceModal } from "./InvoiceModal";
import { ApiError } from "../../config/api";
import type { Client, Invoice, ReadyToInvoiceGroup, UnbilledLine } from "../../types";

const nextNumber = vi.fn();
const createFromCharges = vi.fn();
vi.mock("../../services/invoicesApi", () => ({
  invoicesApi: {
    nextNumber: (...a: unknown[]) => nextNumber(...a),
    createFromCharges: (...a: unknown[]) => createFromCharges(...a),
  },
}));

const line = (id: string, item: string, amount: string, property = "Beach House"): UnbilledLine =>
  ({
    id,
    billBackAmount: amount,
    baseQtyDeployed: "10",
    isCredit: Number(amount) < 0,
    createdAt: "2026-03-01T12:00:00.000Z",
    supplyItem: { id: `si-${id}`, name: item },
    sku: { id: `sku-${id}`, name: item },
    property: { id: `p-${property}`, name: property, client: { id: "c1", name: "Beach Co" } },
  }) as unknown as UnbilledLine;

const beachCo = { id: "c1", name: "Beach Co", email: "b@example.com", taxRate: 13, taxLabel: "HST", billingFrequency: "weekly" as const };
const group = (lines: UnbilledLine[]): ReadyToInvoiceGroup => ({
  client: beachCo,
  lines,
  count: lines.length,
  charges: 0,
  credits: 0,
  net: 0,
  due: false,
  dueSince: null,
});

const clients = [
  { id: "c1", name: "Beach Co", email: "b@example.com", taxRate: 13, taxLabel: "HST" },
  { id: "c2", name: "Alpine Stays", email: "a@example.com", taxRate: null, taxLabel: null },
] as unknown as Client[];

const created = { id: "inv1", invoiceNumber: "INV-2026-0001", status: "draft" } as unknown as Invoice;

function renderModal(props: Partial<React.ComponentProps<typeof InvoiceModal>> = {}) {
  const onCreated = vi.fn();
  const onClose = vi.fn();
  const onStale = vi.fn();
  render(
    <InvoiceModal
      open
      onClose={onClose}
      clients={clients}
      groups={[group([line("l1", "Soap", "12.00"), line("l2", "Towels", "30.00")])]}
      onCreated={onCreated}
      onStale={onStale}
      {...props}
    />
  );
  return { onCreated, onClose, onStale };
}

beforeEach(() => {
  vi.clearAllMocks();
  nextNumber.mockResolvedValue("INV-2026-0007");
  createFromCharges.mockResolvedValue(created);
});

describe("Invoice a client", () => {
  it("asks for the client first, and fills in the invoice number for you", async () => {
    renderModal();
    const labels = screen.getAllByText(/^(Client|Invoice number|Invoice date|Due date)/).map((n) => n.textContent);
    expect(labels[0]).toMatch(/^Client/);
    expect(await screen.findByLabelText("Invoice number")).toHaveValue("INV-2026-0007");
    expect(screen.getByText(/Filled in for you/)).toBeInTheDocument();
  });

  it("shows the client's charges ticked, and their tax already filled in, once a client is chosen", async () => {
    const user = userEvent.setup();
    renderModal();
    expect(screen.getByText(/Choose a client to see the charges/)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/^Client/), "c1");
    expect(screen.getByLabelText("Include Soap at Beach House")).toBeChecked();
    expect(screen.getByLabelText("Include Towels at Beach House")).toBeChecked();
    expect(screen.getByLabelText("Tax rate (%)")).toHaveValue(13);
    expect(screen.getByLabelText("Tax name (optional)")).toHaveValue("HST");
    expect(screen.getByText(/From this client’s settings/)).toBeInTheDocument();

    // 12 + 30 = 42; HST 13% = 5.46; total 47.46
    expect(screen.getByText("HST (13%):").closest("div")).toHaveTextContent("$5.46");
    expect(screen.getByText("Total:").closest("div")).toHaveTextContent("$47.46");
  });

  it("starts with the chosen client when opened from their 'Invoice now'", () => {
    renderModal({ initialClientId: "c1" });
    expect(screen.getByLabelText(/^Client/)).toHaveValue("c1");
    expect(screen.getByLabelText("Include Soap at Beach House")).toBeChecked();
  });

  it("leaves unticked charges out of the total and out of what's sent", async () => {
    const user = userEvent.setup();
    const { onCreated } = renderModal({ initialClientId: "c1" });
    await user.click(screen.getByLabelText("Include Towels at Beach House"));
    expect(screen.getByText("Subtotal:").closest("div")).toHaveTextContent("$12.00");

    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(createFromCharges).toHaveBeenCalled());
    expect(createFromCharges.mock.calls[0][0].replenishmentLineIds).toEqual(["l1"]);
    expect(onCreated).toHaveBeenCalledWith(created, { review: false });
  });

  it("adds your own lines to the total and sends them", async () => {
    const user = userEvent.setup();
    renderModal({ initialClientId: "c1" });
    await user.click(screen.getByRole("button", { name: "Add a line" }));
    await user.type(screen.getByLabelText("Line 1 description"), "Cleaning fee");
    await user.clear(screen.getByLabelText("Line 1 quantity"));
    await user.type(screen.getByLabelText("Line 1 quantity"), "2");
    await user.type(screen.getByLabelText("Line 1 price each"), "45");
    // 42 + 90 = 132
    expect(screen.getByText("Subtotal:").closest("div")).toHaveTextContent("$132.00");

    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(createFromCharges).toHaveBeenCalled());
    expect(createFromCharges.mock.calls[0][0].customLines).toEqual([
      { description: "Cleaning fee", quantity: 2, unitPrice: 45 },
    ]);
  });

  it("lets this invoice use a different tax than the client's", async () => {
    const user = userEvent.setup();
    renderModal({ initialClientId: "c1" });
    const rate = screen.getByLabelText("Tax rate (%)");
    await user.clear(rate);
    await user.type(rate, "5");
    await user.clear(screen.getByLabelText("Tax name (optional)"));
    await user.type(screen.getByLabelText("Tax name (optional)"), "GST");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(createFromCharges).toHaveBeenCalled());
    const sent = createFromCharges.mock.calls[0][0];
    expect(sent.taxRate).toBe(5);
    expect(sent.taxLabel).toBe("GST");
  });

  it("only sends the invoice number when you changed it", async () => {
    const user = userEvent.setup();
    renderModal({ initialClientId: "c1" });
    await screen.findByDisplayValue("INV-2026-0007");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(createFromCharges).toHaveBeenCalledTimes(1));
    expect(createFromCharges.mock.calls[0][0].invoiceNumber).toBeUndefined();
  });

  it("sends a number you typed", async () => {
    const user = userEvent.setup();
    renderModal({ initialClientId: "c1" });
    const number = await screen.findByLabelText("Invoice number");
    await user.clear(number);
    await user.type(number, "MY-100");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(createFromCharges).toHaveBeenCalled());
    expect(createFromCharges.mock.calls[0][0].invoiceNumber).toBe("MY-100");
  });

  it("keeps the due date 14 days after the invoice date until you pick your own", async () => {
    const user = userEvent.setup();
    renderModal();
    const date = screen.getByLabelText(/^Invoice date/);
    await user.clear(date);
    await user.type(date, "2026-03-01");
    expect(screen.getByLabelText(/^Due date/)).toHaveValue("2026-03-15");

    const due = screen.getByLabelText(/^Due date/);
    await user.clear(due);
    await user.type(due, "2026-04-30");
    await user.clear(date);
    await user.type(date, "2026-03-05");
    expect(screen.getByLabelText(/^Due date/)).toHaveValue("2026-04-30");
  });

  it("'Save and review to send' hands the new invoice back for review", async () => {
    const user = userEvent.setup();
    const { onCreated } = renderModal({ initialClientId: "c1" });
    await user.click(screen.getByRole("button", { name: "Save and review to send" }));
    await waitFor(() => expect(onCreated).toHaveBeenCalledWith(created, { review: true }));
  });

  it("says what's wrong when there's nothing to invoice, and doesn't call the server", async () => {
    const user = userEvent.setup();
    renderModal({ initialClientId: "c2", groups: [] });
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/Tick at least one charge or add a line/);
    expect(createFromCharges).not.toHaveBeenCalled();
  });

  it("asks for a description and a price on a line you started", async () => {
    const user = userEvent.setup();
    renderModal({ initialClientId: "c1" });
    await user.click(screen.getByRole("button", { name: "Add a line" }));
    await user.type(screen.getByLabelText("Line 1 price each"), "10");
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByText("Add a description.")).toBeInTheDocument();
    expect(createFromCharges).not.toHaveBeenCalled();
  });

  it("shows a duplicate invoice number under the number, not as a generic error", async () => {
    const user = userEvent.setup();
    createFromCharges.mockRejectedValueOnce(
      new ApiError("Invoice number A-1 is already used. Pick a different number.", 409, {
        code: "DUPLICATE_INVOICE_NUMBER",
      })
    );
    renderModal({ initialClientId: "c1" });
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    const field = (await screen.findByLabelText("Invoice number")).closest(".field") as HTMLElement;
    await waitFor(() => expect(within(field).getByText(/already used/)).toBeInTheDocument());
  });

  it("tells you to refresh when some charges were just invoiced, and refreshes what's waiting", async () => {
    const user = userEvent.setup();
    createFromCharges.mockRejectedValueOnce(
      new ApiError("Some of these charges were just invoiced. Refresh and try again.", 409, {
        code: "CHARGES_ALREADY_INVOICED",
      })
    );
    const { onStale } = renderModal({ initialClientId: "c1" });
    await user.click(screen.getByRole("button", { name: "Save draft" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/just invoiced/);
    expect(onStale).toHaveBeenCalled();
  });

  it("is not shown when closed", () => {
    renderModal({ open: false });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
