export type Property = {
  id: string;
  name: string;
  location: string;
  clientId?: string | null;
  markupPercentage?: string | number | null;
  archivedAt?: string | null;
  createdAt: string;
  updatedAt: string;
};

/** One row of "Add several properties at once". */
export type BulkPropertyRow = {
  name: string;
  location?: string;
  clientId?: string;
  markupPercentage?: number | string;
};

export type BulkPropertyResult = {
  created: Property[];
  createdCount: number;
  linkedLocationIds: string[];
};

export type PropertyFormValues = {
  name: string;
  location: string;
  clientId?: string | null;
  markupPercentage?: string | number | null;
  /** Stock locations to link on create (server defaults to Central supply if empty) */
  stockLocationIds?: string[];
  /** When set, create this client and assign as billing client */
  newClient?: {
    name: string;
    email: string;
    defaultMarkupPercentage?: number;
  } | null;
};

export type BillingFrequency = "weekly" | "biweekly" | "monthly_eom";

export type Client = {
  id: string;
  name: string;
  email: string;
  phone: string;
  address: string; // Kept for backward compatibility
  streetAddress?: string;
  city?: string;
  province?: string;
  postalCode?: string;
  country?: string;
  company?: string;
  notes?: string;
  defaultMarkupPercentage?: string | number;
  billingFrequency?: BillingFrequency;
  /** Sales tax added to this client's invoices, in percent. Null/absent = no tax. */
  taxRate?: number | null;
  /** What the tax is called on invoices, e.g. "HST". */
  taxLabel?: string | null;
  createdAt: string;
  updatedAt: string;
};

export type Invoice = {
  id: string;
  invoiceNumber: string;
  clientId: string;
  clientName: string;
  date: string;
  dueDate: string;
  items: InvoiceItem[];
  lines?: InvoiceLine[];
  billingPeriodStart?: string | null;
  billingPeriodEnd?: string | null;
  taxRate?: number;
  /** Name shown next to the tax rate on the invoice, e.g. "HST". */
  taxLabel?: string | null;
  subtotal: number;
  tax: number;
  total: number;
  /** Currency this invoice was issued in ("USD" | "CAD"); older invoices may not have one. */
  currency?: string;
  status: "draft" | "sent" | "paid" | "overdue" | "void";
  notes?: string;
  createdAt: string;
  updatedAt: string;
};

export type InvoiceLine = {
  id: string;
  invoiceId?: string;
  propertyId?: string | null;
  replenishmentLineId?: string | null;
  description: string;
  quantity: string | number;
  unitPrice: string | number;
  amount: string | number;
  sortOrder?: number;
  property?: { id: string; name: string };
};

export type InvoiceItem = {
  id?: string;
  name: string;
  quantity: number;
  unitPrice: number;
  total: number;
  sku?: string;
  propertyId?: string;
  propertyName?: string;
  replenishmentLineId?: string;
};

// Invoice email branding (stored per team)
export type InvoiceStyle = {
  companyName?: string;
  companyAddress?: string;
  companyPhone?: string;
  companyEmail?: string;
  primaryColor?: string;
  accentColor?: string;
  footerText?: string;
};

/** Free-trial state for a team (server/trialManager.js getTrialStatus). */
export type TeamTrialStatus = {
  isOnTrial: boolean;
  trialPlan?: string | null;
  endsAt?: string | null;
  daysRemaining: number;
  expired: boolean;
};

// Team (GET /api/team response)
export type TeamInfo = {
  id: string;
  name: string;
  ownerId: string;
  plan: string;
  effectivePlan: string;
  maxProperties: number | null;
  /** Effective property limit for current plan/trial (Pro trial = 10, Starter = 3, free = 1) */
  effectiveMaxProperties?: number;
  /** Starter: 0–2 extra user slots at $5/mo each */
  extraUserSlots?: number;
  /** Effective user limit (null = unlimited; Starter: 3 + extraUserSlots; Free: 1) */
  effectiveMaxUsers?: number | null;
  propertyCount: number;
  billingInterval: string | null;
  isOnTrial: boolean;
  trialEndsAt: string | null;
  /** From server getTrialStatus(): an object, not a string. */
  trialStatus?: TeamTrialStatus;
  billingPortalAvailable: boolean;
  /** True when a Stripe subscription is live: plan changes happen in place, not via a new Checkout. */
  hasSubscription?: boolean;
  invoiceLogoUrl?: string | null;
  invoiceStyle?: InvoiceStyle | null;
  /** IANA timezone for billing period boundaries */
  billingTimezone?: string;
  unitSystem?: "metric" | "us" | "both";
  currency?: "USD" | "CAD";
  organizationId?: string;
  organizationName?: string;
  isOrgOwner?: boolean;
};

