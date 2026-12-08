# Design audit — 5 December 2026

Audit only. No application code, schema, RLS, settings, or Stripe changes are in this branch.

The owner wants the whole product — admin and team, owner portal, driver portal, public site, login, and apply — to feel like Turo, Uber, and Lyft: flat color, a clear title, one primary action, and no repeated blocks. Earnings, expenses, net, and projected revenue stay. The Earnings page itself is **in progress** on another branch. It is inventoried here and left for that work, except for the Expenses / Incidentals wording below, which that work needs to keep.

## How the screens were captured

- Local Vite dev server at `http://127.0.0.1:5173`.
- Supabase was a local mock on `127.0.0.1:54321`. It answered auth and PostgREST with empty rows plus one staff role (`admin` → Admin tier). No hosted project was read or written.
- Owner portal used the built-in dev fixture `/owner?fixture=1` (sample owner Hale Motors). Prospect used `sample=prospect`.
- Driver portal used staff View As Demo Driver (`/portal?preview=1`). Sample data is built in the browser.
- Admin lists are the real chrome and the real empty states. Record pages (one driver, one vehicle, one booking) did not open, because the mock returned no ids.
- Each capture is a full-page desktop shot (`1440` wide) and a mobile shot (`390` wide).

**104 screens, 208 images.**

| Area | Folder |
| --- | --- |
| Public site | `/opt/cursor/artifacts/audit/public/` |
| Login and account entry | `/opt/cursor/artifacts/audit/auth/` |
| Apply | `/opt/cursor/artifacts/audit/apply/` |
| Token and field flows | `/opt/cursor/artifacts/audit/token/` |
| Admin | `/opt/cursor/artifacts/audit/admin/` |
| Owner portal | `/opt/cursor/artifacts/audit/owner/` |
| Driver portal | `/opt/cursor/artifacts/audit/driver/` |

Desktop file: `<area>/<page>.png`. Mobile file: `<area>/<page>.mobile.png`.

API and cron routes under `src/routes/api/` are not screens and were not captured.

## Terminology — Expenses vs Incidentals

Use these words in every recommendation below.

- **Expenses** are company costs that reduce gross profit: maintenance, repairs, tires, reimbursements, insurance, registration, GPS, towing the company pays, and tolls the company absorbs and does not bill back.
- **Incidentals** are amounts billed back to the renter: tolls, violations and citations, damage, fuel, cleaning charged to the renter, and related fees (toll processing fee, ticket admin fee).

Stripe processing fees are company costs. Call them **Processing Fees**, not Fees, so they are not read as renter fees.

Relabeling must not drop a dollar. Where a total today mixes the two, the screen keeps both lines and keeps today's net visible until the in-progress Earnings work adopts the split. Net does not change by hiding a row.

### Pages that call renter pass-throughs Expenses

