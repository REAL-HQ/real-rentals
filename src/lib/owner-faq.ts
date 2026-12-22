/**
 * Owner FAQ on /owners#faq.
 * The first eight question titles stay as they appear on the live page.
 * Public answers stay general: no prices, no kill switch, and no claim
 * that most owners live out of state. Details that belong in a partner
 * conversation are left out of this page.
 */
export type OwnerFaq = { q: string; a: string };

export const EXISTING_OWNER_FAQ_COUNT = 8;

export const OWNER_FAQS: OwnerFaq[] = [
  { q: "Do I keep the title to my vehicle?", a: "Yes. The title stays in your name at all times. We operate the vehicle on your behalf under a written management agreement." },
  { q: "How do payouts work?", a: "Our only pay is a management fee. After operating expenses such as insurance and maintenance are deducted from rent collected, the remainder is split 50/50. Your half is paid to you, and our half is our management fee. Payouts are sent monthly with a statement showing what was collected and what was deducted. If the vehicle is down for maintenance or any other issue, there is no revenue to share for that time." },
  { q: "Who pays for maintenance and repairs?", a: "We coordinate maintenance and repairs. All expenses are shared 50/50 between you and Real Rentals before payout, and each one is itemized on your monthly statement. When the vehicle is down, there is no revenue to share for that time." },
  { q: "Is insurance included for my vehicle?", a: "Yes. Vehicles in our program carry full coverage with rideshare, including liability and physical damage, while your car is rented. Coverage details are provided in writing." },
  { q: "How do you screen the drivers?", a: "We carefully screen every driver before they're placed in a vehicle." },
  { q: "What if a driver stops paying or disappears?", a: "We handle it, including collections and, if needed, recovery of the vehicle." },
  { q: "Can I pull my car out of the program?", a: "Yes. Each vehicle has a 90-day minimum term from its first rental. After that, either of us can end it with at least 30 days' written notice." },
  { q: "Do I need to live in Tampa?", a: "No. Most of our owners are not local. We handle all local operations, handoffs, inspections, and maintenance." },
  { q: "Do You Accept My Vehicle?", a: "We accept rideshare-eligible sedans, SUVs, and minivans that are 2015 or newer. There is no mileage cutoff. What matters is that the vehicle is reliable. Before it joins the fleet, you pay for a mechanic inspection that confirms its condition." },
  { q: "Can I Enroll A Financed Vehicle?", a: "Yes. You keep ownership, even if there is a loan. You are responsible for getting written lender consent for this kind of rental use before we take the car in, and we will not start management until any required consents are in place." },
  { q: "Where Are Vehicles Managed?", a: "Vehicles are managed within our coverage areas, in the area where they will perform best. You do not need to live nearby. Most of our owners are not local, and we handle local handoffs, inspections, and maintenance. If your vehicle needs to be brought to us, you cover the cost of transport." },
  { q: "What Does Fully Managed Include?", a: "You keep ownership and collect monthly payments. We run the rest: finding and screening drivers, collecting rent, setting up insurance, coordinating maintenance and claims, and recovering the vehicle if needed. We also oversee owner vehicles while they are in the fleet." },
  { q: "What Up-Front Costs Do I Pay?", a: "The only costs you pay out of pocket are transporting the vehicle to us if needed, a vehicle inspection, and fleet equipment setup and removal. Operating expenses such as insurance and maintenance are not extra bills to you. They are deducted from rent before the 50/50 split." },
  { q: "Is There A Fixed Monthly Payment?", a: "No. You collect monthly payments, but they are your share of the 50/50 split after expenses, not a fixed minimum or a guaranteed amount. Our only pay is our management fee, which is our half of what is left after expenses." },
  { q: "Are There Usage Limits?", a: "Our program runs on unlimited miles with no usage restrictions. If you need limited miles or any limitations, we may not be the best fit." },
  { q: "Can I Keep My Personal Insurance?", a: "You keep the minimum coverage Florida requires to keep the vehicle registered, in your own name, unless we confirm in writing that you may be named on our coverage instead. We do not use your personal policy for claims. Coverage for the vehicle while it is in the program is set up by us." },
  { q: "Who Handles Claims, Deductibles, And A Total Loss?", a: "We coordinate claims and keep you informed. Responsibility for deductibles, repairs, downtime, and a total-loss or non-return situation is provided in writing. If you have questions about a specific event, we will point you to those written terms." },
  { q: "What Documents Do I Need To Get Started?", a: "Start with year, make, model, current mileage, VIN, a few photos, title and lien status, and where the vehicle is now. After that review, we schedule the owner-paid inspection and, if the vehicle passes and we both want to move ahead, we send a management agreement before we take custody." },
  { q: "Can I See A Sample Agreement Or Earnings Examples?", a: "We send a sample management agreement after a vehicle passes review, not before. We do not post earnings examples, because results vary by vehicle, expenses, and downtime. We are glad to walk through how the split works. Final terms are the ones you sign." },
  { q: "How Long Until My Vehicle Starts Earning?", a: "Most vehicles are inspected, onboarded, and placed with a driver within one to two weeks of arriving in the fleet. Timing depends on inspection results, any repairs needed, and driver demand for that vehicle." },
];