export type ResourceUsage = {
  used: number;
  max: number | null;
  overLimit: boolean;
  atLimit: boolean;
};

export type TeamLimits = {
  effectivePlan: string;
  effectiveMaxProperties: number | null;
  effectiveMaxUsers: number | null;
  overLimit: boolean;
  resources: {
    properties: ResourceUsage;
    users: ResourceUsage;
    stockLocations: ResourceUsage;
    supplyItems: ResourceUsage;
    skus: ResourceUsage;
    inventoryItems: ResourceUsage;
  };
};

export type PlanTierLimits = {
  id: string;
  name: string;
  monthlyPrice: number;
  annualPrice: number;
  maxProperties: number | null;
  maxUsers: number | null;
  baseMaxUsers: number | null;
  maxExtraUserSlots: number;
  maxInventoryItems: number | null;
  maxStockLocations: number | null;
  maxSupplyItems: number | null;
  maxSkus: number | null;
  features: string[];
  marketingFeatures?: string[];
};

export type PlansConfig = {
  currency: string;
  extraUserPrice: number;
  /** Free-trial length in days (same number the server grants at checkout). */
  trialDays?: number;
  /** Things every plan includes (plan-limits.json `includedInEveryPlan`). */
  includedInEveryPlan?: string[];
  plans: {
    free: PlanTierLimits;
    starter: PlanTierLimits;
    pro: PlanTierLimits;
  };
};

/** Public, secret-free billing facts from GET /api/billing/config. */
export type BillingConfig = {
  /** At least one plan has a Stripe price and the key mode matches the environment. */
  configured: boolean;
  /** Stripe is in TEST mode (staging / local): show the test-card hint. */
  testMode: boolean;
  trialDays: number;
  prices: {
    starter: { monthly: boolean; annual: boolean };
    pro: { monthly: boolean; annual: boolean };
  };
  extraUsers: boolean;
};

export type TeamMemberInfo = {
  id: string;
  teamRole: string;
  maxInventoryItems: number | null;
  allowedPages: string[] | null;
  allowedPropertyIds: string[] | null;
  email?: string;
  name?: string;
  isTeammate?: boolean;
};

export type TeamInvitationInfo = {
  id: string;
  email: string;
  teamRole: string;
  maxInventoryItems: number | null;
  status: string;
  token?: string;
  createdAt: string;
  expiresAt: string | null;
  allowedPages: string[] | null;
  allowedPropertyIds: string[] | null;
};

export type OrganizationOwnerInfo = {
  id: string;
  name: string | null;
  email: string;
  firstName?: string | null;
  lastName?: string | null;
};

export type OrganizationInfo = {
  id: string;
  name: string;
  owners: OrganizationOwnerInfo[];
};

export type OrganizationTeamSummary = {
  id: string;
  name: string;
  memberCount?: number;
  isActive?: boolean;
  isMember?: boolean;
  myTeamRole?: string | null;
};

export type TeamData = {
  team: TeamInfo;
  members: TeamMemberInfo[];
  invitations: TeamInvitationInfo[];
  organization?: OrganizationInfo;
  organizationTeams?: OrganizationTeamSummary[];
};

/** Catalogue / stock location (Appendix A #3) */
export type UnitDimension = "count" | "volume" | "mass" | "length" | "other";

export type UnitOfMeasure = {
  id: string;
  code: string;
  name: string;
  dimension: UnitDimension;
  createdAt: string;
  updatedAt: string;
};

export type StockLocationPropertyLink = {
  id: string;
  propertyId: string;
  property?: { id: string; name: string; location: string | null };
};

export type StockLocation = {
  id: string;
  teamId: string;
  name: string;
  address: string | null;
  tags: string[];
  /** null = all named categories visible; otherwise whitelist */
  visibleCategories: string[] | null;
  showUncategorized: boolean;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  properties?: StockLocationPropertyLink[];
};

export type StockLocationFormValues = {
  name: string;
  address?: string | null;
  tags?: string[];
  visibleCategories?: string[] | null;
  showUncategorized?: boolean;
};

export type SupplyItem = {
  id: string;
  teamId: string;
  name: string;
  category: string;
  baseUnitId: string;
  defaultReorderPoint: string;
  defaultReorderQuantity: string;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  baseUnit?: Pick<UnitOfMeasure, "id" | "code" | "name" | "dimension">;
};

export type SupplyItemFormValues = {
  name: string;
  category?: string;
  baseUnitId: string;
  defaultReorderPoint?: number | string;
  defaultReorderQuantity?: number | string;
};

