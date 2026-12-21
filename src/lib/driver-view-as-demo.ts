// Sample data for the Demo Driver in staff View As. Pure and client-safe.
// Every value here is made up: no real renter, car, plate, VIN or contact.
// Dates are relative to "now" so due dates always look current.
import type {
  DriverDashboard,
  DriverDocument,
  DriverIssue,
  DriverPicture,
  DriverProfile,
  DriverReferral,
  DriverRentalHistoryItem,
  MyPaymentBanner,
} from "@/lib/portal.functions";
import type { TollCharge } from "@/lib/charges.functions";
import type { RentalBilling } from "@/lib/rental-payments.functions";
import { buildPortalPaymentHistory, type PortalPaymentHistory } from "@/lib/portal-payment-history";
import type { RenterPortalSummary, RenterVendor, VendorView } from "@/lib/renter-portal";
import type { DriverStaffAlbum } from "@/lib/driver-staff-photos";
import type { RenterAddDriverState } from "@/lib/add-driver-requests.server";
import type { VaultDocument } from "@/lib/documents.functions";
import type { getMyAgreements } from "@/lib/agreements.functions";
import type { PartnerFinancials, PartnerPortalData } from "@/lib/partner-portal.functions";
import type { PartnerInbox } from "@/lib/partner-inbox";
import { partnerSections } from "@/lib/partner-portal";
import { DEMO_SONATA_SUBMISSION_ID, DEMO_VEHICLE_PHOTOS } from "@/lib/demo-vehicle-photos";
import { driverBalanceSummary, type DriverBalanceSummary } from "@/lib/driver-balance";

type MyAgreements = Awaited<ReturnType<typeof getMyAgreements>>;

export type DemoPortal = {
  dashboard: DriverDashboard;
  rentalHistory: DriverRentalHistoryItem[];
  documents: DriverDocument[];
  vault: { applicationId: string | null; documents: VaultDocument[] };
  agreements: MyAgreements;
  issues: DriverIssue[];
  referrals: DriverReferral[];
  profile: DriverProfile;
  pictures: DriverPicture[];
  staffPhotos: DriverStaffAlbum;
  paymentBanner: MyPaymentBanner;
  charges: TollCharge[];
  billing: RentalBilling;
  paymentHistory: PortalPaymentHistory;
  renterPortal: RenterPortalSummary;
  vendors: { vendors: RenterVendor[]; view: VendorView | null };
  addDriver: RenterAddDriverState;
  checkoutInspection: null;
  conditionMedia: [];
  partnerPortal: PartnerPortalData;
  partnerFinancials: PartnerFinancials;
  partnerInbox: PartnerInbox;
};

/** Fixed, obviously fake ids so nothing can match a real row. */
export const DEMO_IDS = {
  driver: "00000000-0000-4000-8000-00000000d001",
  application: "00000000-0000-4000-8000-00000000d002",
  rental: "00000000-0000-4000-8000-00000000d003",
  vehicle: "00000000-0000-4000-8000-00000000d004",
} as const;

export const DEMO_DRIVER_NAME = "Demo Driver";
export const DEMO_PLATE = "DEMO123";
export const DEMO_VIN_LAST6 = "000123";
export const DEMO_EMAIL = "demo.driver@example.com";

/** YYYY-MM-DD for a New York calendar day, `days` from now. */
export function demoDay(now: Date, days: number): string {
  const base = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const [y, m, d] = base.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + days, 12));
  return t.toISOString().slice(0, 10);
}
const at = (now: Date, days: number, time = "14:00:00") => `${demoDay(now, days)}T${time}.000Z`;