| Page | What is mislabeled | Evidence | What to show instead |
| --- | --- | --- | --- |
| Admin → Earnings → Expenses → Ledger. **In progress** as part of Earnings. | Toll and ticket rows from `toll_charges` are unioned into the Expenses list. Category text is "Tolls" or "Ticket". Source filters are "Toll Charge" and "Ticket". On that ledger only, `withLedgerTolls` adds those bills to the Expenses card and subtracts them from Profit. Owner statements leave this at 0. | `src/lib/accounting-expense-ledger.ts` (`tollDraft`, `LEDGER_SOURCES`, `LEDGER_EXTRA_CATEGORIES`). `src/lib/accounting-kpis.ts` `withLedgerTolls`, called from `AccountingPanel.tsx`. Rendered shell: `audit/admin/earnings-expenses.png`. The shot is an empty ledger; the mix is in the assembler, which runs when charges exist. | Incidentals section on this page, or a link to Payments → Charges (rename that tab Incidentals). Keep the amounts. Company-absorbed tolls stay under Expenses as "Tolls Absorbed". The code already leaves `admin_fee` and `toll_processing_fee` out of this list; those are renter fees, not expenses. Profit on this card should stop moving when a toll is billed back. |
| Admin → Earnings → Overview, By Category, By Vehicle, By Month. **In progress.** | Expense categories include Fuel, Cleaning And Detailing, Towing, Parking And Storage, and Tolls Absorbed. Fuel, cleaning, and parking are one bucket whether the company ate the cost or billed the renter. | `src/lib/owner-pnl.ts` `CATEGORY_LABELS`. Same categories in `src/lib/expenses.functions.ts` `EXPENSE_CATEGORIES` ("Tolls (absorbed)", "Fuel", "Cleaning & detailing"). | Keep Tolls Absorbed, insurance, maintenance, repair, tires, GPS, registration, reimbursements as Expenses. Split billed-back fuel, cleaning, damage, tolls, and violations into Incidentals. |
| Admin → Earnings → Add Expense / Expense Details. | The category menu is the same list, so a renter fuel or toll bill can be saved as an expense. | `src/components/admin/accounting/AddExpenseModal.tsx` uses `EXPENSE_CATEGORY_OPTIONS`. | Expenses menu has company costs only. Incidentals are entered from Payments → Charges. |
| Admin → Earnings profit math. **In progress.** | Collected toll, damage, fee, and late fee payments are inside the revenue set (`REVENUE_TYPES`), while the agency toll principal can also sit in Expenses. Pass-through money can show up on both sides. | `src/lib/owner-pnl.ts` `REVENUE_TYPES`. | Keep every dollar. Show Rent and Incidentals collected as separate lines. Do not delete either from the report. |
| Admin → Vehicle profile → Overview, Expenses row. | Lifetime "Expenses" comes from `vehicle_pl` / `vehicle_expenses`, which uses the same category list (tolls, fuel, cleaning). | `src/lib/vehicles.functions.ts` around the `financials` block. `src/components/admin/VehicleProfile.tsx` label "Expenses". Profile itself was not opened (no vehicle id in the mock). | Same split on the car: Expenses, Incidentals, Net. Keep days rented and revenue. |
| Owner portal → Earnings. **In progress.** | "Your Expenses", "Expenses On Your Vehicles", and the payout column "Expenses". Category `tolls` is labeled "Tolls" (the word Absorbed is dropped). Fuel, cleaning, towing, and parking use the same list. | `src/lib/partner-portal.ts` `EXPENSE_LABELS`. `src/routes/owner.tsx` headings. Shot: `audit/owner/earnings.png` (fixture rows are Program Coverage and an oil change, which are real expenses; a toll row would be labeled Tolls in that same table). | Keep the share, the net, and the payout. Label company costs Expenses. Label billed-back rows Incidentals, or omit them from the owner expenses table when they are not the owner's cost. |
| Owner portal → Earnings → Tax Summary and Payouts. | "Your Expenses" / "Expenses" reuse that rollup. | `src/components/partner/OwnerTaxSummary.tsx`, `src/components/partner/PartnerPayouts.tsx`. Legacy `?tab=payouts` still renders payouts alone. | Same words as Earnings. Do not remove tax or payout figures. |
| Owner portal → Service. | Service list includes fuel, cleaning, and towing via `SERVICE_EXPENSE_CATEGORIES`, and the empty copy says "service or maintenance expenses". | `src/lib/partner-portal-nav.ts`, `src/routes/owner.tsx` Service tab. Shot: `audit/owner/service.png`. | Service shows shop work the owner shares. Renter-billed fuel and damage stay off this list. |

### Pages that already use the right idea

These are not flagged. They are the pattern to extend.

- Admin → Payments → Charges (`audit/admin/charges.png`). Title chip is Charges. Empty state is "No Charges". Action is "Bill To Renters". Rename the chip **Incidentals**. Do not file these rows under Expenses.
- Driver portal → Payments (`audit/driver/payments.png`). Block title is "Tolls & Citations" and the body says "Charges incurred on your vehicle". Rename to **Incidentals**. Do not call them expenses.

Damage is a payment type and a charge type (`src/lib/payment-category.ts`, `src/lib/charges.functions.ts`). It is not an expense category. It is flagged only where it is rolled into Earnings revenue, in the table above.

## Visual system to apply in the cleanup

Taken from the captures and the shell code.

- Flat fills. The public hero, city hero, locations band, and how-it-works connector use `bg-gradient-to-r` / `bg-gradient-to-b` (`src/routes/index.tsx`, `src/routes/how-it-works.tsx`, `src/routes/$slug.tsx`, `src/components/site/HeroQuoteBar.tsx`). Overview avatars use `bg-gradient-to-br` (`OverviewPanel.tsx`, `DriversPanel.tsx`). Replace with a solid.
- No single-side color bar. Overview KPI cards are pastel green, yellow, and pink (`audit/admin/overview.png`). Settings highlights the active section with a red rail (`SettingsWorkspace.tsx`, a 3px bar on the left of the row). Driver screening uses `border-l-4 border-l-real-red` (`DriverScreening.tsx`). Use one white card style. Status lives in the number and a short label. A selected tab can use a full underline. The rail groups render the raw ids `HOME`, `PEOPLE`, `RENTALS`, `FLEET`, `BUSINESS` (`admin.tsx`). Those labels should be Home, People, Rentals, Fleet, and Business. `MANAGE` is an empty group.
- Title Case on labels, tabs, menus, and buttons. Body sentences can stay sentences. "0 charge(s)" and "0 applicants" on admin lists should be "0 Charges" and "0 Applicants".
- Short copy. Settings → Media currently explains enhancement, reading, eSign, and drafts in one paragraph (`SettingsWorkspace.tsx` `DESCRIPTIONS.media`).
- One primary action, on the title row, far right. Charges currently has a global Add and a second Add Charge (`audit/admin/charges.png`).
- Turo / Uber / Lyft shape: a title, one or two numbers, one list, one button. Repeated explanations move behind a single help link.

