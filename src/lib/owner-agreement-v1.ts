// REAL RENTALS Vehicle Management Agreement (Owner Agreement v1), transcribed
// from the Google Doc "Real Rentals Vehicle Owner Program Management Agreement
// (Template)" (1S2Hqbj6PUxb8jK8XZwO_3OrT_90jr5BQhRh1TpzfIrg, Dec 1 2026) into the
// layout markup (agreement-layout.ts). Client-safe.
//
// Wording is verbatim except for what the eSign medium requires:
//   - the blanks (Effective Date, Owner name and address) are {{merge}} fields;
//   - the per-deal terms (management fee, GPS install/removal, repair approval
//     threshold and days, minimum term, notice, payout day) are {{merge}} fields
//     filled from staff-entered terms (owner-agreement.ts), defaulting to the
//     template values (50%, $150, $150, $750, 2, 90, 30, 15th);
//   - the paper signature table is the Owner Details table plus the one eSign
//     signature block (%%SIGNATURES%%), countersigned by the company signer;
//   - Schedule A prints one table per Vehicle ({{schedule_a}}); intake rows are
//     completed at intake, so the paper initials boxes are not repeated here.
// Signed agreements keep their stored body; a wording change is a new version.

export const OWNER_AGREEMENT_V1_VERSION = "owner-v1";

