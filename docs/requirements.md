# Stock Stay — Requirements & Domain Specification

**Version:** 1.17 (Onboarding: a skippable first-property wizard for new owners, a Getting started checklist on every tab that ticks itself from real data and remembers Dismiss on the server, and a clear client-or-property markup choice when adding a property; builds on 1.16 SaaS billing: Stripe test mode on staging and live on production enforced from APP_ENV; plan and monthly/yearly choice before Checkout plus in-place upgrade/downgrade; Pricing and Landing pages driven from one plan config; builds on 1.15 Preset roles: Owner, Admin, Property Manager, Stock Manager, Housekeeper, View only, with an optional property limit; teams hidden until someone has more than one; builds on 1.14 Home UX: Running low and Waiting to be invoiced lists, low-stock alert explained in single items, feedback delivery made visible; builds on 1.13 Billing UX, 1.12 units/currency/wording, 1.11 Properties UX and 1.10 Stock UX overhaul)  
**Status:** Ready for implementation planning  
**Audience:** David (product owner), development agents, QA  
**Last updated:** 2026-12-14

---

## Document purpose

This document is the **source of truth** for Stock Stay's functional requirements. It synthesizes:

1. The **current codebase** (`server/prisma/schema.prisma`, `server/server.js`, frontend pages)
2. The **Phase 1 assessment** (Probable, February 2026)
3. **Product strategy call notes** (stock locations, supply catalogue, monthly client billing)
4. **Validation sessions** with Neil (Probable) and David