/** A plain sample card drawn as an image, so the preview and the arrows have something to show. */
function sampleFile(title: string, note: string): string {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500">' +
    '<rect width="800" height="500" fill="#F4F4F6"/><rect x="40" y="40" width="720" height="420" rx="24" fill="#FFFFFF" stroke="#DEDEE3" stroke-width="3"/>' +
    '<rect x="80" y="90" width="160" height="200" rx="12" fill="#EDEDF0"/>' +
    `<text x="280" y="140" font-family="Arial, sans-serif" font-size="34" font-weight="700" fill="#111114">${title}</text>` +
    `<text x="280" y="190" font-family="Arial, sans-serif" font-size="22" fill="#55555E">${note}</text>` +
    '<rect x="280" y="230" width="380" height="14" rx="7" fill="#EDEDF0"/><rect x="280" y="266" width="300" height="14" rx="7" fill="#EDEDF0"/>' +
    '<text x="80" y="420" font-family="Arial, sans-serif" font-size="20" fill="#A0A0A8">Sample file for the Demo Driver</text></svg>';
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

const doc = (
  now: Date,
  id: string,
  category: string,
  label: string,
  days: number,
  expires: number | null,
  opts: { current?: boolean; note?: string } = {},
): VaultDocument => ({
  id: `00000000-0000-4000-8000-0000000d0${id}`,
  category,
  label,
  file_name: `${label.replace(/\s+/g, "-").toLowerCase()}.svg`,
  mime_type: "image/svg+xml",
  size_bytes: 182_000,
  expires_at: expires == null ? null : demoDay(now, expires),
  is_current: opts.current ?? true,
  visibility: ["driver", "staff"],
  uploaded_by_role: "driver",
  created_at: at(now, days),
  // A drawn sample card, so the preview and the arrows work in the Demo Driver.
  url: sampleFile(label, opts.note ?? "Sample document"),
  review_status: "verified",
  review_note: null,
  reviewed_at: at(now, days + 1),
  signed_agreement: false,
});

const DEMO_AGREEMENT_BODY = [
  "Sample Rental Agreement",
  "",
  "This is sample text so you can see how agreements look in the Driver Portal.",
  "A real driver sees their own agreement here, with their name, car and rate.",
  "",
  "Vehicle: 2022 Toyota Camry, Plate DEMO123, VIN ending 000123",
  "Weekly Rate: $375.00",
  "Reservation Fee: $50.00",
].join("\n");

/**
 * Sample home balance. A settled row (balance 0) and a zeroed failed fee stay
 * out. The late fee and toll are open. The Reservation Fee credit is 10 days old.
 */
function demoBalance(now: Date): DriverBalanceSummary {
  const today = demoDay(now, 0);
  return driverBalanceSummary({
    today,
    now,
    rental: {
      id: DEMO_IDS.rental,
      status: "active",
      startDate: demoDay(now, -42),
      weeklyRate: 375,
      nextPaymentDue: demoDay(now, 3),
    },
    payments: [
      { id: "00000000-0000-4000-8000-0000000d0801", rentalId: DEMO_IDS.rental, type: "rent", status: "paid", amount: 375, balanceDue: 0, dueDate: demoDay(now, -7), paidDate: demoDay(now, -7) },
      { id: "00000000-0000-4000-8000-0000000d0802", rentalId: DEMO_IDS.rental, type: "fee", status: "failed", amount: 40, balanceDue: 0, dueDate: demoDay(now, -2) },
      { id: "00000000-0000-4000-8000-0000000d0803", rentalId: DEMO_IDS.rental, type: "late_fee", status: "unpaid", amount: 25, balanceDue: 25, dueDate: demoDay(now, -1) },
      { id: "00000000-0000-4000-8000-0000000d0804", rentalId: DEMO_IDS.rental, type: "toll", status: "unpaid", amount: 18, balanceDue: 18, dueDate: demoDay(now, -3) },
    ],
    credits: [
      {
        id: "00000000-0000-4000-8000-0000000d0805",
        amount: 50,
        status: "available",
        paidAt: at(now, -10),
        reason: "Reservation Fee",
      },
    ],
  });
}

export function buildDemoPortal(now: Date = new Date()): DemoPortal {
  const start = demoDay(now, -42);
  const nextDue = demoDay(now, 3);
  const balance = demoBalance(now);
  const vehicle: DriverDashboard["vehicle"] = {
    id: DEMO_IDS.vehicle,
    year: 2022,
    make: "Toyota",
    model: "Camry",
    trim: "SE",
    color: "Silver",
    photo: DEMO_VEHICLE_PHOTOS.camrySeSilver,
    plate: DEMO_PLATE,
    vin_last6: DEMO_VIN_LAST6,
    status: "rented",
  };
  const weekly = 375;
  const docs = [
    doc(now, "101", "license_front", "Driver License Front", -50, 900, { note: "Newest upload" }),
    doc(now, "106", "license_front", "Driver License Front Earlier", -400, -30, { current: false, note: "Earlier upload" }),
    doc(now, "102", "insurance", "Insurance Card", -45, 20),
    doc(now, "104", "gig_profile", "Gig Profile", -50, null),
    doc(now, "105", "income", "Income Proof", -50, null, { note: "Newest upload" }),
    doc(now, "107", "income", "Income Proof Earlier", -80, null, { note: "Earlier upload" }),
    doc(now, "108", "rental_application", "Rental Application", -60, null),
    doc(now, "109", "agreement", "Rental Agreement", -43, null),
  ];
  return {
    dashboard: {
      applicationStatus: "active",
      rental: {
        id: DEMO_IDS.rental,
        weekly_rate: weekly,
        deposit_amount: null,
        deposit_held: null,
        next_payment_due: nextDue,
        next_due: { date: nextDue, amount: weekly },
        owed_now: 0,
        start_date: start,
        status: "active",
        weeks_rented: 6,
      },
      balance,
      vehicle,
      payments: [0, 1, 2, 3].map((i) => ({
        id: `00000000-0000-4000-8000-0000000e${String(i).padStart(4, "0")}`,
        paid_date: demoDay(now, -4 - i * 7),
        due_date: demoDay(now, -4 - i * 7),
        amount: weekly,
        type: "rent",
        status: "paid",
      })),
      maintenance: [
        { id: "00000000-0000-4000-8000-0000000f0001", item: "Oil Change", status: "scheduled", due_date: demoDay(now, 12), category: "service" },
        { id: "00000000-0000-4000-8000-0000000f0002", item: "Tire Rotation", status: "completed", due_date: demoDay(now, -20), category: "service" },
      ],
      notifications: [
        { id: "00000000-0000-4000-8000-0000000a0001", title: "Payment Received", body: `Thanks, we received your $${weekly}.00 payment.`, kind: "payment", read: true, created_at: at(now, -4) },
      ],
      shops: [
        { id: "00000000-0000-4000-8000-0000000b0001", name: "Sample Auto Care", address: "100 Main St, Sample City", phone: null, services: ["Oil Change", "Tires"] },
      ],
    },
    rentalHistory: [
      {
        id: DEMO_IDS.rental,
        status: "active",
        phase: "Active",
        start_date: start,
        end_date: null,
        open_ended: true,
        weekly_rate: weekly,
        vehicle: { year: 2022, make: "Toyota", model: "Camry", trim: "SE", color: "Silver", plate: DEMO_PLATE, photo: DEMO_VEHICLE_PHOTOS.camrySeSilver },
        agreement: { id: "00000000-0000-4000-8000-0000000c0001", status: "signed", signed_at: at(now, -43) },
      },
    ],
    documents: docs.map((d) => ({ ...d, kind: d.category, notes: null })),
    vault: { applicationId: DEMO_IDS.application, documents: docs },
    agreements: [
      {
        id: "00000000-0000-4000-8000-0000000c0002",
        title: "Sample Agreement Update",
        status: "sent",
        signed_at: null,
        sent_at: at(now, -1),
        body: DEMO_AGREEMENT_BODY,
        document_id: null,
        smsConsentNeeded: false,
        source: "template",
        source_pdf: null,
      },
    ],
    issues: [
      { id: "00000000-0000-4000-8000-0000000d0201", title: "Check Engine Light", body: "Light came on this morning. Car drives fine.", kind: "maintenance", severity: "low", status: "resolved", created_at: at(now, -18) },
    ],
    referrals: [
      { id: "00000000-0000-4000-8000-0000000d0301", referred_email: "friend@example.com", reward_amount: 100, status: "pending", created_at: at(now, -9) },
    ],
    profile: {
      full_name: DEMO_DRIVER_NAME,
      email: DEMO_EMAIL,
      phone: null,
      city: "Sample City",
      address: "100 Sample Ave",
      state: "NJ",
      zip: "00000",
      sms_consent: true,
      status: "active",
      applied_at: at(now, -60),
      account_email: DEMO_EMAIL,
    },
    pictures: [],
    staffPhotos: { rentals: [] },
    paymentBanner: { active: true, weeklyRate: weekly, nextPaymentDue: nextDue },
    charges: [
      {
        id: "00000000-0000-4000-8000-0000000d0401",
        vehicle_id: DEMO_IDS.vehicle,
        rental_id: DEMO_IDS.rental,
        application_id: DEMO_IDS.application,
        charge_type: "toll",
        occurred_at: at(now, -6),
        amount: 6.5,
        admin_fee: 0,
        agency: "Sample Toll Road",
        location: "Exit 10",
        reference_number: "DEMO-0001",
        status: "paid",
        source: "manual",
        payment_id: null,
        notes: null,
        created_at: at(now, -5),
      },
    ],
    billing: {
      rentalId: DEMO_IDS.rental,
      weeklyRate: weekly,
      dailyRate: null,
      autopayActive: true,
      paymentStatus: "current",
      card: { brand: "Visa", last4: "4242", expMonth: 12, expYear: 2029 },
      nextChargeDate: nextDue,
      outstandingCents: 0,
      processing: false,
    },
    // Built through the real portal builder so demo rows match the live card:
    // every payments row is a charge, and a paid row with a verified source is
    // also a payment with the same id.
    paymentHistory: buildPortalPaymentHistory({
      driverName: DEMO_DRIVER_NAME,
      truncated: false,
      rows: [
        { id: "00000000-0000-4000-8000-0000000d0501", type: "rent", status: "upcoming", amount: weekly, balance_due: 0, net_collected: null, refunded_amount: 0, due_date: nextDue, paid_date: null, created_at: at(now, -1), payment_method: null },
        ...[0, 1, 2, 3].map((i) => ({
          id: `00000000-0000-4000-8000-0000000d06${String(i).padStart(2, "0")}`,
          type: "rent",
          status: "paid",
          amount: weekly,
          balance_due: 0,
          net_collected: weekly,
          refunded_amount: 0,
          due_date: demoDay(now, -4 - i * 7),
          paid_date: demoDay(now, -4 - i * 7),
          created_at: at(now, -11 - i * 7),
          payment_method: "card",
          stripe_payment_intent_id: `pi_demo_${i}`,
        })),
        { id: "00000000-0000-4000-8000-0000000d0699", type: "fee", reason: "reservation_fee", status: "paid", amount: 50, balance_due: 0, net_collected: 50, refunded_amount: 0, due_date: demoDay(now, -44), paid_date: demoDay(now, -44), created_at: at(now, -44), payment_method: "card", stripe_payment_intent_id: "pi_demo_fee" },
      ],
    }),
    renterPortal: {
      stage: "active",
      rentalId: DEMO_IDS.rental,
      plate: DEMO_PLATE,
      plateState: "NJ",
      vin: "1DEMO00000D000123",
      returnedOn: null,
      registration: { state: "NJ", number: "DEMO-REG", expiresOn: demoDay(now, 200), files: [] },
      insurance: [
        { id: "00000000-0000-4000-8000-0000000d0701", label: "Insurance Card", expiresOn: demoDay(now, 140), reviewStatus: "verified", isCurrent: true, uploadedAt: at(now, -45) },
      ],
      photos: [],
      receipts: [],
    },
    vendors: {
      vendors: [
        { id: "00000000-0000-4000-8000-0000000d0801", category: "mechanic", name: "Sample Auto Care", phone: null, website: null, address: "100 Main St, Sample City", notes: "Sample vendor", logo_url: null, sort_order: 1, is_active: true },
        { id: "00000000-0000-4000-8000-0000000d0802", category: "tire_shop", name: "Sample Tire Shop", phone: null, website: null, address: "200 Main St, Sample City", notes: null, logo_url: null, sort_order: 2, is_active: true },
      ],
      view: "grid",
    },
    addDriver: { enabled: false, canRequest: false, blocked: null, mainAddress: null, requests: [] },
    checkoutInspection: null,
    conditionMedia: [],
    ...buildDemoPartner(now),
  };
}

export const DEMO_PARTNER_NAME = "Demo Owner";

/** Sample Partner Portal: two cars, a submission, earnings, expenses and a paid payout. */
/** Sample Inbox for the Demo Partner: two notes from Real Rentals and one alert. All made up. */
export function demoPartnerInbox(now: Date = new Date()): PartnerInbox {
  return {
    unavailable: false,
    messages: [
      {
        id: "00000000-0000-4000-8000-0000000e1051",
        subject: "Payout Sent",
        body: "Your payout for last month was sent. You can see the amounts and the receipt under Payments in your portal.",
        channel: "email",
        from: "Real Rentals",
        at: at(now, -5),
      },
      {
        id: "00000000-0000-4000-8000-0000000e1052",
        subject: "Welcome To The Program",
        body: "Welcome aboard. We handle renters, payments and maintenance. You will always see when a vehicle is rented and what it earned.",
        channel: "email",
        from: "Real Rentals",
        at: at(now, -40),
      },
    ],
    notifications: [
      {
        id: "00000000-0000-4000-8000-0000000e1061",
        kind: "info",
        title: "Sample Alert",
        body: "Alerts about your vehicles and payouts show here.",
        at: at(now, -2),
        read: false,
      },
    ],
  };
}

export function buildDemoPartner(now: Date = new Date()): { partnerPortal: PartnerPortalData; partnerFinancials: PartnerFinancials; partnerInbox: PartnerInbox } {
  const month = (back: number) => {
    const [y, m] = demoDay(now, 0).split("-").map(Number);
    const d = new Date(Date.UTC(y, m - 1 - back, 15));
    return d.toISOString().slice(0, 7);
  };
  const lastMonthStart = `${month(1)}-01`;
  const lastMonthEnd = demoDay(new Date(`${month(0)}-01T17:00:00Z`), -1);
  const carA = "00000000-0000-4000-8000-0000000e1001";
  const carB = "00000000-0000-4000-8000-0000000e1002";
  const partnerPortal: PartnerPortalData = {
    partner: {
      id: "00000000-0000-4000-8000-0000000e1000",
      name: DEMO_PARTNER_NAME,
      email: "demo.partner@example.com",
      phone: "",
      businessName: "Demo Fleet",
      address: { line1: "100 Sample Ave", line2: null, city: "Sample City", state: "NJ", postalCode: "00000" },
      status: "active",
      splitPct: 50,
      smsConsent: false,
      notifyRentals: true,
      payoutsEnabled: false,
      payoutSetupStarted: false,
    },
    sections: partnerSections("active"),
    vehicles: [
      {
        id: carA, label: "2022 Toyota Camry SE", year: 2022, make: "Toyota", model: "Camry", trim: "SE", color: "Silver",
        vin: "1DEMO00000P000001", plate: "DEMO01", status: "rented", statusLabel: "Rented", weeklyRate: 375,
        photoPath: DEMO_VEHICLE_PHOTOS.camrySeSilver,
        rentals: [{ start: demoDay(now, -42), end: null, active: true }, { start: demoDay(now, -120), end: demoDay(now, -60), active: false }],
      },
      {
        id: carB, label: "2020 Honda Accord EX", year: 2020, make: "Honda", model: "Accord", trim: "EX", color: "White",
        vin: "1DEMO00000P000002", plate: "DEMO02", status: "listed", statusLabel: "Listed, Awaiting Renter", weeklyRate: 350,
        photoPath: DEMO_VEHICLE_PHOTOS.accordWhite, rentals: [],
      },
    ],
    submissions: [
      { id: DEMO_SONATA_SUBMISSION_ID, createdAt: demoDay(now, -8), label: "2021 Hyundai Sonata SEL", vin: "1DEMO00000P000003", status: "under_review", photoCount: 1, hasRegistration: true, photoUrl: DEMO_VEHICLE_PHOTOS.sonata },
    ],
  };
  const partnerFinancials: PartnerFinancials = {
    splitPct: 50,
    feePct: 50,
    months: [
      { month: month(0), grossRent: 1500, partnerShare: 750, expenses: 120, partnerExpenseShare: 60, net: 690, feeAmount: 750 },
      { month: month(1), grossRent: 1500, partnerShare: 750, expenses: 80, partnerExpenseShare: 40, net: 710, feeAmount: 750 },
      { month: month(2), grossRent: 1125, partnerShare: 562.5, expenses: 0, partnerExpenseShare: 0, net: 562.5, feeAmount: 562.5 },
    ],
    expenses: [
      { id: "00000000-0000-4000-8000-0000000e1042", vehicleId: carA, date: `${month(0)}-02`, category: "insurance", label: "Program Coverage", amount: 120, vehicleLabel: "2022 Toyota Camry SE", hasReceipt: true, previewUrl: "/preview/receipt-coverage.svg" },
      { id: "00000000-0000-4000-8000-0000000e1041", vehicleId: carA, date: `${month(1)}-12`, category: "maintenance", label: "Oil Change", amount: 80, vehicleLabel: "2022 Toyota Camry SE", hasReceipt: true, previewUrl: "/preview/receipt-oil.svg" },
    ],
    payouts: [
      {
        id: "00000000-0000-4000-8000-0000000e1031",
        periodStart: lastMonthStart,
        periodEnd: lastMonthEnd,
        grossRent: 1500,
        partnerShare: 750,
        expenses: 40,
        net: 710,
        status: "paid",
        paidAt: demoDay(new Date(`${month(0)}-05T17:00:00Z`), 0),
        method: "ach",
        hasReceipt: true,
        vehicleEarnings: [
          {
            vehicleId: carA,
            label: "2022 Toyota Camry SE",
            plate: "DEMO01",
            vin: "1DEMO00000P000001",
            grossRent: 1500,
            ownerShare: 750,
          },
        ],
        expenseItems: [
          { id: "00000000-0000-4000-8000-0000000e1041", vehicleId: carA, date: `${month(1)}-12`, category: "maintenance", label: "Oil Change", amount: 80, vehicleLabel: "2022 Toyota Camry SE" },
        ],
      },
    ],
  };
  return { partnerPortal, partnerFinancials, partnerInbox: demoPartnerInbox(now) };
}
