import { describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ReadyToInvoice } from "./ReadyToInvoice";
import type { ReadyToInvoiceGroup, UnbilledLine } from "../../types";

const line = (id: string, item: string, amount: string, property: string, propertyId: string): UnbilledLine =>
  ({
    id,
    billBackAmount: amount,
    baseQtyDeployed: "10",
    isCredit: Number(amount) < 0,
    createdAt: "2026-03-01T12:00:00.000Z",
    supplyItem: { id: `si-${id}`, name: item },
    property: { id: propertyId, name: property },
  }) as unknown as UnbilledLine;

const client = (id: string, name: string) => ({
  id,
  name,
  email: `${id}@example.com`,
  taxRate: null,
  taxLabel: null,
  billingFrequency: "weekly" as const,
});

const beach: ReadyToInvoiceGroup = {
  client: client("c1", "Beach Co"),
  lines: [line("l1", "Soap", "12.00", "Beach House", "p1"), line("l2", "Towels", "-5.00", "Dune Cottage", "p2")],
  count: 2,
  charges: 12,
  credits: 5,
  net: 7,
  due: true,
  dueSince: "2026-03-09T00:00:00.000Z",
};
const alpine: ReadyToInvoiceGroup = {
  client: client("c2", "Alpine Stays"),
  lines: [line("l3", "Shampoo", "8.00", "Chalet", "p3")],
  count: 1,
  charges: 8,
  credits: 0,
  net: 8,
  due: false,
  dueSince: null,
};
const orphan: ReadyToInvoiceGroup = {
  client: null,
  lines: [line("l4", "Pods", "3.00", "Old place", "p4")],
  count: 1,
  charges: 3,
  credits: 0,
  net: 3,
  due: false,
  dueSince: null,
};

const base = { canWrite: true, onInvoiceNow: vi.fn() };

describe("Ready to invoice", () => {
  it("lists each client with how many charges they have and what it nets to", () => {
    render(<ReadyToInvoice {...base} groups={[beach, alpine]} />);
    expect(screen.getByRole("heading", { name: "Ready to invoice (3)" })).toBeInTheDocument();
    const group = screen.getByRole("region", { name: "Beach Co" });
    expect(within(group).getByText(/2 charges · Net \$7\.00/)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Alpine Stays" })).getByText(/1 charge · Net \$8\.00/)).toBeInTheDocument();
  });

  it("flags a client whose billing period has ended", () => {
    render(<ReadyToInvoice {...base} groups={[beach, alpine]} />);
    expect(within(screen.getByRole("region", { name: "Beach Co" })).getByText(/Due to invoice since/)).toBeInTheDocument();
    expect(within(screen.getByRole("region", { name: "Alpine Stays" })).queryByText(/Due to invoice/)).not.toBeInTheDocument();
  });

  it("'Invoice now' starts an invoice for that client only", async () => {
    const user = userEvent.setup();
    const onInvoiceNow = vi.fn();
    render(<ReadyToInvoice {...base} onInvoiceNow={onInvoiceNow} groups={[beach, alpine]} />);
    await user.click(screen.getByRole("button", { name: "Invoice Alpine Stays now" }));
    expect(onInvoiceNow).toHaveBeenCalledWith("c2");
  });

  it("hides 'Invoice now' from people who can't change things", () => {
    render(<ReadyToInvoice {...base} canWrite={false} groups={[beach]} />);
    expect(screen.queryByRole("button", { name: /Invoice .* now/ })).not.toBeInTheDocument();
  });

  it("shows the charges and credits inside a client when opened", async () => {
    const user = userEvent.setup();
    // Three clients, so the groups start folded away
    render(<ReadyToInvoice {...base} groups={[beach, alpine, orphan]} />);
    expect(screen.queryByText("Towels")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: /^Beach Co 2 charges/ }));
    expect(screen.getByText("Soap")).toBeInTheDocument();
    expect(screen.getByText("Credit")).toBeInTheDocument();
    expect(screen.getByText("Charge")).toBeInTheDocument();
  });

  it("explains charges whose property has lost its client, with no way to invoice them yet", () => {
    render(<ReadyToInvoice {...base} groups={[orphan]} />);
    const group = screen.getByRole("region", { name: "No client" });
    expect(within(group).getByText(/no longer have a client/)).toBeInTheDocument();
    expect(within(group).queryByRole("button", { name: /Invoice/ })).not.toBeInTheDocument();
  });

  it("shows only one property's charges when asked", () => {
    render(<ReadyToInvoice {...base} groups={[beach, alpine]} propertyId="p1" />);
    expect(screen.getByRole("heading", { name: "Ready to invoice (1)" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Alpine Stays" })).not.toBeInTheDocument();
    expect(screen.getByText("Soap")).toBeInTheDocument();
    expect(screen.queryByText("Towels")).not.toBeInTheDocument();
  });

  it("says nothing is waiting only when it really loaded", () => {
    const { rerender } = render(<ReadyToInvoice {...base} groups={[]} />);
    expect(screen.getByText("Nothing is waiting to be invoiced")).toBeInTheDocument();

    rerender(<ReadyToInvoice {...base} groups={[]} error="Network down" />);
    expect(screen.queryByText("Nothing is waiting to be invoiced")).not.toBeInTheDocument();
    expect(screen.getByText(/Couldn’t load the charges/)).toBeInTheDocument();
    expect(screen.getByText("Network down")).toBeInTheDocument();
  });

  it("never mentions the old 'Create draft invoices' button", () => {
    render(<ReadyToInvoice {...base} groups={[beach]} />);
    expect(screen.queryByText(/Create draft invoices/i)).not.toBeInTheDocument();
    expect(screen.getByText(/You don't have to wait for the end of a billing period/)).toBeInTheDocument();
  });
});
