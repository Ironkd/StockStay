import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { PropertiesPage } from "./PropertiesPage";
import type { Property } from "../types";

let teamRole = "owner";
let canWrite = true;
let maxProperties = 3;
let props: Property[] = [];

vi.mock("../hooks/useProperties", () => ({
  useProperties: () => ({
    properties: props,
    addProperty: vi.fn(),
    updateProperty: vi.fn(),
    setPropertyArchived: vi.fn(),
    refresh: vi.fn(),
  }),
}));

vi.mock("../contexts/useAuth", () => ({
  useAuth: () => ({ user: { teamRole, allowedPropertyIds: null }, canWrite }),
}));

vi.mock("../contexts/useToast", () => ({
  useToast: () => ({ success: vi.fn(), error: vi.fn(), info: vi.fn() }),
}));

vi.mock("../services/teamApi", () => ({
  teamApi: { getTeamLimits: vi.fn(async () => ({ effectiveMaxProperties: maxProperties })) },
}));
vi.mock("../services/clientsApi", () => ({ clientsApi: { getAll: vi.fn(async () => []) } }));
vi.mock("../services/stockLocationsApi", () => ({ stockLocationsApi: { getAll: vi.fn(async () => []) } }));

vi.mock("../components/property/BulkAddPropertiesModal", () => ({
  BulkAddPropertiesModal: ({ remaining }: { remaining: number | null }) => (
    <div role="dialog">Bulk add dialog (room for {String(remaining)})</div>
  ),
}));
vi.mock("../components/PropertyForm", () => ({ PropertyForm: () => <div role="dialog">Single property form</div> }));

const make = (id: string, name: string, archived = false): Property =>
  ({ id, name, location: "", clientId: null, createdAt: "", updatedAt: "", archivedAt: archived ? "2026-01-01" : null }) as Property;

function renderPage() {
  render(
    <MemoryRouter>
      <PropertiesPage />
    </MemoryRouter>
  );
}

beforeEach(() => {
  teamRole = "owner";
  canWrite = true;
  maxProperties = 3;
  props = [make("p1", "Beach House")];
});

describe("PropertiesPage: adding properties", () => {
  it("offers one or several from a single 'Add property' menu", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Beach House");

    await user.click(screen.getByText("Add property"));
    expect(screen.getByRole("menuitem", { name: "Add one property" })).toBeInTheDocument();
    await user.click(screen.getByRole("menuitem", { name: "Add several at once…" }));
    // 3 allowed, 1 used: room for 2.
    expect(await screen.findByText("Bulk add dialog (room for 2)")).toBeInTheDocument();
  });

  it("add one still opens the regular form", async () => {
    const user = userEvent.setup();
    renderPage();
    await screen.findByText("Beach House");
    await user.click(screen.getByText("Add property"));
    await user.click(screen.getByRole("menuitem", { name: "Add one property" }));
    expect(screen.getByText("Single property form")).toBeInTheDocument();
  });

  it("explains the plan limit in words instead of an empty dialog", async () => {
    const user = userEvent.setup();
    maxProperties = 1;
    renderPage();
    await screen.findByText("Beach House");
    await user.click(await screen.findByText("Add property"));
    await user.click(screen.getByRole("menuitem", { name: "Add several at once…" }));
    expect(await screen.findByText(/Your plan allows 1 property, and you have 1\./)).toBeInTheDocument();
    expect(screen.queryByText(/Bulk add dialog/)).not.toBeInTheDocument();
  });

  it("archived properties don't count against the plan", async () => {
    const user = userEvent.setup();
    maxProperties = 2;
    props = [make("p1", "Beach House"), make("p2", "Old Place", true)];
    renderPage();
    await screen.findByText("Beach House");
    await user.click(screen.getByText("Add property"));
    await user.click(screen.getByRole("menuitem", { name: "Add several at once…" }));
    expect(await screen.findByText("Bulk add dialog (room for 1)")).toBeInTheDocument();
  });

  it("only owners can add properties", async () => {
    teamRole = "member";
    renderPage();
    await screen.findByText("Beach House");
    expect(screen.queryByText("Add property")).not.toBeInTheDocument();
  });
});
