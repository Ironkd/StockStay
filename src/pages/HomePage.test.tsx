import React from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { HomePage } from "./HomePage";
import type { Invoice, LocationLowStockRow, Property, Sku, UnbilledLine } from "../types";

const mockUseAuth = vi.fn();
const mockUseInvoices = vi.fn();
const mockUseProperties = vi.fn();

const listLowStockMock = vi.fn();
const listUnbilledMock = vi.fn();
const getAllSkusMock = vi.fn();

vi.mock("../contexts/useAuth", () => ({
  useAuth: () => mockUseAuth(),
}));

vi.mock("../hooks/useInvoices", () => ({
  useInvoices: () => mockUseInvoices(),
}));

vi.mock("../hooks/useProperties", () => ({
  useProperties: () => mockUseProperties(),
}));

vi.mock("../services/catalogueApi", () => ({
  locationSupplyThresholdsApi: {
    listLowStock: () => listLowStockMock(),
  },
  skusApi: {
    getAll: () => getAllSkusMock(),
  },
}));

vi.mock("../services/replenishmentApi", () => ({
  replenishmentApi: {
    listUnbilled: () => listUnbilledMock(),
  },
}));

const defaultProperties: Property[] = [
  {
    id: "property-1",
    name: "Property 1",
    clientId: null,
    markupPercentage: "0",
    location: "",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  },
];

const createInvoice = (overrides: Partial<Invoice> = {}): Invoice => ({
  id: overrides.id ?? crypto.randomUUID(),
  invoiceNumber: overrides.invoiceNumber ?? "INV-1",
  clientId: overrides.clientId ?? "client-1",
  clientName: overrides.clientName ?? "Client 1",
  date: overrides.date ?? "2026-09-01",
  dueDate: overrides.dueDate ?? "2026-09-01",
  items: overrides.items ?? [],
  lines: overrides.lines,
  billingPeriodStart: overrides.billingPeriodStart,
  billingPeriodEnd: overrides.billingPeriodEnd,
  taxRate: overrides.taxRate,
  subtotal: overrides.subtotal ?? 100,
  tax: overrides.tax ?? 0,
  total: overrides.total ?? 100,
  status: overrides.status ?? "sent",
  notes: overrides.notes,
  createdAt: overrides.createdAt ?? "2026-09-01T00:00:00.000Z",
  updatedAt: overrides.updatedAt ?? "2026-09-01T00:00:00.000Z",
});

const renderHomePage = () =>
  render(
    <MemoryRouter>
      <HomePage />
    </MemoryRouter>
  );

const toiletPaperLow = (over: Partial<LocationLowStockRow> = {}): LocationLowStockRow => ({
  id: "threshold-1",
  stockLocationId: "loc-1",
  supplyItemId: "item-tp",
  reorderPoint: "60.000000",
  reorderQuantity: "48.000000",
  onHandBase: "48.000000",
  suggestedBuyBase: "48.000000",
  stockLocation: { id: "loc-1", name: "Central supply" },
  supplyItem: {
    id: "item-tp",
    name: "Toilet paper",
    category: "Bathroom",
    baseUnitId: "uom_ea",
    baseUnit: { id: "uom_ea", code: "ea", name: "Each" },
  },
  ...over,
});

const tp24 = {
  id: "sku-tp24",
  teamId: "team-1",
  supplyItemId: "item-tp",
  name: "TP 24",
  supplier: null,
  brand: null,
  packSize: "24.000000",
  purchasePrice: "20",
  unitRate: "0.83",
  archivedAt: null,
  createdAt: "",
  updatedAt: "",
  stockOnHands: [{ id: "soh-1", skuId: "sku-tp24", stockLocationId: "loc-1", quantity: "2.000000" }],
} as Sku;

const unbilledLine = (clientId: string, clientName: string, amount: string, id: string) =>
  ({
    id,
    billBackAmount: amount,
    isCredit: Number(amount) < 0,
    property: { id: `prop-${clientId}`, name: "Maple Street", client: { id: clientId, name: clientName } },
  }) as unknown as UnbilledLine;

