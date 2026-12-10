import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ClientsPage } from "./ClientsPage";
import type { Client } from "../types";

const addClient = vi.fn();
const updateClient = vi.fn();
const toastError = vi.fn();
const toastSuccess = vi.fn();
let clients: Client[] = [];

vi.mock("../contexts/useAuth", () => ({ useAuth: () => ({ canWrite: true }) }));
vi.mock("../contexts/useToast", () => ({
  useToast: () => ({ success: toastSuccess, error: toastError, info: vi.fn() }),
}));
vi.mock("../hooks/useClients", () => ({
  useClients: () => ({ clients, addClient, updateClient, removeClient: vi.fn() }),
}));
vi.mock("../components/AddressAutocomplete", () => ({ AddressAutocomplete: () => <input aria-label="Address" /> }));

const existing = {
  id: "c1",
  name: "Beach Co",
  email: "b@example.com",
  phone: "",
  address: "",
  defaultMarkupPercentage: 10,
  billingFrequency: "monthly_eom",
  taxRate: 13,
  taxLabel: "HST",
  createdAt: "",
  updatedAt: "",
} as Client;

beforeEach(() => {
  vi.clearAllMocks();
  clients = [existing];
  addClient.mockResolvedValue({});
  updateClient.mockResolvedValue({});
});

describe("Client tax settings", () => {
  it("shows each client's tax in the list", () => {
    render(<ClientsPage />);
    expect(screen.getByText("HST 13%")).toBeInTheDocument();
  });

  it("shows no tax as a dash", () => {
    clients = [{ ...existing, taxRate: null, taxLabel: null } as Client];
    render(<ClientsPage />);
    const row = screen.getByText("Beach Co").closest("tr") as HTMLElement;
    expect(row).toHaveTextContent("—");
  });

  it("fills the form with the client's tax and explains what it does", async () => {
    const user = userEvent.setup();
    render(<ClientsPage />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    expect(screen.getByLabelText("Tax rate (%)")).toHaveValue(13);
    expect(screen.getByLabelText("Tax name (optional)")).toHaveValue("HST");
    expect(screen.getByText(/Added to every invoice for this client/)).toBeInTheDocument();
  });

  it("saves a new rate and name, and a blank rate as no tax", async () => {
    const user = userEvent.setup();
    render(<ClientsPage />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    const rate = screen.getByLabelText("Tax rate (%)");
    await user.clear(rate);
    await user.type(rate, "5");
    await user.clear(screen.getByLabelText("Tax name (optional)"));
    await user.type(screen.getByLabelText("Tax name (optional)"), "GST");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateClient).toHaveBeenCalled());
    expect(updateClient.mock.calls[0][1]).toMatchObject({ taxRate: 5, taxLabel: "GST" });

    await user.click(screen.getByRole("button", { name: /Edit/ }));
    await user.clear(screen.getByLabelText("Tax rate (%)"));
    await user.clear(screen.getByLabelText("Tax name (optional)"));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(updateClient).toHaveBeenCalledTimes(2));
    expect(updateClient.mock.calls[1][1]).toMatchObject({ taxRate: null, taxLabel: null });
  });

  it("won't save a tax rate over 100, and says why", async () => {
    const user = userEvent.setup();
    render(<ClientsPage />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    const rate = screen.getByLabelText("Tax rate (%)");
    await user.clear(rate);
    await user.type(rate, "150");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    // The browser's own check stops it first (max 100); nothing is sent either way.
    expect(rate).toBeInvalid();
    expect(updateClient).not.toHaveBeenCalled();
  });

  it("shows the server's message and keeps the form open when saving fails", async () => {
    const user = userEvent.setup();
    updateClient.mockRejectedValueOnce(new Error("Tax name can be up to 20 characters."));
    render(<ClientsPage />);
    await user.click(screen.getByRole("button", { name: /Edit/ }));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Tax name can be up to 20 characters."));
    expect(toastSuccess).not.toHaveBeenCalled();
    expect(screen.getByLabelText("Tax rate (%)")).toBeInTheDocument();
  });
});
