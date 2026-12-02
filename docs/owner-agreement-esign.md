# Owner Agreement eSign and the Documents section

Dolmar, t956u and t957u (Dec 1 2026).

## What staff do
1. Admin > Documents > Owner Agreement > Fill And Send (or Owners > Send Agreement on an owner).
2. Recipient: pick the owner record; name, title (if an entity), email, phone and address prefill and stay editable.
3. Details: Effective Date and the deal terms (defaults are the template values):
   Management Fee 50% (Owner Share shown as 100 minus the fee), GPS Install $150, GPS Removal $150,
   Repair Approval $750, Approval Days 2, Minimum Term 90 days, Notice Days 30, Payout Day 15.
4. Vehicles (Schedule A): year/make/model/trim, color, VIN (17), plate/state; prefilled from the owner's vehicles.
5. Preview (PDF, the exact text). Send is enabled only for the previewed fingerprint; any edit needs a new preview.
6. Send creates the agreement (source owner, number RRO-YYYYMMDD-XXXXXX) and a single-use 30-day link,
   with Keisha Cross, Authorized Representative, as the pre-applied countersignature. Nothing is emailed.
7. In Sent Owner Agreements: Copy Link, Email Link (staff click, from the site mailer), Void, Download, Retry PDF.

## What the owner does
Opens /owner-sign/<token> (or Agreement on their portal Overview when signed in), reads the agreement,
adopts a signature and initials, checks consent and signs. The engine (esign.server.ts) claims the document,
renders the signed PDF with an Owner signature block, archives it to the owner's documents (partner_id,
visibility partner+admin) and runs onOwnerAgreementSigned, which sets partners.revenue_split_pct to
100 minus the signed fee and writes audit_log partner.split.set_from_agreement. Portal earnings and
payout math already read revenue_split_pct.

## Database
supabase/migrations/20261202040000_owner_agreements_esign.sql (not applied): allows agreements.source 'owner',
adds agreements.partner_id (references partners, on delete restrict, indexed) and requires it for owner rows.
Until it is applied, Send refuses with a clear message and nothing else changes.

## Not yet in Documents
Rental agreement, swap addendum and uploaded PDFs still send from their existing places (renter profile,
rental Swap action, Send PDF For Signature); the Documents cards say where. Moving them into the composer
(with a recipient step for anyone) is the next step.
