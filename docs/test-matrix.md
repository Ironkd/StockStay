# Section 8 test matrix (NFR-11)

Maps `docs/requirements.md` §8 user stories to automated tests.  
Status: **covered** | **todo** | **n/a-removed**

Run: `cd server && npm install --include=dev && npm test` (Postgres on `:5433`, DB `stockstay_test`).  
Frontend: `npm test -- --run` from repo root.

| ID | Status | Primary tests |
|----|--------|----------------|
| E1-1 | covered | `server/tests/api/e1-access.test.js`, `src/pages/LoginPage.test.tsx` |
| E1-2 | todo | Stripe manage lightly via E8 when configured |
| E1-3 | covered | `e1-access.test.js` invitations; `server/tests/api/roles.test.js` (each role: pages, writes, invites, property limit, owner protection, legacy `member`); `server/tests/unit/roles.test.js`; `src/pages/SettingsRoles.test.tsx` (six roles explained, property picker only where it applies, no pages in the payload, friendly role names, edit errors shown); `src/components/ProtectedRoute.test.tsx`; `src/components/LayoutNav.test.tsx` |
| E1-4 | covered | `e1-access.test.js` VIEWER_READ_ONLY; `AuthContext.test.tsx` |
| E1-5 | covered | `e1-access.test.js` org teams; `SettingsRoles.test.tsx` (teams hidden for one team, shown for more than one) |
| E1-6 | covered | `e1-access.test.js` active-team switch |
| E1-7 | covered | `e1-access.test.js` AdminJS 404 when unset; `server/tests/unit/adminRoles.test.js` (role dropdown, unknown roles refused) |
| E1-8 | covered | `e1-access.test.js` verify-email |
| E1-9 | covered | `e1-access.test.js` PLAN_LIMIT; `tests/unit/planConfig.test.js` |
| E1-10 | covered | `e1-access.test.js` `/api/contact`; `server/tests/api/feedback-contact.test.js` (plain errors, no false "sent", length cap); `server/tests/unit/supportEmail.test.js` (destination `SUPPORT_EMAIL`, Resend/SMTP, no-provider on a deployed server); `src/services/contactApi.test.ts`; `Layout.test.tsx` (sent / couldn't-send messages) |
| E1-11 | covered | `roles.test.js` (money stripped from SKU, stock, transaction, replenishment and property responses; unbilled lines 403); `StockFlowWording.test.tsx` and `HomePage.test.tsx` (Housekeeper sees no prices, est. charge or invoicing) |
| E1-12 | covered | `server/tests/api/onboarding.test.js` (steps tick from real data, per-role steps, wizard only for the owner, per-person per-team dismissal, setup creates property/client/items/usual items, second run adds no duplicates, Free plan 10-item cap all-or-nothing, property limit, bad input, role refusals); `server/tests/unit/onboarding.test.js`; `src/components/onboarding/SetupWizard.test.tsx`, `GettingStartedBanner.test.tsx`, `OnboardingInLayout.test.tsx` (shows on every tab, invited Housekeeper sees only their step and no wizard, already-complete list closes quietly, Dismiss remembered); `src/config/api.test.ts` (`data-changed` after saves); `src/data/commonSupplyItems.test.ts` (starter defaults cut to plan room). The old Home "Get started" block was removed (`HomePage.test.tsx`) |
| E2-1 | covered | `e2-catalogue.test.js` |
| E2-2 | covered | `e2-catalogue.test.js` |
| E2-3 | covered | `e2-catalogue.test.js` |
| E2-4 | covered | `e2-catalogue.test.js` |
| E2-5 | covered | `e2-catalogue.test.js` |
| E2-6 | covered | `e2-catalogue.test.js` |
| E2-7 | covered | `e2-catalogue.test.js` |
| E2-8 | covered | `SupplyItem.category` string field (not localStorage); catalogue create/update in `e2-catalogue.test.js` |
| E2-9 | covered | `e2-catalogue.test.js` |
| E2-10 | covered | `e2-catalogue.test.js` (API); `src/components/stock/AdjustStockModal.test.tsx` and `LocationStockView.test.tsx` (UI: recount/remove/add, reasons, validation) |
| E2-11 | covered | `e2-catalogue.test.js` archive |
| E2-12 | covered | `e2-catalogue.test.js` low-stock; `server/tests/api/low-stock.test.js` (packs x pack size e.g. TP 24, mixed pack sizes, boundary, per location, no alert, archived, team isolation, most urgent first); `EditItemModal.test.tsx` (alert counts single items) |
| E2-13 | covered | `server/tests/api/stock-ux-overhaul.test.js` (bulk supply items: dedupe, plan limit); `src/data/commonSupplyItems.test.ts`; `LocationStockView.test.tsx` (empty-state flow) |
| E2-14 | covered | `stock-ux-overhaul.test.js` (category canonicalisation); `src/components/ui/Combobox.test.tsx`; `src/utils/units.test.ts` (`buildCategoryOptions`) |
| E3-1 | covered | `e3-e5-stock-flow.test.js` |
| E3-2 | covered | `e3-e5-stock-flow.test.js` |
| E3-3 | covered | via unbilled + property flows in E5/E6 |
| E3-4 | n/a-removed | asserted removed in `e3-e5-stock-flow.test.js` |
| E3-5 | covered | low-stock E2-12 / E7-3; Home **Running low** and **Waiting to be invoiced**: `src/pages/HomePage.test.tsx` (incl. React StrictMode regression), `src/utils/homeSummary.test.ts` |
| E3-6 | covered | `e3-e5-stock-flow.test.js` transfer |
| E3-7 | covered | `e3-e5-stock-flow.test.js` markup; `src/components/PropertyForm.test.tsx` (default "Use the client's markup" with live %, own markup only when chosen, new-client markup, edit opens on own) |
| E3-8 | covered | `src/pages/PropertyDetailPage.test.tsx` (Overview vs Settings, URL state, permissions, plain quantities) |
| E3-9 | covered | `server/tests/api/properties-bulk.test.js` (all-or-nothing, row errors, duplicates, plan limit, owner-only); `BulkAddPropertiesModal.test.tsx`; `PropertiesPage.test.tsx` |
| E3-10 | covered | `properties-bulk.test.js` (`/supply-items/bulk`); `BulkStockedItemsModal.test.tsx` |
| E4-1 | covered | `e4-e5-flow.test.js` |
| E4-2 | covered | `e4-e5-flow.test.js` |
| E4-3 | todo | bulk import |
| E4-4 | covered | `ReportsPage` location-stock CSV export |
| E4-5 | covered | `e4-e5-flow.test.js` + `unit/stockLedger.test.js` |
| E4-6 | todo | locale units |
| E4-7 | covered | `security-tenancy.test.js` + `e4-e5-flow.test.js` (`allowedPropertyIds` server-side) |
| E4-8 | covered | `e4-e5-flow.test.js` SKU cap |
| E4-9 | covered | `stock-ux-overhaul.test.js` (`/api/stock-intake`: SKU reuse/auto-create, all-or-nothing, per-row errors, plan limit, roles/tenancy, optional SKU price); `src/components/stock/BulkReceiveModal.test.tsx` |
| E4-10 | covered | `src/pages/stock/LocationStockView.test.tsx` (no tabs, grouping, search, low filter, packs, activity, read-only) |
| E5-1 | covered | `e4-e5-flow.test.js` |
| E5-2 | covered | `e4-e5-flow.test.js` |
| E5-3 | covered | `e4-e5-flow.test.js` |
| E5-4 | covered | `e4-e5-flow.test.js` + unit |
| E5-5 | covered | `e4-e5-flow.test.js` bill-back |
| E5-6 | covered | `e4-e5-flow.test.js` unbilled |
| E5-7 | covered | `e4-e5-flow.test.js` return |
| E5-8 | covered | `e4-e5-flow.test.js` history |
| E5-9 | covered | `e3-e5-stock-flow.test.js` transfer |
| E5-10 | covered | `e4-e5-flow.test.js` insufficient stock |
| E5-11 | covered | `QuantityField.test.tsx`; `StockFlowWording.test.tsx` (unit hints, usual-items grouping, exact Return all / Move all); `format.test.ts`; `server/tests/unit/decimalDisplay.test.js` |
| E5-12 | covered | `server/tests/api/regional-settings.test.js` (defaults, owner-only, validation, US units exist, fl oz pack names); `src/utils/unitsUs.test.ts`; `src/components/stock/CountingField.test.tsx` (per-system options, existing unit kept) |
| E5-13 | covered | `regional-settings.test.js` (invoice currency written at creation, unchanged by later setting changes); `server/tests/unit/regionalFormatting.test.js` (email money text, PDF currency); `src/utils/currency.test.ts` |
| E5-14 | covered | `StockFlowWording.test.tsx` (retired-term guard); `plainLanguageMessages.test.js` (server messages, invoice lines, CSV headers); `FormField.test.tsx` (help line); updated wording assertions across page tests |
| E6-1 | covered | `invoice-now.test.js` (create from charges, subset, typed lines, ready-to-invoice grouping and due flag) + `e6-billing.test.js` + `unit/clientBilling.test.js` (period math for due) + `src/pages/InvoicesPage.test.tsx` (no generate/create buttons) |
| E6-2 | covered | `e6-billing.test.js`, `invoice-now.test.js` |
| E6-3 | covered | `e6-billing.test.js` |
| E6-4 | covered | `e6-billing.test.js` |
| E6-5 | covered | `e6-billing.test.js` (email mocked) |
| E6-6 | covered | `e6-billing.test.js` + unit CSV |
| E6-7 | covered | `e6-billing.test.js` |
| E6-8 | covered | `e6-billing.test.js`, `invoice-now.test.js` (charge claimed once, concurrent requests) |
| E6-9 | covered | `e6-billing.test.js` |
| E6-10 | covered | `e6-billing.test.js` |
| E6-11 | covered | `invoice-now.test.js` (next number, gaps not refilled, blank assigned, duplicate 409); `unit/clientBilling.test.js` (per-year max numbering); `InvoiceModal.test.tsx` (prefilled, sent only if edited, duplicate message) |
| E6-12 | covered | `invoice-now.test.js` (client tax validation, default and override); `unit/taxHeading.test.js` (PDF, tax name); `ClientsTax.test.tsx`; `InvoiceModal.test.tsx`; `EditInvoiceModal.test.tsx` |
| E6-13 | covered | `invoice-now.test.js` (list sorted by client, summaries, status filter, paging); `ReadyToInvoice.test.tsx`; `InvoiceList.test.tsx`; `InvoicesPage.test.tsx` |
| E6-14 | covered | `invoice-now.test.js` (typed lines, untick leaves charges); `InvoiceModal.test.tsx` |
| E6-15 | covered | `invoice-now.test.js` (delete draft and void release charges, then re-invoice); `InvoicesPage.test.tsx` (wording) |
| E7-1 | todo | dedicated dashboard aggregates |
| E7-2 | covered | `e7-e8-and-removed.test.js` stock-transactions |
| E7-3 | covered | `e7-e8-and-removed.test.js` location-low-stock |
| E7-4 | todo | inventory value report |
| E7-5 | covered | `ReportsPage` CSV (location stock + stock transactions) |
| E7-6 | todo | usage by property |
| E8-1 | covered | checkout 503 without Stripe; trial length from config (`planConfig.test.js`, `billing-checkout.test.js`: server-decided trial, no second trial, days left mid-trial) |
| E8-2 | covered | checkout 503 without Stripe; `billing-checkout.test.js` (chosen plan and interval reach Stripe with the right price, success/cancel return to Settings, owner only, already-subscribed 409) |
| E8-3 | covered | portal 503 without Stripe |
| E8-4 | covered | (same billing surface) |
| E8-5 | covered | `e7-e8-and-removed.test.js`, `LandingPage.test.tsx` (live prices, no hardcoded fallback), `PricingPage.test.tsx` (config-driven prices/features/trial/savings, sign-in vs signed-in buttons), `planConfig` unit (feature lines generated from limits) |
| E8-6 | covered | `src/components/billing/PlanPicker.test.tsx` (choose plan + yearly → checkout payload and redirect, highlighted plan, unavailable interval/unconfigured billing, upgrade/downgrade/interval switch with confirmation, extra-user trimming warning, errors); `billing-checkout.test.js` (`change-plan`: upgrade, yearly switch, Pro→Starter trims extras 3→2, no-op/invalid/inactive refused, owner only; no fallback to monthly; webhook plan from price id) |
| E8-7 | covered | `unit/stripeConfig.test.js` (staging rejects live, production rejects test, local never live, no key echoed); `billing-checkout.test.js` (mismatch → FATAL log, 503, Stripe never called; a child process really exits 1; `/api/billing/config` `testMode`); `PlanPicker.test.tsx` (test-card hint only in test mode). **Not covered:** a real Stripe test checkout/portal/webhook round trip needs Stripe test keys, prices and the staging webhook — see `environments.md` Step 4 |
| R-1 | covered | legacy `/api/sales` gone |
| R-2 | covered | legacy bill-to gone |

**Deferred:** Playwright E2E (signup → receive → replenish → invoice) — follow-up after this harness.