Future implementation work — schema changes, API refactors, UI flows — should trace back to sections in this document. Validated decisions are recorded in [Section 11](#11-resolved-decisions).

---

## 1. Product overview

### 1.1 What Stock Stay is

Stock Stay is an **inventory management tool for short-term rental (STR) property managers**. Property managers purchase consumables centrally (cleaning supplies, coffee pods, toiletries, etc.), hold that stock at a **stock location**, and **replenish properties** as needed. When stock moves from a stock location to a property, the PM **bills the client** associated with that property.

The core value proposition:

- Track what the PM has on hand at central supply locations
- Alert when a **supply item** is low at a stock location (not per brand/pack SKU)
- Automatically calculate **client bill-back** when stock is deployed to a property
- Generate **scheduled invoices** for clients and export them for accounting software

### 1.2 Two billing layers (keep distinct)

Stock Stay has two completely separate billing concepts. Documentation, code, and UI must never conflate them.

| Layer | Who pays whom | Mechanism | Status |
|-------|---------------|-----------|--------|
| **SaaS billing** | PM company → Stock Stay | Stripe subscription (Free / Starter / Pro) | Existing; largely unchanged |
| **Client billing** | PM company → Client | Scheduled invoices for replenished stock | Major redesign; simple in v1 |

**Client billing (v1 scope):**

- PM invoices a client **at any time** from their waiting charges ("Invoice now"); the client's billing schedule only flags when they are **due** (1.13)
- PM reviews, sends by **email (HTML + PDF attachment)**, or **exports CSV**
- PM marks invoices paid/overdue **manually**
- **No** in-app payment collection, **no** client login portal in v1
- **No** ad-hoc invoice at replenishment time (deferred — UX complexity)

### 1.3 Confirmed product decisions

| Topic | Decision |
|-------|----------|
| Client ↔ Property | One client can be billed for **multiple properties**. Each property has **one billing client**. |
| Client identity | **Client** is a billing contact — not assumed to be the property owner. The PM's relationship may be with an owner, manager, or other party. |
| Billing schedule | Per client: **weekly**, **biweekly**, or **monthly (end of month)**. Editable per client. Period boundaries use **`Team.billingTimezone`** (IANA, editable in Settings) — Q1b resolved. |
| Bill-back pricing | Unit rate × base qty, plus **markup**. Markup is set **per property**, with a **default markup per client**. |
| Invoice grouping | **One invoice per client** each time you invoice them, with line items **broken down by property**. |
| Ad-hoc invoice at replenishment | **Out of scope** for now. |
| Replenishment reversals | Credit applied on the **next invoice** for that client (no separate credit-note document). |
| Inter-property transfer | Always **pass through a stock location**. Each leg is a normal billable/refundable transaction: Property→Location **credits** the source property's client; Location→Property **bills** the destination property's client. |
| Multi-team users | **Schema and UI in v1** (UserMembership + team switching) so the feature can be tested end-to-end. |
| Negative stock | **Hard block** — replenishment (and other outflows) must not leave StockOnHand negative. |
| Data migration | **None.** Service has not launched; replace existing models as needed. |
| Stock location fields | **Name + address + tags** are sufficient. |
| Plan limits | Caps for stock locations, supply items, SKUs (and properties/users/inventory). Values in `plan-limits.json`; UI/marketing read live via `GET /api/plans`. |
| Invoice delivery | **PDF**, **email HTML**, and **CSV export** are all required in v1. Accounting export = CSV only (QBO/Xero-specific formats deferred). |
| Consumption tracking | **Not in v1**. Billing is driven by stock location ↔ property movements (replenish and return), including legs of inter-property transfers. Properties are **billing destinations**, not inventory monitors — no property on-hand balance or property-level low-stock. |
| Break-pack | Replenishment can deploy **partial units** from a sealed SKU (e.g. 20 loose pods from a 100-pack → decrement 0.2 packs at stock location). |
| Location low stock | Per **Supply Item × Stock Location** via `LocationSupplyThreshold` (base units). On-hand for the alert = sum of `StockOnHand.quantity × Sku.packSize` across that item’s SKUs at the location. |
| v1 scope | Include **Organization** model above Team. Client portal, payment gateway, consumption, and ad-hoc replenishment invoicing = deferred. |

---

## 2. Domain terminology

### 2.1 Recommended terms

| Schema name | UI label | Definition |
|-------------|----------|------------|
| **SupplyItem** | Supply Item | Canonical product the PM tracks ("Coffee Pod"). Quantity at properties is expressed in the item's **base unit** (e.g. pods, ml, g). |
| **SKU** | SKU | A specific purchasable package linked to a Supply Item (e.g. "Kirkland Pacific Bold — Pack of 100 @ $48"). Team-shared catalogue row; holds pack size and default purchase price / **unit rate**. Quantity lives on StockOnHand per location. |
| **StockLocation** | Stock Location | PM's central supply shelf/warehouse. Holds SKU inventory before replenishment. UI alias: "Central Supply". |
| **Replenishment** | Replenishment | Moving stock from a Stock Location to a Property. **Chargeable event** for client bill-back. Avoid "sale" or "allocation" in UI. |
| **Client** | Client | Billing contact for a property. Not assumed to be the property owner. One client may be billed for multiple properties. |
| **Organization** | Organization | Top-level tenant; Stock Stay subscription billing. |
| **Team** | Team | Operational unit within an organization. |
| **Property** | Property | STR rental unit. |
| **StockTransaction** | — (audit/history) | Immutable ledger entry for any quantity change. Replaces current `InventoryMovement`. |
| **StockOnHand** | — | Quantity of a SKU at a stock location. |
| **StockOnHand** | — | Pack quantity of a SKU at a stock location. Unique per (skuId, stockLocationId). |
| **LocationSupplyThreshold** | — | Reorder point / quantity for a Supply Item at a stock location (base units). Low stock when on-hand base ≤ reorderPoint and reorderPoint > 0. |
| **ReplenishmentLine** | — | Billable truth for property deployments; returns and transfers allocate against unreverted lines. |
| **Invoice** | Invoice | Bill to client for replenishments. Distinct from SaaS subscription billing. |

### 2.2 Names to retire or avoid

| Current / draft | Issue | Use instead |
|-----------------|-------|-------------|
| Item Type | Clumsy; unclear to PMs | **Supply Item** |
| Master Item | Redundant | **Supply Item** |
| Allocation | Accounting jargon | **Replenishment** |
| Sale | Deprecated; wrong mental model | **Replenishment** + **Invoice** |
| Inventory (as a single concept) | Overloaded | **SupplyItem**, **StockOnHand**, **LocationSupplyThreshold** |
| InventoryMovement | Implementation detail | **StockTransaction** |

**Keeping as-is:** `Client`, `SKU`.

### 2.3 Unit and pricing vocabulary

| Term | Definition |
|------|------------|
| **Base unit** | Canonical unit for a Supply Item at a property (e.g. `pod`, `ml`, `g`). |
| **Pack size** | Base units per SKU unit (e.g. 100 pods per pack). |
| **Unit rate** | `purchasePrice ÷ packSize` — base cost per base unit (e.g. $48 ÷ 100 = $0.48/pod). |
| **Markup** | Percentage applied on top of unit rate for client bill-back. Set **per property**, defaulting from the **client's default markup**. |
| **Bill-back** | Client charge for a replenishment: `baseQty × unitRate × (1 + effectiveMarkup/100)`. |
| **Break-pack** | Deploying loose base units from a sealed SKU; stock location decrement is fractional (e.g. 20 pods = 0.2 packs). |
| **Billing frequency** | Per-client schedule: `weekly`, `biweekly`, or `monthly_eom` (end of month). |

### 2.4 Units of measure

- Each Supply Item has one **canonical base unit** per measure type (count, mass, volume).
- Prefer SI bases internally (`g`, `ml`, `each`).
- Display localization (lb, fl oz) is a **conversion layer**, not a separate unit type.
- Example: a Supply Item tracked in grams can display as ounces in the UI via conversion factor.

---

## 3. Actors and permissions

### 3.1 Actor diagram

```mermaid
flowchart TB
  subgraph platform [Platform]
    SuperAdmin[StockStaySuperAdmin]
  end
  subgraph org [Organization]
    OrgOwner[OrganizationOwner]
    subgraph team [Team]
      TeamOwner[TeamOwner]
      Admin[TeamAdmin]
      PropertyManager[PropertyManager]
      StockManager[StockManager]
      Housekeeper[Housekeeper]
      Viewer[ViewOnly]
    end
    Client[Client_BillingContact]
  end
  SuperAdmin -->|support_fix| org
  OrgOwner -->|billing_users| org
  TeamOwner -->|manage| team
  Admin -->|day_to_day| team
  PropertyManager -->|properties_clients_billing| team
  StockManager -->|stock| team
  Housekeeper -->|send_stock| team
  Viewer -->|read_only| team
  Client -->|future_portal| org
```

### 3.2 Actor definitions

#### Stock Stay Super Admin (platform)

| Attribute | Detail |
|-----------|--------|
| **Goals** | Support customers, fix data issues, manage platform health |
| **Authentication** | Existing `User` email on `SUPER_ADMIN_EMAILS` allowlist; AdminJS session at `/admin` |
| **Status** | **Implemented** (AdminJS + `@adminjs/prisma`; full schema CRUD) |
| **Responsibilities** | View/edit org data on behalf of customers; resolve orphaned records via AdminJS |

#### Organization Owner

| Attribute | Detail |
|-----------|--------|
| **Goals** | Manage Stock Stay subscription, billing, and org-wide settings |
| **Authentication** | User account with org-level ownership |
| **Status** | **New in target model** — today subscription billing is on `Team` |
| **Responsibilities** | Stripe subscription, plan upgrades, org name, potentially multiple teams |

#### Team Owner

| Attribute | Detail |
|-----------|--------|
| **Goals** | Full control of team operations: properties, stock, clients, invoices, members |
| **Authentication** | User account; `teamRole: "owner"` |
| **Status** | **Existing** — created at signup |
| **Responsibilities** | All pages; create properties; invite members; team settings; invoice branding; start trials |

#### Team Admin

| Attribute | Detail |
|-----------|--------|
| **Goals** | Run the business day to day without being the account owner |
| **Authentication** | User account; `teamRole: "admin"` |
| **Status** | **Implemented** (1.15) |
| **Responsibilities** | Every page, including inviting and changing people. Not the plan, billing or invoice branding; not currency, units, timezone or team name (owner only) |

#### Property Manager

| Attribute | Detail |
|-----------|--------|
| **Goals** | Look after properties, clients and invoicing |
| **Authentication** | User account; `teamRole: "property_manager"` |
| **Status** | **Implemented** (1.15). Older `member` rows are converted to this role |
| **Responsibilities** | Properties, clients, billing, reports, shopping list, sending stock. No Settings, no inviting people. May be limited to some properties |

#### Stock Manager

| Attribute | Detail |
|-----------|--------|
| **Goals** | Keep the shelves stocked |
| **Authentication** | User account; `teamRole: "stock_manager"` |
| **Status** | **Implemented** (1.15) |
| **Responsibilities** | Receiving stock, items, locations, thresholds, shopping list, reports, sending stock. No clients, billing, or creating properties |

#### Housekeeper

| Attribute | Detail |
|-----------|--------|
| **Goals** | Take stock to a property and see what is running low |
| **Authentication** | User account; `teamRole: "housekeeper"` |
| **Status** | **Implemented** (1.15) |
| **Responsibilities** | Home and Stock/Properties pages; sends stock to properties. **Never sees prices, charges or billing** (money fields are removed from API responses). Cannot receive stock or edit items. May be limited to some properties |

#### Team Viewer ("View only")

| Attribute | Detail |
|-----------|--------|
| **Goals** | Read-only access to team data |
| **Authentication** | User account; `teamRole: "viewer"` (shown as "View only") |
| **Status** | **Implemented** — `requireWriteAccess` / catalogue write middleware return `VIEWER_READ_ONLY`; UI hides primary write actions via `canWrite` |
| **Responsibilities** | Everything except Settings, read only. May be limited to some properties |

#### Client (billing contact)

| Attribute | Detail |
|-----------|--------|
| **Goals** | Receive invoices for replenishments to properties they are billed for |
| **Authentication** | **None in v1** — contact record only (name, email, address) |
| **Status** | **Existing** `Client` model |
| **Responsibilities** | N/A — passive recipient of invoices sent by PM |

### 3.3 Permission dimensions

Permissions today (carried forward, extended for new pages):

| Dimension | Applies to | Behavior |
|-----------|------------|----------|
| `teamRole` | Users | One of `owner`, `admin`, `property_manager`, `stock_manager`, `housekeeper`, `viewer`. Everything below (pages, writes, prices) follows from the role: `server/roles.js` is the single source of truth. Legacy `member` is treated as Property Manager; an unknown role gets no access |
| `allowedPages` | (derived) | **Derived from the role on the server and returned by `/api/auth/me`.** The stored column is no longer read or accepted from clients |
| `allowedPropertyIds` | Property Manager, Housekeeper, View only | Optional limit to some properties ("Only some properties?"); empty = all team properties. Cleared for roles that always see everything (Owner, Admin, Stock Manager) |
| `maxInventoryItems` | — | Still supported by the server; no longer offered in the invite/edit form |
| Plan tier | Team / Org | Free / Starter / Pro gates on properties, users, features |

**Page keys (current + proposed):**

| Page key | Route | Status |
|----------|-------|--------|
| `home` | `/dashboard` | Existing; always allowed |
| `inventory` | `/inventory` | Existing; will expand to stock locations + catalogue |
| `shopping-list` | `/shopping-list` | Existing; Pro only |
| `clients` | `/clients` | Existing |
| `invoices` | `/invoices` | Existing |
| `reports` | `/reports` | Existing |
| `settings` | `/settings` | Existing |
| `stock-locations` | TBD | **New** — manage central supply |
| `catalogue` | TBD | **New** — supply items and SKUs |

### 3.4 Role × operation matrix

Legend: ✅ Allowed · 🔒 Owner only · 🔐 Within the person's property limit · 👁 Read only · ❌ Not allowed · 💲 Without prices

| Operation | Owner | Admin | Property Manager | Stock Manager | Housekeeper | View only | Super Admin |
|-----------|-------|-------|------------------|---------------|-------------|-----------|-------------|
| View Home | ✅ | ✅ | ✅🔐 | ✅ | ✅💲🔐 | 👁🔐 | ✅ |
| Manage supply catalogue (items, packs) | ✅ | ✅ | ✅ | ✅ | ❌ | 👁 | ✅ |
| Manage stock locations, thresholds | ✅ | ✅ | ✅ | ✅ | ❌ | 👁 | ✅ |
| Receive stock at location | ✅ | ✅ | ✅ | ✅ | ❌ | 👁 | ✅ |
| Send stock to a property | ✅ | ✅ | ✅🔐 | ✅ | ✅💲🔐 | 👁 | ✅ |
| Create / edit / archive / delete properties | ✅ | ✅ | ✅🔐 | ❌ | ❌ | 👁 | ✅ |
| Manage clients | ✅ | ✅ | ✅ | ❌ | ❌ | 👁 | ✅ |
| View/create/edit invoices, send, export | ✅ | ✅ | ✅ | ❌ | ❌ | 👁 | ✅ |
| View reports | ✅ | ✅ | ✅ | ✅ | ❌ | 👁 | ✅ |
| Shopping list (Pro) | ✅ | ✅ | ✅ | ✅ | ❌ | 👁 | ✅ |
| Invite / change / remove people | ✅ | ✅ (not the owner) | ❌ | ❌ | ❌ | ❌ | ✅ |
| Currency, units, timezone, team name | 🔒 | 🔒 | ❌ | ❌ | ❌ | ❌ | ✅ |
| SaaS billing / plan | 🔒 | 🔒 | ❌ | ❌ | ❌ | ❌ | ✅ |
| Invoice branding | 🔒 | 🔒 | ❌ | ❌ | ❌ | ❌ | ✅ |

Prices: Housekeepers never receive purchase prices, unit rates, markup, bill-back amounts, unit prices or estimated charges (`server/middleware/hideMoney.js` removes the fields listed in `MONEY_KEYS` from every `/api` response and fails closed; `/api/unbilled-lines` returns 403). Adding a new money field to an API response means adding its key to `MONEY_KEYS`.

The owner's own role cannot be edited or removed, and **Owner** is never assignable through an invite.

**Known gaps (remaining):**

1. ~~Property update/delete~~ — **Done** (1.9 owner-only; widened in 1.15 to Owner, Admin and Property Manager).
2. ~~Viewer write APIs~~ — **Done** (1.5).
3. ~~Super admin~~ — **Done** (1.5 — AdminJS at `/admin`).

### 3.5 SaaS plan limits

| Plan | Properties | Users | Inventory (SKUs) | Stock locations | Supply items | SKUs | Notable features |
|------|------------|-------|------------------|-----------------|--------------|------|------------------|
| Free | 1 | 1 | 30 | 1 | 10 | 15 | Basic tracking |
| Starter | 3 | 3 (+2 extra @ $5/mo) | Unlimited | 3 | 50 | 100 | Invoices, exports, low-stock alerts |
| Pro | 10 | 5 (+3 extra @ $5/mo) | Unlimited | 10 | Unlimited | Unlimited | Shopping list, advanced reports, team permissions |

Prices today (USD): Free $0; Starter $18/month or $180/year; Pro $39/month or $390/year; extra users $5/month each; Starter and Pro start with a 14-day free trial (`trialDays`). **Plan-gated features today:** only the **Shopping list** (Pro). Billing/invoices, reports, low-stock alerts, spreadsheet downloads and roles are not gated by plan (roles need more than one user, so in practice Starter and up); the public pages therefore list them once under "Every plan includes" (`includedInEveryPlan`) rather than as plan differences. The `features` arrays in `plan-limits.json` are descriptive only and not enforced.

**One source for the public pages:** the Landing page, `/pricing` and the in-app plan picker all render one shared component (`PricingTable`) from `GET /api/plans`. The feature lines (`marketingFeatures`) are **generated from the numeric limits** (`buildMarketingFeatures` in `server/planConfig.js`), so changing a limit or price in `plan-limits.json` changes every page; only non-numeric selling points (`highlights`) and `includedInEveryPlan` are written by hand. The pages never fall back to hardcoded prices: if the plans can't load they say so. Yearly savings and the "Save N%" badge are computed from the prices.

**Configurable caps (required):** Limit values live in **`server/plan-limits.json`** (optional `PLAN_LIMITS_PATH` override), loaded at server boot. Public **`GET /api/plans`** and authenticated **`GET /api/team/limits`** expose the same config; Landing/Pricing read `/api/plans` live. Restart required after editing the JSON. Create APIs enforce caps with structured `PLAN_LIMIT` 403s; over-limit orgs see an in-app banner (BR-20 — data preserved).

---

## 4. Domain model (target state)

### 4.1 Entity relationship diagram

```mermaid
erDiagram
  Organization ||--o{ Team : has
  Organization ||--o{ UserMembership : has
  Team ||--o{ StockLocation : has
  Team ||--o{ Property : manages
  Team ||--o{ Client : has
  Client ||--o{ Property : billed_for
  StockLocation }o--o{ Property : supplies
  SupplyItem ||--o{ LocationSupplyThreshold : reorder_at_location
  StockLocation ||--o{ LocationSupplyThreshold : has_thresholds
  SKU ||--o{ StockOnHand : stocked_at
  SKU }o--|| SupplyItem : sku_of
  UnitOfMeasure ||--o{ SupplyItem : base_unit
  Replenishment ||--|| StockLocation : from
  Replenishment ||--|| Property : to
  Replenishment ||--o{ ReplenishmentLine : contains
  ReplenishmentLine ||--|| SKU : uses
  Invoice ||--o{ InvoiceLine : contains
  Invoice ||--|| Client : billed_to
  InvoiceLine }o--o| ReplenishmentLine : sourced_from
  StockTransaction ||--|| StockOnHand : updates
```

### 4.2 Entity definitions

#### Organization

Top-level tenant. Owns Stock Stay subscription (Stripe). Contains one or more Teams.

| Field (conceptual) | Notes |
|--------------------|-------|
| name | Display name |
| stripeCustomerId | Moved from Team in target model |
| stripeSubscriptionId | Active subscription |
| plan | free / starter / pro |
| invoiceLogoUrl, invoiceStyle | Client invoice branding (**one brand per org**) |

#### Team

Operational unit within an Organization. Today Team is the de facto tenant; target model nests it under Organization.

| Field (conceptual) | Notes |
|--------------------|-------|
| organizationId | FK to Organization |
| name | Team display name |
| billingTimezone | IANA timezone for billing period boundaries (default `America/Toronto`); editable in Settings (Q1b). |

#### UserMembership

Join table: User ↔ Team with role and scoping fields. Enables users in multiple teams. **Schema and team-switching UI ship in v1.**

| Field (conceptual) | Notes |
|--------------------|-------|
| userId, teamId | Composite unique |
| teamRole | owner / admin / property_manager / stock_manager / housekeeper / viewer (legacy `member` = Property Manager) |
| allowedPropertyIds | Optional property limit for roles that use it. `allowedPages` is stored but unused (pages come from the role); `maxInventoryItems` is kept but not offered |

#### StockLocation

PM's central supply point. Holds SKU inventory before replenishment. Fields are intentionally minimal: **name, address, tags** only.

| Field (conceptual) | Notes |
|--------------------|-------|
| teamId | Owning team |
| name, address | Display / location |
| tags | JSON array for arbitrary grouping (region, route, etc.) |

**Relationships:**

- Many-to-many with Property (a location can supply many properties; a property can be supplied by many locations).

#### SupplyItem

Canonical product concept. Tracked at properties in **base units**.

| Field (conceptual) | Notes |
|--------------------|-------|
| teamId | Owning team |
| name | e.g. "Coffee Pod" |
| category | Optional string on SupplyItem (team-scoped; not a separate Category model) |
| baseUnitId | FK to UnitOfMeasure |
| defaultReorderPoint, defaultReorderQuantity | Defaults for new properties |

#### SKU

Purchasable package variant linked to a Supply Item. **Team-shared** catalogue definition (same as Supply Items). Quantity is tracked separately per location on StockOnHand.

| Field (conceptual) | Notes |
|--------------------|-------|
| supplyItemId | FK to SupplyItem |
| name | e.g. "Kirkland Pacific Bold" (unique per team) |
| brand | Optional brand/product (e.g. Kirkland, Cashmere). **A pack is identified by supply item + brand + pack size**; duplicates are refused (`DUPLICATE_PACK`) so stock is never split or merged by accident (1.10) |
| supplier | Legacy/optional. “Bought from” is now recorded **per receipt** (`StockTransaction.supplier`), since the same pack can be bought from several suppliers (1.10) |
| packSize | Base units per pack (e.g. 100) |
| purchasePrice | Catalogue default cost per pack. **Optional until the SKU is first received** (1.10); set by the first receipt |
| unitRate | Catalogue default: purchasePrice / packSize. Null while the SKU has no price; replenishment from an unpriced SKU is refused (`PRICE_MISSING`) rather than billing $0 |

#### StockOnHand

Current quantity of a SKU **at a stock location** (in **pack units**, may be fractional after break-pack). Unique on `(skuId, stockLocationId)`.

| Field (conceptual) | Notes |
|--------------------|-------|
| skuId, stockLocationId | Shelf identity |
| quantity | Packs on hand |
| lastPurchasePrice | Last receipt price at this location (nullable until first receive) |
| lastUnitRate | Last receipt unit rate at this location; preferred for bill-back |

#### LocationSupplyThreshold

Reorder thresholds for a **Supply Item at a stock location** (base units). Not per SKU.

| Field (conceptual) | Notes |
|--------------------|-------|
| stockLocationId, supplyItemId | Unique pair |
| reorderPoint | Alert when summed on-hand base ≤ this and this > 0 |
| reorderQuantity | Suggested buy qty for shopping list (else shortfall to point) |

#### Replenishment

Header record for a stock location → property transfer.

| Field (conceptual) | Notes |
|--------------------|-------|
| stockLocationId, propertyId | Source and destination |
| performedByUserId | Audit |
| createdAt | Timestamp |
| status | completed / reversed |

#### ReplenishmentLine

Line item within a replenishment.

| Field (conceptual) | Notes |
|--------------------|-------|
| replenishmentId | FK |
| skuId | Which SKU was pulled |
| supplyItemId | Denormalized for queries |
| baseQtyDeployed | e.g. 20 pods |
| packQtyConsumed | e.g. 0.2 packs |
| unitRate | Rate at time of replenishment |
| markupPercentage | Effective markup snapshot at time of replenishment |
| billBackAmount | `baseQty × unitRate × (1 + markupPercentage/100)` |
| billable | Default true |
| invoiced | false until included in an Invoice |

#### StockTransaction

Immutable ledger entry. **Every** quantity change creates one row. No direct edits to StockOnHand balances. Historical `property_stock` entityType rows may exist from earlier builds but **new posts must not use that type**.

| Field (conceptual) | Notes |
|--------------------|-------|
| teamId | Tenant scope |
| entityType | `stock_on_hand` (active); `property_stock` (historical only) |
| entityId | FK to the balance record |
| quantityDelta | Signed pack units for stock on hand |
| transactionType | receipt / adjustment / replenishment_out / replenishment_in / transfer / invoice |
| referenceType, referenceId | Link to Replenishment, Invoice, etc. |

#### Client

Billing contact. Unchanged conceptually from today, with new billing-schedule and markup fields.

| Field (conceptual) | Notes |
|--------------------|-------|
| teamId | Owning team |
| name, email, phone, address fields | Contact info |
| billingFrequency | `weekly` \| `biweekly` \| `monthly_eom` — editable per client |
| defaultMarkupPercentage | Default markup applied to properties billed to this client (properties may override) |

#### Property

STR rental unit.

| Field (conceptual) | Notes |
|--------------------|-------|
| teamId | Owning team |
| clientId | Default billing client |
| markupPercentage | Optional override; if null, use `Client.defaultMarkupPercentage` |
| name, location | Existing fields |

#### Invoice / InvoiceLine

Client invoice. Target model normalizes line items (today lines are JSON blobs). One invoice per client per invoicing; lines grouped/broken down by property. Charges from replenishments can be joined by typed lines (e.g. a cleaning fee).

| Field (conceptual) | Notes |
|--------------------|-------|
| clientId | Billed client |
| billingPeriodStart, billingPeriodEnd | Period covered; bounds computed in `Team.billingTimezone`, stored as UTC |
| status | draft / sent / paid / overdue |
| lines | FK to InvoiceLine rows |
| InvoiceLine.propertyId | Property breakdown within the client invoice |
| InvoiceLine.replenishmentLineId | Traceability to source replenishment (or credit from reverse) |

### 4.3 Key modeling rules

1. **Client ↔ Property:** Each property has one billing client (`Property.clientId`). Client is not assumed to be the property owner.

2. **Stock Location ↔ Property:** Many-to-many. Tags on stock locations enable arbitrary grouping and filtered views ("all locations for Property X", "all properties for Location Y").

3. **SKU ↔ Supply Item:** Multiple SKUs can map to one Supply Item (equivalent products). SKUs are **team-shared**; on-hand quantity is per stock location via StockOnHand.

4. **Break-pack replenishment:**
   - User enters quantity in **base units** (e.g. 20 pods).
   - Property stock increment: `+20 pods`.
   - Stock location decrement: `-20/100 = -0.2 packs`.

5. **Bill-back calculation:**
   ```
   unitRate = stockOnHand.lastUnitRate ?? sku.unitRate
   effectiveMarkup = property.markupPercentage ?? client.defaultMarkupPercentage ?? 0
   billBackAmount = baseQtyDeployed × unitRate × (1 + effectiveMarkup / 100)
   ```

6. **No negative stock:** Outflows (replenishment, transfer out of location) are **hard-blocked** if StockOnHand would go below zero.

7. **Inter-property transfer via stock location:** There is no direct property↔property stock move. Transfers are two ledger legs, each following the normal billing rules:
   - **Property A → Stock Location** = return (credit / refund to Property A's billing client)
   - **Stock Location → Property B** = replenishment (bill Property B's billing client)
   - If the source property is linked to multiple stock locations, the user **must choose** which location the item passes through (and which SKU when converting into location stock).

8. **Ledger integrity:** Quantity balances are updated **only** via StockTransaction posting. No route may update `StockOnHand.quantity` directly.

9. **Deletion policy:** Entities with transaction or invoice history are **archived**, not hard-deleted. (Greenfield: no legacy data migration required.)

10. **Organization + UserMembership:** Users may belong to multiple teams; v1 includes schema **and** UI for switching active team.

---

## 5. Operations catalogue

Each operation is documented with: **preconditions**, **steps**, **postconditions**, **audit trail**, **billing side-effects**.

### 5.1 Stock Location operations

#### SL-1: Create stock location

| | |
|---|---|
| **Actor** | Team Owner (Member if granted settings/stock-locations page) |
| **Preconditions** | User authenticated; team exists; within plan limits (if capped) |
| **Steps** | Enter name, optional address, optional tags → save |
| **Postconditions** | StockLocation record created |
| **Audit** | Created timestamp, createdBy user |
| **Billing** | None |

#### SL-2: Edit / archive stock location

| | |
|---|---|
| **Preconditions** | Location belongs to user's team |
| **Steps** | Update fields or set archived flag |
| **Postconditions** | Location updated; archived locations hidden from default views but history preserved |
| **Audit** | Updated timestamp |
| **Billing** | None |

#### SL-3: Link properties to stock location

| | |
|---|---|
| **Preconditions** | Location and properties belong to same team |
| **Steps** | Select properties to supply from this location |
| **Postconditions** | Many-to-many link created |
| **Audit** | Link change logged |
| **Billing** | None |

#### SL-4: Receive stock (purchase)

| | |
|---|---|
| **Preconditions** | SKU exists (team catalogue); stock location selected; user has stock access |
| **Steps** | **Bulk receive grid** (1.10): add one or more rows — item → pack (existing, or a new pack size) → packs received → **purchase price** (defaults to location last price, else catalogue default; **required** when the pack has never been priced) — set one **purchase date** (defaults to today) → confirm. A new brand/pack size creates its SKU automatically (or reuses the item’s existing SKU with the same brand and pack size). **Bought from** is set once per receipt. All rows succeed or none do (`POST /api/stock-intake`); errors are reported per row |
| **Postconditions** | StockOnHand for `(sku, location)` created if needed and incremented; SOH `lastPurchasePrice` / `lastUnitRate` updated; SKU catalogue defaults refreshed; StockTransaction (type: receipt) created with `unitPrice` + `effectiveAt` |
| **Audit** | StockTransaction with positive delta, pack price paid, and business purchase date |
| **Billing** | None — receiving stock is not billable to client. Future replenish bill-backs use the location’s last unit rate (past ReplenishmentLines unchanged — BR-5). |

#### SL-5: Adjust stock at location

| | |
|---|---|
| **Preconditions** | SKU exists; user has access |
| **Steps** | From the pack row (or the item menu → **Adjust stock**): choose **Recount** (enter what is actually there), **Remove some** or **Add some**; pick a reason (e.g. Used up, Damaged or expired, Lost or missing, Recounted the shelf); optional note. The change is previewed (“from 3 packs to 2.5 packs”) before saving, and can be entered in packs or loose items (1.10) |
| **Postconditions** | StockOnHand updated via StockTransaction (type: adjustment) |
| **Audit** | StockTransaction with reason |
| **Billing** | None |

#### SL-6: View stock levels / low-stock alerts

| | |
|---|---|
| **Preconditions** | User has inventory or stock-locations page access |
| **Steps** | Browse locations; view supply-item groups; set `LocationSupplyThreshold` reorder on a group; see low badge when on-hand base ≤ reorderPoint (and point > 0) |
| **Postconditions** | Read-only + editable thresholds; Home (**Running low** list: item, location, in stock with its packs, alert level, usual buy, **Receive** link; most urgent first) / Shopping List show location supply-item lows. The alert is in **single items** (a pack of 24 counts as 24); the Edit item dialog says so and gives the number to type for "2 packs". An item with no alert set (0) never shows as low |
| **Audit** | Threshold updatedAt |
| **Billing** | None |

---

### 5.2 Catalogue operations

#### CAT-1: Create supply item

| | |
|---|---|
| **Actor** | Team Owner or Member with catalogue access |
| **Preconditions** | User authenticated; within plan limits |
| **Steps** | Enter name, choose a **category from a dropdown** (existing + built-in defaults, or create new; spelling is canonicalised case-insensitively), choose how the item is **counted** (individual items / volume / weight; “pack” is not offered as a counting unit), → save. Alternatively add many at once from the **common items** list (`POST /api/supply-items/bulk`; names that already exist are skipped; plan limits apply to the whole selection) |
| **Postconditions** | SupplyItem record created |
| **Audit** | Created timestamp |
| **Billing** | None |

#### CAT-2: Add SKU to supply item

| | |
|---|---|
| **Preconditions** | Supply Item exists |
| **Steps** | Enter SKU name, supplier, pack size, purchase price → system computes unit rate → save. Optionally stock at a location (create zero StockOnHand) in the same flow. |
| **Postconditions** | Team-shared SKU record created; StockOnHand only if explicitly stocked at a location |
| **Audit** | Created timestamp |
| **Billing** | None |

**Example:**

| Field | SKU A | SKU B |
|-------|-------|-------|
| Name | Kirkland Pacific Bold | Solimo Medium Roast |
| Pack size | 100 pods | 80 pods |
| Purchase price | $48.00 | $32.00 |
| Unit rate (computed) | $0.48/pod | $0.40/pod |

#### CAT-3: Edit / archive supply item or SKU

| | |
|---|---|
| **Preconditions** | Entity belongs to team; no blocking dependencies (or archive instead of delete) |
| **Steps** | Update fields or archive |
| **Postconditions** | Entity updated/archived; historical replenishments retain snapshot values |
| **Audit** | Updated timestamp |
| **Billing** | None |

#### CAT-4: Map multiple SKUs to one supply item

| | |
|---|---|
| **Preconditions** | Supply Item exists |
| **Steps** | Create additional team-shared SKUs with same supplyItemId; stock each at one or more locations via StockOnHand |
| **Postconditions** | Replenishment workflow can choose any SKU that has StockOnHand at the selected location |
| **Audit** | None |
| **Billing** | Bill-back uses **location last unit rate** (else catalogue SKU unit rate) at time of replenishment |

---

### 5.3 Property operations

#### PROP-1: Create / edit property

| | |
|---|---|
| **Actor** | Team Owner only (create / update / delete) |
| **Preconditions** | Within plan property limit |
| **Steps** | Enter name, location, assign billing client (or create one right there), choose the markup (default: **Use the client's markup**, showing the live percentage; or **Set a different markup for this property**), link stock locations |
| **Postconditions** | Property record with clientId and location links |
| **Audit** | Created/updated timestamp |
| **Billing** | clientId determines scheduled invoice target. The property's own markup wins when set, otherwise the client's (`effectiveMarkup`); the form only sends a property markup when the second choice is picked (1.17) |

#### PROP-2: View property (billing destination)

| | |
|---|---|
| **Preconditions** | User has access to property (allowedPropertyIds check) |
| **Steps** | Select property → view linked locations, unbilled lines, recent moves |
| **Postconditions** | No property on-hand inventory UI; replenish / return / transfer for billing |
| **Audit** | None |
| **Billing** | Unbilled lines drive invoices |

#### PROP-3: ~~Set reorder points per property~~ (removed)

Property-level reorder / PropertyStock monitoring is **out of v1**. Use **SL-6** location supply-item thresholds instead.

---

### 5.4 Replenishment operations (core workflow)

#### REP-1: Create replenishment

| | |
|---|---|
| **Actor** | Team Owner or Member with inventory access |
| **Preconditions** | Property and stock location linked; SKU has **sufficient StockOnHand** (hard block if insufficient) |
| **Steps** | See [Section 5b UI walkthrough](#5b-end-to-end-ui-walkthrough) |
| **Postconditions** | Replenishment + lines created; StockOnHand decremented (pack units); bill-back recorded as unbilled via ReplenishmentLine |
| **Audit** | StockTransaction rows (replenishment_out at location only) |
| **Billing** | ReplenishmentLine.billBackAmount queued for next invoice on client's schedule |

#### REP-2: Reverse replenishment (property → stock location)

| | |
|---|---|
| **Preconditions** | Original replenishment line exists with remaining unreverted base qty |
| **Steps** | Initiate return against a replenish line → specify base qty → confirm |
| **Postconditions** | StockOnHand incremented; credit recorded as unbilled negative line (`reversesLineId`) |
| **Audit** | StockTransaction rows (replenishment_in at location) |
| **Billing** | Credit applied on the **next invoice** for that client (no separate credit-note document) |

#### REP-3: Inter-property transfer (via stock location)

| | |
|---|---|
| **Actor** | Team Owner or Member with inventory access |
| **Preconditions** | Both properties in same team; at least one stock location for the pass-through; sufficient **unreverted replenishment** at source (FIFO allocate lines); after return legs, sufficient StockOnHand for destination replenish (hard block if not) |
| **Steps** | Select source property, destination property, supply item, quantity, and **pass-through stock location** (required if multiple). Select SKU when converting into/out of location stock. System posts two normal transactions in sequence. |
| **Postconditions** | Two ledger legs: (1) Property A → Stock Location (return), (2) Stock Location → Property B (replenishment). No direct property↔property quantity change. |
| **Audit** | Same StockTransaction types as a standalone return + standalone replenishment, preferably linked by a shared transfer reference ID |
| **Billing** | **Leg 1 credits** Property A's client (queued for next invoice). **Leg 2 bills** Property B's client (queued for next invoice). Same markup rules as ordinary return/replenish. |

---

### 5.5 Client billing operations

#### BILL-1: Invoice a client now (1.13; replaces scheduled draft generation)

| | |
|---|---|
| **Actor** | Team Owner / Member with invoices access (`POST /api/billing/invoices`). There is **no nightly job** and no "generate drafts" action. |
| **Preconditions** | A client of the team. Usually unbilled charges (and reverse credits) exist for their properties, but typed lines alone are enough |
| **Steps** | Pick the client (first) → invoice number is filled in (editable) → tick the charges to include (default all; untick to leave for later) → optionally add typed lines → tax rate and name start from the client and can be changed for this invoice → save a **draft** (or save and review to send) |
| **Postconditions** | One draft Invoice with lines broken down by property; included charges are claimed (`invoiced = true`) in the same transaction, so a charge can only be on one invoice (a simultaneous second request gets 409 `CHARGES_ALREADY_INVOICED`). Currency = team currency at that moment. `billingPeriodStart/End` hold the dates of the included charges |
| **Release** | Deleting a draft, or voiding a sent invoice, puts its charges back under Ready to invoice (voided invoices keep their lines as a record, detached from the charges) |
| **Numbering** | `INV-{year}-{NNNN}`: one above the highest number used this year, so a gap left by a deleted invoice is never refilled (sent invoices are voided, not deleted, so their numbers stay taken); restarts each January. A typed number that is already used gets 409 `DUPLICATE_INVOICE_NUMBER` |
| **Audit** | Invoice created timestamp |
| **Billing** | This **is** the billing operation |

#### BILL-1a: Ready to invoice, grouped by client (1.13)

| | |
|---|---|
| **Actor** | Anyone with invoices access (`GET /api/billing/ready-to-invoice`; property-restricted members see only their properties' charges) |
| **Shows** | One group per client: charges, credits, net, and **Due to invoice** once the client's billing cycle (`Client.billingFrequency`, in `Team.billingTimezone`) has ended since their oldest charge. Charges whose property has lost its client sit in a "No client" group |
| **Notes** | The billing frequency is a reminder only; nothing happens automatically |

#### BILL-2: Review and edit draft invoice

| | |
|---|---|
| **Preconditions** | Invoice in draft status |
| **Steps** | PM adjusts dates, tax (rate and name) and notes on a draft; what is on the invoice is fixed. To change it, delete the draft (charges return to Ready to invoice) and invoice again |
| **Postconditions** | Invoice updated |
| **Audit** | Updated timestamp |
| **Billing** | Totals recalculated |

#### BILL-3: Send invoice to client

| | |
|---|---|
| **Preconditions** | Invoice has client email; invoice in draft or sent status |
| **Steps** | PM clicks Send → email dispatched with branded **HTML body** and **PDF attachment** |
| **Postconditions** | Invoice status → sent |
| **Audit** | Sent timestamp |
| **Billing** | None (delivery only) |

#### BILL-4: Export invoice(s) as CSV

| | |
|---|---|
| **Preconditions** | Invoice exists |
| **Steps** | PM exports invoice or batch as **CSV** → download (sufficient for accounting import in v1) |
| **Postconditions** | CSV file generated |
| **Audit** | Export logged (optional) |
| **Billing** | None |

#### BILL-5: Mark invoice paid / overdue

| | |
|---|---|
| **Preconditions** | Invoice in sent status |
| **Steps** | PM manually updates status |
| **Postconditions** | Invoice status updated |
| **Audit** | Status change timestamp |
| **Billing** | None — no payment processing in v1 |

#### BILL-6: Configure client billing frequency and markup

| | |
|---|---|
| **Preconditions** | Client exists; user has clients access |
| **Steps** | Set `billingFrequency` (weekly / biweekly / monthly_eom) and `defaultMarkupPercentage`; optionally set per-property `markupPercentage` overrides |
| **Postconditions** | Future invoices and bill-backs use new settings (does not rewrite past invoices) |
| **Audit** | Updated timestamp |
| **Billing** | Affects subsequent bill-back amounts and schedule |

---

### 5.6 Organization and team operations

| Operation | Status | Notes |
|-----------|--------|-------|
| Signup / login / email verification | Existing | Streamline: ask for less data; **do not require payment to sign up** (Strategy Phase 2) |
| Invite team members | Existing | Owner and Admin pick one of five roles (Admin, Property Manager, Stock Manager, Housekeeper, View only); optional "Only some properties?" for roles that use it |
| Stripe SaaS checkout / portal | Existing | Move to Organization level |
| Start trial (Starter / Pro) | Existing | 14-day trials |
| Plan upgrade / downgrade | **Modify** | Define behaviour when limits shrink (excess properties/users/locations) — see BR-20 |
| Invoice branding (logo, colors) | Existing | May move to org level |
| Create organization | **New** | On signup or first login |
| Manage teams under org | **New** | Schema kept. UI hidden until someone has more than one team, or `VITE_ENABLE_MULTI_TEAM=true` (1.15) |
| Multi-team user switching | **New** | Schema + header switcher (shown only with more than one membership) |

---

## 5b. End-to-end UI walkthrough

This section is the canonical example for validation. All implementation of catalogue, replenishment, and bill-back must support this flow.

### Phase 1: Setting up the catalogue

1. PM opens **Stock** (a single location opens directly; there are no tabs — items, on-hand and reorder status share one screen, Activity sits under **More**) and adds a Supply Item: **"Coffee Pod"** (counted as individual items), or picks it from **Add common items**.
2. PM adds **SKU A** under Coffee Pod (team-shared) — typically implicitly, by entering a new pack size in **Receive stock** (price is only needed at that point):
   - Name: Kirkland Pacific Bold
   - Purchase price: $48.00
   - Pack size: 100
   - System displays unit rate: **$0.48 / pod**
   - Stocks it at **Central Supply** (StockOnHand = 0) and receives packs when purchased
3. PM adds **SKU B**:
   - Name: Solimo Medium Roast
   - Purchase price: $32.00
   - Pack size: 80
   - System displays unit rate: **$0.40 / pod**
   - Same SKU can later be stocked at additional locations without recreating the catalogue row

### Phase 2: Replenishing a property

1. PM sees **Coffee Pods** low at Central Supply (location low-stock / shopping list).
2. PM starts a **Replenishment**. App asks: *"Which stock location are you pulling from?"*
3. PM selects **Central Supply** and chooses **SKU A (Kirkland)** from the shelf.
4. PM enters **20 pods** to deploy to Property A.
5. System automatically:
   - Decrements **0.2 packs** from Central Supply StockOnHand (20 ÷ 100)
   - Records bill-back on ReplenishmentLine (unbilled); no property on-hand balance
   - Records bill-back: $0.48 × 20 = **$9.60** on ReplenishmentLine (status: unbilled)

### Phase 3: Scheduled client billing

1. Whenever the PM chooses **Invoice now** for a client (Billing shows **Due to invoice** once the client's billing period, weekly / biweekly / monthly EOM in **`Team.billingTimezone`**, has ended), the unbilled replenishment lines (and reverse credits) the PM ticked are gathered for that client.
2. System creates **one draft Invoice** for the client, with line items **broken down by property** (including the $9.60 Coffee Pod line under Property A, with markup applied if configured), the client's tax added, and any typed lines.
3. PM reviews, optionally edits, then **sends by email** (HTML + **PDF attachment**) and/or **exports CSV**.
4. PM marks invoice **paid** when client pays offline.

### Workflow diagram

```mermaid
sequenceDiagram
  participant PM as PropertyManager
  participant SL as StockLocation
  participant Prop as Property
  participant Ledger as StockTransaction
  participant Bill as BillingEngine
  participant Client as Client

  PM->>SL: Receive stock (SKU)
  SL->>Ledger: Record receipt
  PM->>Prop: Start Replenishment
  PM->>SL: Select SKU, enter 20 pods
  SL->>Ledger: Decrement 0.2 packs
  Ledger->>Bill: Record bill-back $9.60 on ReplenishmentLine
  Note over Bill: PM chooses Invoice now (client may show Due)
  Bill->>Bill: Gather ticked charges + typed lines for the Client
  Bill->>Client: Create draft Invoice broken down by property
  PM->>Client: Review, send PDF email or export CSV
```

### Contrast with today

```mermaid
flowchart LR
  subgraph today [Today]
    Buy[PM buys stock] --> AddProp[Add directly to Property inventory]
    AddProp --> ManualBill[Manual bill-to-client on subtract]
  end
  subgraph target [Target]
    Buy2[PM buys stock] --> Receive[Receive SKU at Stock Location]
    Receive --> Replenish[Replenish Property in base units]
    Replenish --> Scheduled[Scheduled invoice per Client]
    Scheduled --> Export[Email PDF HTML and CSV export]
  end
```

---

## 6. Current state → target state mapping

**Note:** The service has not launched. Existing models may be **replaced**; no production data migration is required.

| Capability | Today | Target | Notes |
|------------|-------|--------|-------|
| Stock storage | `Inventory` rows per Property only | Stock Location stock (SKU); properties billing-only | **Done** (Inventory model dropped) |
| Product catalogue | name + sku duplicated per property row | SupplyItem + SKU catalogue | **Done** |
| Transfers | Property ↔ Property only (`POST /api/inventory/transfer`) | Replenishment + return via stock location; inter-property = return then replenish (both billable) | **Done** |
| Billing trigger | Manual "bill to client" on subtract/add (`BillToClientModal`) | Location→Property bills; Property→Location credits; scheduled invoices per client | **Done** (bill-to path removed) |
| Client link | Manual client pick at invoice time | Property has default billing client; invoice schedule/markup on client | **Done** |
| Invoice lines | JSON blob on Invoice | Normalized InvoiceLine with property breakdown + FK to ReplenishmentLine | **Done** (scheduled); legacy JSON kept for free-form |
| Invoice delivery | Email HTML | Email HTML + **PDF** + **CSV export** | **Done** |
| Ledger | InventoryMovement; direct quantity edits allowed | StockTransaction; all changes via ledger service | **Done** |
| Categories | Browser localStorage (`useCategories.ts`) | SupplyItem.category string (team-scoped) | **Done** |
| Sale model | Deprecated API, no UI (`/sales` redirects) | Remove | **Done** (Sale dropped; `/sales` → `/stock`) |
| Organization | Team is top-level tenant | Organization → Teams | **Done** (org + Stripe/branding on Organization) |
| User ↔ Team | Single teamId on User | UserMembership join table | **Done** (membership + team switching UI) |
| Timezone | Not captured | `Team.billingTimezone` (IANA, editable in Settings) | Q1b resolved in 1.2 |
| Plan limits | Hardcoded Free/Starter/Pro | Configurable caps including stock locations, supply items, SKUs; UI reads live | **Done** (1.3 — `plan-limits.json`) |
| Plan downgrade | Soft / unclear | Explicit rules when usage exceeds new plan limits | **Done** (1.3 — BR-20 banner + create gates) |
| Demo accounts | Present in codebase | **Remove** demo login path; onboard real users; no shared prod demo | Strategy Phase 2 |
| Signup | May require payment / heavy form | Streamlined; payment not required to start | **Done** (1.4 — Free signup, no payment) |
| Client payment | N/A | Explicitly out of scope v1 | — |
| Viewer role | UI label only | Enforced read-only on API | **Done** (1.5 — `VIEWER_READ_ONLY`) |
| Super admin | None | Platform support interface | **Done** (1.5 — AdminJS `/admin`) |
| Decimal types | Float for quantity and money | Decimal | **Done** (ledger/catalogue Decimal; Invoice `subtotal`/`tax`/`total` = `Decimal(12,2)`) |

---

## 7. Business rules

Rules that implementation must not guess:

| Rule | Detail |
|------|--------|
| **BR-1 Billable events** | **Location → Property** (replenishment) **bills** the property's client. **Property → Location** (return) **credits** the property's client. Receipt into a stock location from purchase, and stock adjustments, are not client-billable. |
| **BR-2 Bill-back pricing** | `billBackAmount = baseQtyDeployed × unitRate × (1 + effectiveMarkup/100)` where `unitRate = stockOnHand.lastUnitRate ?? sku.unitRate` and `effectiveMarkup = property.markupPercentage ?? client.defaultMarkupPercentage ?? 0`. Credits use the same formula against the **source** property's effective markup and the unit rate used for the return leg. |
| **BR-3 Break-pack math** | Stock location decrement (packs) = `baseQtyDeployed / sku.packSize`. Fractional packs allowed. |
| **BR-4 Property stock increment** | Always in base units of the Supply Item. |
| **BR-5 Unit rate snapshot** | ReplenishmentLine / credit lines store unit rate and effective markup at time of transaction (later price/markup changes do not alter past lines). |
| **BR-6 Unbilled carry-forward** | Unbilled replenishment charges and return credits carry forward until included in an invoice. No double-billing: a charge is claimed atomically when invoiced, and released again if that invoice is deleted or voided. |
| **BR-7 Billing schedule** | Per client: `weekly`, `biweekly`, or `monthly_eom`. Period boundaries use **`Team.billingTimezone`** (IANA, editable in Settings; default `America/Toronto`). Weekly = ISO Mon→Mon; biweekly = 14-day windows from Monday of the ISO week containing `Team.createdAt`; monthly_eom = calendar month. Since 1.13 the schedule **only decides when a client is shown as due**; invoices are created on demand, not on the schedule. |
| **BR-8 Invoice grouping** | One invoice per client per invoicing; line items broken down by property. |
| **BR-8a Tax** | Tax is set per client (rate 0–100 and an optional name such as "HST"), copied onto each new invoice (`Invoice.taxRate`, `Invoice.taxLabel`) and editable on a draft. Shown as "HST (13%)" on screen, PDF, email and CSV. One rate per invoice; per-property tax is not supported. |
| **BR-9 Ledger-only mutations** | No API route or UI action may update stock balances without creating a StockTransaction. |
| **BR-10 No delete with history** | Entities referenced by StockTransaction or InvoiceLine are archived, not hard-deleted. **Done** (1.9) — hard-delete returns `HAS_HISTORY` / 409 when history exists. |
| **BR-11 Decimal precision** | Use Decimal type for money and quantities in schema and ledger math. **Done** (1.9 — includes Invoice money fields). |
| **BR-12 Tenant isolation** | All queries scoped by teamId (via organization). Property-level scoping for members via allowedPropertyIds. **Done** (1.9 — `allowedPropertyIds` enforced server-side; E4-7 / `security-tenancy` tests). |
| **BR-13 Client not owner** | UI and docs must not assume Client is the property owner. Property.clientId is a billing assignment. |
| **BR-14 No negative stock** | Hard block any outflow that would make StockOnHand negative. |
| **BR-15 Return credits** | Credits from Property→Location appear on the **next** invoice for that client; no separate credit-note document in v1. |
| **BR-16 Inter-property via location** | Property↔property moves must pass through a chosen stock location as **two ordinary transactions** (return then replenish). Both legs are billable/refundable under BR-1. Prefer a shared transfer reference ID linking the two legs for audit. |
| **BR-17 Live plan limits** | Cap values (including stock locations, supply items, SKUs) are configurable via `plan-limits.json` / `PLAN_LIMITS_PATH`; product UI and marketing pages read `GET /api/plans` (and team usage via `GET /api/team/limits`). |
| **BR-18 Invoice artifacts** | Sending an invoice requires PDF + email HTML; CSV export is available separately. |
| **BR-19 Multi-team** | Users may belong to multiple teams; v1 ships membership schema and team-switching UI. |
| **BR-20 Plan downgrade** | When an org/team moves to a lower plan (or trial ends) and current usage exceeds new limits: block creating *new* over-limit resources (`PLAN_LIMIT` 403); existing excess resources remain readable/editable; persistent over-limit banner with upgrade CTA; never silently delete customer data. |
| **BR-21 Concurrent stock posts** | Ledger posts that change StockOnHand must use row-level locking (or equivalent serializable transaction) so two concurrent replenishments cannot both pass the sufficiency check. |
| **BR-22 Schema integrity** | Prefer DB enums for fixed vocabularies; unique constraints where business identity requires them (e.g. `@@unique([teamId, invoiceNumber])`); formal Prisma relations + explicit `onDelete` for all FKs. |
| **BR-24 Stripe mode follows APP_ENV** | `APP_ENV=production` must use Stripe **live** keys (`sk_live_…`/`rk_live_…`); `staging`, `local` and any other value must use **test** keys. A mismatch (or an unrecognised key) stops the server at startup with `FATAL: …` and, as a second guard, leaves the Stripe client uncreated so checkout, portal and plan-change requests return 503 and never reach Stripe. The key is never printed. With no key, billing is simply off. The UI shows a "Test mode: use card 4242 4242 4242 4242" hint whenever Stripe is in test mode (`GET /api/billing/config` → `testMode`). Code: `server/stripeConfig.js`. |
| **BR-25 Plan choice and trial are decided by the server** | Checkout takes only `plan` (`starter`/`pro`) and `billingPeriod` (`monthly`/`annual`); there is no fallback from yearly to monthly or between plans (a combination without a Stripe price is refused and not offered in the UI). The Stripe trial length comes from `trialDays` in the plan config, only for orgs that never had a Stripe subscription (mid app-trial: the days left); the browser cannot set it. An org that already has an active subscription changes plan through `POST /api/billing/change-plan`, never a second Checkout. The plan stored from a webhook is read from the price on the subscription (so a change made in the Stripe portal is right), with metadata as fallback. |
| **BR-23 Signup** | New users can sign up and start without completing payment. Collect minimal required fields only. |

---

## 8. User stories

Format: `As a [actor], I want [action], so that [outcome]`.

Tags: `[existing]` · `[modify]` · `[new]` · `[remove]`

### E1: Organization and access

| ID | Story | Tag |
|----|-------|-----|
| E1-1 | As a new user, I want to sign up with minimal data and without paying first, so that I can try Stock Stay quickly. | `[modify]` |
| E1-2 | As an org owner, I want to manage my Stock Stay subscription, so that I can upgrade/downgrade plans. | `[existing]` |
| E1-3 | As a team owner or admin, I want to invite people by choosing a ready-made role (Admin, Property Manager, Stock Manager, Housekeeper, View only), optionally limited to some properties, so that staff see only what they need without ticking pages. | `[modify]` |
| E1-4 | As a team owner, I want a View only role that is read-only, so that auditors can see data without changing it. | `[modify]` |
| E1-5 | As a team owner, I want to create teams under my organization, so that regional offices operate independently. (UI hidden until needed; see 1.15.) | `[new]` |
| E1-6 | As a user, I want to belong to multiple teams and switch between them in the UI, so that larger companies can structure access correctly. | `[new]` |
| E1-7 | As a super admin, I want to view and fix customer data, so that I can provide support. | `[new]` |
| E1-8 | As a user, I want email verification and password reset, so that my account is secure. | `[existing]` |
| E1-9 | As an org owner who downgrades, I want existing data preserved while new creates are blocked when over limit, so that I don't lose work. | `[new]` |
| E1-10 | As a user, I want an easy way to send feedback or report a bug from the app, so that the team can improve Stock Stay. Messages go to `SUPPORT_EMAIL` (default support@stockstay.com) via Resend or SMTP; if nothing can deliver them the sender is told plainly, never a false "sent". | `[new]` |
| E1-11 | As a team owner, I want Housekeepers never to see prices or billing, so that staff who restock don't see what clients are charged. | `[new]` |
| E1-12 | As a new owner, I want a short, skippable setup (name my first property, optionally who I bill, pick starter items with Select all / Select none) and a Getting started list on every tab that ticks itself as I go and remembers when I dismiss it, so that I know what to do next without a manual. Invited people and roles that can't create properties or manage stock never see the setup; each person's list shows only the steps their role can do; running the setup twice creates no duplicates; the starter items respect the plan's item-type limit (Free: 10). Dismissal is stored on the server per person per team (not in the browser) so it follows them to another device. | `[new]` |

### E2: Stock locations and supply catalogue

| ID | Story | Tag |
|----|-------|-----|
| E2-1 | As a PM, I want to create stock locations with name, address, and tags, so that I can organize central supply points. | `[new]` |
| E2-2 | As a PM, I want to link stock locations to properties, so that the app knows which locations supply which rentals. | `[new]` |
| E2-3 | As a PM, I want to view all stock locations for a property, so that I know where to pull stock from. | `[new]` |
| E2-4 | As a PM, I want to view all properties supplied by a stock location, so that I can plan routes. | `[new]` |
| E2-5 | As a PM, I want to create supply items with a base unit, so that I track products consistently across properties. | `[new]` |
| E2-6 | As a PM, I want to add SKUs under a supply item with pack size and price, so that the system calculates unit rates. | `[new]` |
| E2-7 | As a PM, I want multiple SKUs for the same supply item, so that I can buy from different suppliers interchangeably. | `[new]` |
| E2-8 | As a PM, I want to manage categories server-side, so that categories sync across team members and devices. | `[modify]` |
| E2-9 | As a PM, I want to receive purchased stock at a stock location, so that central inventory is accurate. | `[new]` |
| E2-10 | As a PM, I want to adjust stock at a location with a reason, so that I can correct discrepancies. | `[modify]` |
| E2-11 | As a PM, I want to archive supply items and SKUs with history, so that past replenishments remain traceable. | `[new]` |
| E2-12 | As a PM, I want to see low-stock supply items at a location, so that I know what to reorder. | `[modify]` |
| E2-13 | As a PM, I want to start from a list of common short-term-rental items (no packs or prices needed), so that setting up a new account is quick. | `[new]` |
| E2-14 | As a PM, I want to pick a category from a dropdown (or create one), so that categories stay consistent. | `[new]` |

### E3: Property setup

| ID | Story | Tag |
|----|-------|-----|
| E3-1 | As a team owner, I want to create properties within my plan limit, so that I track each rental unit. | `[existing]` |
| E3-2 | As a PM, I want to assign a billing client to each property, so that scheduled invoices target the right contact. | `[new]` |
| E3-3 | As a PM, I want to view a property as a billing destination (unbilled + moves), so that I manage client charges without tracking property inventory. | `[modify]` |
| E3-4 | ~~Set reorder points per property~~ — **removed**; use location supply-item thresholds (SL-6). | `[remove]` |
| E3-5 | As a PM, I want location low-stock indicators to prompt buying / replenish judgment, so that shelves don't run out. | `[modify]` |
| E3-6 | As a PM, I want to transfer stock between properties via a stock location, so that each leg bills or refunds the correct property's client. | `[modify]` |
| E3-7 | As a PM, I want to set markup per property (defaulting from the client), so that bill-back reflects my pricing. When adding a property the choice is explicit: **Use the client's markup (X%)** by default, or **Set a different markup for this property**, so I always know which number applies (1.17). | `[new]` |
| E3-8 | As a PM, I want a property's page to focus on sending stock and what's billable (Replenish, unbilled lines, recent moves), with its details, linked stock locations, usual items and archive under a **Settings** tab, so that setup doesn't get in the way of day-to-day use. | `[modify]` |
| E3-9 | As a PM, I want to add many properties at once (a grid with one Save, all-or-nothing, plan limit checked for the whole batch), so that onboarding a large portfolio isn't one-by-one. | `[new]` |
| E3-10 | As a PM, I want to add many usual items to a property at once, optionally copying another property's list, so that setting up a similar property is quick. | `[new]` |

### E4: Receive and manage stock

| ID | Story | Tag |
|----|-------|-----|
| E4-1 | As a PM, I want to receive stock by SKU at a stock location, so that purchases are recorded. | `[new]` |
| E4-2 | As a PM, I want receiving to create a ledger entry, so that stock changes are auditable. | `[new]` |
| E4-3 | As a PM, I want to bulk-import supply items and SKUs, so that I can migrate existing spreadsheets. (File/CSV import remains deferred; in-app multi-row entry is E4-9.) | `[modify]` |
| E4-4 | As a PM, I want to export stock levels at a location, so that I can share with suppliers. | `[modify]` |
| E4-5 | As a PM, I want fractional pack quantities after break-pack replenishments, so that inventory reflects opened boxes. | `[new]` |
| E4-6 | As a PM, I want units displayed in my preferred locale (lb, fl oz), so that I read quantities naturally. | `[new]` |
| E4-7 | As a member, I want my stock operations limited to assigned properties, so that access is controlled. | `[existing]` |
| E4-8 | As a member, I want my item creation capped by maxInventoryItems, so that owners control usage on Free plan. | `[existing]` |
| E4-9 | As a PM, I want to receive many items in one go (a bulk receive grid), so that stocking up isn’t one-by-one. Pack size/price are entered at this point, and SKUs are created automatically. | `[new]` |
| E4-10 | As a PM, I want catalogue, on-hand and low-stock status on one screen, with the activity ledger tucked away, so that I can see and act on stock without switching tabs. | `[modify]` |

### E5: Replenish properties

| ID | Story | Tag |
|----|-------|-----|
| E5-1 | As a PM, I want to start a replenishment by selecting stock location and property, so that stock moves correctly. | `[new]` |
| E5-2 | As a PM, I want to select which SKU to pull from, so that I use what's on the shelf. | `[new]` |
| E5-3 | As a PM, I want to enter quantity in base units (pods), so that I deploy what the property needs. | `[new]` |
| E5-4 | As a PM, I want the system to decrement fractional packs at the location, so that break-pack is handled automatically. | `[new]` |
| E5-5 | As a PM, I want bill-back calculated from the SKU unit rate plus property/client markup, so that client charges are accurate. | `[new]` |
| E5-6 | As a PM, I want replenishment recorded as unbilled until the client's next scheduled invoice, so that billing is batched. | `[new]` |
| E5-7 | As a PM, I want to reverse a replenishment (return to stock location) with credit on the next invoice, so that mistakes can be corrected. | `[new]` |
| E5-8 | As a PM, I want replenishment history per property, so that I can audit what was deployed. | `[new]` |
| E5-9 | As a PM, I want inter-property transfers to pass through a stock location as a return then replenish, so that both legs are billed/refunded like any other transaction. | `[modify]` |
| E5-10 | As a PM, I want replenishment blocked when stock location has insufficient packs, so that inventory never goes negative. | `[new]` |
| E5-11 | As a PM, I want quantity boxes to say what they count (items, ml, litres) and what a pack holds, so that I never guess whether "1" is a bottle, a litre or a pack. | `[new]` |
| E5-12 | As a team owner, I want to choose Metric, US or Both for measurements, so that US users set up liquids and weights in fl oz, gallons, oz and lb instead of struggling with metric. Nothing is converted; an item is counted in the unit it was set up in, and changing the setting never changes or hides an existing item's unit. | `[new]` |
| E5-13 | As a team owner, I want to choose US or Canadian dollars, so that amounts read "$" in the app and carry the right currency on invoices (PDF, email). An invoice keeps the currency it was created with. | `[new]` |
| E5-14 | As a PM, I want every label, button and message in everyday language (one consistent vocabulary, §9.2), so that nobody needs to learn jargon to use the app. | `[modify]` |

### E6: Client billing and export

| ID | Story | Tag |
|----|-------|-----|
| E6-1 | As a PM, I want to invoice a client at any time ("Invoice now"), outside their billing cycle, so that I can bill on the spot. The billing schedule only flags when a client is due. | `[modify]` |
| E6-2 | As a PM, I want one invoice per client with lines broken down by property, so that clients get a single bill with clear property detail. | `[new]` |
| E6-3 | As a PM, I want to set billing frequency per client, so that different clients can be billed on different cadences. | `[new]` |
| E6-4 | As a PM, I want to review and edit draft invoices before sending, so that I catch errors. | `[existing]` |
| E6-5 | As a PM, I want to email invoices with HTML body and PDF attachment using my branding, so that they look professional. | `[modify]` |
| E6-6 | As a PM, I want to export invoices to CSV, so that I can import into accounting software. | `[new]` |
| E6-7 | As a PM, I want to mark invoices paid or overdue manually, so that I track payment status. | `[existing]` |
| E6-8 | As a PM, I want invoice lines traced to replenishments, so that clients can verify charges. | `[new]` |
| E6-9 | As a PM, I want unbilled replenishments and reverse credits to carry forward, so that nothing is lost between periods. | `[new]` |
| E6-10 | As a PM, I want to manage client contact records and default markup, so that invoices and pricing are correct. | `[modify]` |
| E6-11 | As a PM, I want the invoice number filled in for me once I pick a client, so that I never type or clash numbers (numbers don't clash, gaps aren't refilled, and they restart each year). | `[new]` |
| E6-12 | As a PM, I want to set a client's tax rate and name once, so that every invoice for them starts with the right tax (still editable per invoice). | `[new]` |
| E6-13 | As a PM, I want charges and invoices grouped by client, so that I can see and act on one client at a time. | `[new]` |
| E6-14 | As a PM, I want to add my own lines (e.g. a cleaning fee) and leave some charges for later, so that an invoice says exactly what I want. | `[new]` |
| E6-15 | As a PM, I want charges to return to Ready to invoice when I delete a draft or void an invoice, so that nothing is lost or double-billed. | `[new]` |

### E7: Reporting and shopping list

| ID | Story | Tag |
|----|-------|-----|
| E7-1 | As a PM, I want a dashboard showing stock health and overdue invoices, so that I see problems quickly. | `[existing]` |
| E7-2 | As a PM, I want movement history reports, so that I can audit stock changes. | `[modify]` |
| E7-3 | As a PM, I want a shopping list of low-stock items (Pro), so that I know what to buy. | `[existing]` |
| E7-4 | As a PM, I want inventory value reports, so that I understand capital tied up in stock. | `[modify]` |
| E7-5 | As a PM, I want CSV export of reports, so that I can analyze in spreadsheets. | `[existing]` |
| E7-6 | As a PM, I want usage summary by property, so that I see consumption patterns (from replenishment data). | `[modify]` |

### E8: SaaS billing and trials

| ID | Story | Tag |
|----|-------|-----|
| E8-1 | As a user, I want to start a free Starter or Pro trial (length from `trialDays` in `plan-limits.json`, 14 days today), so that I can evaluate paid features. | `[existing]` |
| E8-2 | As an org owner, I want to subscribe via Stripe checkout, so that I pay for Stock Stay. | `[existing]` |
| E8-6 | As an org owner who is pushed to upgrade (limit reached, Shopping list, Pricing page, Settings), I want to **choose the plan (Starter or Pro) and the billing interval (monthly or yearly)** before I go to Stripe Checkout, so that I buy the package I want. Owners who already subscribe can **upgrade, downgrade or switch monthly/yearly in place** (prorated; no second subscription). | `[new]` |
| E8-7 | As David / Neil testing on staging, I want plan changes to work with Stripe's **test cards** and the app to say it is in test mode, while production can only ever use live Stripe. | `[new]` |
| E8-3 | As an org owner, I want to manage my subscription in the Stripe customer portal, so that I can update payment methods. | `[existing]` |
| E8-4 | As an org owner, I want to purchase extra user slots, so that I can add team members beyond plan limits. | `[existing]` |
| E8-5 | As a visitor on the marketing site, I want plan limits shown from the live product config, so that pricing pages stay accurate. | `[new]` |

### Removed stories

| ID | Story | Tag |
|----|-------|-----|
| R-1 | As a PM, I want to create a sale and auto-generate an invoice, so that I track stock-out transactions. | `[remove]` |
| R-2 | As a PM, I want to bill a client when I subtract inventory directly, so that stock reduction triggers billing. | `[remove]` |
| R-3 | As a PM, I want to optionally create an invoice immediately at replenishment, so that I can bill ad-hoc. | `[remove]` (deferred) |
| R-4 | As a visitor, I want to log into a shared demo account, so that I can try the product without signing up. | `[remove]` (Strategy: remove demo; onboard real users) |

---

## 9. Non-functional requirements

| ID | Requirement | Priority | Source |
|----|-------------|----------|--------|
| NFR-1 | Separate dev, staging, and production environments with distinct databases and secrets | Must | Assessment |
| NFR-2 | All stock mutations go through a centralized ledger service | Must | Assessment |
| NFR-3 | Super-admin interface for customer support (AdminJS at `/admin`, `SUPER_ADMIN_EMAILS`) | Should | Assessment |
| NFR-4 | Viewer role enforced as read-only on all write API endpoints (`VIEWER_READ_ONLY`) | Must | Assessment + this doc |
| NFR-5 | IDOR prevention: all resources scoped to user's team/org | Must | Assessment |
| NFR-6 | Immutable audit trail (StockTransaction) for all quantity changes | Must | Assessment |
| NFR-7 | Decimal types for financial and quantity fields | Must | **Done** (1.9 — BR-11; Invoice `subtotal`/`tax`/`total` = `Decimal(12,2)`) |
| NFR-8 | Database migrations reliable across dev/staging/production | Must | Assessment |
| NFR-9 | PITR backups configured and recovery tested | Should | **Done** (1.8 — `docs/pitr-recovery.md` runbook; operator must tick staging/prod checklist; live prod restore deferred) |
| NFR-10 | Rate limiting, Helmet, and input sanitization / validation on API write paths | Must | Existing + Strategy |
| NFR-11 | Automated test harness derived from user stories in Section 8 | Should | **Done** (1.7 — API+unit+RTL; matrix in `docs/test-matrix.md`; Playwright deferred) |
| NFR-12 | **Remove** shared demo-account functionality; onboard real users. Demo/test data only in non-prod environments | Must | Strategy |
| NFR-13 | Redirect unauthenticated users to /login for protected routes | Must | Existing |
| NFR-14 | Server-side event logs for auth, billing/webhooks, and stock ledger posts | Should | Assessment + Strategy |
| NFR-15 | Plan limit config is single source of truth for API enforcement and marketing UI (`plan-limits.json` + `GET /api/plans`) | Must | Validation |
| NFR-16 | Invoice send produces PDF attachment and branded HTML email | Must | Validation |
| NFR-17 | Row-level locking (or equivalent) on concurrent stock balance updates | Must | Strategy |
| NFR-18 | Schema uses enums, unique constraints, and explicit FK `onDelete` where required (BR-22) | Must | Assessment |
| NFR-19 | Basic product analytics (Umami Cloud) with page views and signup/feedback events | Should | **Done** (1.6 — `src/lib/analytics.ts`, Umami script) |
| NFR-20 | In-app feedback / bug report path (link or widget) | Should | **Done** (1.6 — Layout “Send feedback” + Settings/Landing contact) |
| NFR-21 | Terms of Service and Privacy Policy reachable from app and marketing site | Must | **Done** (1.6 — footer links + refreshed pages) |
| NFR-22 | Cookie disclosure if cookies are used; prefer sessionStorage for auth tokens | Should | **Done** (1.6 — Privacy: sessionStorage auth; AdminJS cookies for `/admin` only; no consent banner) |
| NFR-23 | User data deletion supported via customer support for alpha (self-serve optional later) | Should | **Done** (1.6 — `docs/support-data-deletion.md`) |
| NFR-24 | Lightweight dependency hygiene: keep Vite/Prisma (and critical deps) on patched versions | Should | **Done** (1.8 — Vite 6.4.3, Vitest 1.6.1, Prisma 7.9.1 within major; see ops §15) |

---

### 9.1 Number display policy (1.11)

People shouldn't see storage precision. Display and edit boxes follow one rule:

| Kind | Rule | Example |
|------|------|---------|
| Quantities | Whole when whole, otherwise at most **2 dp**; tiny non-zero amounts read `<0.01` | `2`, `2.5`, `0.33` |
| Money | **2 dp** (`formatCurrency`) | `$1,234.50` |
| Unit rates | 2 dp, but **up to 4 dp when under $1** so a per-ml price is never `$0.00` | `$0.004` |
| Percentages | Trimmed, at most 2 dp | `12.5%` |
| Edit inputs | Prefilled with the same trimmed value (`toInputString`); money/pack-size inputs keep up to 4 dp so saving can't silently change them | `2.5`, not `2.500000` |
| Invoices, PDF, email, CSV | Same rules (`trimQty`, `money2`, `unitRateStr` on the server) | qty `0.33`, unit price `0.004` |

Storage stays 6 dp for quantities and 4 dp for money. "Return all" / "Move all" send the exact remainder, so rounding in the display never blocks returning the last fraction.

---

### 9.2 Plain-language vocabulary (1.12)

One word for one idea, everywhere (screens, errors, invoices, emails, marketing). Sentence case. No tooltips: the wording carries the meaning, and the few fields that need more get a one-line help text under them.

| Idea | We say | We don't say |
|------|--------|--------------|
| Sending stock to a property | **Send stock**; history reads **Sent to property** / **Returned from property** | Replenish, replenishment |
| Where stock is kept | **Storage location** (then "location"); **Connect / Disconnect** a property | Stock location, linked location, link/unlink |
| How many you have | **In stock**, **Stock levels** | On hand |
| Low-stock threshold | **Low-stock alert** ("Tell me when I have fewer than"); **Usually buy** | Reorder point, reorder when below, par |
| Not yet on an invoice | **Not yet invoiced**, **Waiting to be invoiced**; on Billing, **Ready to invoice** with **Invoice now** / **Invoice a client** | Unbilled, generate drafts, create draft invoices, create invoice |
| Quantity columns | **Quantity**, **Change** | Qty, delta |
| Stock coming in | **Stock received** | Receipt |
| Brand and size limits | **brands & sizes**, **items** | pack types, SKU |
| The company account | **Company** (and **Team** for the people) | Organization |
| Added to cost when billing | **Markup** (kept: property managers use it), with a help line | override, bill-back |

Invoice lines read **"Supplies delivered: <item>"** and **"Credit for returned supplies: <item>"**. Invoices already created keep the text they were created with.

### 9.3 Measurements and currency (1.12)

Both are team settings (Settings → Company & Team), changeable by the team owner. They only label things and decide which units are offered; **nothing is ever converted**.

- **Measurements:** Metric (ml, l, g, kg), US (fl oz, gal, oz, lb) or Both (default). Metric/US each offer their own units when setting up an item; Both offers all. An item's current unit is always shown, so switching never alters or hides it. US units are separate codes (`fl_oz`, `gal`, `oz`, `lb`) so volume and weight can't be confused.
- **Currency:** USD (default) or CAD. The app shows a plain "$"; PDFs show the code ("CAD 800.00"); emails show "$" (USD) or "CA$" (CAD). A draft invoice records its currency when it is created (`Invoice.currency`), so a later change doesn't relabel old invoices. Plan prices (Stripe) are unaffected.

---

## 10. Out of scope / future

The following are **explicitly deferred**. Implementation agents must not scope-creep into these without a new requirements revision.

| Feature | Notes |
|---------|-------|
| Client portal | Login for clients to view invoices online |
| In-app client payment | Stripe Connect, ACH, card on invoice |
| Consumption / guest usage tracking | Billing driven by location↔property movements only in v1 |
| PMS integrations | Guesty, Hostaway, etc. |
| Fixed-asset checklist | Cleaner verification of owner-owned items |
| Barcode / QR scanning | Mobile scan workflows |
| Multi-currency | Single currency assumed in v1 |
| Tax engine | Simple percentage tax on invoices; no jurisdiction rules |
| Ad-hoc invoice at replenishment | Explicitly deferred — adds UX complexity |
| QuickBooks / Xero native export | CSV only in v1 |
| Separate credit-note documents | Credits roll onto next invoice |
| Production data migration | Not needed — service has not launched |
| Full event sourcing | Immutable StockTransaction ledger is sufficient; no event-store rewrite |
| Forensic RLS / deep IDOR pen-test | Strategy Phase 4 |
| Self-serve account deletion UI | Support-handled for alpha (NFR-23) |

---

## 11. Resolved decisions

| ID | Topic | Decision |
|----|-------|----------|
| Q1 | Billing schedule cadence | Per client: **weekly**, **biweekly**, or **monthly end-of-month**. Editable per client. |
| Q2 | Bill-back pricing | Markup **per property**, with a **default markup per client**. Applied on top of SKU unit rate. |
| Q3 | Invoice grouping | **One invoice per client** per period, with line items **broken down by property**. |
| Q4 | Ad-hoc invoice at replenishment | **Out of scope** for now (UX complexity). |
| Q5 | Replenishment reversals | **Credit on next invoice** for that client. No separate credit-note document. |
| Q6 | Inter-property transfers | Pass through a stock location as **two ordinary transactions**: Property→Location **credits** source; Location→Property **bills** destination. |
| Q7 | Negative stock | **Hard block** — prevent negative StockOnHand. |
| Q8 | Inventory migration | **Replace** existing models; no migration (pre-launch). |
| Q9 | Clients/invoices migration | **Replace** existing models; no migration (pre-launch). |
| Q10 | Stock location fields | **Name + address + tags** sufficient. |
| Q11 | Plan limits | Configurable caps for stock locations, supply items, SKUs (and existing). UI/marketing read **`GET /api/plans`** live (`plan-limits.json`). |
| Q12 | Multi-team users | **Schema and UI in v1** so multi-team can be tested end-to-end. |
| Q13 | Accounting export | **CSV** sufficient for v1. |
| Q14 | Invoice artifacts | **PDF**, **email HTML**, and **CSV** all required. |
| Q1b | Billing timezone | **`Team.billingTimezone`** (IANA string, editable in Settings; default `America/Toronto`). All weekly / biweekly / monthly_eom cutovers use this timezone; period bounds stored as UTC. |

### Still open

_None — Q1b resolved in v1.2._

### Design note: why inter-property is always billable/refundable

Uniform rule: every stock-location ↔ property movement bills or refunds. Pass-through keeps the ledger auditable and avoids a special non-billable transfer path.

**Edge cases to accept (or watch in UX):**

1. **Same client, both properties** — One invoice shows a credit under Property A and a charge under Property B. Net may be ~$0 if rates/markups match; if property markups differ, a small net charge/credit is correct under the markup rules.
2. **Different clients** — Source client is credited; destination client is billed. That is the intended economic outcome of moving stock between owners.
3. **Rate for the return leg** — Credit uses the SKU chosen for the pass-through and the **source property's** effective markup (snapshotted), same as any other return.

---

## Appendix A: Recommended implementation sequence

Order reflects Product Strategy Phase 2 priorities (envs early) plus domain work.

1. **Environment separation** — distinct dev / staging / prod DBs and secrets; remove shared demo-account path from production; document deploy per environment. See [docs/environments.md](environments.md).
2. **Organization + UserMembership** schema and **team-switching UI** — **Done** (timezone on Team shipped as `billingTimezone` with Appendix A #7)
3. **Stock Location + SupplyItem + SKU + UnitOfMeasure** models, with **schema integrity** (enums, uniques, FKs, decimals) from the start — **Done** (schema + thin CRUD APIs; catalogue UI and Inventory replacement deferred)
4. **StockTransaction ledger engine** — break-pack math, negative-stock guards, **row-level locking** on balance updates — **Done** (StockOnHand + StockTransaction + `stockLedger.js`; receive/adjust APIs; replenishment UI in step 5; PropertyStock dropped in 1.1)
5. **Replenishment + return** workflows (API + UI), including next-invoice credits — **Done** (`Replenishment`/`ReplenishmentLine`, `replenishment.js`, Replenish/Return UI, unbilled charges & credits queue; scheduled invoice generation deferred to step 7; inter-property transfer deferred to step 6)
6. **Inter-property transfer** as linked return + replenish (both billable) — **Done** (`createInterPropertyTransfer` + `POST /api/replenishments/transfers`; shared `transferGroupId`; Stock-page Transfer UI)
7. **Scheduled client billing** engine (per-client frequency) + PDF / email HTML / CSV — **Done** (`Team.billingTimezone` / Q1b; `clientBilling.js` period math + draft generation + daily job; `InvoiceLine`; PDF via `invoicePdf.js`; CSV export; Settings TZ + Billing UI)
8. **Configurable plan limits** (live-read by UI and marketing) + **plan downgrade rules** (BR-20) — **Done** (`plan-limits.json` / `planConfig.js`; `GET /api/plans`; expanded `GET /api/team/limits`; enforce location/supply/SKU/inventory creates; `OverLimitBanner`; Landing/Pricing live-read)
9. **Streamlined signup** (minimal fields; no payment required to start) — **Done** (Free `POST /api/auth/signup`; no Stripe at signup; payment-signup checkout/complete paths removed)
10. **Replace** Sale / Inventory / deprecated bill-to-client paths; light cleanup of dead code — **Done** (models/APIs removed; Stock/Properties/Replenishment; legacy migrate scripts archived under `server/archive/`)
11. **Super-admin interface** + **viewer role enforcement** on write APIs — **Done** (AdminJS full schema CRUD + `SUPER_ADMIN_EMAILS`; `requireWriteAccess` / catalogue write gates; UI `canWrite`)
12. **Pre-alpha ops slice** — in-app feedback, basic analytics (Umami/GA4), ToS/Privacy links, cookie policy or LocalStorage-only auth confirmation, support-path data deletion — **Done** (Umami Cloud; Layout feedback + `signup`/`feedback_sent`; ToS/Privacy refresh + footers; sessionStorage auth disclosure; `docs/support-data-deletion.md`)
13. **Test harness** derived from Section 8 user stories (auto-generate then flesh out) — **Done** (Vitest/Supertest API + domain unit + frontend RTL; `docs/test-matrix.md`; GitHub Actions; Playwright E2E deferred)
14. **PITR recovery check** + **dependency hygiene** (Prisma/Vite patches) as capacity allows — **Done** (`docs/pitr-recovery.md`; Vite 6.4.3 / Vitest 1.6.1 / Prisma 7.9.1; live prod restore deferred to ops calendar)

---

## Appendix B: Key codebase references (current)

| Area | Path |
|------|------|
| Schema | `server/prisma/schema.prisma` |
| API server | `server/server.js` |
| DB operations | `server/db.js` |
| Stock ledger | `server/stockLedger.js` |
| Replenishment / return | `server/replenishment.js` |
| Plan limits | `server/plan-limits.json`, `server/planConfig.js` |
| Plan limits / trials | `server/trialManager.js` |
| Stripe SaaS billing | `server/billing.js`, `server/routes/billing.js`, `server/stripeConfig.js` (key mode vs `APP_ENV`, price lookup) |
| Plan picker / pricing display | `src/components/billing/PlanPicker.tsx`, `src/components/billing/PricingTable.tsx`, `src/lib/plans.ts` |
| Platform AdminJS | `server/admin.js` (`/admin`) |
| Analytics (Umami) | `src/lib/analytics.ts`, `src/components/UmamiAnalytics.tsx` |
| Support data deletion | `docs/support-data-deletion.md` |
| Operations handbook | `docs/operations.md` |
| PITR / backups | `docs/pitr-recovery.md` |
| Test matrix (Section 8) | `docs/test-matrix.md` |
| Server tests | `server/tests/` |
| Environments | `docs/environments.md` |
| Client billing engine | `server/clientBilling.js` |
| Invoice PDF | `server/invoicePdf.js` |
| Invoice email | `server/email.js` |
| Frontend routes | `src/App.tsx` |
| Access control | `src/components/ProtectedRoute.tsx` |
| Replenish / Return / Transfer UI | `src/components/ReplenishModal.tsx`, `src/components/ReturnStockModal.tsx`, `src/components/TransferStockModal.tsx` |
| Categories | `SupplyItem.category` (string field; no separate Category model) |

---

## Appendix C: Document revision history

| Version | Date | Author | Changes |
|---------|------|--------|---------|
| 0.1 | 2026-02-23 | Probable | Initial draft for David validation |
| 0.2 | 2026-07-12 | Probable | Incorporated validated answers Q1–Q11, Q13–Q14 |
| 0.3 | 2026-07-12 | Probable | Q12: multi-team schema+UI in v1; inter-property legs always bill/refund |
| 0.4 | 2026-07-12 | Probable | Pre-alpha gaps from assessment/strategy; timezone reopened as Q1b; Appendix A reordered |
| 0.5 | 2026-07-23 | Probable | Appendix A #3: StockLocation, SupplyItem, Sku, UnitOfMeasure, StockOnHand, StockLocationProperty (+ thin CRUD APIs); Inventory still current until step 10 |
| 0.6 | 2026-07-23 | Probable | Appendix A #4: PropertyStock + StockTransaction ledger (`stockLedger.js`) with Decimal break-pack, FOR UPDATE locks, postingId, receive/adjust APIs |
| 0.7 | 2026-07-23 | Probable | Appendix A #5: Replenishment + return + unbilled credits queue; Client/Property markup fields; legacy Transfer/bill-to UI removed |
| 0.8 | 2026-07-23 | Probable | Appendix A #6: Inter-property transfer as linked return + replenish (`transferGroupId`); Stock Transfer UI |
| 0.9 | 2026-07-28 | Probable | SL-4 Receive: purchase price (defaults to last) + purchase date; updates SKU unitRate; receipt audit on StockTransaction |
| 1.0 | 2026-07-28 | Probable | SKUs team-shared; StockOnHand per (sku, location) with lastPurchasePrice/lastUnitRate; bill-back prefers location last rate |
| 1.1 | 2026-07-28 | Probable | Drop PropertyStock; properties billing-only; LocationSupplyThreshold low stock per supply item@location; transfers allocate unreverted replenish lines |
| 1.2 | 2026-08-03 | Probable | Appendix A #7: Q1b → `Team.billingTimezone`; scheduled drafts (`clientBilling.js`); InvoiceLine; PDF+CSV+HTML send; Settings TZ + Billing generate/export UI |
| 1.3 | 2026-08-03 | Probable | Appendix A #8: `plan-limits.json` live config; location/supply/SKU caps; BR-20 banner + PLAN_LIMIT 403s; marketing reads `GET /api/plans` |
| 1.4 | 2026-08-03 | Probable | Appendix A #9–#10: Free signup only (payment-signup paths removed); Sale/Inventory legacy scripts archived; README/STILL_TO_DO updated |
| 1.5 | 2026-08-03 | Probable | Appendix A #11: AdminJS `/admin` (`SUPER_ADMIN_EMAILS`); viewer `requireWriteAccess` + UI `canWrite` |
| 1.6 | 2026-08-03 | Probable | Appendix A #12: Umami analytics; in-app feedback; ToS/Privacy + sessionStorage/AdminJS disclosure; support deletion runbook |
| 1.7 | 2026-08-03 | Probable | Appendix A #13: Section 8 test harness (API/unit/RTL + CI); Playwright deferred; `docs/test-matrix.md` |
| 1.8 | 2026-08-03 | Probable | Appendix A #14: PITR runbook (`docs/pitr-recovery.md`); Vite 6.4.3 / Vitest 1.6.1 / Prisma 7.9.1 within-major hygiene |
| 1.9 | 2026-08-03 | Probable | Pre-launch hardening: security ACL (`allowedPropertyIds`, owner-only property update/delete), Decimal invoices, dependency majors, API route split, UX polish; Categories / Organization / UserMembership / BR-10–12 marked Done; post-launch gaps remain (E4-3 bulk import, E4-6 locale units, E7-4/E7-6 reports, NFR-14 event logs) |
| 1.10 | 2026-12-01 | Probable | Stock UX overhaul (David’s feedback): single-screen Stock view (tabs removed, Activity under More); bulk receive grid + `POST /api/stock-intake`; common-items catalogue + `POST /api/supply-items/bulk`; category dropdown with server-side case canonicalisation; plain-language counting unit and “Items in each pack” wording; SKU price optional until first receipt (nullable `Sku.purchasePrice`/`unitRate`; `PRICE_MISSING` guard on replenishment); stories E2-13, E2-14, E4-9, E4-10; packs identified by item + brand + size (`Sku.brand`, `DUPLICATE_PACK`, generated names); supplier recorded per receipt (`StockTransaction.supplier`); Adjust stock UI (SL-5); plain-language Replenish/Transfer/Return dialogs and property “Keep stocked at / sent since the last invoice” (no “SKU”, “base qty”, “par quantity” jargon); containers × size pack entry; remaining jargon removed (Reports/Shopping list “Reorder when below” with units, “pack types” instead of SKUs in plans/limits/messages, Home “Nothing in stock yet”, receive grid “How many bought” with what it counts) |
| 1.11 | 2026-12-05 | Probable | Properties UX (David’s feedback): property page split into Overview (Replenish, unbilled lines, recent moves) and Settings (details, linked locations with unlink, usual items, archive) with `?tab=` URL state; `POST /api/properties/bulk` + grid; `POST /api/properties/:id/supply-items/bulk` + picker with copy-from-property; `QuantityField` (unit inside the box + pack hints; litres spelled out); Replenish lists the property’s usual items first; sparing-decimals policy applied app-wide incl. invoices/PDF/email/CSV (§9.1); stories E3-8–E3-10, E5-11 |
| 1.12 | 2026-12-10 | Probable | Units, currency and wording (David’s “Things to check”): team setting for Metric / US / Both measurements (new units fl oz, gal, oz, lb; no conversion); team currency USD / CAD (plain “$” in the app, code on PDFs, `Invoice.currency` fixed at creation); one plain-language vocabulary applied to screens, errors, invoice lines, CSV headers, PDF and email (§9.2, §9.3); `FormField` help line instead of tooltips; stories E5-12–E5-14 |
| 1.13 | 2026-12-11 | Probable | Billing UX (David’s notes): invoices are made on demand ("Invoice now" per client or "Invoice a client"), replacing "Create draft invoices", "Create invoice" and the nightly auto-drafts; billing frequency becomes a "Due to invoice" reminder; invoice number auto-filled (per-year; gaps never refilled); tax rate and name per client, copied to the invoice and shown as "HST (13%)"; charges and invoices grouped by client with a status filter; typed lines and leave-for-later charges; charges released when a draft is deleted or an invoice voided (plus repair migration); stories E6-11–E6-15, BILL-1/BILL-1a, BR-8a |
| 1.14 | 2026-12-12 | Probable | Home UX (David’s feedback): Home shows a **Running low** list (item, location, in stock with its packs, alert, usual buy, Receive link) and **Waiting to be invoiced** by client in place of the by-category chart; Home no longer sticks on "loading" under React StrictMode (dev); low-stock list computed in one query and sorted most urgent first; Edit item explains the alert counts single items (pack of 24 = 24) with the number to type for 2 packs; Stock view says "low-stock alert at N" (was "low below N", wrong at exactly N). Feedback: destination is now `SUPPORT_EMAIL` (default support@stockstay.com); on a deployed server with no Resend/SMTP the form reports a clear error instead of a false "Message sent"; staging messages are subject-tagged `[staging]`; shared `sendContactMessage` gives friendly errors (no raw network/URL text); 5,000-character cap |
| 1.15 | 2026-12-13 | Probable | Preset roles (David’s Settings feedback): Owner, Admin, Property Manager, Stock Manager, Housekeeper and View only replace Member/Viewer plus the per-person pages picker; pages and permissions come from the role (`server/roles.js`) and are returned on `/api/auth/me` as `permissions`; Admin = everything day to day including inviting people, but not the plan, invoice branding, currency, units, timezone or team name; Housekeepers never receive prices (money keys stripped from API responses, unbilled lines 403) and can send but not receive stock; property limit is optional ("Only some properties?"), kept for Property Manager, Housekeeper and View only; existing `member` rows converted by migration `preset_roles` (narrowing, never widening); the owner can't be edited or removed; the teams list and Create team are hidden unless a person belongs to more than one team (or `VITE_ENABLE_MULTI_TEAM=true`), data model unchanged; story E1-11 |
| 1.16 | 2026-12-14 | Probable | SaaS billing and pricing (David’s feedback): **(1)** Stripe mode follows `APP_ENV` — production must use live keys, staging/local test keys; a mismatch stops the server at startup and disables billing requests (BR-24), `GET /api/billing/config` reports `testMode`, and the plan picker shows “Test mode: … card 4242 4242 4242 4242” on staging; env var names per environment documented (`environments.md`, `operations.md`, `server/STRIPE_SETUP.md`). **(2)** Checkout choice — the owner picks Starter or Pro and monthly or yearly in Settings → Billing & Plan (`PlanPicker`) before Stripe Checkout; every upgrade prompt (property limit, over-limit banner, bulk add/receive, common items, Shopping list, Pricing page when signed in) now opens that picker with the plan highlighted (`/settings?tab=billing&plan=…&period=…`); existing subscribers upgrade, downgrade or switch monthly/yearly in place via `POST /api/billing/change-plan` (prorated, extra users trimmed to the new plan’s maximum, confirmation first); no more silent fallback from yearly to monthly or to Pro; trial length is decided by the server from `trialDays` (browser value ignored, no second trial); webhook reads the plan from the subscription’s price (BR-25); `/api/team` returns `hasSubscription`. **(3)** Pricing — Landing, `/pricing` and the picker share `PricingTable`; feature lines are generated from the numeric limits, “Every plan includes” and the trial length come from the plan config, yearly savings are computed, hardcoded fallback prices removed, `/pricing` widened to three columns, signed-in visitors go to the picker; the old claims that invoicing, per-property permissions and spreadsheet downloads were Pro/Starter-only were removed (they are not plan-gated; only the Shopping list is); stories E8-6, E8-7 |
| 1.17 | 2026-12-15 | Probable | Onboarding (David’s feedback): **(1)** Add property — billing client first (new-client fields appear right under the select), then “Markup for this property” as two plain choices, **Use the client’s markup (X%)** (default, live number, also for a client being created) or **Set a different markup for this property**; markup is saved only when the second choice is picked; new-client markup labelled “Client’s markup (%)” with help. **(2)** Getting started list moved from Home into the app shell so it shows on every tab until completed or dismissed; steps (Add your first property, Add the items you stock, Receive stock you’ve bought, Add a client to bill, Send stock to a property) tick from real data via `GET /api/onboarding`, each person sees only the steps their role can do (Housekeeper: Send stock; View only: none); finishing shows “You’re all set”; a list already complete when first seen (joined a finished team) closes quietly; Dismiss is stored on the server per person per team (`UserMembership.onboardingDismissedAt`, migration `onboarding_state`) rather than in the browser so it follows the person across devices; the old Home “Get started” block was removed. **(3)** Setup wizard for new owners (Owner role, can manage properties and stock, no properties yet, not skipped): property name → optional client and markup → starter items (18 essentials ticked, cut to the plan’s room: Free 10; Select all / Select none) → done; one idempotent call `POST /api/onboarding/setup` (property reused by name, client by email, items by name, usual items not reset; all-or-nothing on `PLAN_LIMIT`); skip on every screen is permanent (`setupWizardDoneAt`), closing with Esc or × only hides it for this visit; shared batch helper `server/supplyItemBulk.js` also backs `POST /api/supply-items/bulk`; the api layer fires a `data-changed` event after saves so the list ticks without a reload. Known edge: a person who is invited to one team and also owns their own empty team sees the setup when they switch to their own team (per membership, by design). Story E1-12, E3-7 |
