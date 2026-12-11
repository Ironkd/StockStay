import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter, useLocation } from "react-router-dom";
import { SetupWizard } from "./SetupWizard";
import { STARTER_DEFAULT_NAMES } from "../../data/commonSupplyItems";

const setupMock = vi.fn();
vi.mock("../../services/onboardingApi", () => ({
  onboardingApi: { setup: (...a: unknown[]) => setupMock(...a) },
}));

let supplyUsage = { used: 0, max: 10 as number | null };
vi.mock("../../services/teamApi", () => ({
  teamApi: {
    getTeamLimits: vi.fn(async () => ({
      effectivePlan: supplyUsage.max === 10 ? "Free" : "Pro",
      resources: { supplyItems: supplyUsage },
    })),
  },
}));
vi.mock("../../services/stockLocationsApi", () => ({
  unitsOfMeasureApi: { getAll: vi.fn(async () => [{ id: "uom_ea", code: "ea", name: "Each" }]) },
}));

const Where = () => <span data-testid="where">{useLocation().pathname + useLocation().search}</span>;

const onLater = vi.fn();
const onFinished = vi.fn();

const renderWizard = () =>
  render(
    <MemoryRouter initialEntries={["/dashboard"]}>
      <SetupWizard onLater={onLater} onFinished={onFinished} />
      <Where />
    </MemoryRouter>
  );

const toItems = async (user: ReturnType<typeof userEvent.setup>) => {
  await user.type(screen.getByLabelText(/Property name/i), "Beach House");
  await user.click(screen.getByRole("button", { name: "Next" }));
  await user.click(screen.getByRole("button", { name: "Next" }));
};

/** The ticked items, sorted (the list shows them by category, not by importance). */
const ticked = () =>
  screen
    .getAllByRole("checkbox")
    .filter((c) => (c as HTMLInputElement).checked)
    .map((c) => c.closest("label")!.textContent as string)
    .sort();

beforeEach(() => {
  vi.clearAllMocks();
  supplyUsage = { used: 0, max: 10 };
  setupMock.mockResolvedValue({
    property: { id: "p1", name: "Beach House" },
    client: null,
    reusedProperty: false,
    itemsCreated: 10,
    itemsAlreadyThere: 0,
    itemsLinked: 10,
  });
});

