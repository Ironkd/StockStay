# The Stock Stay admin site (for David)

Stock Stay has a built-in **admin site** for the people who run the product. If you have used Django's admin, it is the same idea: a plain list-and-edit screen for every kind of record in the database (customers, teams, plans, properties, invoices, stock). It is for **support and fixing things**, not for customers, and customers never see it.

This page is the short version. Setup and security details for whoever looks after the servers are in [operations.md §4](operations.md#4-platform-admin-adminjs).

---

## Where it is

It lives on the **API server**, not on the normal Stock Stay website:

| Environment | Address |
|---|---|
| Staging | `https://stockstay-staging.up.railway.app/admin` |
| Production | the production API address, followed by `/admin` |
| On a developer's computer | `http://localhost:3000/admin` (or whichever port the API runs on) |

If you open that address and see a short message saying the platform admin is disabled (a 404), it hasn't been switched on for that environment yet (see "Getting access" below).

## Who can sign in

Only people whose **email address is on a short allow-list**. You sign in with the **same email and password** you use for your normal Stock Stay account, so you need a normal account first (sign up and verify the email as usual). Everyone else is refused, even with a correct password.

## Getting access

Someone with access to the Railway project for that environment adds your email to a setting called `SUPER_ADMIN_EMAILS` (several emails go in one list, separated by commas) and restarts the API. That is the only step. Nothing to install. Do this separately for staging and for production. Production should only ever list the one or two people who really need it.

## What you can do with it

Pick a record type on the left, search or filter, open a row, edit it, save. The ones you will use most:

| I want to… | Open | What to change |
|---|---|---|
| Find a customer | **User** | Search by email. Their name, verified status and which team is active are on the row |
| Change someone's role (Admin, Property Manager, Stock Manager, Housekeeper, View only) | **UserMembership** | Pick the role from the **teamRole** dropdown. To limit someone to certain properties, edit **allowedPropertyIds** |
| Fix an invitation sent with the wrong role | **Invitation** | Same **teamRole** dropdown |
| Change a company's plan, extend a trial, give extra users | **Organization** | **plan** (free, starter, pro), **isOnTrial** and **trialEndsAt**, **extraUserSlots**, **maxProperties** |
| Rename a team, or change its currency, units or time zone | **Team** | **name**, **currency**, **unitSystem**, **billingTimezone** |
| Look at what a customer has set up | **Property**, **Client**, **StockLocation**, **SupplyItem**, **Sku** | Browse or filter by team |
| See what was sent or received | **StockTransaction**, **Replenishment** | Read-only in practice; see the cautions below |
| Check or correct an invoice | **Invoice**, **InvoiceLine** | Look first, then change only if you are sure |
| Delete or anonymise someone's account on request | **User** and related rows | Follow [support-data-deletion.md](support-data-deletion.md) step by step |

The role dropdown only offers the six real roles. If you try to save a role the app doesn't know, the admin site refuses and says which ones are allowed. (A role the app doesn't recognise would otherwise lock that person out of everything.)

## Please be careful

The admin site edits the live database directly. There is **no undo and no history** of who changed what.

- **Look before you change.** Open the row and read it first. Prefer changing one field to adding or deleting rows.
- **Don't delete** users, teams, properties, invoices or stock records unless you are following the deletion guide. Deleting one record can remove everything linked to it.
- **Don't edit the stock or invoice ledger** (StockTransaction, Replenishment, ReplenishmentLine, InvoiceLine) to "fix" a number. Those records are the audit trail and the app's totals are built from them. If a count is wrong, the customer should correct it in the app (Adjust stock) so the history stays honest.
- **Don't touch billing fields** (Stripe customer or subscription ids, subscription status) unless you know exactly why. The plan and trial fields are fine to change for support; the Stripe ones are managed by Stripe and Stock Stay.
- **Try it on staging first** when you aren't sure what a change does.
- **Passwords are never shown.** To help someone who is locked out, ask them to use "Forgot password" on the sign-in page.

## What it is not

- It is not a reporting tool. For numbers about how the product is used, use the analytics (Umami).
- It is not a customer-facing feature, and customers can't reach it.
- It is a general-purpose editor, not a set of guided support screens. If you find yourself doing the same fix over and over, that is the signal to ask for a purpose-built screen for it.

## Related

- Set-up, the allow-list and security notes: [operations.md §4](operations.md#4-platform-admin-adminjs)
- Deleting or anonymising an account: [support-data-deletion.md](support-data-deletion.md)
- What each role can do: [requirements.md §3](requirements.md#3-actors-and-permissions)
