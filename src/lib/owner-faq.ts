/**
 * Owner FAQ on /partners#faq.
 * The first eight question titles stay as they appear on the live page.
 * Four of those answers (payouts, maintenance, insurance, and pull-out)
 * were updated to the approved Nov 28 2026 wording. The other four first-eight
 * answers and the twelve later additions are unchanged.
 */
export type OwnerFaq = { q: string; a: string };

export const EXISTING_OWNER_FAQ_COUNT = 8;

export const OWNER_FAQS: OwnerFaq[] = [
  { q: "Do I keep the title to my vehicle?", a: "Yes. The title stays in your name at all times. We operate the vehicle on your behalf under a written management agreement." },
  { q: "How do payouts work?", a: "Compensation is a revenue share only. After operating expenses such as insurance and maintenance are deducted from rent collected, the remainder is split 50/50 between you and Real Rentals. Payouts are sent monthly with a statement showing what was collected and what was deducted. If the vehicle is down for maintenance or any other issue, there is no revenue to share for that time." },
  { q: "Who pays for maintenance and repairs?", a: "We coordinate maintenance and repairs. All expenses are shared 50/50 between you and Real Rentals before payout, and each one is itemized on your monthly statement. When the vehicle is down, there is no revenue to share for that time." },
  { q: "Is insurance included for my vehicle?", a: "Yes. Partner vehicles carry full coverage with rideshare, including liability and physical damage. Exact limits, deductibles, and terms are provided in writing in the management agreement and policy documents." },
  { q: "How do you screen the drivers?", a: "Every driver passes a background check, MVR review, ID verification, and platform eligibility check before they're placed in a vehicle." },
  { q: "What if a driver stops paying or disappears?", a: "Every car is GPS-tracked. We handle collections and, if needed, recover the vehicle ourselves." },
  { q: "Can I pull my car out of the program?", a: "Yes. If your vehicle is currently rented, we need 30 days' notice so we can move the driver into a comparable vehicle. If it is not rented, removal can happen quickly, though reasonable notice is still preferred. Removal of the GPS tracker and kill switch is $150." },
  { q: "Do I need to live in Tampa?", a: "No. Most owners are out-of-state. We handle all local operations, handoffs, inspections, and maintenance." },
  { q: "Do You Accept My Vehicle?", a: "We accept rideshare-eligible sedans, SUVs, and minivans that are 2015 or newer. There is no mileage cutoff. What matters is that the vehicle is reliable. Before it joins the fleet, you pay $100 for a mechanic inspection that confirms its condition." },
  { q: "Can I Enroll A Financed Vehicle?", a: "Yes. You keep ownership, even if there is a loan. You are responsible for getting written lender consent for this kind of rental use before we take the car in, and we will not start management until any required consents are in place." },
  { q: "Where Are Vehicles Managed?", a: "Vehicles are managed within our coverage areas, in the area where they will perform best. You do not need to live nearby. Many owners are out of state, and we handle local handoffs, inspections, and maintenance. If your vehicle needs to be brought to us, you cover the cost of transport." },
  { q: "What Does Fully Managed Include?", a: "You keep ownership and collect monthly payments. We run the rest: finding and screening drivers, collecting rent, setting up insurance, coordinating maintenance and claims, and recovering the vehicle if needed. We also install and monitor a GPS tracker and kill switch on every partner vehicle, and we manage that equipment centrally." },
  { q: "What Up-Front Costs Do I Pay?", a: "The only costs you pay out of pocket are transporting the vehicle to us if needed, a $100 vehicle inspection, $150 to install a GPS tracker and kill switch, and $150 to remove them when the vehicle leaves the program. Operating expenses such as insurance and maintenance are not extra bills to you. They are deducted from rent before the 50/50 split." },
  { q: "Is There A Fixed Monthly Payment?", a: "No. You collect monthly payments, but they are your share of the 50/50 split after expenses, not a fixed minimum or a guaranteed amount. Our program is revenue share only." },
  { q: "Are There Usage Limits?", a: "Our program runs on unlimited miles with no usage restrictions. If you need limited miles or any limitations, we may not be the best fit." },
  { q: "Can I Keep My Personal Insurance?", a: "While your vehicle is in our program, it is covered by the policy we set up, not your personal policy. If there is an accident, our policy is the one we use." },
  { q: "Who Handles Claims, Deductibles, And A Total Loss?", a: "We coordinate claims and keep you informed. Responsibility for deductibles, repairs, downtime, and a total-loss or non-return situation is set in writing in the management agreement and the applicable policy documents. If you have questions about a specific event, we will point you to those written terms." },
  { q: "What Documents Do I Need To Get Started?", a: "Start with year, make, model, current mileage, VIN, a few photos, title and lien status, and where the vehicle is now. After that review, we schedule the owner-paid inspection and, if the vehicle passes and we both want to move ahead, we send a management agreement before we take custody. The current vehicle registration comes with the car when you deliver it. You do not need to send it up front." },
  { q: "Can I See A Sample Agreement Or Earnings Examples?", a: "We send a sample management agreement after a vehicle passes review, not before. We do not post earnings examples, because results vary by vehicle, expenses, and downtime. We are glad to walk through how the split works. Final terms are the ones you sign." },
  { q: "How Long Until My Vehicle Starts Earning?", a: "Most vehicles are inspected, onboarded, and placed with a driver within one to two weeks of arriving in the fleet. Timing depends on inspection results, any repairs needed, and driver demand for that vehicle." },
];
