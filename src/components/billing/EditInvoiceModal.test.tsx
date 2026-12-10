import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { EditInvoiceModal } from "./EditInvoiceModal";
import type { Invoice } from "../../types";

const update = vi.fn();
vi.mock("../../services/invoicesApi", () => ({
  invoicesApi: { update: (...a: unknown[]) => update(...a) },
}));

const draft = {
  id: "inv1",
  invoiceNumber: "INV-2026-0001",
  clientId: "c1",
  clientName: "Beach Co",
  date: "2026-03-01",
  dueDate: "2026-03-15",
  items: [{ name: "Supplies delivered: Soap", quantity: 2, unitPrice: 50, total: 100 }],
  subtotal: 100,
  taxRate: 13,
  taxLabel: "HST",
  tax: 13,
  total: 113,
  status: "draft",
  currency: "USD",
  notes: "",
} as unknown as Invoice;

beforeEach(() => {
  vi.clearAllMocks();
  update.mockImplementation(async (_id: string, body: object) => ({ ...draft, ...body }));
});

describe("Edit invoice", () => {
  it("shows what's on the invoice as read-only and says how to change it", () => {
    render(<EditInvoiceModal invoice={draft} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByText("Supplies delivered: Soap")).toBeInTheDocument();
    expect(screen.getByText(/delete the draft and invoice again/)).toBeInTheDocument();
    expect(screen.getByText(/charges go back to Ready to invoice/)).toBeInTheDocument();
    // Nothing to type in for the items
    expect(screen.queryByLabelText("Item name")).not.toBeInTheDocument();
  });

  it("recalculates the tax as the rate changes", async () => {
    const user = userEvent.setup();
    render(<EditInvoiceModal invoice={draft} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByText("HST (13%):").closest("div")).toHaveTextContent("$13.00");
    const rate = screen.getByLabelText("Tax rate (%)");
    await user.clear(rate);
    await user.type(rate, "5");
    expect(screen.getByText("HST (5%):").closest("div")).toHaveTextContent("$5.00");
    expect(screen.getByText("Total:").closest("div")).toHaveTextContent("$105.00");
  });

  it("saves dates, tax and notes without touching the items", async () => {
    const user = userEvent.setup();
    const onSaved = vi.fn();
    render(<EditInvoiceModal invoice={draft} onClose={vi.fn()} onSaved={onSaved} />);
    await user.type(screen.getByLabelText("Notes"), "Thanks!");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update).toHaveBeenCalledWith("inv1", {
      date: "2026-03-01",
      dueDate: "2026-03-15",
      status: "draft",
      notes: "Thanks!",
      taxRate: 13,
      taxLabel: "HST",
    });
    await waitFor(() => expect(onSaved).toHaveBeenCalled());
  });

  it("locks the tax once the invoice has been sent", async () => {
    const user = userEvent.setup();
    const sent = { ...draft, status: "sent" } as Invoice;
    render(<EditInvoiceModal invoice={sent} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.getByLabelText("Tax rate (%)")).toBeDisabled();
    expect(screen.getByText(/can only be changed while the invoice is a draft/)).toBeInTheDocument();
    expect(screen.getByText(/already been emailed/)).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(update).toHaveBeenCalled());
    expect(update.mock.calls[0][1]).not.toHaveProperty("taxRate");
  });

  it("shows the server's message when saving fails, and stays open", async () => {
    const user = userEvent.setup();
    update.mockRejectedValueOnce(new Error("Paid invoices cannot be edited."));
    const onSaved = vi.fn();
    render(<EditInvoiceModal invoice={draft} onClose={vi.fn()} onSaved={onSaved} />);
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Paid invoices cannot be edited.");
    expect(onSaved).not.toHaveBeenCalled();
  });

  it("is not shown without an invoice", () => {
    render(<EditInvoiceModal invoice={null} onClose={vi.fn()} onSaved={vi.fn()} />);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});
