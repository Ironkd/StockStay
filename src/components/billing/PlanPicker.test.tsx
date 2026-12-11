import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { PlanPicker } from "./PlanPicker";
import type { BillingConfig, PlansConfig } from "../../types";

const plansConfig: PlansConfig = {
  currency: "USD",
  extraUserPrice: 5,
  trialDays: 14,
  includedInEveryPlan: ["Stock tracking"],
  plans: {
    free: {
      id: "free",
      name: "Free",
      monthlyPrice: 0,
      annualPrice: 0,
      maxProperties: 1,
      maxUsers: 1,
      baseMaxUsers: null,
      maxExtraUserSlots: 0,
      maxInventoryItems: 30,
      maxStockLocations: 1,
      maxSupplyItems: 10,
      maxSkus: 15,
      features: [],
      marketingFeatures: ["1 property"],
    },
    starter: {
      id: "starter",
      name: "Starter",
      monthlyPrice: 18,
      annualPrice: 180,
      maxProperties: 3,
      maxUsers: null,
      baseMaxUsers: 3,
      maxExtraUserSlots: 2,
      maxInventoryItems: null,
      maxStockLocations: 3,
      maxSupplyItems: 50,
      maxSkus: 100,
      features: [],
      marketingFeatures: ["3 properties"],
    },
    pro: {
      id: "pro",
      name: "Pro",
      monthlyPrice: 39,
      annualPrice: 390,
      maxProperties: 10,
      maxUsers: null,
      baseMaxUsers: 5,
      maxExtraUserSlots: 3,
      maxInventoryItems: null,
      maxStockLocations: 10,
      maxSupplyItems: null,
      maxSkus: null,
      features: [],
      marketingFeatures: ["10 properties"],
    },
  },
};

let billingConfig: BillingConfig;
const createCheckoutSession = vi.fn();
const changePlan = vi.fn();

vi.mock("../../services/plansApi", () => ({
  fetchPlansConfig: vi.fn(async () => plansConfig),
  fetchBillingConfig: vi.fn(async () => billingConfig),
}));
vi.mock("../../services/teamApi", () => ({
  teamApi: {
    createCheckoutSession: (...a: unknown[]) => createCheckoutSession(...a),
    changePlan: (...a: unknown[]) => changePlan(...a),
  },
}));

const freeTeam = { plan: "free", hasSubscription: false, billingInterval: null, extraUserSlots: 0 };

function allPricesAvailable(testMode: boolean): BillingConfig {
  return {
    configured: true,
    testMode,
    trialDays: 14,
    prices: {
      starter: { monthly: true, annual: true },
      pro: { monthly: true, annual: true },
    },
    extraUsers: true,
  };
}

function card(name: string) {
  return screen.getByRole("heading", { name }).closest(".pricing-card") as HTMLElement;
}

beforeEach(() => {
  vi.clearAllMocks();
  billingConfig = allPricesAvailable(true);
  // Stripe's redirect: window.location.href is assigned. Make it observable.
  Object.defineProperty(window, "location", { value: { href: "http://localhost/settings" }, writable: true });
});

describe("PlanPicker: test mode hint", () => {
  it("shows the Stripe test card hint when Stripe is in test mode (staging)", async () => {
    render(<PlanPicker team={freeTeam} onChanged={vi.fn()} />);
    const hint = await screen.findByRole("note");
    expect(hint).toHaveTextContent("Test mode");
    expect(hint).toHaveTextContent("4242 4242 4242 4242");
  });

  it("shows nothing about test cards in live mode (production)", async () => {
    billingConfig = allPricesAvailable(false);
    render(<PlanPicker team={freeTeam} onChanged={vi.fn()} />);
    await screen.findByRole("heading", { name: "Starter" });
    expect(screen.queryByText(/4242/)).not.toBeInTheDocument();
  });
});