export type StockOnHand = {
  id: string;
  skuId: string;
  stockLocationId: string;
  quantity: string;
  lastPurchasePrice?: string | null;
  lastUnitRate?: string | null;
  stockLocation?: { id: string; name: string };
};

export type Sku = {
  id: string;
  teamId: string;
  supplyItemId: string;
  name: string;
  /** Legacy; "bought from" is now recorded per receipt (StockTransaction.supplier). */
  supplier: string | null;
  /** Brand or product that tells same-sized packs apart (e.g. "Kirkland"). Part of a pack's identity. */
  brand: string | null;
  packSize: string;
  /** null until the SKU's first receipt (or until a price is set). */
  purchasePrice: string | null;
  unitRate: string | null;
  archivedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Present when listed/filtered for a single stock location */
  stockOnHand?: StockOnHand;
  /** All location balances when listing the full catalogue */
  stockOnHands?: StockOnHand[];
  supplyItem?: { id: string; name: string; category: string; baseUnitId: string };
};

export type SkuFormValues = {
  /** Optional: generated from the item, brand and pack size when omitted. */
  name?: string;
  supplyItemId: string;
  /** Optional: also create a zero SOH row at this location */
  stockLocationId?: string;
  supplier?: string | null;
  brand?: string | null;
  packSize: number | string;
  /** Optional: a price is only required when stock is received. */
  purchasePrice?: number | string | null;
};

/** One row of a bulk receive. Target an existing SKU, or an item + pack size (SKU is created if needed). */
export type StockIntakeRow = {
  skuId?: string;
  supplyItemId?: string;
  packSize?: number | string;
  /** Brand or product for a new pack; same size + different brand is a different pack. */
  brand?: string;
  supplier?: string;
  quantity: number | string;
  purchasePrice?: number | string;
};

export type StockIntakeRowError = { index: number; field: string; message: string };

export type StockIntakeResult = {
  postingId: string;
  received: number;
  createdSkus: number;
};

export type SupplyItemBulkResult = {
  created: SupplyItem[];
  skipped: { name: string; reason: string }[];
};

/** Ledger (Appendix A #4) */
export type StockEntityType = "stock_on_hand" | "property_stock";

export type StockTransactionType =
  | "receipt"
  | "adjustment"
  | "replenishment_out"
  | "replenishment_in"
  | "invoice";

/** Low-stock threshold per Supply Item at a stock location (base units). */
export type LocationSupplyThreshold = {
  id: string;
  stockLocationId: string;
  supplyItemId: string;
  reorderPoint: string;
  reorderQuantity: string;
  onHandBase?: string;
  isLow?: boolean;
  suggestedBuyBase?: string;
  createdAt: string;
  updatedAt: string;
  stockLocation?: { id: string; name: string };
  supplyItem?: {
    id: string;
    name: string;
    category: string;
    baseUnitId: string;
    defaultReorderPoint?: string;
    defaultReorderQuantity?: string;
    baseUnit?: { id: string; code: string; name: string };
  };
};

export type LocationLowStockRow = {
  id: string;
  stockLocationId: string;
  supplyItemId: string;
  reorderPoint: string;
  reorderQuantity: string;
  onHandBase: string;
  suggestedBuyBase: string;
  stockLocation?: { id: string; name: string };
  supplyItem?: {
    id: string;
    name: string;
    category: string;
    baseUnitId: string;
    baseUnit?: { id: string; code: string; name: string };
  };
};

/** Standing list of supply items a property is stocked with (Stock section-style, property-level). */
export type PropertySupplyItem = {
  id: string;
  propertyId: string;
  supplyItemId: string;
  parQuantity: string;
  /** Net base units allocated to the property since the last invoice. */
  allocatedSinceInvoice: string;
  /** SKUs used for recent unbilled allocations of this item, for display context. */
  recentSkuNames: string[];
  createdAt: string;
  updatedAt: string;
  supplyItem?: {
    id: string;
    name: string;
    category: string;
    baseUnitId: string;
    archivedAt?: string | null;
  };
};

export type StockTransactionActor = {
  id: string;
  name: string;
  firstName: string | null;
  lastName: string | null;
};

export type StockTransaction = {
  id: string;
  teamId: string;
  entityType: StockEntityType;
  entityId: string;
  quantityDelta: string;
  transactionType: StockTransactionType;
  postingId: string;
  referenceType: string | null;
  referenceId: string | null;
  reason: string | null;
  /** Business date (purchase date on receipts) */
  effectiveAt?: string | null;
  /** Where a receipt was bought from (receipts only). */
  supplier?: string | null;
  /** Pack purchase price on receipt */
  unitPrice?: string | null;
  createdByUserId: string | null;
  createdByUser?: StockTransactionActor | null;
  createdAt: string;
};

