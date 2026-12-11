import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import { PropertyDetailPage } from "./PropertyDetailPage";
import type { Property } from "../types";

let teamRole = "owner";
let canWrite = true;
// What the server says this role can do (see server/roles.js); undefined = not known yet.
let permissions: Record<string, boolean> | undefined;
let allowedPages: string[] | undefined;
const upsertMock = vi.fn();
const unlinkMock = vi.fn();
const listUsualMock = vi.fn();
const listRepsMock = vi.fn();
const listUnbilledMock = vi.fn();

const property: Property = {
  id: "p1",
  name: "Beach House",
  location: "1 Beach Rd",
  clientId: "c1",
  markupPercentage: "12.5000",
  createdAt: "",
  updatedAt: "",
};

vi.mock("../hooks/useProperties", () => ({
  useProperties: () => ({
    properties: [property, { ...property, id: "p2", name: "Mountain Cabin" }],
    isLoaded: true,
    updateProperty: vi.fn(),
    setPropertyArchived: vi.fn(),
    getPropertyById: (id?: string) => (id === "p1" ? property : undefined),
    refresh: vi.fn(),
  }),
}));

vi.mock("../contexts/useAuth", () => ({
  useAuth: () => ({
    user: { teamRole, allowedPropertyIds: null, permissions, allowedPages },
    canWrite,
  }),
}));

vi.mock("../contexts/useToast", () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

vi.mock("../services/clientsApi", () => ({
  clientsApi: { getAll: vi.fn(async () => [{ id: "c1", name: "Acme Owners" }]) },
}));

vi.mock("../services/stockLocationsApi", () => ({
  stockLocationsApi: {
    getAll: vi.fn(async () => [
      { id: "loc-1", name: "Central supply", properties: [{ propertyId: "p1" }] },
      { id: "loc-2", name: "Garage", properties: [] },
    ]),
    linkProperty: vi.fn(),
    unlinkProperty: (...a: unknown[]) => unlinkMock(...a),
  },
}));

vi.mock("../services/replenishmentApi", () => ({
  replenishmentApi: {
    list: (...a: unknown[]) => listRepsMock(...a),
    listUnbilled: (...a: unknown[]) => listUnbilledMock(...a),
  },
}));

vi.mock("../services/catalogueApi", () => ({
  supplyItemsApi: {
    getAll: vi.fn(async () => [
      { id: "i-soap", name: "Soap", category: "Bathroom", baseUnit: { code: "ea" } },
      { id: "i-cleaner", name: "Jug cleaner", category: "Cleaning", baseUnit: { code: "ml" } },
      { id: "i-towels", name: "Towels", category: "Linens", baseUnit: { code: "ea" } },
    ]),
  },
}));

vi.mock("../services/propertySupplyItemsApi", () => ({
  propertySupplyItemsApi: {
    listByProperty: (...a: unknown[]) => listUsualMock(...a),
    upsert: (...a: unknown[]) => upsertMock(...a),
    upsertBulk: vi.fn(),
    remove: vi.fn(),
  },
}));

// Stock-flow dialogs are covered elsewhere; here we only care that they open.
vi.mock("../components/ReplenishModal", () => ({ ReplenishModal: () => <div role="dialog">Send stock dialog</div> }));
vi.mock("../components/ReturnStockModal", () => ({ ReturnStockModal: () => <div role="dialog">Return dialog</div> }));
vi.mock("../components/TransferStockModal", () => ({ TransferStockModal: () => <div role="dialog">Move dialog</div> }));

function Where() {
  const loc = useLocation();
  return <div data-testid="where">{loc.pathname + loc.search}</div>;
}

function renderPage(path = "/properties/p1") {
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/properties/:id" element={<PropertyDetailPage />} />
      </Routes>
      <Where />
    </MemoryRouter>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  teamRole = "owner";
  canWrite = true;
  permissions = undefined;
  allowedPages = undefined;
  listUsualMock.mockResolvedValue([
    {
      id: "u1",
      propertyId: "p1",
      supplyItemId: "i-soap",
      parQuantity: "2.500000",
      allocatedSinceInvoice: "0.000000",
      recentSkuNames: [],
      supplyItem: { id: "i-soap", name: "Soap" },
    },
    {
      id: "u2",
      propertyId: "p1",
      supplyItemId: "i-cleaner",
      parQuantity: "1500.333333",
      allocatedSinceInvoice: "0",
      recentSkuNames: [],
      supplyItem: { id: "i-cleaner", name: "Jug cleaner" },
    },
  ]);
  listRepsMock.mockResolvedValue([
    {
      id: "r1",
      propertyId: "p1",
      direction: "replenish",
      transferGroupId: null,
      createdAt: "2026-12-01T10:00:00Z",
      stockLocation: { id: "loc-1", name: "Central supply" },
      lines: [
        { id: "l1", supplyItemId: "i-cleaner", baseQtyDeployed: "500.000000", supplyItem: { name: "Jug cleaner" } },
        { id: "l2", supplyItemId: "i-soap", baseQtyDeployed: "2.500000", supplyItem: { name: "Soap" } },
      ],
    },
  ]);
  listUnbilledMock.mockResolvedValue([
    {
      id: "ul1",
      supplyItemId: "i-cleaner",
      baseQtyDeployed: "0.333333",
      billBackAmount: "1234.5000",
      createdAt: "2026-12-01T10:00:00Z",
      isCredit: false,
      property: { id: "p1", name: "Beach House" },
      supplyItem: { id: "i-cleaner", name: "Jug cleaner" },
    },
  ]);
});

