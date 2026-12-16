// Synthetic Accounting records for tests and the screenshot harness. No production data.
// Synthetic data only (no production records). Nov 2026, Eastern Time.
import { buildFixedCosts } from "../../src/lib/fixed-costs";
import { spanWindow, type OwnerCharge, type OwnerPnlDirectory } from "../../src/lib/owner-pnl";
const etMidnightUnix = (day: string) => spanWindow(day, day)?.gte ?? null;
import type { OwnerFeeTxn } from "../../src/lib/owner-pnl-fees";

export const NOW = new Date("2026-11-30T15:00:00Z");
export const TODAY = "2026-11-30";
const vid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const VEHICLES = [
  { n: 1, year: 2021, make: "Toyota", model: "Camry", plate: "CZO6DA", vin: "4T1B11HK5MU392223", unit: "101", weekly: 350, monthly: 1400 },
  { n: 2, year: 2020, make: "Honda", model: "Civic", plate: "BXR2210", vin: "2HGFC2F69LH118845", unit: "102", weekly: 375, monthly: null },
  { n: 3, year: 2019, make: "Hyundai", model: "Elantra", plate: "DKL4471", vin: "5NPD84LF9KH554210", unit: "103", weekly: 300, monthly: null },
  { n: 4, year: 2022, make: "Kia", model: "Forte", plate: "EFT9902", vin: "3KPF24AD1NE771100", unit: "104", weekly: 325, monthly: null },
  { n: 5, year: 2015, make: "Ford", model: "Fusion", plate: "GHJ1188", vin: "3FA6P0H75FR153036", unit: "105", weekly: 280, monthly: null },
  { n: 6, year: 2018, make: "Nissan", model: "Altima", plate: "JKL5521", vin: "1N4AL3AP8JC226611", unit: "106", weekly: 310, monthly: null },
].map((v) => ({ ...v, id: vid(v.n) }));

export const RENTERS = [
  { id: "10000000-0000-4000-8000-000000000001", app: "20000000-0000-4000-8000-000000000001", name: "Avery Stone", vehicle: 1 },
  { id: "10000000-0000-4000-8000-000000000002", app: "20000000-0000-4000-8000-000000000002", name: "Blake Moss", vehicle: 2 },
  { id: "10000000-0000-4000-8000-000000000003", app: "20000000-0000-4000-8000-000000000003", name: "Cara Lee", vehicle: 3 },
  { id: "10000000-0000-4000-8000-000000000004", app: "20000000-0000-4000-8000-000000000004", name: "Dante Ruiz", vehicle: 4 },
  { id: "10000000-0000-4000-8000-000000000005", app: "20000000-0000-4000-8000-000000000005", name: "Elena Park", vehicle: 6 },
];
const V = (n: number) => VEHICLES[n - 1]!.id;
const R = (n: number) => RENTERS[n - 1]!;

