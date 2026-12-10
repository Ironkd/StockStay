import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { InvoiceList } from "./InvoiceList";
import type { Invoice } from "../../types";

const inv = (id: string, number: string, clientId: string, clientName: string, status: Invoice["status"], total = 100): Invoice =>
  ({
    id,
    invoiceNumber: number,
    clientId,
    clientName,
    date: "2026-03-01",
    dueDate: "2026-03-15",
    items: [],
    subtotal: total,
    tax: 0,
    total,
    status,
    currency: "USD",
    billingPeriodStart: null,
    billingPeriodEnd: null,
  }) as unknown as Invoice;

const invoices = [
  inv("1", "A-1", "c1", "Beach Co", "draft"),
  inv("2", "A-2", "c1", "Beach Co", "sent", 250),
  inv("3", "B-1", "c2", "Zed Stays", "paid"),
  inv("4", "A-0", "c1", "Beach Co", "void"),
];

const handlers = () => ({
  onFilterChange: vi.fn(),
  onShowMore: vi.fn(),
  onSend: vi.fn(),
  onEdit: vi.fn(),
  onDelete: vi.fn(),
  onDownload: vi.fn(),
  onInvoiceClient: vi.fn(),
});

const props = {
  invoices,
  total: 4,
  clientSummaries: {
    c1: { count: 3, unpaidCount: 1, unpaidTotal: 250 },
    c2: { count: 1, unpaidCount: 0, unpaidTotal: 0 },
  },
  filter: "all" as const,
  canWrite: true,
  hasMore: false,
};

describe("Invoice list", () => {
  it("groups invoices under their client, with how many and what's unpaid", () => {
    render(<InvoiceList {...props} {...handlers()} />);
    const beach = screen.getByRole("region", { name: "Beach Co" });
    expect(within(beach).getByText(/3 invoices · Unpaid \$250\.00/)).toBeInTheDocument();
    expect(within(beach).getByText("#A-1")).toBeInTheDocument();
    expect(within(beach).queryByText("#B-1")).not.toBeInTheDocument();
    const zed = screen.getByRole("region", { name: "Zed Stays" });
    expect(within(zed).getByText(/1 invoice$/)).toBeInTheDocument();
    expect(within(zed).queryByText(/Unpaid/)).not.toBeInTheDocument();
  });

  it("changes what's shown with the status filter", async () => {
    const user = userEvent.setup();
    const h = handlers();
    render(<InvoiceList {...props} {...h} />);
    await user.click(screen.getByRole("tab", { name: "Unpaid" }));
    expect(h.onFilterChange).toHaveBeenCalledWith("unpaid");
    expect(screen.getByRole("tab", { name: "All" })).toHaveAttribute("aria-selected", "true");
  });

  it("offers the right actions for each status", () => {
    render(<InvoiceList {...props} {...handlers()} />);
    const row = (n: string) => screen.getByText(`#${n}`).closest("tr") as HTMLElement;

    // Draft: send, download, edit, delete
    expect(within(row("A-1")).getByRole("button", { name: "Send" })).toBeInTheDocument();
    expect(within(row("A-1")).getByRole("button", { name: "Delete invoice A-1" })).toBeInTheDocument();
    // Sent: already emailed, can still be edited, and "void" (not delete)
    expect(within(row("A-2")).queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
    expect(within(row("A-2")).getByRole("button", { name: "Void invoice A-2" })).toBeInTheDocument();
    // Paid: read-only apart from the download
    expect(within(row("B-1")).queryByRole("button", { name: /Edit invoice/ })).not.toBeInTheDocument();
    expect(within(row("B-1")).getByRole("button", { name: /Download invoice B-1/ })).toBeInTheDocument();
    // Voided: kept as a record, labelled as such, nothing to change
    expect(within(row("A-0")).getByText("VOIDED")).toBeInTheDocument();
    expect(within(row("A-0")).queryByRole("button", { name: /Void invoice|Delete invoice/ })).not.toBeInTheDocument();
  });

  it("passes the clicked invoice to the page", async () => {
    const user = userEvent.setup();
    const h = handlers();
    render(<InvoiceList {...props} {...h} />);
    await user.click(screen.getByRole("button", { name: "Edit invoice A-1" }));
    expect(h.onEdit).toHaveBeenCalledWith(invoices[0]);
    await user.click(screen.getByRole("button", { name: "Delete invoice A-1" }));
    expect(h.onDelete).toHaveBeenCalledWith(invoices[0]);
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(h.onSend).toHaveBeenCalledWith(invoices[0]);
  });

  it("hides every change from people who can only look", () => {
    render(<InvoiceList {...props} {...handlers()} canWrite={false} />);
    expect(screen.queryByRole("button", { name: "Send" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Edit invoice|Delete invoice|Void invoice/ })).not.toBeInTheDocument();
  });

  it("shows more invoices on request", async () => {
    const user = userEvent.setup();
    const h = handlers();
    render(<InvoiceList {...props} {...h} total={60} hasMore />);
    expect(screen.getByText("Showing 4 of 60")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show more invoices" }));
    expect(h.onShowMore).toHaveBeenCalled();
  });

  it("invites the first invoice when there are none, and explains an empty filter", async () => {
    const user = userEvent.setup();
    const h = handlers();
    const { rerender } = render(<InvoiceList {...props} {...h} invoices={[]} total={0} />);
    expect(screen.getByText("No invoices yet")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Invoice a client" }));
    expect(h.onInvoiceClient).toHaveBeenCalled();

    rerender(<InvoiceList {...props} {...h} invoices={[]} total={0} filter="unpaid" />);
    expect(screen.getByText("No unpaid invoices")).toBeInTheDocument();
  });

  it("says which dates an invoice's charges cover", () => {
    const withPeriod = {
      ...invoices[0],
      billingPeriodStart: "2026-03-01T00:00:00.000Z",
      billingPeriodEnd: "2026-03-09T00:00:00.000Z",
    } as Invoice;
    render(<InvoiceList {...props} {...handlers()} invoices={[withPeriod]} />);
    expect(screen.getByText(/Charges from .* – /)).toBeInTheDocument();
  });
});