export const OWNER_AGREEMENT_V1_SOURCE = `%%LAYOUT 1%%
# VEHICLE MANAGEMENT AGREEMENT
#- Real Rentals Vehicle Owner Program (Owner Agreement v1)

This Vehicle Management Agreement (the "Agreement") is made on {{effective_date}} (the "Effective Date") between:
REAL RENTALS LLC, a Florida limited liability company, 19046 Bruce B Downs Blvd, STE B6 #890, Tampa, Florida 33647, website drivereal.com ("Real Rentals," "we," or "us"); and
{{owner_name}}, an individual or entity, with an address at {{owner_address}} (the "Owner" or "you").
Real Rentals and the Owner are each a "Party" and together the "Parties."

## Background
Real Rentals rents vehicles on a weekly basis to rideshare and delivery drivers who work on platforms such as Uber, Lyft, and DoorDash. The Owner owns one or more vehicles and would like Real Rentals to place them in the Real Rentals fleet and manage them on the Owner's behalf in exchange for a management fee. This is a vehicle management arrangement in which Real Rentals is compensated for its services (see Section 17). The Parties agree as follows.

## 1. Definitions
**1.1 Vehicle.** Each vehicle listed in Schedule A, as updated by a signed Schedule A for any added vehicle, together with its keys, fobs, title documents, registration, and equipment.
**1.2 Renter.** Any person Real Rentals rents a Vehicle to, and any driver Real Rentals approves to drive it.
**1.3 Rental Agreement.** Real Rentals' own agreement with a Renter, in whatever form Real Rentals uses from time to time.
**1.4 Gross Rent.** Weekly rent, late fees, and damage waiver fees actually collected by Real Rentals from Renters for the Vehicle, in cleared funds, during a calendar month. Gross Rent does not include: sales or rental taxes and surcharges; deposits and reservation fees until applied to rent; forfeited reservation fees; administrative and processing fees, including fees for handling tolls and citations; amounts refunded or charged back; tolls, citations, and related amounts passed through to Renters; and amounts Renters pay for damage to the Vehicle, which instead reduce the related repair cost under Section 7.2.
**1.5 Operating Expenses.** The actual costs of operating the Vehicle in the program that are paid or incurred by Real Rentals, including insurance premiums for coverage on the Vehicle (including the Vehicle's portion of off-rental fleet coverage under Section 8.3), maintenance, repairs, tires, inspections required to keep the Vehicle rentable, cleaning and detailing between rentals, towing, collections and recovery costs for the Vehicle, insurance deductibles under Section 9, monthly GPS and telematics service fees under Section 6, uncollectible tolls and citations under Section 11.3, and other costs reasonably tied to the Vehicle. Registration and tag fees are not Operating Expenses; the Owner pays them directly under Section 4.2. Real Rentals' general overhead (office, staff, software, marketing) is not an Operating Expense.
**1.6 Net Revenue.** Gross Rent for a month minus the Operating Expenses for that month.
**1.7 Confidential Information.** Has the meaning given in Section 13.
**1.8 Term.** The period starting on the Effective Date and continuing until this Agreement is ended under Section 14. Each Vehicle remains in the program for the Minimum Term in Section 14.1, and then continues until ended under Section 14.

## 2. Appointment and Program Overview
**2.1 Appointment.** The Owner appoints Real Rentals as the exclusive manager of each Vehicle for rental to Renters during the Term. While a Vehicle is in the program, only Real Rentals may advertise, rent, or arrange use of it.
**2.2 You Keep the Title.** The Owner keeps title to each Vehicle at all times. Real Rentals operates the Vehicle on the Owner's behalf under this Agreement and gains no ownership interest in it.
**2.3 Fully Managed.** Real Rentals handles day-to-day operations, including finding and screening Renters, collecting rent, setting up insurance on the Vehicle as described in Section 8, coordinating maintenance, repairs, and claims, GPS tracking, collections, and recovery of the Vehicle if needed.
**2.4 Service Area.** Vehicles are managed within Real Rentals' coverage areas, in the location Real Rentals believes will perform best. The Owner does not need to live nearby.
**2.5 Unlimited Miles; No Usage Restrictions.** The program operates on unlimited miles with no usage restrictions beyond those in Real Rentals' Rental Agreements and the law. Mileage, wear, and depreciation from normal rental use are expected and are not damage.
**2.6 No Guaranteed Income.** Real Rentals is paid only through the management fee in Section 5.1, and the Owner receives only the payout described there. There is no fixed or minimum monthly payment and no guarantee of any level of bookings, rent, or earnings. Results vary with the Vehicle, demand, expenses, and downtime. Slower periods may mean lower or no payouts.

## 3. Real Rentals' Operating Authority
To run the program well and consistently across the fleet, Real Rentals has sole discretion over all operating decisions for the Vehicle, including:
- Renters: who may rent or drive the Vehicle, and the screening process used (which may include background, driving record, identity, and platform checks);
- Pricing and terms: rental rates, payment schedules, deposits, fees, rental length, and the form and content of the Rental Agreement;
- Collections: collecting rent and other amounts from Renters, payment plans, and when and how to end a rental or recover the Vehicle;
- Tolls and citations: handling tolls, parking tickets, camera citations, and violations, including transferring responsibility to the Renter (Section 11);
- Maintenance: scheduling and choosing vendors for maintenance and repairs, subject to Section 7.3;
- GPS and telematics: installing and using GPS tracking and telematics devices (Section 6);
- Vehicle assignment: moving Renters between vehicles, including temporarily placing a Renter in the Vehicle while another vehicle is being repaired, or temporarily moving the Vehicle's Renter to another vehicle.
Real Rentals will make these decisions in good faith and in a commercially reasonable way, but the Owner will not direct, approve, or interfere with them.

## 4. Vehicle Requirements and Onboarding
**4.1 Eligible Vehicles.** Real Rentals accepts rideshare-eligible sedans, SUVs, and minivans that are model year 2015 or newer. There is no mileage cutoff; what matters is that the Vehicle is reliable. Vehicles with a salvage, rebuilt, or flood title or history are not eligible.
**4.2 Title and Registration.** Each Vehicle must have a clean title in the Owner's name (or held by a disclosed lienholder), a current registration, and a valid license plate. The Owner is responsible for and will pay all registration and tag renewals directly, and will keep the registration current throughout the Term.
**4.3 Owner-Paid Inspection.** Before a Vehicle joins the fleet, the Owner will pay for a mechanic inspection, by a mechanic Real Rentals designates or approves, confirming that the Vehicle is in safe, reliable, rentable condition. The Owner will pay for any repairs needed to pass inspection before the Vehicle is accepted. Real Rentals may decline any Vehicle that does not pass.
**4.4 Delivery.** If the Vehicle needs to be brought to Real Rentals, the Owner pays the cost of transport. The Owner will deliver the Vehicle with all keys and fobs, the current registration, and any items listed in Schedule A.
**4.5 Intake Condition Report.** At intake, Real Rentals will inspect and photograph the Vehicle and record its mileage and condition in Schedule A. The intake report is the baseline for the Vehicle's condition.
**4.6 Owner's Up-Front Costs.** The only costs the Owner pays out of pocket are: (a) transporting the Vehicle to Real Rentals if needed; (b) the pre-onboarding inspection (and any repairs needed to pass it); (c) GPS tracker installation, a flat {{gps_install}}, and, at the end of the Term, GPS tracker removal, a flat {{gps_removal}}; and (d) registration and tag renewals under Section 4.2. Operating Expenses are not billed to the Owner; they are deducted from rent as described in Section 5.

## 5. Compensation, Statements, and Payouts
**5.1 Owner's Rent; Management Fee.** Gross Rent from each Vehicle is rent belonging to the Owner, collected by Real Rentals as the Owner's manager. Each month Real Rentals deducts Operating Expenses and its management fee, equal to {{fee_phrase}} of Net Revenue, as compensation for its management services as an independent contractor, and pays the remaining Net Revenue to the Owner.
**5.2 Expense Advances.** Real Rentals advances Operating Expenses on the Owner's behalf and recovers them from Gross Rent. If advances exceed Gross Rent for a month, the excess carries forward and is recovered from future Gross Rent before any payout; the Owner is not billed for it during the Term. If this Agreement ends with unrecovered advances, Real Rentals will waive half of them as an adjustment to its management fee, and the Owner will reimburse the other half within thirty (30) days after the final statement.
**5.3 Monthly Payouts.** Real Rentals will pay the Owner's payout for each calendar month by ACH to the account the Owner designates in writing, on or before the {{payout_day}} day of the following month. Payouts are based only on Gross Rent received in cleared funds.
**5.4 Monthly Statements.** Each payout will come with a statement showing, for the Vehicle, what was collected and what was deducted, with each Operating Expense itemized. Statements and payouts may also be made available through the Real Rentals owner portal.
**5.5 Downtime.** When a Vehicle is not on rent, whether because it is between Renters, in maintenance or repair, waiting on parts, insurance, or a claim, being recovered, or for any other reason, no rent is earned for that time.
**5.6 Refunds, Chargebacks, and Later Adjustments.** If rent that was included in a payout is later refunded, charged back, or reversed, or an Operating Expense for a past month is billed later, Real Rentals may adjust the next statement accordingly.
**5.7 Right of Offset.** Real Rentals may deduct from any payout any amount the Owner owes Real Rentals under this Agreement.
**5.8 Statement Questions.** If the Owner believes a statement is wrong, the Owner will tell Real Rentals in writing within thirty (30) days of receiving it, and the Parties will work it out in good faith. Statements not questioned within that time are final, except for clear arithmetic errors.

## 6. GPS and Telematics
**6.1 Installation and Ownership.** Real Rentals will install its GPS tracking and telematics devices on each Vehicle and keep them on Real Rentals' own account so its team can manage every Vehicle in one place. The devices remain Real Rentals' property. The Owner pays the flat installation and removal fees in Section 4.6, and the monthly service fees for the devices are an Operating Expense.
**6.2 Use.** Real Rentals controls the devices, their settings, and the data they produce, and uses them to monitor and manage the Vehicle, protect it, schedule maintenance, and recover it when needed.
**6.3 No Tampering.** The Owner will not remove, disable, alter, move, or interfere with any device, or install any other tracking or telematics device on the Vehicle, without Real Rentals' written consent.
**6.4 Optional Second Tracker.** The Owner may, at the Owner's sole cost, install one additional tracking device of the Owner's own, and Real Rentals recommends it. If the Owner does, the Owner will give Real Rentals backup access to that device, which Real Rentals will use only if its own device is tampered with or disabled.

## 7. Maintenance and Repairs
**7.1 Real Rentals Coordinates.** Real Rentals schedules and oversees routine maintenance and repairs and chooses the shops and vendors. The cost is an Operating Expense, and each item is itemized on the monthly statement.
**7.2 Renter-Caused Damage.** Real Rentals will seek to recover the cost of damage caused by a Renter from the Renter, the Renter's insurance, or an at-fault third party, as Real Rentals decides. Amounts actually recovered reduce the related Operating Expense.
**7.3 Larger Repairs.** For any single repair (other than routine maintenance or a safety or emergency repair) expected to cost more than {{repair_threshold}}, Real Rentals will notify the Owner before proceeding. If the Owner does not respond within {{repair_days_phrase}}, the repair is deemed approved. Safety and emergency repairs do not need approval. If the Owner declines a repair needed to keep the Vehicle safe and rentable, Real Rentals may park the Vehicle as unavailable or treat it as a termination under Section 14.
**7.4 Recalls.** The Owner will tell Real Rentals right away about any recall notice for a Vehicle. Real Rentals will not rent a Vehicle with an open safety recall until it is repaired.
**7.5 Warranty.** Where a repair is covered by a manufacturer or extended warranty, Real Rentals will try to use the warranty. The Owner will provide any warranty documents Real Rentals needs.

## 8. Insurance
**8.1 Coverage While Rented.** While a Vehicle is on rent, it will carry full coverage with a rideshare endorsement, including liability and physical damage (comprehensive and collision), arranged by Real Rentals. Coverage is subject to the insurer's terms, limits, deductibles, and exclusions, and the insurer, not Real Rentals, decides claims.
**8.2 Owner as Additional Insured and Loss Payee.** The Owner will be listed as additional insured (for liability) and loss payee (for physical damage) on the coverage for the Vehicle, the Owner's lienholder, if any, as loss payee, and Real Rentals as additional interest and/or additional insured, as the insurer allows.
**8.3 Coverage While Not Rented.** When a Vehicle is not on rent, including while it is parked, between rentals, being cleaned, or in maintenance or repair, and while Real Rentals staff transport or drive it for intake, shop visits, inspections, and return to the Owner, Real Rentals will keep the Vehicle scheduled on commercial coverage for its rental operations that includes liability coverage for Real Rentals and its drivers and physical damage coverage for the Vehicle, with the Owner listed as an additional insured and loss payee as the insurer allows. Real Rentals will not operate a Vehicle that it cannot insure on these terms. The cost of that coverage for the Vehicle is an Operating Expense.
**8.4 Owner's Minimum Coverage.** The Owner will keep only the minimum coverage Florida requires to keep the Vehicle registered (personal injury protection and property damage liability) in the Owner's own name, unless Real Rentals confirms in writing that the Owner may be named on Real Rentals' coverage instead. Real Rentals does not rely on the Owner's personal policy for claims.
**8.5 Owner Cooperation.** The Owner will cooperate with any insurer or claim, sign any documents reasonably needed, and promptly forward any insurance or claim notice the Owner receives about a Vehicle.

## 9. Accidents, Damage, Claims, and Total Loss
**9.1 Claims Handling.** Real Rentals coordinates accident reports, claims, repairs, and recoveries and keeps the Owner informed. Real Rentals will notify the Owner of any major accident, theft, or total loss involving a Vehicle within two (2) business days after learning of it. Minor damage and its repair will be shown on the monthly statement.
**9.2 Deductibles.** Any insurance deductible for damage to a Vehicle, to the extent not recovered from the Renter or an at-fault third party, is an Operating Expense.
**9.3 Total Loss.** If a Vehicle is declared a total loss, insurance proceeds for the Vehicle will be paid to the loss payee(s) as the policy provides, and this Agreement ends for that Vehicle on the date of loss, except for final accounting under Section 15.
**9.4 Theft, Non-Return, and Uninsured Losses.** If a Vehicle is stolen or a Renter fails to return it, Real Rentals will use reasonable efforts to recover it, including through GPS and law enforcement. Real Rentals will pursue the Renter or other responsible party for any loss, and recovery costs are Operating Expenses. Any loss to the Vehicle that insurance does not pay is the Owner's, unless it resulted from Real Rentals' gross negligence or willful misconduct, or from Real Rentals staff's negligence while Real Rentals staff are driving the Vehicle and it is not on rent, to the extent not paid by insurance. Amounts recovered are applied to the loss.
**9.5 Diminished Value.** Real Rentals is not responsible for any diminished value of a Vehicle due to accident history, mileage, or normal rental use.

## 10. Owner Representations and Commitments
The Owner represents and agrees that:
- the Owner is the legal owner of each Vehicle and has full authority to sign this Agreement;
- each Vehicle is free of liens other than any lienholder disclosed in Schedule A;
- if a Vehicle is financed, the Owner has obtained written lender consent for this kind of rental use before Real Rentals takes the Vehicle in, and Real Rentals will not start management until any required consent is in place; the Owner will keep loan payments current;
- each Vehicle has no open safety recalls, no undisclosed flood, frame, or major mechanical damage, and no salvage, rebuilt, or lemon-law title, except as disclosed in Schedule A;
- all information the Owner gives Real Rentals about a Vehicle is true and complete;
- the Owner will not sell, transfer, pledge, or further encumber a Vehicle during the Term without first ending this Agreement for that Vehicle under Section 14;
- the Owner will not take possession of, use, or attempt to access a Vehicle while it is in the program, and will not contact Renters (see Section 13).

## 11. Tolls, Tickets, and Citations
**11.1 Renter Responsibility.** Tolls, parking tickets, camera citations, and violations incurred during a rental are the Renter's responsibility, and Real Rentals handles them under its Rental Agreement.
**11.2 Owner Authorization.** Because the Owner is the registered owner, toll and citation notices may be mailed to the Owner. The Owner authorizes Real Rentals to act for the Owner to identify the Renter, transfer responsibility to the Renter (including by preparing and filing transfer-of-liability affidavits where the law allows), and pay or dispute these items. The Owner will forward any such notice to Real Rentals within five (5) business days of receiving it.
**11.3 Uncollectible Items.** If a toll or citation incurred during a rental cannot be transferred to or collected from the Renter, it is an Operating Expense. Tolls and citations incurred while Real Rentals staff are driving the Vehicle are paid 100% by Real Rentals.

## 12. Taxes
**12.1 Each Party Pays Its Own.** Each Party is responsible for its own income taxes. Real Rentals collects and remits any sales or rental taxes due on rent. The Owner is responsible for personal property taxes, registration and tag fees, and any other taxes or fees tied to ownership of the Vehicle.
**12.2 Tax Reporting.** The Owner will give Real Rentals a completed IRS Form W-9 before the first payout. Real Rentals will report rent collected for the Owner on IRS Form 1099-MISC in the amount IRS rules require and will provide the Owner an annual summary of Gross Rent, Operating Expenses, and Real Rentals' management fee.

## 13. Confidentiality, Non-Solicitation, and Non-Circumvention
**13.1 Confidential Information.** "Confidential Information" means all non-public information about Real Rentals' business, in any form, whether or not marked confidential, including: its Rental Agreements and other forms; its renter screening and approval processes; its pricing methods, rates, and revenue data; its insurance arrangements, insurance carriers, agents, and brokers; its vendors, mechanics, and service providers; its systems, software, data, and processes; and the identities, contact details, and information of its Renters, applicants, staff, and contractors.
**13.2 Proprietary to Real Rentals.** The Confidential Information is valuable, proprietary, and owned by Real Rentals. Nothing in this Agreement gives the Owner any right to receive, copy, or use it, and Real Rentals is not required to provide it. Any information the Owner does receive about Real Rentals' business is provided only to support this Agreement.
**13.3 Owner's Obligations.** The Owner will keep all Confidential Information strictly confidential, will not disclose it to anyone except the Owner's own attorney, accountant, or lender who needs it and is bound to keep it confidential, and will use it only for purposes of this Agreement. These obligations last during the Term and for two (2) years after it ends, and, for trade secrets, for as long as they remain trade secrets.
**13.4 Non-Solicitation.** During the Term and for two (2) years after it ends, the Owner will not, directly or through anyone else: (a) solicit, rent to, or do business with any Renter or applicant of Real Rentals; (b) solicit or hire any Real Rentals employee, contractor, or staff member; or (c) solicit or contract with any of Real Rentals' vendors, mechanics, insurance carriers, agents, or brokers in a way that uses Real Rentals' relationship with them or interferes with it.
**13.5 Non-Circumvention.** During the Term and for two (2) years after it ends, the Owner will not use any Confidential Information or any relationship introduced through Real Rentals to go around Real Rentals, including by renting a Vehicle or any other vehicle directly to a current or former Real Rentals Renter, or by working directly with Real Rentals' insurance contacts or vendors to set up a competing arrangement.
**13.6 Remedies.** A breach of this Section 13 would cause Real Rentals irreparable harm. Real Rentals may seek an injunction, without posting a bond to the extent the law allows, in addition to any other remedy, including recovery of its damages and attorney's fees. The Parties intend these restrictions to be reasonable and enforceable under Florida law, including Section 542.335, Florida Statutes; if a court finds any restriction too broad, the court may narrow it.
**13.7 Renter Privacy.** The Owner will not contact any Renter for any reason. Any communication about a Vehicle goes through Real Rentals.

## 14. Term and Termination
**14.1 Term and Minimum Term.** This Agreement starts on the Effective Date and continues until ended under this Section. Each Vehicle will remain in the program for at least {{min_term_phrase}} from its first rental (the "Minimum Term").
**14.2 Ending With Notice.** Either Party may end this Agreement, for any or all Vehicles, by giving the other at least {{notice_phrase}}' written notice. Notice may be given at any time, but it will not take effect before the Minimum Term ends.
**14.3 Ending for Cause.** Either Party may end this Agreement immediately by written notice, including during the Minimum Term, if the other Party materially breaches it and does not cure the breach within ten (10) days after written notice. Real Rentals may also end it immediately for a Vehicle that is unsafe, cannot be insured, is subject to a lien or legal claim, or that the Owner fails to keep registered.
**14.4 Return After the Current Rental Ends.** When this Agreement ends for a Vehicle, Real Rentals will transition the Renter out and make the Vehicle available to the Owner within seven (7) days after the later of (a) the end of the notice period or (b) the end of the current rental.
**14.5 Return Condition and Pickup.** The Vehicle will be returned with its keys and registration in the condition recorded at intake, less normal wear and tear, mileage, and depreciation from rental use, and less any damage being handled under Section 9. The Owner will pick up the Vehicle at Real Rentals' location at the Owner's cost. Real Rentals will remove its GPS and telematics devices, and the removal cost is the Owner's under Section 4.6.
**14.6 Survival.** Sections 5 (for final accounting), 9, 11, 12, 13, 15, 16, 17, 18, and 19 survive the end of this Agreement.

## 15. Final Accounting
After a Vehicle is returned, Real Rentals will issue a final statement on the next regular payout date that includes all Gross Rent collected and Operating Expenses incurred for the Vehicle through the return date. Rent or expenses that arrive after the final statement (for example, late collections, tolls, or invoices) will be settled on Real Rentals' regular monthly statements for ninety (90) days after termination. After that, either Party will pay any remaining amount within thirty (30) days of receiving an invoice.

## 16. Indemnification
**16.1 By the Owner.** The Owner will defend, indemnify, and hold harmless Real Rentals and its affiliates, owners, employees, and agents from claims, losses, and costs (including reasonable attorney's fees) arising from: (a) a breach of the Owner's representations or obligations; (b) any defect in a Vehicle's title, liens, or registration, or any undisclosed mechanical defect or recall; or (c) the Owner's own negligence or misconduct.
**16.2 By Real Rentals.** Real Rentals will defend, indemnify, and hold harmless the Owner from claims, losses, and costs (including reasonable attorney's fees) arising from Real Rentals' gross negligence or willful misconduct in managing a Vehicle, to the extent not paid by insurance. Real Rentals will also defend, indemnify, and hold harmless the Owner from third-party claims for bodily injury or property damage arising from Real Rentals staff's operation of a Vehicle while it is not on rent, to the extent not paid by insurance, except to the extent caused by the Owner's negligence or a defect the Owner failed to disclose.
**16.3 Renter Claims.** Claims arising from a Renter's use of a Vehicle are to be handled first through applicable insurance and the Renter's obligations to Real Rentals.

## 17. Independent Contractor; Not a Partnership
The Owner is an independent vehicle owner, and nothing in this Agreement creates a partnership, joint venture, or employment relationship between the Parties. Real Rentals manages the Vehicles as an independent contractor. Nothing in this Agreement creates a partnership, joint venture, employment, franchise, or agency relationship between the Parties for any tax or legal purpose, except Real Rentals' limited authority to act for the Owner to rent and manage the Vehicles as stated in this Agreement. Neither Party may bind the other except as this Agreement expressly allows. Real Rentals' management fee is compensation for services as an independent contractor, and the Owner's payout is rent, within the meaning of Section 620.8202(3)(c), Florida Statutes. The Parties do not co-own any business, property, or goodwill; the Owner has no interest in Real Rentals' business or any other vehicle; and neither Party will file a partnership tax return or take any tax position treating this Agreement as a partnership or joint venture.

## 18. Limitation of Liability
To the fullest extent the law allows: (a) neither Party is liable to the other for lost profits, lost income, loss of use, or indirect, incidental, special, consequential, or punitive damages; and (b) Real Rentals' total liability to the Owner for all claims related to this Agreement is limited to the greater of (i) the total amounts paid to the Owner under this Agreement in the three (3) months before the claim arose or (ii) $1,000. This Section does not limit liability for gross negligence or willful misconduct, the Owner's obligations under Section 13, or amounts payable under Section 16, including Real Rentals' obligations under the second sentence of Section 16.2.

## 19. General Terms
**19.1 Governing Law and Venue.** Florida law governs this Agreement. Any lawsuit related to this Agreement will be brought only in the state or federal courts for Hillsborough County, Florida, and each Party consents to those courts. The prevailing party in any dispute may recover reasonable attorney's fees and costs, including on appeal.
**19.2 Notices.** Notices must be in writing and sent by email with a copy by U.S. mail or courier to the addresses below (or updated in writing). Real Rentals: 19046 Bruce B Downs Blvd, STE B6 #890, Tampa, FL 33647; team@drivereal.com. Owner: the address and email on the signature page.
**19.3 Entire Agreement; Amendments.** This Agreement, with its Schedules, is the entire agreement between the Parties about its subject and replaces any prior discussions, website descriptions, or marketing materials. It may be changed only in a writing signed by both Parties. Adding a Vehicle requires a signed Schedule A for that Vehicle.
**19.4 Assignment.** The Owner may not assign this Agreement without Real Rentals' written consent. Real Rentals may assign it to an affiliate or to a successor to its rental business.
**19.5 Severability; Waiver.** If any part of this Agreement is unenforceable, the rest stays in effect. A Party's failure to enforce a term is not a waiver.
**19.6 Counterparts; E-Signatures.** This Agreement may be signed in counterparts and electronically, and electronic signatures are as binding as originals.
**19.7 Jury Trial Waiver.** EACH PARTY KNOWINGLY AND VOLUNTARILY WAIVES ANY RIGHT TO A JURY TRIAL IN ANY LAWSUIT OR DISPUTE RELATED TO THIS AGREEMENT. ANY SUCH LAWSUIT WILL BE TRIED BY A JUDGE IN THE STATE OR FEDERAL COURTS FOR HILLSBOROUGH COUNTY, FLORIDA.

## Signatures
Each Party has signed this Agreement as of the Effective Date.
|#32 Owner Details | Information
| Owner Name | {{owner_name}}
| Title (If An Entity) | {{owner_title}}
| Address | {{owner_address}}
| Email | {{owner_email}}
| Phone | {{owner_phone}}

%%SIGNATURES {{agreement_number}}%%

## Schedule A: Vehicle Information and Intake Condition
Complete one Schedule A for each Vehicle. Signed by both Parties at intake.
{{schedule_a}}

## Schedule B: Compensation Summary
|#32 Term | Agreed Amount / Rule
| Gross Rent | Rent belonging to the Owner, collected by Real Rentals as the Owner's manager (Section 5.1)
| Management fee | {{fee_pct}}% of Net Revenue (Gross Rent less Operating Expenses), for Real Rentals' management services (Section 5.1)
| Owner payout | Net Revenue less the management fee, which equals {{owner_pct}}% of Net Revenue (Section 5.1)
| Operating Expenses (deducted first) | Insurance (while rented and off-rental coverage), maintenance, repairs, tires, cleaning, towing, collections/recovery, deductibles, monthly GPS service, uncollectible tolls and citations (Section 1.5)
| What Gross Rent includes | Weekly rent, late fees, and damage waiver fees (Section 1.4). Excluded: taxes, unapplied deposits/reservation fees, forfeited reservation fees, admin and processing fees, refunds/chargebacks, pass-through tolls and citations; renter damage payments reduce repair cost
| Owner's own costs | Transport to Real Rentals (if needed); pre-onboarding inspection and repairs to pass; GPS install {{gps_install}} and removal {{gps_removal}} (flat); registration and tag renewals, paid directly (Sections 4.2 and 4.6)
| Payout frequency | Monthly, with itemized statement (Sections 5.3 and 5.4)
| Payout date | On or before the {{payout_day}} of the following month, cleared funds only (Section 5.3)
| Payout method | ACH (Section 5.3)
| Expense shortfall | Expenses Real Rentals advances carry forward and are recovered from future Gross Rent, not billed; if the Agreement ends with unrecovered advances, Real Rentals waives half and the Owner reimburses half within 30 days (Section 5.2)
| Repair approval threshold | {{repair_threshold}} per repair; safety/emergency repairs exempt; deemed approved after {{repair_days}} business days (Section 7.3)
| Deductibles | Net of renter recovery, an Operating Expense (Section 9.2)
| Downtime | No rent is earned while the Vehicle is not on rent (Section 5.5)
| Guaranteed minimum | None (Section 2.6)
| Minimum term and notice | {{min_term_days}} days from first rental; then {{notice_days}} days' written notice (Sections 14.1 and 14.2)
| Owner bank details | Provided separately in writing (not in this document)
`;