type Pay = OwnerPnlDirectory["payments"][number];
const payments: Pay[] = [];
const charges: OwnerCharge[] = [];
const fees: OwnerFeeTxn[] = [];
let seq = 0;
function stripeRent(renter: number, day: string, dollars: number) {
  const r = R(renter); seq++;
  const pi = `pi_syn${seq}`;
  payments.push({ id: `p${seq}`, vehicleId: V(r.vehicle), rentalId: `rent${renter}`, driverId: r.id, type: "rent", status: "paid", paymentMethod: "card", amount: dollars.toFixed(2), paidDate: day, paymentIntentId: pi, invoiceId: null, subscriptionId: null });
  const created = etMidnightUnix(day)! + 14 * 3600;
  charges.push({ id: `ch_syn${seq}`, paymentIntentId: pi, invoiceId: null, subscriptionId: null, customerId: null, amountCents: Math.round(dollars * 100), currency: "usd", succeeded: true, created, paymentIds: [`p${seq}`] });
  const fee = Math.round(dollars * 100 * 0.029) + 30;
  fees.push({ id: `txn_syn${seq}`, type: "charge", amount: Math.round(dollars * 100), fee, net: Math.round(dollars * 100) - fee, currency: "usd", created, source: `ch_syn${seq}` });
}
function recorded(renter: number | null, day: string, dollars: number, method: string, type = "rent") {
  seq++;
  const r = renter ? R(renter) : null;
  payments.push({ id: `p${seq}`, vehicleId: r ? V(r.vehicle) : null, rentalId: r ? `rent${renter}` : null, driverId: r?.id ?? null, type, status: "paid", paymentMethod: method, amount: dollars.toFixed(2), paidDate: day, paymentIntentId: null, invoiceId: null, subscriptionId: null });
}
for (const month of ["2026-09", "2026-10", "2026-11"]) {
  for (const d of ["03", "10", "17", "24"]) {
    stripeRent(1, `${month}-${d}`, 350);
    stripeRent(2, `${month}-${d}`, 375);
    recorded(3, `${month}-${d}`, 300, "cash_app");
    recorded(4, `${month}-${d}`, 325, "zelle");
  }
  recorded(5, `${month}-05`, 620, "venmo");
  recorded(5, `${month}-19`, 620, "wire");
}
recorded(3, "2026-11-12", 45, "cash", "late_fee");
// A damage charge, not a toll: toll and ticket money counts only our fee (lib/pass-through.ts), so a toll here would add $0.
recorded(4, "2026-11-14", 18.5, "other", "damage");
recorded(null, "2026-11-20", 60, "zelle");
recorded(1, "2026-11-02", 250, "cash", "deposit");
// An unmatched Stripe-method payment (no reference) and a Stripe charge naming no car.
payments.push({ id: "p-unmatched", vehicleId: V(2), rentalId: "rent2", driverId: R(2).id, type: "fee", status: "paid", paymentMethod: "card", amount: "35.00", paidDate: "2026-11-21", paymentIntentId: null, invoiceId: null, subscriptionId: null });
charges.push({ id: "ch_nocar", paymentIntentId: "pi_nocar", invoiceId: null, subscriptionId: null, customerId: null, amountCents: 9900, currency: "usd", succeeded: true, created: etMidnightUnix("2026-11-25")! + 3600 });

const CATS = ["repair", "maintenance", "tires", "cleaning", "fuel", "registration", "parking", "towing", "insurance", "other"];
const VENDORS = [
  { id: "30000000-0000-4000-8000-000000000001", name: "Pep Boys" },
  { id: "30000000-0000-4000-8000-000000000002", name: "Discount Tire" },
  { id: "30000000-0000-4000-8000-000000000003", name: "Sparkle Car Wash" },
  { id: "30000000-0000-4000-8000-000000000004", name: "Shell" },
  { id: "30000000-0000-4000-8000-000000000005", name: "Georgia DRIVES" },
];
export { VENDORS };
export type SynExpense = { id: string; vehicle_id: string; vendor_id: string | null; category: string; description: string; amount: number; incurred_on: string; payment_method: string | null; reference: string | null; notes: string | null; receipt_path: string | null; receipt_name: string | null; receipt_mime: string | null; is_recurring: boolean; rental_id: null; created_at: string };
const DESCS: Record<string, string> = { repair: "Brake Pads And Rotors", maintenance: "Oil Change", tires: "Two Front Tires", cleaning: "Interior Detail", fuel: "Fuel Top Off", registration: "Tag Renewal", parking: "Lot Storage", towing: "Tow To Shop", insurance: "Policy Adjustment", other: "Phone Mount" };
export const EXPENSES: SynExpense[] = [];
for (let i = 0; i < 48; i++) {
  const cat = CATS[i % CATS.length]!;
  const month = i < 16 ? "2026-09" : i < 32 ? "2026-10" : "2026-11";
  const day = String(1 + ((i * 7) % 28)).padStart(2, "0");
  const amount = [189.99, 42.5, 312, 85, 61.25, 118, 40, 145, 22.75, 19.99][i % 10]!;
  EXPENSES.push({
    id: `40000000-0000-4000-8000-${String(i + 1).padStart(12, "0")}`,
    vehicle_id: V(1 + (i % 6)),
    vendor_id: cat === "registration" ? VENDORS[4]!.id : cat === "tires" ? VENDORS[1]!.id : cat === "cleaning" ? VENDORS[2]!.id : cat === "fuel" ? VENDORS[3]!.id : i % 3 ? VENDORS[0]!.id : null,
    category: cat,
    description: DESCS[cat]!,
    amount,
    incurred_on: `${month}-${day}`,
    payment_method: ["card", "cash", "zelle", "ach"][i % 4]!,
    reference: i % 2 ? `INV-${4100 + i}` : null,
    notes: i % 5 === 0 ? "Paid At Counter" : null,
    receipt_path: i % 3 === 2 ? null : `syn/receipt-${i + 1}.${i % 2 ? "pdf" : "png"}`,
    receipt_name: i % 3 === 2 ? null : `receipt-${i + 1}.${i % 2 ? "pdf" : "png"}`,
    receipt_mime: i % 3 === 2 ? null : i % 2 ? "application/pdf" : "image/png",
    is_recurring: false,
    rental_id: null,
    created_at: `${month}-${day}T12:00:00Z`,
  });
}

