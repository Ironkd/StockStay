import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PropertyForm } from "./PropertyForm";
import type { Client, Property } from "../types";

const client = (over: Partial<Client> = {}): Client =>
  ({
    id: "c1",
    name: "Sea Homes",
    email: "a@b.test",
    defaultMarkupPercentage: 15,
    ...over,
  }) as Client;

const fillBasics = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByLabelText(/Property name/i), "Beach House");
  await user.type(screen.getByLabelText(/^Location/i), "1 Shore Rd");
};

describe("Add property: which markup applies", () => {
  it("defaults to the client's markup and says what it is", async () => {
    const user = userEvent.setup();
    render(<PropertyForm clients={[client()]} onSubmit={vi.fn()} />);
    const choice = screen.getByRole("radio", { name: /Use the client’s markup/i });
    expect(choice).toHaveAttribute("aria-checked", "true");
    // No client chosen yet: nothing to show a number for, and it says why.
    expect(choice).toHaveTextContent("Applies once you choose a billing client");
    // The property's own box isn't there until it's asked for.
    expect(screen.queryByLabelText(/Markup for this property \(%\)/i)).not.toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Billing client/i), "c1");
    expect(screen.getByRole("radio", { name: /Use the client’s markup \(15%\)/i })).toBeInTheDocument();
  });

  it("sends no markup for the property when it uses the client's", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<PropertyForm clients={[client()]} onSubmit={onSubmit} />);
    await fillBasics(user);
    await user.selectOptions(screen.getByLabelText(/Billing client/i), "c1");
    await user.click(screen.getByRole("button", { name: "Add property" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ clientId: "c1", markupPercentage: null })
    );
  });

  it("sends the property's own markup only when that is chosen", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<PropertyForm clients={[client()]} onSubmit={onSubmit} />);
    await fillBasics(user);
    await user.selectOptions(screen.getByLabelText(/Billing client/i), "c1");
    await user.click(screen.getByRole("radio", { name: /Set a different markup/i }));
    await user.type(screen.getByLabelText(/Markup for this property \(%\)/i), "22");
    await user.click(screen.getByRole("button", { name: "Add property" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ markupPercentage: 22 }));
  });

  it("drops a typed property markup if the person goes back to the client's", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<PropertyForm clients={[client()]} onSubmit={onSubmit} />);
    await fillBasics(user);
    await user.click(screen.getByRole("radio", { name: /Set a different markup/i }));
    await user.type(screen.getByLabelText(/Markup for this property \(%\)/i), "22");
    await user.click(screen.getByRole("radio", { name: /Use the client’s markup/i }));
    await user.click(screen.getByRole("button", { name: "Add property" }));
    expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ markupPercentage: null }));
  });

  it("shows the markup of a client being created, live, right under the client choice", async () => {
    const user = userEvent.setup();
    render(<PropertyForm clients={[]} onSubmit={vi.fn()} />);
    await user.selectOptions(screen.getByLabelText(/Billing client/i), "__new__");

    const clientFields = screen.getByLabelText(/Client name/i);
    const markupSection = screen.getByRole("group", { name: /Markup for this property/i });
    // The new client's fields come before the property markup choice, so the order explains itself.
    expect(
      clientFields.compareDocumentPosition(markupSection) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();

    expect(screen.getByRole("radio", { name: /Use the client’s markup \(0%\)/i })).toBeInTheDocument();
    const markup = screen.getByLabelText(/Client’s markup/i);
    await user.clear(markup);
    await user.type(markup, "12.5");
    expect(screen.getByRole("radio", { name: /Use the client’s markup \(12.5%\)/i })).toBeInTheDocument();
    // In plain words: what markup is, and what 0 means.
    expect(screen.getByText(/0 means you bill at cost/i)).toBeInTheDocument();
  });

  it("creates the new client with its markup and leaves the property on it", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<PropertyForm clients={[]} onSubmit={onSubmit} />);
    await fillBasics(user);
    await user.selectOptions(screen.getByLabelText(/Billing client/i), "__new__");
    await user.type(screen.getByLabelText(/Client name/i), "Sea Homes");
    await user.type(screen.getByLabelText(/Client email/i), "bill@sea.test");
    const markup = screen.getByLabelText(/Client’s markup/i);
    await user.clear(markup);
    await user.type(markup, "18");
    await user.click(screen.getByRole("button", { name: "Add property" }));
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        markupPercentage: null,
        newClient: { name: "Sea Homes", email: "bill@sea.test", defaultMarkupPercentage: 18 },
      })
    );
  });

  it("opens an existing property that has its own markup on 'different markup'", () => {
    const property = {
      id: "p1",
      name: "Cabin",
      location: "x",
      clientId: "c1",
      markupPercentage: "12.5000",
    } as Property;
    render(<PropertyForm initialValues={property} clients={[client()]} onSubmit={vi.fn()} />);
    expect(screen.getByRole("radio", { name: /Set a different markup/i })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByLabelText(/Markup for this property \(%\)/i)).toHaveValue(12.5);
  });

  it("opens an existing property with no markup of its own on 'use the client's'", () => {
    const property = { id: "p1", name: "Cabin", location: "x", clientId: "c1", markupPercentage: null } as Property;
    render(<PropertyForm initialValues={property} clients={[client()]} onSubmit={vi.fn()} />);
    expect(screen.getByRole("radio", { name: /Use the client’s markup \(15%\)/i })).toHaveAttribute(
      "aria-checked",
      "true"
    );
  });
});
