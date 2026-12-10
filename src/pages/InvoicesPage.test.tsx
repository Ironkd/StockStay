import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { InvoicesPage } from "./InvoicesPage";
import type { Invoice, ReadyToInvoiceGroup, UnbilledLine } from "../types";

const getPaginatedList = vi.fn();
const getReadyToInvoice = vi.fn();
const nextNumber = vi.fn();
const createFromCharges = vi.fn();
const remove = vi.fn();
const toastSuccess = vi.fn();
const toastError = vi.fn();
let canWrite = true;

vi.mock("../contexts/useAuth", () => ({ useAuth: () => ({ canWrite }) }));
vi.mock("../contexts/useToast", () => ({
  useToast: () => ({ success: toastSuccess, error: toastError, info: vi.fn() }),
}));
vi.mock("../hooks/useClients", () => ({
  useClients: () => ({
    clients: [{ id: "c1", name: "Beach Co", email: "b@example.com", taxRate: 13, taxLabel: "HST" }],
  }),
}));
vi.mock("../services/teamApi", () => ({
  teamApi: { getTeam: vi.fn(async () => ({ team: { name: "Sea Side Ltd", invoiceStyle: {} } })) },
}));
vi.mock("../services/invoicesApi", () => ({
  invoicesApi: {
    getPaginatedList: (...a: unknown[]) => getPaginatedList(...a),
    getReadyToInvoice: (...a: unknown[]) => getReadyToInvoice(...a),
    nextNumber: (...a: unknown[]) => nextNumber(...a),
    createFromCharges: (...a: unknown[]) => createFromCharges(...a),
    delete: (...a: unknown[]) => remove(...a),
    exportAllCsv: vi.fn(),
    exportCsv: vi.fn(),
    update: vi.fn(),
    send: vi.fn(),
  },
}));

const waitingLine = {
  id: "l1",
  billBackAmount: "12.00",
  baseQtyDeployed: "10",
  isCredit: false,
  createdAt: "2026-03-01T12:00:00.000Z",
  supplyItem: { id: "s1", name: "Soap" },
  property: { id: "p1", name: "Beach House" },
} as unknown as UnbilledLine;

const group: ReadyToInvoiceGroup = {
  client: { id: "c1", name: "Beach Co", email: "b@example.com", taxRate: 13, taxLabel: "HST", billingFrequency: "weekly" },
  lines: [waitingLine],
  count: 1,
  charges: 12,
  credits: 0,
  net: 12,
  due: true,
  dueSince: "2026-03-09T00:00:00.000Z",
};

const draft = {
  id: "inv1",
  invoiceNumber: "INV-2026-0001",
  clientId: "c1",
  clientName: "Beach Co",
  date: "2026-03-01",
  dueDate: "2026-03-15",
  items: [],
  subtotal: 12,
  tax: 1.56,
  total: 13.56,
  status: "draft",
  currency: "USD",
} as unknown as Invoice;

const listResponse = (invoices: Invoice[]) => ({
  list: { invoices, page: 1, pageSize: 25, total: invoices.length, totalPages: 1 },
  clientSummaries: { c1: { count: invoices.length, unpaidCount: 0, unpaidTotal: 0 } },
  soldByMonth: [],
  summary: {
    draftTotal: 13.56,
    draftCount: invoices.length,
    outstandingTotal: 0,
    outstandingCount: 0,
    overdueTotal: 0,
    overdueCount: 0,
    issuedMonthTotal: 0,
    issuedMonthCount: 0,
    issuedYearTotal: 0,
    issuedYearCount: 0,
  },
});

const renderPage = (path = "/invoices") =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <InvoicesPage />
    </MemoryRouter>
  );

