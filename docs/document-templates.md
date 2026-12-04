# Documents templates (v1.0)

Dolmar, t958u and t959u (Dec 2 2026). Eight templates written in the site, all e-sign ready in Admin > Documents.
Attorney review is recommended before first use. A wording change is a new version; sent documents keep their stored text.

## Templates
| Template | Signer | Link To |
| --- | --- | --- |
| Pickup Date Change Addendum | Renter | Rental, Driver, No Record |
| Vehicle Return Agreement | Renter | Rental, Driver, No Record |
| Damage Acknowledgment | Renter | Rental, Driver, No Record |
| Payment Plan Agreement | Renter | Driver, Rental, No Record |
| Additional Driver Addendum | Primary Renter or Additional Driver (one copy each) | Rental, Driver, No Record |
| Toll And Fee Authorization | Renter | Rental, Driver, No Record |
| Vehicle Intake Form | Owner | Owner, No Record |
| Owner Termination Notice | Owner | Owner, No Record |

Fields, rules and wording: src/lib/template-docs.ts. The existing Florida Addendum is a separate document and is unchanged.

## How it works
1. Staff pick the template, the recipient (name, email, optional phone) and an optional record. A record fills what it knows.
2. Fill the blanks and Preview (watermarked PDF). Send works only for the previewed text (fingerprint over version, signer and text).
3. Send renders the PDF with the one layout renderer (esign-pdf.server.ts layoutStructured, docSig block) and creates the link
   through the existing standalone engine (standalone-doc.server.ts createStandaloneForRecipient, source standalone).
   Nothing is emailed unless staff tick Email Link. Nothing is texted.
4. The signer signs at /sign. Signature, printed name and date are stamped into the recorded boxes; the Certificate of Completion
   is appended. The signed copy goes to Signed Copy To (default team@drivereal.com) and the signer.
5. Every send appears in the one Sent list with its own Type (metadata.documents.template), with Copy Link, Email Link, Resend,
   Void, Download and Retry PDF.
6. Driver-linked signed copies file to the driver; owner-linked ones file to the owner (documents.partner_id, partner + admin).

## Multiple signers
The engine stamps one signer per standalone document. The Additional Driver Addendum is sent twice, once to the primary renter
and once to the additional driver; its text says it takes effect only when both have signed.

## Default amounts (from the live terms, never invented)
- Reservation Fee $50: reservation-fee.ts RESERVATION_FEE_DEFAULT_AMOUNT (agreement-prep.ts DEFAULT_RESERVATION_FEE).
- Citation Fee $25: rental agreement v1.16 to v1.20 fee_citation_admin.
- Additional Driver $100 per week: additional-driver-copy.ts ADDITIONAL_DRIVER_WEEKLY_CENTS (v1.16 to v1.20 fee_additional_driver).
- Toll Fee $0: rental agreement v1.20, tolls at the actual amount owed with no added fee.
- Security Deposit $0: rental agreement, no security deposit.
- Minimum Term 90 and Notice Days 30: owner-agreement.ts OWNER_TERM_DEFAULTS.
- No source, so blank and required: Change Fee, Grace Days, Keys And Fobs.
scripts/template-docs.test.ts checks each default against its source.

## Database
None. Template id, version, fingerprint and filled values are stored in agreements.metadata.documents.