export type LedgerPostResult = {
  postingId: string;
  transactions: StockTransaction[];
  sku?: Sku;
};

/** Replenishment (Appendix A #5) */
export type ReplenishmentDirection = "replenish" | "return";

export type ReplenishmentLine = {
  id: string;
  replenishmentId: string;
  skuId: string;
  supplyItemId: string;
  baseQtyDeployed: string;
  packQtyConsumed: string;
  unitRate: string;
  markupPercentage: string;
  billBackAmount: string;
  billable: boolean;
  invoiced: boolean;
  reversesLineId: string | null;
  stockPostingId: string | null;
  createdAt: string;
  sku?: { id: string; name: string };
  supplyItem?: { id: string; name: string };
  reversesLine?: { id: string } | null;
  reversedBy?: Array<{ id: string; baseQtyDeployed: string }>;
};

export type Replenishment = {
  id: string;
  teamId: string;
  stockLocationId: string;
  propertyId: string;
  direction: ReplenishmentDirection;
  status: "completed";
  performedByUserId: string | null;
  transferGroupId: string | null;
  createdAt: string;
  lines?: ReplenishmentLine[];
  property?: {
    id: string;
    name: string;
    clientId?: string | null;
    markupPercentage?: string | null;
    client?: {
      id: string;
      name: string;
      defaultMarkupPercentage?: string;
    };
  };
  stockLocation?: { id: string; name: string };
};

export type UnbilledLine = ReplenishmentLine & {
  direction: ReplenishmentDirection;
  property: {
    id: string;
    name: string;
    client?: { id: string; name: string } | null;
  } | null;
  stockLocation?: { id: string; name: string } | null;
  isCredit: boolean;
};

/** One client's charges that are waiting to go on an invoice (Billing → Ready to invoice). */
export type ReadyToInvoiceGroup = {
  /** Null when the charges' property no longer has a client. */
  client: {
    id: string;
    name: string;
    email: string;
    taxRate: number | null;
    taxLabel: string | null;
    billingFrequency: BillingFrequency;
  } | null;
  lines: UnbilledLine[];
  count: number;
  charges: number;
  credits: number;
  net: number;
  /** Their billing cycle has ended since their oldest charge. */
  due: boolean;
  dueSince: string | null;
};

export type CreateInvoiceFromChargesInput = {
  clientId: string;
  /** Omit to invoice everything waiting for the client. */
  replenishmentLineIds?: string[];
  customLines?: Array<{ description: string; quantity: number; unitPrice: number }>;
  date?: string;
  dueDate?: string;
  taxRate?: number | string | null;
  taxLabel?: string | null;
  /** Leave out to have one filled in. */
  invoiceNumber?: string;
  notes?: string;
};

export type CreateReplenishmentInput = {
  stockLocationId: string;
  propertyId: string;
  lines: Array<{ skuId: string; baseQty: number | string }>;
};

export type CreateReturnInput = {
  reversesLineId: string;
  baseQty: number | string;
  stockLocationId?: string;
  skuId?: string;
};

export type CreateTransferInput = {
  fromPropertyId: string;
  toPropertyId: string;
  stockLocationId: string;
  skuId: string;
  baseQty: number | string;
};

export type TransferResult = {
  transferGroupId: string;
  return: Replenishment | null;
  returns?: Replenishment[];
  replenish: Replenishment;
};

/** One line of the "Getting started" list (see GET /api/onboarding). */
export type OnboardingStep = {
  id: "property" | "items" | "receive" | "client" | "send";
  label: string;
  hint: string;
  /** Where to go to do it. */
  to: string;
  done: boolean;
};

export type OnboardingState = {
  /** Only the steps this person's role can do. */
  steps: OnboardingStep[];
  doneCount: number;
  allDone: boolean;
  /** This person closed the list. */
  dismissed: boolean;
  /** Offer the first-property setup wizard (owner of a new, empty team). */
  showWizard: boolean;
};

export type SetupWizardInput = {
  propertyName: string;
  client?: { name: string; email: string; defaultMarkupPercentage: number } | null;
  items: Array<{ name: string; category: string; baseUnitId: string }>;
};

export type SetupWizardResult = {
  property: Property;
  client: Client | null;
  reusedProperty: boolean;
  itemsCreated: number;
  itemsAlreadyThere: number;
  itemsLinked: number;
};