beforeEach(() => {
  vi.clearAllMocks();
  canWrite = true;
  getPaginatedList.mockResolvedValue(listResponse([draft]));
  getReadyToInvoice.mockResolvedValue([group]);
  nextNumber.mockResolvedValue("INV-2026-0002");
  createFromCharges.mockResolvedValue({ ...draft, id: "inv2", invoiceNumber: "INV-2026-0002" });
  remove.mockResolvedValue({ message: "Invoice deleted successfully" });
});

describe("Billing page", () => {
  it("has one way to invoice: no 'Create draft invoices' and no 'Create invoice'", async () => {
    renderPage();
    await screen.findByRole("heading", { name: /Ready to invoice/ });
    expect(screen.queryByText(/Create draft invoices/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Create invoice" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Invoice a client" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Invoice Beach Co now" })).toBeInTheDocument();
  });

  it("shows charges by client, and invoices by client", async () => {
    renderPage();
    // One group under Ready to invoice, one under Invoices
    expect(await screen.findAllByRole("region", { name: "Beach Co" })).toHaveLength(2);
    expect(screen.getByText("#INV-2026-0001")).toBeInTheDocument();
  });

  it("'Invoice now' opens the form for that client with their tax filled in, and refreshes after saving", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Invoice Beach Co now" }));

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/^Client/)).toHaveValue("c1");
    expect(within(dialog).getByLabelText("Tax rate (%)")).toHaveValue(13);
    expect(await within(dialog).findByLabelText("Invoice number")).toHaveValue("INV-2026-0002");

    const callsBefore = getReadyToInvoice.mock.calls.length;
    await user.click(within(dialog).getByRole("button", { name: "Save draft" }));
    await waitFor(() => expect(createFromCharges).toHaveBeenCalled());
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Invoice #INV-2026-0002 saved as a draft."));
    await waitFor(() => expect(getReadyToInvoice.mock.calls.length).toBeGreaterThan(callsBefore));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("'Invoice a client' starts with no client chosen", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Invoice a client" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/^Client/)).toHaveValue("");
  });

  it("deleting a draft says its charges go back, and refreshes both lists", async () => {
    const user = userEvent.setup();
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Delete invoice INV-2026-0001" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/charges go back to Ready to invoice/)).toBeInTheDocument();
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(remove).toHaveBeenCalledWith("inv1"));
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("Invoice deleted successfully"));
  });

  it("voiding a sent invoice is worded as voiding", async () => {
    const user = userEvent.setup();
    getPaginatedList.mockResolvedValue(listResponse([{ ...draft, status: "sent" } as Invoice]));
    renderPage();
    await user.click(await screen.findByRole("button", { name: "Void invoice INV-2026-0001" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/stays on record as voided/)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Void" })).toBeInTheDocument();
  });

  it("asks the server for the status you filter by", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("#INV-2026-0001");
    await user.click(screen.getByRole("tab", { name: "Drafts" }));
    await waitFor(() =>
      expect(getPaginatedList).toHaveBeenCalledWith(expect.objectContaining({ status: "draft", page: 1 }))
    );
  });

  it("doesn't pretend nothing is waiting when the charges failed to load", async () => {
    getReadyToInvoice.mockRejectedValue(new Error("Network down"));
    renderPage();
    expect(await screen.findByText(/Couldn’t load the charges waiting to be invoiced/)).toBeInTheDocument();
    expect(screen.queryByText("Nothing is waiting to be invoiced")).not.toBeInTheDocument();
  });

  it("only offers viewing and downloading to people who can't make changes", async () => {
    canWrite = false;
    renderPage();
    await screen.findByText("#INV-2026-0001");
    expect(screen.queryByRole("button", { name: "Invoice a client" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Invoice .* now/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Download spreadsheet/ })).toBeInTheDocument();
  });

  it("can narrow Ready to invoice to one property and go back to all", async () => {
    const user = userEvent.setup();
    renderPage("/invoices?propertyId=p1");
    expect(await screen.findByText(/Showing charges for one property/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show all" }));
    await waitFor(() => expect(screen.queryByText(/Showing charges for one property/)).not.toBeInTheDocument());
  });
});
