# Agreement v1.19 redline: Section 21 Indemnification

Date: Saturday, Nov 28, 2026 (America/New_York).
Owner approval: Dolmar Cross, "Indemnity wording: a Florida court might read it narrowly. Adding 'wholly or in part' would make it stronger. i agree...update that in the agreement." (verified in FLEET MANAGER transcript, Nov 28, 2026). Recommended wording is in `/workspace/legal/followup-2026-11-28.md` Q3.

## What changes, and what does not

The current default agreement is v1.18 (library family `insurance_included_v118`). This update adds a new family, **v1.19** (`insurance_included_v119`), derived from v1.18 by exact substitutions. v1.18, v1.17, v1.16, v1.15 and v1.14 stay byte-identical and remain Owner-approved and selectable.

Already-signed agreements are not altered. Each signed agreement stores its wording in `agreements.body`. Viewing, printing, or downloading a signed agreement uses that stored body, not the new default.

New sends, mid-rental rate-change amendments, and vehicle-swap agreements use v1.19 only after this change is merged (and only if no older saved template is marked active in the database). No SQL update is needed, and none was applied. The Florida 812.155 Addendum is unchanged and stays preview-only.

The only wording change is Section 21. Every other v1.18 word is kept, including Section 13 GPS history and photos and Section 15 remote-disable wording.

## Locations of the agreement text

| Location | Role | Action in v1.19 |
| --- | --- | --- |
| `src/lib/agreement-v118.ts` (current default) | Printed Section 21 on new v1.18 sends | Unchanged. Stays renderable for signed v1.18 agreements. |
| `src/lib/agreement-v119.ts` (new) | v1.19 source: title and Section 21 body only | New default. |
| `src/lib/agreement-library.ts` | `DEFAULT_LIBRARY_KEY`, Owner-approved families | Default becomes `insurance_included_v119`. |
| `src/lib/rental-amendment.ts` | `AMENDMENT_TEMPLATE_KEY` | Points at v1.19. |
| `src/lib/vehicle-swap.ts` | `SWAP_TERMS_VERSION` and swap notice ("Version 1.19") | Points at v1.19. The swap PDF prints the full current default agreement. |
| `src/components/admin/PrepareAgreementDialog.tsx` | "Current Agreement In Use" fallback label | Updated to v1.19. |
| `src/lib/agreements.functions.ts` | Send path comments; uses `DEFAULT_LIBRARY_KEY` | Comments updated. Send still stores the chosen template's body on the agreement row. |
| `src/lib/agreement-fl-addendum.ts` | Florida 812.155 Addendum, preview-only | Unchanged. Still v1.1 and not Owner-approved. |
| eSign / PDF generator | Renders the agreement `body` already stored or prepared | No separate template text. No wording change here. |
| Live DB `public.agreement_templates` | Optional saved templates that can override the in-code default if one is active | No SQL file and no database write. |
| Live DB `public.agreements.body` | Signed and sent agreement text | Not touched. |

## Defined terms used in Section 21

All of these already appear in v1.18 and stay defined:

- **Vehicle Owner** is defined in the agreement as the owner shown on the Vehicle's registration, if it is not REAL RENTALS.
- **Platform** is defined as a rideshare or delivery company (such as Uber, Lyft, or DoorDash) whose app you use to work. Section 21 uses the plural "Platforms," as v1.18 already did.
- **Renter Policy** is defined as the auto insurance policy issued in the renter's name.
- **Rental Period** is defined as from the time the renter takes the Vehicle until it is returned and checked in.
- **Protected Parties** is defined in Section 21 itself: REAL RENTALS, any Vehicle Owner, and their owners, members, managers, employees, and agents.

## Section 21. Indemnification

The heading stays `## 21. Indemnification`. Only the body paragraph changes. Typography (straight quotes, apostrophes, no em dashes or en dashes) is unchanged.

### Current (v1.18, and earlier Insurance Included versions)

```
## 21. Indemnification
To the fullest extent the law allows, you will defend, indemnify, and hold harmless REAL RENTALS, any Vehicle Owner, and their owners, members, managers, employees, and agents (the "Protected Parties") from all claims, lawsuits, demands, damages, judgments, settlements, fines, penalties, losses, and costs, including reasonable attorney's fees, expert fees, and recovery costs, brought by anyone (including passengers, other drivers, pedestrians, property owners, Platforms, insurers, and government agencies) that arise from: (a) the use, operation, possession, or condition of the Vehicle during the Rental Period, by you or anyone you allowed to use it; (b) any breach of this Agreement; or (c) any false information you gave. This includes amounts above, or excluded from, the Renter Policy or any Platform insurance, and any amount a Protected Party must pay as owner of the Vehicle. This indemnity does not cover a Protected Party's own sole negligence, gross negligence, or intentional misconduct. It survives the end of this Agreement.
```

### Proposed (v1.19)

```
## 21. Indemnification
To the fullest extent the law allows, you will defend, indemnify, and hold harmless REAL RENTALS, any Vehicle Owner, and their owners, members, managers, employees, and agents (the "Protected Parties") from all claims, lawsuits, demands, damages, judgments, settlements, fines, penalties, losses, and costs, including reasonable attorney's fees, expert fees, and recovery costs, brought by anyone (including passengers, other drivers, pedestrians, property owners, Platforms, insurers, and government agencies) that arise from or are occasioned wholly or in part by: (a) the use, operation, possession, or condition of the Vehicle during the Rental Period, by you or anyone you allowed to use it; (b) any act or omission of you or anyone you allowed to use the Vehicle; (c) any breach of this Agreement; or (d) any false information you gave. This includes amounts above, or excluded from, the Renter Policy or any Platform insurance, and any amount a Protected Party must pay as owner of the Vehicle. This indemnity applies even if a Protected Party is alleged or found to be negligent, so long as the claim is also occasioned wholly or in part by your acts or omissions, or by the use of the Vehicle during the Rental Period. This indemnity does not cover a Protected Party's own sole negligence, gross negligence, or intentional misconduct. It survives the end of this Agreement.
```

### What is different

- "that arise from:" becomes "that arise from or are occasioned wholly or in part by:"
- A new trigger (b) is added: "any act or omission of you or anyone you allowed to use the Vehicle"
- The breach and false-information triggers become (c) and (d)
- A new sentence states that the indemnity applies even if a Protected Party is alleged or found to be negligent, so long as the claim is also occasioned wholly or in part by the renter's acts or omissions, or by the use of the Vehicle during the Rental Period
- The carve-out for a Protected Party's own sole negligence, gross negligence, or intentional misconduct is unchanged