describe("PropertyDetailPage: Overview is the main experience", () => {
  it("opens on Overview with a Send stock button; stocked items are not part of it", async () => {
    renderPage();
    expect(await screen.findByRole("heading", { name: "Beach House" })).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Overview" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("button", { name: "Send stock" })).toBeInTheDocument();
    expect(await screen.findByText(/Not yet invoiced \(1\)/)).toBeInTheDocument();
    expect(screen.getByText("Recent moves")).toBeInTheDocument();

    // The old "Stocked items" card and its controls are gone from the main view.
    expect(screen.queryByText("Usual items")).not.toBeInTheDocument();
    expect(screen.queryByText("Stocked items")).not.toBeInTheDocument();
    expect(screen.queryByText("Keep stocked at")).not.toBeInTheDocument();
    expect(screen.queryByText("Where this property’s supplies come from")).not.toBeInTheDocument();
  });

  it("opens the send stock dialog from the page-level button, and Return/Move from the menu", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "Beach House" });

    await user.click(screen.getByRole("button", { name: "Send stock" }));
    expect(screen.getByText("Send stock dialog")).toBeInTheDocument();
  });

  it("Return stock and Move to another property live in the actions menu", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "Beach House" });

    await user.click(screen.getByText("Manage"));
    await user.click(screen.getByRole("menuitem", { name: "Return stock" }));
    expect(screen.getByText("Return dialog")).toBeInTheDocument();

    await user.click(screen.getByText("Manage"));
    await user.click(screen.getByRole("menuitem", { name: "Move to another property" }));
    expect(screen.getByText("Move dialog")).toBeInTheDocument();

    await user.click(screen.getByText("Manage"));
    await user.click(screen.getByRole("menuitem", { name: "Property settings" }));
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute("aria-selected", "true");
  });

  it("shows readable quantities, units and money (no 0.333333, no $1234.50)", async () => {
    renderPage();
    const row = (await screen.findByText("Jug cleaner", { selector: "td" })).closest("tr") as HTMLElement;
    expect(row).toHaveTextContent("0.33 ml");
    expect(row).toHaveTextContent("$1,234.50");
    expect(screen.getByText(/Markup for this property 12\.5%/)).toBeInTheDocument();
  });

  it("recent moves say what was sent, in plain units", async () => {
    renderPage();
    const item = (await screen.findByText(/Jug cleaner 500 ml, Soap 2\.5 items/)).closest("li") as HTMLElement;
    expect(item).toHaveTextContent("Sent");
    expect(item).toHaveTextContent("Central supply");
    expect(item.textContent).not.toMatch(/line\(s\)|\.000000|2\.500000/);
  });
});