export function directory(): OwnerPnlDirectory {
  return {
    payments,
    rentals: RENTERS.map((r, i) => ({ id: `rent${i + 1}`, vehicleId: V(r.vehicle), customerId: null, subscriptionId: null, driverId: r.id, applicationId: r.app, startDate: "2026-08-01", endDate: null, status: "active", depositHeld: i === 0, depositAmount: i === 0 ? "250.00" : "0", depositRefundAmount: "0", depositStatus: i === 0 ? "held" : "none" })),
    expenses: EXPENSES.map((e) => ({ id: e.id, vehicleId: e.vehicle_id, category: e.category, amount: e.amount.toFixed(2), incurredOn: e.incurred_on, maintenanceRecordId: null })),
    maintenance: [],
    refunds: [{ id: "rf1", amount: "50.00", status: "succeeded", createdAt: "2026-11-18T15:00:00Z", paymentIds: [payments.find((p) => p.paidDate === "2026-11-17" && p.driverId === R(3).id)!.id] }],
    vehicles: VEHICLES.map((v) => ({ id: v.id, year: v.year, make: v.make, model: v.model, licensePlate: v.plate })),
    people: RENTERS.map((r) => ({ driverId: r.id, name: r.name })),
    purchases: VEHICLES.map((v) => ({ vehicleId: v.id, priceCents: 1_200_000 })),
  };
}
export const CHARGES = charges;
export const FEES = fees;

const fcVehicles = VEHICLES.map((v) => ({ id: v.id, year: v.year, make: v.make, model: v.model, license_plate: v.plate, vin: v.vin, status: RENTERS.some((r) => r.vehicle === v.n) ? "rented" : "available", archived_at: null, weekly_rate: v.weekly, monthly_rate: v.monthly, unit_number: v.unit }));
const fcRentals = RENTERS.map((r, i) => ({ id: `rent${i + 1}`, vehicle_id: V(r.vehicle), status: "active", renter: r.name, weekly_rate: VEHICLES[r.vehicle - 1]!.weekly }));
let itemN = 0;
const I = (o: any) => ({ id: `fc-${++itemN}`, vehicle_id: null, rental_id: null, label: null, provider: null, frequency: "monthly", next_due_on: "2026-12-05", active: true, notes: null, ...o });
const items = [
  I({ kind: "insurance", scope: "fleet", amount: 1100, label: "Commercial Policy" }),
  I({ kind: "gps", scope: "default", amount: 13.95 }),
  I({ kind: "gps", scope: "fleet", amount: 27.9, label: "Spare Trackers" }),
  ...fcRentals.slice(0, 4).map((r, i) => I({ kind: "insurance", scope: "rental", rental_id: r.id, vehicle_id: r.vehicle_id, amount: 110 + i * 10 })),
];
export function fixedReport() {
  return buildFixedCosts({ today: TODAY, vehicles: fcVehicles as any, rentals: fcRentals as any, items: items as any, overrides: {} });
}
export function fixedBasis() {
  const report = fixedReport();
  return { since: "2026-09-01", cars: report.cars, spareMonthly: report.totals.spareMonthly };
}

export const REIMBURSEMENTS = [
  { id: "r-1", app: 3, vehicle: 3, paid_on: "2026-11-08", amount: 150, method: "zelle", reason: "lost_revenue", reference: "ZL-88213", notes: "Car Down Two Days For Brakes", receipt: true },
  { id: "r-2", app: 1, vehicle: 1, paid_on: "2026-11-15", amount: 42.6, method: "cash_app", reason: "out_of_pocket", reference: "CA-1042", notes: "Paid For Wiper Blades", receipt: true },
  { id: "r-3", app: 4, vehicle: 4, paid_on: "2026-11-22", amount: 75, method: "venmo", reason: "overpayment", reference: null, notes: null, receipt: false },
  { id: "r-4", app: 2, vehicle: 2, paid_on: "2026-10-30", amount: 25, method: "cash", reason: "goodwill", reference: null, notes: "Late Pickup", receipt: false },
];