## Screen inventory

Audience words: **Admin** is the business owner, **Team** is staff (manager and coordinator), **Owner** is a vehicle owner, **Driver** is a renter, **Visitor** is the public, **Applicant** is someone in the apply flow.

Flag-off admin URLs were captured and are pixel-identical to Overview: Today's Ops, Applicant Funnel, Renewal Due, Tolls And Tickets, Fleet Availability, Vehicle Turnaround, Incident Board, and Reservation Fees ledger. Flags are `false` in `src/lib/*flag*` and `src/lib/incident-board.ts`, `src/lib/fleet-availability.ts`, `src/lib/applicant-funnel.ts`. The router sends them to Overview (`src/routes/admin.tsx`).

### Public

**Home** `/` — `audit/public/home.png`. Visitor. Quote hero, gig logos, featured fleet, locations, four steps, comparison chart, trusted-drivers, six benefit cards, owner pitch, eight FAQs, sticky call bar, footer. Primary action is split across Get My Quote, fleet cards, call bar, and two owner buttons. The four steps repeat `/how-it-works`. The FAQs repeat `/faq`. The owner band repeats `/owners`. Insurance, no deposit, and unlimited miles are said again in the hero, the cards, and the FAQs. Cleanup: hero, fleet, and one quote button. Link to How It Works, FAQ, and Owners. Flat hero, no gradient scrim.

**Fleet** `/fleet` — `audit/public/fleet.png`. Visitor. Catalog of sedan, SUV, and minivan. Filters and live availability badges are compiled off (`FLEET_FILTERS_ENABLED`, `PUBLIC_AVAILABILITY_ENABLED`). Primary action is a card into apply. "What's included" repeats the home benefits. Cleanup: cards and one apply button. One included line, not a second essay.

**Fleet detail** `/fleet/$id` — `audit/public/fleet-detail.png` is the not-found state (mock has no published vehicle). Live page is photo, rate, What's Included, specs, apply. What's Included repeats home and How It Works. Cleanup: gallery, price, one Apply button. Included items as a short list.

**Alternate detail** `/vehicles/$id` — `audit/public/vehicles-redirect.png`. `VEHICLE_DETAIL_PAGE_ENABLED` is false (`src/lib/vehicle-detail.ts`). The route redirects to `/fleet`. No second detail page.

**City landing** `/$slug` — `audit/public/city-slug.png` is City Not Found for an unknown slug. A published `sites` row reuses the home steps, comparison, trusted-drivers, FAQ, and a lead form. Cleanup: one city headline, the lead form, and the shared fleet. Do not paste the home page under a city name.

**How It Works** `/how-it-works` — `audit/public/how-it-works.png`. Visitor. Process, requirements, what's included, support, comparison, two CTAs (quote and browse). This should be the only long version of the four steps. Home keeps one line and a link.

**FAQ** `/faq` — `audit/public/faq.png`. Visitor. About fourteen questions, including an owner question that also lives on `/owners` and `/investor-faq`. Home should link here instead of repeating eight of them.

**Contact** `/contact` — `audit/public/contact.png`. Visitor. Form (name, email, phone, message) and phone/email. One primary: Send Message. Writes `contact_leads`. There is no staff screen for those rows (`LeadsPanel` is unused). See removal notes.

**Owners** `/owners` — `audit/public/owners.png`. Owner prospect. Hero, benefits, vehicle intake form, owner FAQs. One primary: submit the vehicle. Benefits and FAQs overlap `/investor-faq`.

**Investor FAQ** `/investor-faq` — `audit/public/investor-faq.png`. Owner prospect. Accordion. The last answer sends people to an Investors page. `/investors` only redirects to `/owners` (`src/routes/investors.tsx`). Point the answer at `/owners`.