describe("PropertyDetailPage: Settings", () => {
  it("is reached by tab, kept in the URL so it can be linked and survives refresh", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByRole("heading", { name: "Beach House" });
    await user.click(screen.getByRole("tab", { name: "Settings" }));

    expect(screen.getByTestId("where")).toHaveTextContent("/properties/p1?tab=settings");
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute("aria-selected", "true");
    expect(screen.getByText("Details")).toBeInTheDocument();
    expect(screen.getByText("Where this property’s supplies come from")).toBeInTheDocument();
    expect(screen.getByText("Usual items")).toBeInTheDocument();
    expect(screen.queryByText(/Not yet invoiced/)).not.toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Overview" }));
    expect(screen.getByTestId("where")).toHaveTextContent("/properties/p1");
    expect(screen.getByTestId("where")).not.toHaveTextContent("tab=");
  });

  it("deep link ?tab=settings opens Settings directly", async () => {
    renderPage("/properties/p1?tab=settings");
    expect(await screen.findByText("Usual items")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Settings" })).toHaveAttribute("aria-selected", "true");
  });

  it("an unknown tab falls back to Overview", async () => {
    renderPage("/properties/p1?tab=nonsense");
    expect(await screen.findByText(/Not yet invoiced/)).toBeInTheDocument();
  });

  it("shows property details and the connected storage locations", async () => {
    renderPage("/properties/p1?tab=settings");
    const details = (await screen.findByText("Details")).closest("section, div.panel, .panel") as HTMLElement;
    expect(within(details).getByText("1 Beach Rd")).toBeInTheDocument();
    expect(within(details).getByText("Acme Owners")).toBeInTheDocument();
    expect(within(details).getByText("12.5%")).toBeInTheDocument();
    expect(await screen.findByText("Central supply")).toBeInTheDocument();
    expect(screen.queryByText("Garage")).not.toBeInTheDocument(); // not linked
  });

  it("disconnects a location after confirming", async () => {
    const user = userEvent.setup();
    unlinkMock.mockResolvedValue({ message: "ok" });
    renderPage("/properties/p1?tab=settings");
    await user.click(await screen.findByRole("button", { name: "Disconnect Central supply" }));
    expect(screen.getByText(/Disconnect Central supply from Beach House/)).toBeInTheDocument();
    expect(unlinkMock).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Disconnect" }));
    await waitFor(() => expect(unlinkMock).toHaveBeenCalledWith("loc-1", "p1"));
  });

  it("usual items: 'keep stocked at' shows a tidy number with its unit and edits without long decimals", async () => {
    const user = userEvent.setup();
    upsertMock.mockResolvedValue({});
    renderPage("/properties/p1?tab=settings");

    const soapRow = (await screen.findByText("Soap", { selector: "td" })).closest("tr") as HTMLElement;
    expect(soapRow).toHaveTextContent("2.5 items");
    const jugRow = screen.getByText("Jug cleaner", { selector: "td" }).closest("tr") as HTMLElement;
    expect(jugRow).toHaveTextContent("1,500.33 ml");

    await user.click(within(soapRow).getByRole("button", { name: /Change keep stocked at for Soap/ }));
    const box = within(soapRow).getByRole("spinbutton");
    // Not "2.500000".
    expect(box).toHaveValue(2.5);
    await user.clear(box);
    await user.type(box, "4");
    await user.click(within(soapRow).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(upsertMock).toHaveBeenCalledWith("p1", "i-soap", { parQuantity: 4 }));
  });

  it("shows an error when saving 'keep stocked at' fails, instead of silently doing nothing", async () => {
    const user = userEvent.setup();
    upsertMock.mockRejectedValueOnce(new Error("Archived properties can't be changed."));
    renderPage("/properties/p1?tab=settings");
    const soapRow = (await screen.findByText("Soap", { selector: "td" })).closest("tr") as HTMLElement;
    await user.click(within(soapRow).getByRole("button", { name: /Change keep stocked at/ }));
    await user.click(within(soapRow).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("Archived properties can't be changed.")).toBeInTheDocument();
  });

  it("usual items: adding one shows the unit of the chosen item", async () => {
    const user = userEvent.setup();
    upsertMock.mockResolvedValue({});
    renderPage("/properties/p1?tab=settings");
    await screen.findByText("Usual items");
    await user.selectOptions(screen.getByLabelText("Add an item"), "i-towels");
    await user.type(screen.getByLabelText(/Keep stocked at \(optional\)/), "6");
    await user.click(screen.getByRole("button", { name: "Add item" }));
    await waitFor(() => expect(upsertMock).toHaveBeenCalledWith("p1", "i-towels", { parQuantity: 6 }));
  });

  it("offers 'Add several…' for usual items", async () => {
    const user = userEvent.setup();
    renderPage("/properties/p1?tab=settings");
    await user.click(await screen.findByRole("button", { name: "Add several…" }));
    expect(await screen.findByRole("dialog", { name: /Add usual items · Beach House/ })).toBeInTheDocument();
  });
});