describe("Setup wizard", () => {
  it("asks for a property name first and won't go on without one", async () => {
    const user = userEvent.setup();
    renderWizard();
    expect(screen.getByRole("heading", { name: "Let’s set up your first property" })).toBeInTheDocument();
    expect(screen.getByText("Step 1 of 3")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Give your property a name");
    expect(screen.getByText("Step 1 of 3")).toBeInTheDocument();
  });

  it("lets the client be skipped, and checks the client's details when it isn't", async () => {
    const user = userEvent.setup();
    renderWizard();
    await user.type(screen.getByLabelText(/Property name/i), "Beach House");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Who do you bill?" })).toBeInTheDocument();
    expect(screen.getByRole("radio", { name: "I’ll add a client later" })).toHaveAttribute("aria-checked", "true");

    await user.click(screen.getByRole("radio", { name: "Add a client now" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/client a name/i);
    await user.type(screen.getByLabelText(/Client name/i), "Sea Homes");
    await user.type(screen.getByLabelText(/Client email/i), "nope");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("alert")).toHaveTextContent(/email address/i);
    // Plain words about what markup is.
    expect(screen.getByText(/0 means you bill at cost/i)).toBeInTheDocument();
  });

  it("starts with the most common items ticked, cut to the Free plan's ten", async () => {
    const user = userEvent.setup();
    renderWizard();
    await toItems(user);
    await screen.findByText(/most you can pick now/);
    expect(ticked()).toEqual([...STARTER_DEFAULT_NAMES.slice(0, 10)].sort());
    expect(screen.getByText(/room for 10 item types/i)).toBeInTheDocument();
    expect(screen.getByText("selected", { exact: false })).toHaveTextContent("10 selected");
    // At the cap, the rest can't be ticked until something is unticked.
    const sponges = screen.getByLabelText("Sponges");
    expect(sponges).toBeDisabled();
    await user.click(screen.getByLabelText("Toilet paper"));
    expect(sponges).toBeEnabled();
  });

  it("ticks more on a bigger plan", async () => {
    supplyUsage = { used: 0, max: 50 };
    const user = userEvent.setup();
    renderWizard();
    await toItems(user);
    await screen.findByText(/room for 50 item types/);
    expect(ticked()).toEqual([...STARTER_DEFAULT_NAMES].sort());
  });

  it("Select none clears everything and Select all takes as many as the plan allows, essentials first", async () => {
    const user = userEvent.setup();
    renderWizard();
    await toItems(user);
    await screen.findByText(/most you can pick now/);
    await user.click(screen.getByRole("button", { name: "Select none" }));
    expect(ticked()).toEqual([]);
    expect(screen.getByText("selected", { exact: false })).toHaveTextContent("0 selected");
    await user.click(screen.getByRole("button", { name: "Select all" }));
    expect(ticked()).toHaveLength(10);
    expect(ticked()).toEqual([...STARTER_DEFAULT_NAMES.slice(0, 10)].sort());
  });

  it("Select all takes everything when there is no cap", async () => {
    supplyUsage = { used: 0, max: null };
    const user = userEvent.setup();
    renderWizard();
    await toItems(user);
    await user.click(screen.getByRole("button", { name: "Select all" }));
    expect(ticked().length).toBeGreaterThan(40);
    expect(screen.queryByText(/room for/)).not.toBeInTheDocument();
  });

  it("finishes in one call, with the client's markup, then offers the next step", async () => {
    const user = userEvent.setup();
    renderWizard();
    await user.type(screen.getByLabelText(/Property name/i), "  Beach House ");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("radio", { name: "Add a client now" }));
    await user.type(screen.getByLabelText(/Client name/i), "Sea Homes");
    await user.type(screen.getByLabelText(/Client email/i), "bill@sea.test");
    const markup = screen.getByLabelText(/Markup/i);
    await user.clear(markup);
    await user.type(markup, "15");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await screen.findByText(/most you can pick now/);
    await user.click(screen.getByRole("button", { name: "Finish setup" }));

    expect(setupMock).toHaveBeenCalledTimes(1);
    const body = setupMock.mock.calls[0][0];
    expect(body.propertyName).toBe("Beach House");
    expect(body.client).toEqual({ name: "Sea Homes", email: "bill@sea.test", defaultMarkupPercentage: 15 });
    expect(body.items).toHaveLength(10);
    expect(body.items.find((i: { name: string }) => i.name === "Toilet paper")).toEqual({
      name: "Toilet paper",
      category: "Bathroom",
      baseUnitId: "uom_ea",
    });

    expect(await screen.findByRole("heading", { name: "You’re set up" })).toBeInTheDocument();
    expect(screen.getByText(/is ready/)).toHaveTextContent("Beach House is ready with 10 items");
    // Nothing is marked done until the person leaves this screen.
    expect(onFinished).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Receive stock" }));
    expect(onFinished).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("where")).toHaveTextContent("/stock?receive=1");
  });

  it("sends no client when it was skipped, and can finish with no items", async () => {
    const user = userEvent.setup();
    renderWizard();
    await toItems(user);
    await screen.findByText(/most you can pick now/);
    await user.click(screen.getByRole("button", { name: "Select none" }));
    await user.click(screen.getByRole("button", { name: "Finish setup" }));
    expect(setupMock.mock.calls[0][0]).toMatchObject({ client: null, items: [] });
  });

  it("shows the server's plain message and stays on the screen if it can't finish", async () => {
    setupMock.mockRejectedValueOnce(new Error("You've reached your plan's limit for properties. Upgrade to add more."));
    const user = userEvent.setup();
    renderWizard();
    await toItems(user);
    await screen.findByText(/most you can pick now/);
    await user.click(screen.getByRole("button", { name: "Finish setup" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("plan's limit for properties");
    expect(screen.getByRole("button", { name: "Finish setup" })).toBeEnabled();
    expect(onFinished).not.toHaveBeenCalled();
  });

  it("can be skipped from every screen, for good", async () => {
    const user = userEvent.setup();
    renderWizard();
    const skip = () => screen.getByRole("button", { name: /Skip setup/ });
    await user.click(skip());
    expect(onFinished).toHaveBeenCalledTimes(1);

    await user.type(screen.getByLabelText(/Property name/i), "X");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(skip());
    expect(onFinished).toHaveBeenCalledTimes(2);
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(skip());
    expect(onFinished).toHaveBeenCalledTimes(3);
    expect(setupMock).not.toHaveBeenCalled();
  });

  it("closing it with Escape only hides it for now", async () => {
    const user = userEvent.setup();
    renderWizard();
    await user.keyboard("{Escape}");
    expect(onLater).toHaveBeenCalledTimes(1);
    expect(onFinished).not.toHaveBeenCalled();
  });

  it("goes back without losing what was typed", async () => {
    const user = userEvent.setup();
    renderWizard();
    await user.type(screen.getByLabelText(/Property name/i), "Beach House");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByLabelText(/Property name/i)).toHaveValue("Beach House");
    expect(within(document.body).getByText("Step 1 of 3")).toBeInTheDocument();
  });
});