**Investors** `/investors` — `audit/public/investors.png`. Redirect to `/owners`. Keep the redirect so old links work. Do not build a second marketing page.

**Privacy, Terms, SMS consent** — `audit/public/privacy.png`, `terms.png`, `sms-consent.png`. Visitor. Legal prose. Leave the text. Terms already call the card-on-file an incidentals authorization. No visual redesign beyond the shared header.

**Thank you** `/thank-you` — `audit/public/thank-you.png`. Applicant, missing or expired link in this capture. With a resume token this route hosts the rest of the wizard (rental, driving, documents, profile). See Apply.

**Partner** `/partner` — `audit/public/partner-redirect.png`. Redirect to `/owner` (`src/routes/partner.tsx`). Keep the redirect.

### Login and account entry

**Login** `/login`, `/login?role=owner`, `/login?role=admin` — `audit/auth/login.png` and the role variants. Driver, Owner, Admin, Team. Password, email code, and forgot password. One primary: Sign In. Role menu is the right pattern (one door). Cleanup: one short line under the title. No second explanation of each role.

**Set password** `/set-password` — `audit/auth/set-password.png`. Anyone with an invite or reset. One primary: save password.

**Invite** `/invite` — `audit/auth/invite.png`. Team. Accept a staff invite. One primary: accept. This is a public URL for a staff action. Leave the flow. Shorten the explanation.

**Confirm** `/auth/confirm` — `audit/auth/confirm.png`. Email link landing. Missing-token state in the capture. One line and a link back to Login.

### Apply

