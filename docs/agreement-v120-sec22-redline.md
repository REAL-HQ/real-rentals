# Agreement v1.20 redline: Section 2.2 11-month auto-renewal cap

Date: Saturday, Nov 28, 2026 (America/New_York).
Owner approval: Dolmar Cross, "ok lets do the 11 month cap then instead of 12 months." and "dont change the Section 10.1" (verified in FLEET MANAGER transcript, Nov 28, 2026). Recommended wording is in `/workspace/legal/followup-2026-11-28.md` Q4.

## What changes, and what does not

The current default agreement is v1.19 (library family `insurance_included_v119`). This update adds a new family, **v1.20** (`insurance_included_v120`), derived from v1.19 by exact substitutions. v1.19, v1.18, v1.17, v1.16, v1.15 and v1.14 stay byte-identical and remain Owner-approved and selectable.

Already-signed agreements are not altered. Each signed agreement stores its wording in `agreements.body`. Viewing, printing, or downloading a signed agreement uses that stored body, not the new default.

New sends, mid-rental rate-change amendments, and vehicle-swap agreements use v1.20 only after this change is merged (and only if no older saved template is marked active in the database). No SQL update is needed, and none was applied. The Florida 812.155 Addendum is unchanged and stays preview-only.

The only wording change is Section 2.2. Section 10.1 and Section 20.1 (including "less than one year") are unchanged. Every other v1.19 word is kept.

## Defined term for the start date

Section 2.1 already uses **Rental Start Date**, which the agreement defines as "the date and time you take the Vehicle, as recorded on the Vehicle Inspection Report." The new 2.2 sentences use that same term. There is no separate "start date" term in Section 2.

## Section 2.2 Automatic Renewal

The heading stays `**2.2 Automatic Renewal.**` The two existing sentences after the first sentence are kept. The cap is inserted after the automatic-renewal sentence.

### Current (v1.19, and v1.15 through v1.18)

```
**2.2 Automatic Renewal.** After the minimum term, your rental renews automatically for each payment period until you or we give notice under Section 2.3. You may not keep the Vehicle for any period that has not been paid for. If any payment is not received when due, the Rental Period expires at the end of the last paid period, and your right to possess the Vehicle ends at that time without further notice.
```

### Proposed (v1.20)

```
**2.2 Automatic Renewal.** After the minimum term, your rental renews automatically for each payment period until you or we give notice under Section 2.3. Notwithstanding any automatic renewal, this Agreement will end no later than 11 months after the Rental Start Date. If you wish to continue renting after that date, you and REAL RENTALS must sign a new rental agreement. You may not keep the Vehicle for any period that has not been paid for. If any payment is not received when due, the Rental Period expires at the end of the last paid period, and your right to possess the Vehicle ends at that time without further notice.
```