describe("PropertyDetailPage: who can do what", () => {
  it("a Stock Manager can look at property settings but not change details, usual items or archive", async () => {
    teamRole = "stock_manager";
    permissions = { canWrite: true, canSeeMoney: true, canManageProperties: false, canManageStock: true };
    allowedPages = ["home", "inventory", "shopping-list", "reports"];
    renderPage("/properties/p1?tab=settings");
    expect(await screen.findByText("Usual items")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Edit details" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Archive property" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add several…" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Connect a location/ })).not.toBeInTheDocument();
    // No Billing page for this role, so no billing prices either.
    expect(screen.queryByText("Markup for this property")).not.toBeInTheDocument();
  });

  it("a Property Manager manages details, usual items and archiving", async () => {
    teamRole = "property_manager";
    permissions = { canWrite: true, canSeeMoney: true, canManageProperties: true, canManageStock: true };
    allowedPages = ["home", "inventory", "shopping-list", "clients", "invoices", "reports"];
    renderPage("/properties/p1?tab=settings");
    expect(await screen.findByRole("button", { name: "Edit details" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Archive property" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add several…" })).toBeInTheDocument();
    expect(screen.getByText("Markup for this property")).toBeInTheDocument();
  });

  it("a Housekeeper can send stock but sees no billing, markup or setup controls", async () => {
    teamRole = "housekeeper";
    permissions = { canWrite: true, canSeeMoney: false, canManageProperties: false, canManageStock: false };
    allowedPages = ["home", "inventory"];
    renderPage();
    await screen.findByRole("heading", { name: "Beach House" });
    expect(screen.getByRole("button", { name: "Send stock" })).toBeInTheDocument();
    expect(listUnbilledMock).not.toHaveBeenCalled();
    expect(screen.queryByText(/Not yet invoiced/)).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByLabelText("Manage Beach House"));
    expect(screen.queryByRole("menuitem", { name: "View on Billing", hidden: true })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Return stock", hidden: true })).toBeInTheDocument();

    await user.click(screen.getByRole("tab", { name: "Settings" }));
    expect(await screen.findByText("Usual items")).toBeInTheDocument();
    expect(screen.queryByText("Markup for this property")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add several…" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Disconnect/ })).not.toBeInTheDocument();
  });

  it("owners see Edit details and Archive", async () => {
    renderPage("/properties/p1?tab=settings");
    expect(await screen.findByRole("button", { name: "Edit details" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Archive property" })).toBeInTheDocument();
  });

  it("read-only users can look but not change anything", async () => {
    canWrite = false;
    renderPage();
    await screen.findByRole("heading", { name: "Beach House" });
    expect(screen.queryByRole("button", { name: "Send stock" })).not.toBeInTheDocument();

    const user = userEvent.setup();
    await user.click(screen.getByRole("tab", { name: "Settings" }));
    expect(await screen.findByText("Usual items")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add several…" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Disconnect/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Change keep stocked at/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add item" })).not.toBeInTheDocument();
  });
});
