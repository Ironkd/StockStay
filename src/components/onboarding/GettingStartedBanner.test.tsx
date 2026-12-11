import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { GettingStartedBanner } from "./GettingStartedBanner";
import type { OnboardingState } from "../../types";

const step = (id: OnboardingState["steps"][number]["id"], label: string, to: string, done = false) => ({
  id,
  label,
  hint: `Hint for ${label}`,
  to,
  done,
});

const ownerState = (over: Partial<OnboardingState> = {}): OnboardingState => {
  const steps = [
    step("property", "Add your first property", "/properties", true),
    step("items", "Add the items you stock", "/stock"),
    step("receive", "Receive stock you've bought", "/stock?receive=1"),
    step("client", "Add a client to bill", "/clients"),
    step("send", "Send stock to a property", "/properties"),
  ];
  return {
    steps,
    doneCount: steps.filter((s) => s.done).length,
    allDone: false,
    dismissed: false,
    showWizard: false,
    ...over,
  };
};

const renderAt = (path: string, state: OnboardingState | null, onDismiss = vi.fn()) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <GettingStartedBanner state={state} onDismiss={onDismiss} />
    </MemoryRouter>
  );

describe("GettingStartedBanner", () => {
  it("shows progress and the next step that isn't done, whichever tab you're on", () => {
    renderAt("/stock", ownerState());
    expect(screen.getByText("1 of 5 done")).toBeInTheDocument();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "1");
    expect(screen.getByRole("link", { name: /Next: Add the items you stock/ })).toHaveAttribute("href", "/stock");
  });

  it("stays on screen after the first step is done (the old list vanished)", () => {
    renderAt("/dashboard", ownerState());
    expect(screen.getByRole("region", { name: "Getting started" })).toBeInTheDocument();
  });

  it("is compact away from Home and opens the full list on request", async () => {
    const user = userEvent.setup();
    renderAt("/clients", ownerState());
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Show steps" }));
    expect(screen.getAllByRole("listitem")).toHaveLength(5);
    await user.click(screen.getByRole("button", { name: "Hide steps" }));
    expect(screen.queryByRole("list")).not.toBeInTheDocument();
  });

  it("starts with the full list open on Home, with done steps marked and the rest as links", () => {
    renderAt("/dashboard", ownerState());
    const items = screen.getAllByRole("listitem");
    expect(items).toHaveLength(5);
    expect(items[0]).toHaveTextContent("Done: Add your first property");
    expect(screen.queryByRole("link", { name: "Add your first property" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Receive stock you've bought" })).toHaveAttribute("href", "/stock?receive=1");
    expect(screen.getByText("Hint for Add a client to bill")).toBeInTheDocument();
  });

  it("Dismiss asks to hide it", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    renderAt("/stock", ownerState(), onDismiss);
    await user.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("says you're all set when every step is done, and Close dismisses it", async () => {
    const user = userEvent.setup();
    const onDismiss = vi.fn();
    const steps = ownerState().steps.map((s) => ({ ...s, done: true }));
    renderAt("/stock", ownerState({ steps, doneCount: 5, allDone: true }), onDismiss);
    expect(screen.getByText("You’re all set")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /Next:/ })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(onDismiss).toHaveBeenCalled();
  });

  it("only shows the steps it was given (a Housekeeper has one)", () => {
    const steps = [step("send", "Send stock to a property", "/properties")];
    renderAt("/stock", ownerState({ steps, doneCount: 0 }));
    expect(screen.getByText("0 of 1 done")).toBeInTheDocument();
    expect(screen.queryByText(/Add your first property/)).not.toBeInTheDocument();
  });

  it("shows nothing when dismissed, with no steps (View only), or before it has loaded", () => {
    const { rerender } = renderAt("/stock", ownerState({ dismissed: true }));
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    rerender(
      <MemoryRouter>
        <GettingStartedBanner state={ownerState({ steps: [], doneCount: 0 })} onDismiss={vi.fn()} />
      </MemoryRouter>
    );
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
    rerender(
      <MemoryRouter>
        <GettingStartedBanner state={null} onDismiss={vi.fn()} />
      </MemoryRouter>
    );
    expect(screen.queryByRole("region")).not.toBeInTheDocument();
  });
});