describe("HomePage", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    mockUseAuth.mockReturnValue({
      user: { teamRole: "owner", allowedPropertyIds: null },
    });

    mockUseInvoices.mockReturnValue({
      invoices: [],
      loading: false,
      error: null,
      refresh: vi.fn(),
    });

    mockUseProperties.mockReturnValue({
      properties: defaultProperties,
      isLoaded: true,
      error: null,
      refresh: vi.fn(),
    });

    listLowStockMock.mockResolvedValue([]);
    listUnbilledMock.mockResolvedValue([]);
    getAllSkusMock.mockResolvedValue([]);
  });

  it("surfaces property, invoice, and dashboard load errors with retry actions", async () => {
    const refreshInvoices = vi.fn();
    const refreshProperties = vi.fn();

    mockUseInvoices.mockReturnValue({
      invoices: [],
      loading: false,
      error: "Invoice API failed",
      refresh: refreshInvoices,
    });

    mockUseProperties.mockReturnValue({
      properties: [],
      isLoaded: true,
      error: "Property API failed",
      refresh: refreshProperties,
    });

    listLowStockMock.mockRejectedValue(new Error("Dashboard API failed"));
    listUnbilledMock.mockRejectedValue(new Error("Dashboard API failed"));
    getAllSkusMock.mockRejectedValue(new Error("Dashboard API failed"));

    renderHomePage();

    expect(await screen.findByText(/couldn't load properties/i)).toBeInTheDocument();
    expect(await screen.findByText(/couldn't load dashboard data/i)).toBeInTheDocument();
    expect(screen.getByText(/couldn't load overdue invoices/i)).toBeInTheDocument();

    const retryDashboardButtons = screen.getAllByRole("button", {
      name: /retry dashboard data/i,
    });
    await userEvent.click(retryDashboardButtons[0]);
    await waitFor(() => expect(listLowStockMock).toHaveBeenCalledTimes(2));

    await userEvent.click(screen.getByRole("button", { name: /retry invoices/i }));
    expect(refreshInvoices).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByRole("button", { name: /retry properties/i }));
    expect(refreshProperties).toHaveBeenCalledTimes(1);
  });

  it("keeps the dashboard in a loading state while invoices are still loading", () => {
    mockUseInvoices.mockReturnValue({
      invoices: [],
      loading: true,
      error: null,
      refresh: vi.fn(),
    });

    renderHomePage();

    expect(screen.getByLabelText(/loading dashboard/i)).toBeInTheDocument();
    expect(screen.queryByText(/no overdue invoices/i)).not.toBeInTheDocument();
  });

  it("uses the full overdue set for totals while limiting the displayed rows", async () => {
    const overdueInvoices = Array.from({ length: 12 }, (_, index) =>
      createInvoice({
        id: `invoice-${index + 1}`,
        invoiceNumber: `INV-${index + 1}`,
        dueDate: `2026-09-${String(index + 1).padStart(2, "0")}`,
        total: 100,
      })
    );

    mockUseInvoices.mockReturnValue({
      invoices: [
        ...overdueInvoices,
        createInvoice({
          id: "invoice-invalid",
          invoiceNumber: "INV-BAD",
          dueDate: "not-a-date",
          total: 50,
        }),
      ],
      loading: false,
      error: null,
      refresh: vi.fn(),
    });

    renderHomePage();

    expect(await screen.findByText("$1,200.00")).toBeInTheDocument();
    expect(
      screen.getByText(
        (_, element) =>
          Boolean(
            element?.classList.contains("overdue-count") && element.textContent === "12"
          )
      )
    ).toBeInTheDocument();
    expect(screen.getByText(/1 invoice with invalid due date was skipped/i)).toBeInTheDocument();

    const rows = within(screen.getByRole("table")).getAllByRole("row");
    expect(rows).toHaveLength(11);
    expect(screen.queryByText("#INV-11")).not.toBeInTheDocument();
    expect(screen.queryByText("#INV-12")).not.toBeInTheDocument();
    expect(screen.getByText("#INV-1")).toBeInTheDocument();
  });

  it("nudges new teams to receive stock in plain words, with the receive shortcut", async () => {
    renderHomePage();
    const card = await screen.findByRole("button", {
      name: "Receive stock because nothing is in stock yet",
    });
    expect(card).toHaveTextContent("Nothing in stock yet. Receive some");
    expect(card.textContent).not.toMatch(/packs on hand/i);
  });

  describe("Running low", () => {
    it("lists what is low in plain words, with the packs behind the total and a Receive link", async () => {
      listLowStockMock.mockResolvedValue([toiletPaperLow()]);
      getAllSkusMock.mockResolvedValue([tp24]);

      renderHomePage();

      const list = await screen.findByRole("list", { name: /items running low/i });
      const row = within(list).getByRole("listitem");
      expect(row).toHaveTextContent("Toilet paper");
      expect(row).toHaveTextContent("Central supply · Bathroom");
      expect(row).toHaveTextContent("48 items in stock (2 × pack of 24)");
      expect(row).toHaveTextContent("Low-stock alert at 60 items");
      expect(row).toHaveTextContent("Usually buy 48 items");
      expect(within(row).getByRole("link", { name: /receive toilet paper at central supply/i })).toHaveAttribute(
        "href",
        "/stock/loc-1?receive=1"
      );
      expect(
        screen.getByRole("button", { name: "View 1 items running low" })
      ).toBeInTheDocument();
    });

    it("says an item is out of stock when there is none", async () => {
      listLowStockMock.mockResolvedValue([toiletPaperLow({ onHandBase: "0.000000" })]);
      renderHomePage();
      const list = await screen.findByRole("list", { name: /items running low/i });
      expect(list).toHaveTextContent("Out of stock");
    });

    it("shows the six most urgent and says how many more there are", async () => {
      listLowStockMock.mockResolvedValue(
        Array.from({ length: 8 }, (_, i) => toiletPaperLow({ id: `t${i}` }))
      );
      renderHomePage();
      const list = await screen.findByRole("list", { name: /items running low/i });
      expect(within(list).getAllByRole("listitem")).toHaveLength(6);
      expect(screen.getByText(/and 2 more\./i)).toBeInTheDocument();
      expect(screen.getByRole("link", { name: /see all in stock/i })).toHaveAttribute("href", "/stock");
    });

    it("when nothing is low, explains how to set an alert (and that packs count as single items)", async () => {
      renderHomePage();
      expect(await screen.findByText(/nothing is running low/i)).toBeInTheDocument();
      expect(screen.getByText(/set its low-stock alert/i)).toBeInTheDocument();
      expect(screen.getByText(/a pack of 24 counts as 24/i)).toBeInTheDocument();
    });

    it("still loads under React StrictMode (dev), which mounts the page twice", async () => {
      listLowStockMock.mockResolvedValue([toiletPaperLow()]);
      getAllSkusMock.mockResolvedValue([tp24]);

      render(
        <React.StrictMode>
          <MemoryRouter>
            <HomePage />
          </MemoryRouter>
        </React.StrictMode>
      );

      expect(await screen.findByRole("list", { name: /items running low/i })).toBeInTheDocument();
      expect(screen.queryByLabelText(/loading dashboard/i)).not.toBeInTheDocument();
    });
  });

  describe("Waiting to be invoiced", () => {
    it("totals each client's charges, biggest first, with a link to Billing", async () => {
      listUnbilledMock.mockResolvedValue([
        unbilledLine("a", "Alder Co", "10.50", "l1"),
        unbilledLine("a", "Alder Co", "-2.00", "l2"),
        unbilledLine("b", "Birch Ltd", "40", "l3"),
      ]);
      renderHomePage();

      const list = await screen.findByRole("list", {
        name: /clients with charges waiting to be invoiced/i,
      });
      const [first, second] = within(list).getAllByRole("listitem");
      expect(first).toHaveTextContent("Birch Ltd");
      expect(first).toHaveTextContent("1 charge not yet invoiced");
      expect(first).toHaveTextContent("$40.00");
      expect(second).toHaveTextContent("Alder Co");
      expect(second).toHaveTextContent("2 charges not yet invoiced");
      expect(second).toHaveTextContent("$8.50");
      expect(screen.getByRole("link", { name: /go to billing to invoice/i })).toHaveAttribute(
        "href",
        "/billing"
      );
    });

    it("says so when nothing is waiting", async () => {
      renderHomePage();
      expect(await screen.findByText(/nothing is waiting to be invoiced/i)).toBeInTheDocument();
    });
  });

  describe("for someone who can't see prices or billing (Housekeeper)", () => {
    beforeEach(() => {
      mockUseAuth.mockReturnValue({
        user: {
          teamRole: "housekeeper",
          allowedPropertyIds: null,
          allowedPages: ["home", "inventory"],
          permissions: { canSeeMoney: false, canWrite: true },
        },
      });
      listLowStockMock.mockResolvedValue([toiletPaperLow()]);
      getAllSkusMock.mockResolvedValue([tp24]);
    });

    it("still shows what is running low, but no money, invoicing or billing links", async () => {
      renderHomePage();
      expect(await screen.findByText("Toilet paper")).toBeInTheDocument();
      expect(screen.queryByText(/waiting to be invoiced/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/not yet invoiced/i)).not.toBeInTheDocument();
      expect(screen.queryByText(/overdue/i)).not.toBeInTheDocument();
      expect(screen.queryByRole("link", { name: /billing/i })).not.toBeInTheDocument();
      expect(document.body.textContent).not.toMatch(/\$\d/);
    });

    it("doesn't offer to receive stock, which a Housekeeper can't do", async () => {
      mockUseAuth.mockReturnValue({
        user: {
          teamRole: "housekeeper",
          allowedPropertyIds: null,
          allowedPages: ["home", "inventory"],
          permissions: { canSeeMoney: false, canWrite: true, canManageStock: false },
        },
      });
      renderHomePage();
      await screen.findByText("Toilet paper");
      expect(screen.queryByRole("link", { name: /^Receive/ })).not.toBeInTheDocument();
    });

    it("never asks the server for unbilled charges", async () => {
      renderHomePage();
      await screen.findByText("Toilet paper");
      expect(listUnbilledMock).not.toHaveBeenCalled();
    });
  });

  it("uses plain-language words, not developer or accounting jargon", async () => {
    listLowStockMock.mockResolvedValue([toiletPaperLow()]);
    listUnbilledMock.mockResolvedValue([unbilledLine("a", "Alder Co", "10", "l1")]);
    getAllSkusMock.mockResolvedValue([tp24]);
    const { container } = renderHomePage();
    await screen.findByRole("list", { name: /items running low/i });
    const text = container.textContent || "";
    expect(text).not.toMatch(/reorder|\bSKU|on hand|unbilled|replenish|base unit|par level/i);
  });
});