**Apply** `/apply` — `audit/apply/apply.png`. Applicant. Step one is name, email, phone, SMS consent. Progress chrome is compiled off (`APPLY_PROGRESS_ENABLED`). Vehicle prefill is off. Resume banner can show. One primary: Continue. Later steps render on `/thank-you`: vehicle size and dates, gig profile, then licence, gig screenshot, income, trips, address, references. Several of those screens repeat the insurance paragraph. Cleanup, Turo-style: one group of fields per screen, a single progress label (today's copy mixes "Step 1 of 3", "Step 1 of 2", and "X of N"), and one Continue button. The insurance sentence appears once.

### Token and field flows

**Sign** `/sign/$token` — `audit/token/sign.png`. Driver. eSign. Invalid token in this capture. One primary when the token is valid: sign. Reservation-fee step follows on the same flow.

**Owner sign** `/owner-sign/$token` — `audit/token/owner-sign.png`. Owner. Same pattern for the owner agreement.

**Reservation fee** `/reservation-fee` — `audit/token/reservation-fee.png`. Applicant after the fee checkout. Paid and canceled states. One status and one next link.

**Card on file** `/card/$applicationId` — `audit/token/card.png`. Applicant. Stripe card setup. One primary: save card. Shot is the gated/empty state without a real token.

**Share vehicle** `/share/vehicle/$token` — `audit/token/share-vehicle.png`. Outside recipient. Package unavailable without a real token. One title, the photos, nothing else.

**Pickup** `/pickup/$rentalId` — `audit/token/pickup.png`. Team in the field. Checklist. Requires a staff session; this capture is the unsigned state. One primary when open: complete handover. Do not add a second checklist on the admin booking.

**Driver shortcut** `/d/$id` — `audit/token/driver-shortcut.png`. Staff bookmark. Redirects to `/admin?tab=drivers&id=`. Keep the redirect.

### Admin shell

Rail (`src/components/admin/nav-config.ts`), Admin tier in this capture:

- Home: Overview
- People: Drivers (Drivers, DNC, Add Driver)
- Rentals: Bookings, Payments (Payments, Charges)
- Fleet: Vehicles, Inbox, Service (Maintenance, Inspections, Issues)
- Business: Earnings, Owners (Owners, Vendors), Documents
- Settings from the profile menu, not the rail

Global Add, messages, and notifications sit on the top bar. That is the right place for create and inbox. The rail is already one list. Cleanup is inside the pages, plus dropping pastel cards and the second Add buttons.

Compiled-off rail entries (not shown, URL falls back to Overview): Today's Ops, Applicant Funnel, Renewal Due, Tolls And Tickets, Fleet Availability, Vehicle Turnaround, Incident Board, Fee Ledger, Finance Fee Ledger. Shots named `*-off.png` and `deposits-ledger.png` match `overview.png`.

**Overview** `/admin` — `audit/admin/overview.png`. Admin and Team (coordinators see less money). Purpose: what needs a person today. Sections: four pastel KPI cards (Revenue, Collections, Service, Active Renters), Lead Priorities with its own chips and a second count ("0 applicants"), Documents Expiring, Fleet Snapshot (status list plus Available / Active / Next Return), Recent Applications, Billed Vs Collected. Revenue and the chart repeat Earnings. Fleet status repeats Vehicles. Lead chips repeat the counts inside the card. Subtitle is a full sentence. Cleanup, Uber driver-home style: one title, a short list of work (leads, pickups, returns, unpaid rent), and links. Move the revenue chart to Earnings. Keep projected revenue on Earnings, not as a second chart here. Flat white cards. One primary, if any: the single next lead.

**Drivers** `/admin?tab=drivers` — `audit/admin/drivers.png`. Admin and Team. Filters for stage, including Waitlist. Empty: "No Drivers Yet". Waitlist is this filter, not a second page (`WaitlistPanel` is mounted inside the list). Driver record tabs, from source, not opened: Overview, Application, Documents, Screening, Rental, Pictures, Payments, Activity, Notes. `NextStepCard` is mounted on both Overview and Rental. Cleanup: the table is the page. Record page gets one status and one next action on the title row, not a second copy of that card. Payments on the driver record stay; they are the renter ledger, not a second Earnings. Address and contact editors force `uppercase` on badges (`DriverAddressesEditor.tsx`, `DriverContactsEditor.tsx`). Labels stay Title Case in the string.

**DNC** `/admin?tab=dnc` — `audit/admin/dnc.png`. Admin and Team. Do Not Contact list, a Drivers toggle. One list, one Add on the title row.

**Add Driver** `/admin?tab=add_drivers` — `audit/admin/add-driver.png`. Admin and Manager. Requests from the driver portal. Sits as its own button beside Drivers | DNC. One queue. Empty state should offer no essay.

**Bookings** `/admin?tab=bookings`, `bookings-active.png`, `bookings-past.png`. Admin and Team. Reserved, Active, Completed, and Cancelled (`src/lib/bookings-workspace.ts`). Old Active Rentals links land here (`LEGACY_TABS.active_rentals`). `ReservationsPanel` and `ActiveRentalsPanel` are the panes, not extra rail items. Booking record tabs from source: Overview, Inspections, Agreements, Payments, Activity. Cleanup: one table. The open booking has one primary (the next operational step) on the title row. Money stays on the Payments tab of the booking.

**Payments** `/admin?tab=payments` — `audit/admin/payments.png`. Admin and Manager. Rent, reservation fees, balances. The page switches among Payments, Collections, and Stripe Collections (`PaymentsPanel.tsx`). The driver record also has a Collections card and a Next Step card on both Overview and Rental. Cleanup: one collections list, on this page. The driver record links to it. Reservation fees can stay as a filter, not a second product name scattered through Settings.

**Charges** `/admin?tab=charges` — `audit/admin/charges.png`. Admin and Manager. Tolls and citations to bill back. This is the Incidentals screen. The page title still says Payments while the chip says Charges. Global Add and Add Charge both show. Cleanup: title **Incidentals**, one Add on the title row, status chips only if they filter the list. Do not also show these rows as Expenses. See the terminology table. Tolls And Tickets (`TOLLS_TICKETS_LEDGER_ENABLED` false) is the dark duplicate; Charges is the live list.

**Vehicles** `/admin?tab=vehicles` — `audit/admin/vehicles.png`. Admin and Team. Inventory, status, readiness. Vehicle profile tabs from source, not opened: Overview, Service, Timeline, Photos, Documents, Insurance, DMV, GPS, Keys. Overview's Expenses figure is in the terminology table. Cleanup: one table. Profile title row holds status and the one next gap (Rental Ready). Nine tabs is a lot next to a Turo car page; group Insurance, DMV, GPS, and Keys under one Compliance tab only if every field remains reachable. Do not drop a readiness fact.

**Inbox** `/admin?tab=fleet_inbox` — `audit/admin/fleet-inbox.png`. Admin and Team. Fleet files to review. AI proposes; staff apply. One queue, one primary per row (Review). No second summary of the same file above the list.

**Service** `/admin?tab=maintenance`, `inspections.png`, `issues.png`. Admin and Team. Maintenance, Inspections, Issues. Issues embeds `IncidentsPanel`. Incident Board is the dark duplicate. Cleanup: three toggles is enough. One Add Service on the title row when Maintenance is selected. Issues is the accident and breakdown list. Driver-reported issues stay here, not on a second board.

**Earnings** `/admin?tab=accounting` and the view shots (`earnings.png`, `earnings-by-vehicle.png`, `earnings-by-category.png`, `earnings-by-month.png`, `earnings-history.png`, `earnings-expenses.png`, `earnings-fixed.png`, `earnings-reimbursements.png`, `earnings-performance.png`, `earnings-pricing.png`). **In progress.** Admin and Manager. Owner-only views (History, Fixed, Pricing) stay owner-only. Views: Overview, History, Expenses (Ledger, Fixed, Reimbursements), Performance, Pricing. KPI cards: Revenue, Expenses, Profit. Fixed is projected monthly insurance and GPS, not actuals. Reimbursements are company costs and stay under Expenses. Performance is utilization and on-time pay. Pricing is suggestions. Cleanup of layout belongs to the Earnings branch. This audit only requires the Expenses / Incidentals split in the terminology table, with every current total still on the page: revenue, expenses, profit, fixed costs, reimbursements, history, and projected figures.

**Owners** `/admin?tab=partners` — `audit/admin/owners.png`. Admin and Manager. Lender and owner records. One table. Payout math stays on Earnings and on the owner portal.

**Vendors** `/admin?tab=vendors` — `audit/admin/vendors.png`. Admin and Team. Shops, towing, GPS, insurance. Old Shops links open this list filtered to repair shops. `ShopsPanel.tsx` is unused.

**Documents** `/admin?tab=documents` — `audit/admin/documents.png`. Admin and Manager. eSign send list. One primary: send the document that is already prepared. Agreement text still comes only from owner-approved templates.

**Messages** `/admin?msg=inbox` — `audit/admin/messages.png`. Admin and Team. Overlay, not a rail item. One thread list. Leave it off the rail.

**Settings** sections, `audit/admin/settings-*.png`. Opened from the profile menu.

| Section | Who | What it is | Cleanup |
| --- | --- | --- | --- |
| Company | Admin | Name and support contact | One form. Save on the title row. |
| Website | Manager | Market sites | The list is the page. `WebsitesPanel` stays; it is this section. |
| Maintenance | Manager | Intervals | One list of intervals. |
| Autofill | Admin | Safe Autofill, default off | One switch on the title row. Short status, not a policy essay. |
| Media | Admin | Photo enhancement, photo reading, agreement templates | Three stacked tools. Split only if each keeps a title-row switch. The current description is too long. |
| Pricing | Manager | Vehicle type defaults | One table of rates. These prefill new cars. They are not Earnings. |
| Terms | Admin | Minimum term, activation, pickup schedule | One form. |
| Reservation Fees | Admin | Deposit defaults. The $50 fee switch lives under Automations. | Say Reservation Fee once. Do not add another fee page. |
| Applications | Admin | Who can apply | A few fields. |
| Payments | Admin | Late fees and grace | Company billing rules. Not the Incidentals list. |
| Owners | Admin | Default owner share | One rate. Owner statements stay on Earnings. |
| Notifications | Admin | Where alerts go | One list of recipients. |
| Automations | Manager | Each email and text, with a switch | One row per automation: name and a switch on the right. Catalog text stays collapsed. |
| Team | Admin | Invites and tiers | One list. Invite on the title row. |
| Activity | Manager | Audit trail | One list. This is the record of overrides. Do not fold it into Overview. |

### Owner portal

Nav: Overview, Vehicles, Earnings, Service. Inbox and Settings are in the top bar (`src/lib/partner-portal-nav.ts`).

**Overview** `/owner?fixture=1` — `audit/owner/overview.png`. Owner. Vehicles, earnings snapshot, agreements. Subtitle repeats the vehicle count that Vehicles already shows. Cleanup: one earnings number (net) and the cars that need the owner. Detail stays on Earnings. **Earnings figures on this header are in progress** with the Earnings page.

**Vehicles** `audit/owner/vehicles.png`. Owner. Cars and submissions. One primary: Add Vehicle (also the top-bar Add). Use the title-row button only.

**Earnings** `audit/owner/earnings.png`. **In progress.** Owner. Chart, Rent Share, Fee, Expenses, Paid Out, then Revenue / Fee / Earnings / Your Expenses / Net, a month table, Expenses On Your Vehicles, Payouts. Tax Summary and Performance render for live data and are hidden on the fixture. Keep every one of those figures. Apply the terminology table so Tolls and renter fuel are not called Expenses. The chart, the five stats, and the month table say the same months three times. The in-progress Earnings work can keep one chart and one table. Do not drop net, fee, or payouts.

**Service** `audit/owner/service.png`. Owner. Shop work and service-tagged costs. See terminology. One list.

**Inbox** `audit/owner/inbox.png`. Owner. Alerts. One list. The bell and this page should be the same feed.

**Settings** profile, bank, alerts — `audit/owner/settings-*.png`. Owner. Three toggles. Bank is payout setup (Stripe Connect is compiled off, so the screen explains that payouts are not connected). One save on the title row. Alerts are switches on the right.

**Prospect** `audit/owner/prospect.png`. Owner applicant. Earnings and Service lock until a car is listed (`LockedCard`). The lock copy is two sentences. One line is enough: "Opens when your first car is listed."

**Sign-in** `/owner` — `audit/owner/sign-in.png`. Owner. Same family as Login. One primary: Sign In.

Legacy `?tab=payouts` still renders payouts without the rest of Earnings. Send it to Earnings. The payout table stays there.

### Driver portal

Tabs in `src/routes/portal.tsx`: Overview, Vehicle, Documents, Pictures, Payments, Maintenance, Report Issue, Vendors, Referrals. Settings is in the profile menu. Vehicle and Maintenance hide until a car is assigned. Many cards are compiled off (help, roadside route, my rental, notices, document update, pickup checklist, payment banner, receipts, doc expiry, agreement card, my car, next steps, timeline).

**Signed out** `audit/driver/signed-out.png`. One line and Sign In.

**Overview** `audit/driver/overview.png`. Driver, Demo Driver sample. Upcoming maintenance, My Vehicle, Next Payment, Balance, Weeks Rented, recent payments, documents, a large Need Roadside Help band, My Rentals. Next Payment and Balance repeat Payments. Roadside repeats Report Issue. Cleanup, Lyft-home style: the car, what is due, and one Pay button when money is due. Roadside lives only on Report Issue.

**Vehicle** `audit/driver/vehicle.png`. The assigned car. One card.

**Documents** `audit/driver/documents.png`. Agreements and uploads. One list. Signing stays the primary when something is unsigned.

**Pictures** `audit/driver/pictures.png`. Condition photos. One gallery.

**Payments** `audit/driver/payments.png`. Tolls and citations (Incidentals), the weekly payment, history. Pay Now also exists on the top bar and on Overview. One Pay control. History stays. Do not label tolls as expenses.

**Maintenance** `audit/driver/maintenance.png`. Upcoming service. One list. Empty copy can be "Nothing Scheduled".

**Report Issue** `audit/driver/issue.png`. Roadside again, plus a general issue form and past reports. This is the one place for roadside and breakdowns.

**Vendors** `audit/driver/vendors.png`. Preferred shops. One list. `RENTER_PORTAL_ENABLED` is on, so this is the live vendors block.

**Referrals** `audit/driver/referrals.png`. One form and a short list of rewards.

**Settings** `audit/driver/settings.png`. Profile fields. Save on the title row.

**Help and roadside routes** `audit/driver/help-off.png`, `roadside-off.png`. Flags off. Both redirect to `/portal` (`src/routes/portal_.help.tsx`, `portal_.roadside.tsx`). Roadside content already exists on Report Issue. Keep the redirects so old links do not 404.

## Removal candidates

Nothing here deletes a report. Earnings, expenses, net, projected revenue, fixed costs, reimbursements, payouts, and collections stay. Candidates are unused files, duplicate sections, and redirects that should stay redirects.

| Candidate | Evidence | Replacement | Reporting |
| --- | --- | --- | --- |
| `src/components/admin/ShopsPanel.tsx` | No importer. `LEGACY_TABS.shops` opens Vendors filtered to repair shops. | `VendorsPanel` | Shop rows stay on Vendors. No money report lives only here. |
| `src/components/admin/LeadsPanel.tsx` | No importer. `/contact` still inserts `contact_leads`. | None on screen today | Do not drop `contact_leads`. Either mount a short list or leave the file until that list exists. Deleting the component alone loses no stored row, and it also leaves leads invisible. |
| `src/components/admin/ActivePanel.tsx` | Re-export of `BookingsWorkspace`. No importer. | `BookingsWorkspace` | None. Active and reserved lists stay inside Bookings. |
| `/investors` page | `src/routes/investors.tsx` redirects to `/owners`. | `/owners` | No report. Keep the redirect. |
| `/partner` page | `src/routes/partner.tsx` redirects to `/owner`. | `/owner` | No report. Keep the redirect. |
| `/vehicles/$id` detail | `VEHICLE_DETAIL_PAGE_ENABLED` is false. Route redirects to `/fleet`. | `/fleet/$id` | No financial report. Keep the redirect. |
| Home FAQ accordion, home four-step block, home owner band | `src/routes/index.tsx` | `/faq`, `/how-it-works`, `/owners` | Marketing copy only. |
| Owner `?tab=payouts` as its own page | `partnerNavItemFor` already maps payouts to Earnings, and `owner.tsx` still has a payouts-only branch. | Payouts section on Earnings | Payout rows stay. Do not remove tax summary or net. |
| Overview revenue chart and pastel revenue card | `OverviewPanel.tsx`, shot `admin/overview.png` | Earnings, which already has revenue, expenses, and profit | Move the graphic. Do not remove the Earnings totals. |
| Second roadside block | Driver Overview and Report Issue, plus a dark `/portal/roadside` | Report Issue only | No money report. |
| Tolls And Tickets, Incident Board, both fee-ledger tabs, Today's Ops, Funnel, Renewal Due, Fleet Availability, Vehicle Turnaround | Flags false. URLs match the Overview screenshot. | Charges (Incidentals), Issues, Payments, Overview, Bookings, Vehicles | Do not delete these modules in a visual PR. They are unreachable, and a few lists are operational rather than a second copy of Earnings. Confirm row-for-row coverage before any later deletion. The live Charges and Issues screens stay. |

## Implementation plan

Eight UI-only PRs. No migrations, SQL, RLS, settings keys, or Stripe changes. Each PR can merge on its own. Shared components land first so later PRs only rearrange screens.

The Earnings page stays with the branch already in progress. PR 5 touches it only to relabel Incidentals, and only in step with that branch so totals are not rebuilt twice.

1. **Design system.** `src/components/admin/ui.tsx` and the portal equivalents: page header (title, one line, actions far right), white card, KPI (one number, no pastel, no gradient), tabs, empty state (one sentence and one action). Title Case helper already exists for accounting labels; use it for empty counts. Spacing scale used by admin, owner, and driver shells.
2. **Navigation and shell.** Admin rail and top bar, owner rail, driver rail. One Add. Messages stay an overlay. Settings stay in the profile menu. No new destinations. Dead redirects stay redirects.
3. **Admin operations.** Overview, Bookings, Drivers (including DNC and Add Driver), Service. Remove the second copies of revenue, fleet status, and lead counts from Overview. One primary on each title row.
4. **Fleet.** Vehicles, Inbox, vehicle profile. Same header and empty state. Compliance tabs grouped only if every field remains one tap away.
5. **Finance labels.** Payments, Charges renamed Incidentals, and the Expenses / Incidentals split in the terminology table. Earnings layout stays with the in-progress work. Every current total remains on screen: revenue, expenses, profit, fixed costs, reimbursements, history, projected amounts, collections, owner net, owner fee, payouts. Pass-through rows move visually into Incidentals. They are not deleted.
6. **Owner portal.** Overview, Vehicles, Service, Inbox, Settings. Earnings layout stays with the in-progress work, using the same Expenses / Incidentals words. Lock state is one line. Payouts deep link opens Earnings.
7. **Driver portal.** Overview, Payments, Report Issue. One Pay button. One roadside block. Incidentals wording on Payments. Other tabs pick up the shared header and empty state only.
8. **Public, apply, and login.** Home loses the repeated how-it-works, FAQ, and owner blocks and links to those pages. Apply uses one field group per step and one progress label. Login stays one door. Legal pages unchanged except the shared header if it is visual only.

## Screenshot index

208 files under `/opt/cursor/artifacts/audit/`. The eight that show the audit best:

- `/opt/cursor/artifacts/audit/public/home.png` — public page repeating fleet, steps, FAQ, and owner pitch
- `/opt/cursor/artifacts/audit/admin/overview.png` — pastel KPIs and the same revenue story as Earnings
- `/opt/cursor/artifacts/audit/admin/drivers.png` — list, filters, and empty state the other admin tables should match
- `/opt/cursor/artifacts/audit/admin/charges.png` — Incidentals living under the Payments title, with two Add buttons
- `/opt/cursor/artifacts/audit/admin/earnings.png` — Earnings overview, in progress
- `/opt/cursor/artifacts/audit/admin/earnings-expenses.png` — Expenses ledger that also absorbs toll and ticket rows in code
- `/opt/cursor/artifacts/audit/owner/earnings.png` — owner net, fee, expenses, and payouts, in progress
- `/opt/cursor/artifacts/audit/driver/payments.png` — tolls already called charges, plus a second pay story on Overview