describe("PlanPicker: choosing a plan before Stripe Checkout", () => {
  it("offers Starter and Pro with monthly prices and the trial", async () => {
    render(<PlanPicker team={freeTeam} onChanged={vi.fn()} />);
    const starter = await screen.findByRole("heading", { name: "Starter" });
    expect(starter).toBeInTheDocument();
    expect(within(card("Starter")).getByText("$18")).toBeInTheDocument();
    expect(within(card("Pro")).getByText("$39")).toBeInTheDocument();
    expect(within(card("Pro")).getByText(/14-day free trial/)).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Free" })).not.toBeInTheDocument();
  });

  it("sends the chosen plan and billing period to checkout, then redirects to Stripe", async () => {
    createCheckoutSession.mockResolvedValue({ url: "https://checkout.stripe.test/abc" });
    render(<PlanPicker team={freeTeam} onChanged={vi.fn()} />);
    await screen.findByRole("heading", { name: "Pro" });

    await userEvent.click(screen.getByRole("button", { name: /^Yearly/ }));
    expect(within(card("Pro")).getByText("$390")).toBeInTheDocument();
    await userEvent.click(within(card("Pro")).getByRole("button", { name: "Choose Pro" }));

    await waitFor(() => expect(createCheckoutSession).toHaveBeenCalledWith({ plan: "pro", billingPeriod: "annual" }));
    expect(window.location.href).toBe("https://checkout.stripe.test/abc");
  });

  it("Starter monthly works too", async () => {
    createCheckoutSession.mockResolvedValue({ url: "https://checkout.stripe.test/s" });
    render(<PlanPicker team={freeTeam} onChanged={vi.fn()} />);
    await screen.findByRole("heading", { name: "Starter" });
    await userEvent.click(within(card("Starter")).getByRole("button", { name: "Choose Starter" }));
    await waitFor(() => expect(createCheckoutSession).toHaveBeenCalledWith({ plan: "starter", billingPeriod: "monthly" }));
  });

  it("highlights the plan the owner was nudged towards and the period from the link", async () => {
    render(<PlanPicker team={freeTeam} initialPlan="pro" initialPeriod="annual" onChanged={vi.fn()} />);
    await screen.findByRole("heading", { name: "Pro" });
    expect(card("Pro")).toHaveClass("selected");
    expect(card("Starter")).not.toHaveClass("selected");
    expect(within(card("Pro")).getByText("$390")).toBeInTheDocument();
  });

  it("shows the server's message when checkout can't start", async () => {
    createCheckoutSession.mockRejectedValue(new Error("Pro yearly billing isn't available yet."));
    render(<PlanPicker team={freeTeam} onChanged={vi.fn()} />);
    await screen.findByRole("heading", { name: "Pro" });
    await userEvent.click(within(card("Pro")).getByRole("button", { name: "Choose Pro" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Pro yearly billing isn't available yet.");
  });

  it("only offers what has a Stripe price", async () => {
    billingConfig = {
      ...allPricesAvailable(true),
      prices: { starter: { monthly: true, annual: false }, pro: { monthly: true, annual: false } },
    };
    render(<PlanPicker team={freeTeam} onChanged={vi.fn()} />);
    await screen.findByRole("heading", { name: "Pro" });
    expect(screen.getByRole("button", { name: /^Yearly/ })).toBeDisabled();
  });

  it("disables choosing when billing isn't configured", async () => {
    billingConfig = {
      configured: false,
      testMode: false,
      trialDays: 14,
      prices: { starter: { monthly: false, annual: false }, pro: { monthly: false, annual: false } },
      extraUsers: false,
    };
    render(<PlanPicker team={freeTeam} onChanged={vi.fn()} />);
    await screen.findByRole("heading", { name: "Pro" });
    expect(screen.getByText(/aren’t available right now/)).toBeInTheDocument();
    expect(within(card("Pro")).getByRole("button", { name: "Not available yet" })).toBeDisabled();
  });
});

describe("PlanPicker: changing an existing subscription", () => {
  const starterMonthly = { plan: "starter", hasSubscription: true, billingInterval: "month", extraUserSlots: 0 };

  it("marks the current plan and offers upgrade / switch actions", async () => {
    render(<PlanPicker team={starterMonthly} onChanged={vi.fn()} />);
    await screen.findByRole("heading", { name: "Pro" });
    expect(within(card("Starter")).getByRole("button", { name: "Your current plan" })).toBeDisabled();
    expect(within(card("Starter")).getByText("Your plan")).toBeInTheDocument();
    expect(within(card("Pro")).getByRole("button", { name: "Upgrade to Pro" })).toBeEnabled();
    await userEvent.click(screen.getByRole("button", { name: /^Yearly/ }));
    expect(within(card("Starter")).getByRole("button", { name: "Switch to yearly billing" })).toBeEnabled();
  });

  it("upgrades in place after a confirmation, with no new checkout", async () => {
    changePlan.mockResolvedValue({ plan: "pro", billingPeriod: "monthly", extraUserSlots: 0 });
    const onChanged = vi.fn();
    render(<PlanPicker team={starterMonthly} onChanged={onChanged} />);
    await screen.findByRole("heading", { name: "Pro" });
    await userEvent.click(within(card("Pro")).getByRole("button", { name: "Upgrade to Pro" }));

    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Switch to Pro");
    expect(dialog).toHaveTextContent("$39 / month");
    expect(changePlan).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Change plan" }));

    await waitFor(() => expect(changePlan).toHaveBeenCalledWith({ plan: "pro", billingPeriod: "monthly" }));
    expect(createCheckoutSession).not.toHaveBeenCalled();
    await waitFor(() => expect(onChanged).toHaveBeenCalled());
    expect(await screen.findByRole("status")).toHaveTextContent("You’re now on the Pro plan, billed monthly.");
  });

  it("warns on a downgrade and says extra users will be reduced", async () => {
    changePlan.mockResolvedValue({ plan: "starter", billingPeriod: "monthly", extraUserSlots: 2 });
    const proWithExtras = { plan: "pro", hasSubscription: true, billingInterval: "month", extraUserSlots: 3 };
    render(<PlanPicker team={proWithExtras} onChanged={vi.fn()} />);
    await screen.findByRole("heading", { name: "Starter" });
    await userEvent.click(within(card("Starter")).getByRole("button", { name: "Switch to Starter" }));
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("your data is kept");
    expect(dialog).toHaveTextContent("up to 2 extra users");
    await userEvent.click(within(dialog).getByRole("button", { name: "Change plan" }));
    await waitFor(() => expect(changePlan).toHaveBeenCalledWith({ plan: "starter", billingPeriod: "monthly" }));
  });

  it("cancelling the confirmation changes nothing", async () => {
    render(<PlanPicker team={starterMonthly} onChanged={vi.fn()} />);
    await screen.findByRole("heading", { name: "Pro" });
    await userEvent.click(within(card("Pro")).getByRole("button", { name: "Upgrade to Pro" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }));
    expect(changePlan).not.toHaveBeenCalled();
  });

  it("shows the server's reason when the change fails", async () => {
    changePlan.mockRejectedValue(new Error("Your subscription isn't active."));
    render(<PlanPicker team={starterMonthly} onChanged={vi.fn()} />);
    await screen.findByRole("heading", { name: "Pro" });
    await userEvent.click(within(card("Pro")).getByRole("button", { name: "Upgrade to Pro" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Change plan" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your subscription isn't active.");
  });

  it("points back to Free through Manage subscription", async () => {
    const manage = vi.fn();
    render(<PlanPicker team={starterMonthly} onChanged={vi.fn()} onManageSubscription={manage} />);
    await userEvent.click(await screen.findByRole("button", { name: "cancel in Manage subscription" }));
    expect(manage).toHaveBeenCalled();
  });
});
