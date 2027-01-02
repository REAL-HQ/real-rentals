// Back Office → Settings → Automations: the catalog of every automated email
// and text the app can send on its own. Client-safe: names, copy and the one
// parse rule for the on/off setting. No secrets, no sending.
//
// How a switch works (see automation-controls.server.ts):
//   * Stored in public.app_settings under AUTOMATION_CONTROLS_KEY as
//     { off: { <key>: { at, by } } }. No row, or a key not listed, is ON —
//     today's behaviour, so installing this changes nothing until an Owner
//     turns something off.
//   * If the row cannot be read or is malformed, catalogued sends are HELD
//     (not sent, recorded as failed "Held: ..."), never sent as if on.
//   * The switch is checked at dispatch time inside sendEmail (by the
//     email's tracked workflow name) and again by the cron routes before they
//     record a reminder, so OFF means nothing is sent or logged as sent.
//   * Turning something back ON never replays what was skipped: the payment
//     reminders send only the stage owed today, recovery emails only reach
//     drafts still inside their 24h / 72h window (max 10 per hour), and the
//     applicant workflow only enrolls applications submitted after it is on.
//
// Some entries use an existing control instead of this setting, so there is
// one switch per thing: the New Applicant Follow-Up workflow uses
// automation_workflows.is_active, and the lead alerts use the
// notifications.alert_on_new / alert_on_complete fields Settings already had.

import { CAR_TAKEN_SMS_PREVIEWS } from "@/lib/first-to-pay";
import { WAITLIST_CAR_AVAILABLE_SMS_PREVIEWS } from "@/lib/waitlist-texts";

export const AUTOMATION_CONTROLS_KEY = "automation_controls";

export type AutomationAudience = "Applicants" | "Renters" | "Owners" | "Team";
export type AutomationChannel = "Email" | "SMS";

/** Where the on/off switch lives. "code" means it cannot be turned on from the back office. */
export type AutomationControl =
  | { kind: "setting" }
  | { kind: "workflow"; trigger: string }
  | { kind: "notifications"; field: "alert_on_new" | "alert_on_complete" }
  | { kind: "code"; reason: string };

export type AutomationDef = {
  key: string;
  title: string;
  audience: AutomationAudience;
  channels: AutomationChannel[];
  /** Plain-language trigger. */
  trigger: string;
  /** Plain-language cadence. */
  cadence: string;
  /** email_deliveries.workflow names this entry sends (and is gated by). */
  emailWorkflows: string[];
  /** cron.job name that drives it, when it is scheduled. */
  cronJob?: string;
  control: AutomationControl;
  /** Template previews rendered with sample data (see previewAutomationTemplate). */
  previews: string[];
  /** Plain SMS texts shown on the card as they will be sent (client-safe, nothing rendered server-side). */
  smsPreviews?: { label: string; body: string }[];
  note?: string;
  /**
   * false = OFF until an Owner turns it on. Used for sends that have never
   * actually gone out (their daily job has always failed), so fixing that job
   * cannot start them by surprise.
   */
  defaultOn?: false;
};

export const AUTOMATIONS: AutomationDef[] = [
  {
    key: "new_applicant_followup",
    title: "New Applicant Follow-Up",
    audience: "Applicants",
    channels: ["SMS", "Email"],
    trigger: "Someone completes an application.",
    cadence: "Steps as set in the workflow below. Stops when they reply or are approved, rejected or active.",
    emailWorkflows: [],
    cronJob: "automations-every-5-min",
    control: { kind: "workflow", trigger: "application_submitted" },
    previews: [],
    note: "Only applications submitted after it is turned on are enrolled. Texts need SMS consent and respect STOP and quiet hours (9 PM–8 AM ET).",
  },
  {
    key: "step1_thank_you_email",
    title: "Step 1 Thank-You Email",
    audience: "Applicants",
    channels: ["Email"],
    trigger: "Someone sends Step 1 of a new application (a new lead, not a returning one).",
    cadence: "Once per new application, right after Step 1, from team@drivereal.com.",
    emailWorkflows: ["application_step1_thank_you"],
    control: { kind: "setting" },
    previews: ["step1_thank_you"],
    defaultOn: false,
    note: "Off until turned on. Explains Step 2, what to have ready and why, with a Continue to Step 2 link. When it goes out, the follow-up's 5-minute welcome email is skipped for that applicant (within 24 hours) so nobody gets two; the follow-up texts and later emails are unchanged. Never names the insurance company.",
  },
  {
    key: "missing_items_outreach",
    title: "Missing Items Follow-Up",
    audience: "Applicants",
    channels: ["SMS", "Email"],
    trigger: "An applicant (New or In Review) is still missing something they can send us: a few quick answers about the car they want, license photo (front), gig profile screenshot, or proof of income (gig work or any other source).",
    cadence: "After 24 hours with no activity, then a reminder at 3 days and a last one at 7 days, then it stops. A text reply from the applicant stops that round, and nothing goes out for 7 days after any reply. Starts over only if what's missing changes (at most 2 rounds). 9 AM–8 PM ET, at most 25 per run, and at most 40 Missing Items emails per UTC day shared with the one-time message and Auto-Close, so payment and signing emails still go out. Defaults in app_settings 'missing_items_outreach'.",
    emailWorkflows: ["application_missing_items"],
    cronJob: "automations-every-5-min",
    control: { kind: "setting" },
    previews: ["missing_items_1", "missing_items_2", "missing_items_3"],
    defaultOn: false,
    note: "Off until turned on. Lists only what that applicant is missing, with their private 14-day upload link. Skips anyone in the New Applicant Follow-Up, anyone messaged in the last 48 hours, anyone who texted us in the last 7 days, declined, closed, duplicate, approved or active applicants, and applications older than 60 days. Texts need SMS consent, come from the 888 line and respect STOP. Never asks for anything only staff can do (background check, MVR).",
  },
  {
    key: "missing_items_backfill",
    title: "Missing Items Message (One-Time)",
    audience: "Applicants",
    channels: ["SMS", "Email"],
    trigger: "Run once from FLEET for existing applicants who are missing items.",
    cadence: "One message per applicant, ever. Sent in batches when FLEET runs it, at most 50 per run, 9 AM–8 PM ET. Shares the 40 Missing Items emails per UTC day cap with Follow-Up and Auto-Close.",
    emailWorkflows: ["application_missing_items_once"],
    control: { kind: "setting" },
    previews: ["missing_items_1"],
    defaultOn: false,
    note: "Off until turned on. Same message and rules as Missing Items Follow-Up step 1. Each applicant can get it at most once (enforced by the database), and anyone who got it is not messaged again by the follow-up for the same missing items. Turn it back off after the backfill.",
  },
  {
    key: "missing_items_autoclose",
    title: "Missing Items Auto-Close",
    audience: "Applicants",
    channels: ["SMS", "Email"],
    trigger: "No reply within 14 days of the last Missing Items message (the 7-day reminder, or the one-time message).",
    cadence: "Once per applicant: moves them to Closed (never Declined) and sends one come-back-anytime message with their link. Opening the link reopens the application where they left off. 9 AM–8 PM ET, at most 25 per run, and at most 40 Missing Items emails per UTC day shared with Follow-Up and the one-time message, so a large 14-day cohort spreads over more than one day. Days in app_settings 'missing_items_outreach' (autoCloseDays).",
    emailWorkflows: ["application_missing_items_closed"],
    cronJob: "automations-every-5-min",
    control: { kind: "setting" },
    previews: ["missing_items_closed"],
    defaultOn: false,
    note: "Off until turned on. A reply means any sign of life after the last message: opening their link, an upload, or a text or call in. Skips anyone who is no longer New or In Review, has nothing missing, is in the follow-up, or is flagged. While on, the last Missing Items message says the application closes after 14 days with no reply.",
  },
  {
    key: "application_recovery",
    title: "Unfinished Application",
    audience: "Applicants",
    channels: ["Email"],
    trigger: "An application draft is left unfinished.",
    cadence: "24 hours and 72 hours after the last activity, with the personal 14-day link. At most 10 per hour. The 3-hour Abandoned Quote email was dropped (D10, Nov 16 2026).",
    emailWorkflows: ["application_recovery"],
    cronJob: "wizard-recovery-hourly",
    control: { kind: "setting" },
    previews: ["recovery_24h", "recovery_72h", "recovery_abandoned"],
  },
  {
    key: "application_resume",
    title: "Resume Link",
    audience: "Applicants",
    channels: ["Email"],
    trigger: "An applicant asks for their link, or applies again with the same email or phone.",
    cadence: "Once per request.",
    emailWorkflows: ["application_resume"],
    control: { kind: "setting" },
    previews: ["resume"],
    note: "Turning this off also stops links applicants ask for themselves.",
  },
  {
    key: "booking_login_email",
    title: "Pickup Booked Email",
    audience: "Applicants",
    channels: ["Email"],
    trigger: "A car is Reserved for an approved applicant or renter (staff, FLEET, or the renter picking a pickup time).",
    cadence: "Once per reservation. Pickup details only; it never includes login details.",
    // Kept under its old key so the saved On/Off setting carries over.
    // Reserved checks gateFor("booking_login_email") before sendPickupBookedEmail.
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    note: "On by default. Sends the confirmed pickup details when Reserved is saved. Driver portal login details go out only once, in the Welcome To Your Driver Portal email after the rental is paid at pickup.",
  },
  {
    key: "portal_welcome_email",
    title: "Welcome To Your Driver Portal",
    audience: "Renters",
    channels: ["Email"],
    trigger: "The renter has picked up the car and the pickup rent is paid (at activation, or when that payment comes in).",
    cadence: "Once per renter, ever. Never for the $50 Reservation Fee.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    note: "On by default. The only email with driver portal login details (a set-password link). Turn off to hold it; nobody gets portal login details before pickup either way.",
  },
  {
    key: "approval_confirmation",
    title: "Approval Confirmation",
    audience: "Applicants",
    channels: ["Email"],
    trigger: "A Manager, Admin or FLEET approves an applicant.",
    cadence: "Once when the applicant first becomes Approved. Re-approving to manage an agreement does not resend it.",
    emailWorkflows: ["approval_confirmation"],
    control: { kind: "setting" },
    previews: ["approval_confirmation"],
    note: "Confirms the vetting decision only. No vehicle is reserved; account login and pickup details still arrive at Reserved.",
  },
  {
    key: "lead_alert_new",
    title: "New Lead Alert",
    audience: "Team",
    channels: ["Email"],
    trigger: "Someone starts an application.",
    cadence: "Once per application, to the alert addresses in Notifications.",
    emailWorkflows: [],
    control: { kind: "notifications", field: "alert_on_new" },
    previews: ["lead_new"],
  },
  {
    key: "lead_alert_complete",
    title: "Completed Lead Alert",
    audience: "Team",
    channels: ["Email"],
    trigger: "Someone completes an application.",
    cadence: "Once per application, to the alert addresses in Notifications.",
    emailWorkflows: [],
    control: { kind: "notifications", field: "alert_on_complete" },
    previews: ["lead_complete"],
  },
  {
    key: "payment_team_alert",
    title: "Payment Alert",
    audience: "Team",
    channels: ["Email"],
    trigger: "A balance first goes past due, or a card charge fails.",
    cadence: "Once per due date or failed charge, to team@drivereal.com.",
    emailWorkflows: ["payment_team_alert"],
    cronJob: "ops-reminders-daily",
    control: { kind: "setting" },
    previews: ["team_alert"],
  },
  {
    key: "collections_plan",
    title: "Collections Plan",
    audience: "Team",
    channels: ["Email"],
    trigger: "Payments are due today or tomorrow.",
    cadence: "Daily at 8:30 AM ET, to team@drivereal.com.",
    emailWorkflows: ["collections_plan"],
    cronJob: "ops-reminders-daily",
    control: { kind: "setting" },
    previews: ["collections_plan"],
  },
  {
    key: "payment_failed",
    title: "Payment Failed",
    audience: "Renters",
    channels: ["Email"],
    trigger: "Stripe reports a declined charge.",
    cadence: "Once per failed charge.",
    emailWorkflows: ["payment_failed"],
    control: { kind: "setting" },
    previews: ["payment_failed"],
  },
  {
    key: "payment_failed_text",
    title: "Payment Failed Text",
    audience: "Renters",
    channels: ["SMS"],
    trigger: "Stripe reports a declined weekly invoice.",
    cadence: "Once per Stripe attempt, 8 AM to 9 PM ET. From the 888 line unless set to 813.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Texts only the failed invoice's own Stripe page, never a generic payment link. Skips renters who replied STOP.",
  },
  {
    key: "rent_reminder_due_tomorrow",
    title: "Rent Reminder: Due Tomorrow",
    audience: "Renters",
    channels: ["SMS", "Email"],
    trigger: "The day before a rental's weekly due date.",
    cadence: "Once per week, from 10 AM ET. Autopay renters: card is charged tomorrow. Manual payers: amount and how to pay.",
    emailWorkflows: ["rent_reminder_due_tomorrow"],
    cronJob: "rent-reminders-hourly",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Autopay renters get a heads-up with no link. Manual payers get the amount and how to pay. Texts 8 AM to 9 PM ET; STOP is always honored.",
  },
  {
    key: "rent_reminder_due_today",
    title: "Rent Reminder: Due Today",
    audience: "Renters",
    channels: ["SMS", "Email"],
    trigger: "A manual payer's rent is due today and not yet recorded as paid.",
    cadence: "Once per week, from 8 AM ET. Not sent to autopay renters (their card is charged that day).",
    emailWorkflows: ["rent_reminder_due_today"],
    cronJob: "rent-reminders-hourly",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Manual payers only. Texts 8 AM to 9 PM ET; STOP is always honored.",
  },
  {
    key: "rent_reminder_overdue",
    title: "Rent Reminder: Overdue",
    audience: "Renters",
    channels: ["SMS", "Email"],
    trigger: "A Stripe charge failed, or rent is still unpaid at 6 PM ET on the due date.",
    cadence: "Once per failed week. States the $50/day late fee unless the week is waived. Shares one send with Payment Failed Text.",
    emailWorkflows: ["rent_reminder_overdue"],
    cronJob: "rent-reminders-hourly",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Autopay renters get only their failed invoice's own Stripe page. Only for failures after it is turned on; no catch-up. Left out of a waived week's late fee. Texts 8 AM to 9 PM ET; STOP is always honored.",
  },
  {
    key: "rent_reminder_daily",
    title: "Rent Reminder: Daily Past Due",
    audience: "Renters",
    channels: ["SMS", "Email"],
    trigger: "Rent is still unpaid the day after the due date.",
    cadence: "Daily from 10 AM ET until paid. Autopay: invoice amount plus late fees owed separately. Manual: balance including late fees.",
    emailWorkflows: ["rent_reminder_daily"],
    cronJob: "rent-reminders-hourly",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Starts the day after the Overdue notice. Autopay renters get each unpaid invoice's own link and amount, with late fees stated separately; waived weeks add no fee. At most one rent text per renter per day. Texts 8 AM to 9 PM ET; STOP is always honored.",
  },
  {
    key: "stripe_link_reconciliation",
    title: "Stripe Link Check",
    audience: "Team",
    channels: ["Email"],
    trigger: "A paid Stripe invoice in the last 14 days has no payment row, or its customer is not linked to any rental.",
    cadence: "Daily at 8:30 AM ET, to team@drivereal.com, only when something needs linking.",
    emailWorkflows: ["stripe_link_reconciliation"],
    cronJob: "ops-reminders-daily",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Read-only: it reports, and never changes Stripe or payments.",
  },
  {
    key: "stripe_charge_reconciliation",
    title: "Stripe Charge Reconciliation",
    audience: "Team",
    channels: ["Email", "SMS"],
    trigger: "A succeeded Stripe charge from the last 14 days has no payments row.",
    cadence: "Nightly with the ops reminders job, only when this switch and the Stripe Payment Gap team alert are both on.",
    emailWorkflows: ["team_alert_stripe_payment_gap"],
    cronJob: "ops-reminders-daily",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Also needs Team Alerts → Stripe Payment Gap turned on. Lists charges only (no Stripe writes, no new payments rows). One alert per charge id, never repeated. Gaps are queued under Unmatched Payments. Alert text has no renter phone number.",
  },
  {
    key: "stripe_subscription_link",
    title: "Subscription Matching",
    audience: "Team",
    channels: ["Email"],
    trigger: "A Stripe invoice arrives for a subscription no rental is linked to.",
    cadence: "Per invoice. Links it when exactly one active renter's email or phone matches; alerts team@ once per extra subscription.",
    emailWorkflows: ["duplicate_subscription_alert"],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Never changes or cancels anything in Stripe.",
  },
  {
    key: "payment_receipt",
    title: "Payment Receipt",
    audience: "Renters",
    channels: ["Email"],
    trigger: "Stripe reports a successful charge.",
    cadence: "Once per charge.",
    emailWorkflows: ["payment_receipt"],
    control: { kind: "setting" },
    previews: ["payment_receipt"],
  },
  {
    key: "card_expiring",
    title: "Card Expiring",
    audience: "Renters",
    channels: ["Email"],
    trigger: "Stripe reports the card on file is about to expire.",
    cadence: "Once per notice from Stripe.",
    emailWorkflows: ["card_expiring"],
    control: { kind: "setting" },
    previews: ["card_expiring"],
  },
  {
    key: "license_expiring",
    title: "License Expiring",
    audience: "Renters",
    channels: ["Email"],
    trigger: "A renter's license expires within 30 days.",
    cadence: "Daily check at 8:30 AM ET, at most once every 6 days.",
    emailWorkflows: ["license_expiring"],
    cronJob: "ops-reminders-daily",
    control: { kind: "setting" },
    previews: ["license_expiring"],
  },
  {
    key: "held_retry",
    title: "Held Retry",
    audience: "Renters",
    channels: ["Email"],
    trigger: "A payment notice was held because these switches could not be read.",
    cadence: "Every 5 minutes, once per notice, within 7 days.",
    emailWorkflows: [],
    cronJob: "automations-every-5-min",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Needs the held-notices migration.",
  },
  {
    key: "agreement_reminder",
    title: "Agreement Reminder",
    audience: "Renters",
    channels: ["Email"],
    trigger: "A rental agreement sent more than 3 days ago is still unsigned.",
    cadence: "Daily at 8:30 AM ET, at most once every 6 days per renter.",
    emailWorkflows: ["agreement_reminder"],
    cronJob: "ops-reminders-daily",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. It has never sent, because its daily job has always failed.",
  },
  {
    key: "pickup_reminders",
    title: "Pickup Reminders",
    audience: "Renters",
    channels: ["SMS", "Email"],
    trigger: "A pickup is booked: a text right after booking, the evening before, and 2 hours before.",
    cadence: "Every 5 minutes, once per step. Texts 8 AM to 9 PM ET only; email when the renter has no SMS consent (not for the booking text, the booking email covers it).",
    emailWorkflows: ["pickup_reminder"],
    cronJob: "renter-reminders-every-5-min",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Needs proposed/renter-reminders-v1.sql.",
  },
  {
    key: "late_pickup_release",
    title: "Late Pickup Release",
    audience: "Renters",
    channels: ["SMS", "Email"],
    trigger: "A renter is 30 minutes past their pickup time, no pickup checklist has been started and the rental is not already paid with autopay: the reservation is flagged Late Pickup Review and staff get one team alert. Nothing is released, no fee is kept and the renter is not texted until a Manager or Admin approves the release in Bookings (or FLEET relays a named approval).",
    cadence: "Every 5 minutes, once per reservation. The renter text goes only on an approved release when Text Renter is chosen, 8 AM to 9 PM ET, from the main line.",
    emailWorkflows: ["late_pickup_release"],
    cronJob: "renter-reminders-every-5-min",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Flags for review only (Dolmar, Nov 30 2026: ask first before the release text). Needs proposed/renter-reminders-v1.sql.",
  },
  {
    key: "agreement_sign_texts",
    title: "Agreement Sign Texts",
    audience: "Renters",
    channels: ["SMS", "Email"],
    trigger: "A rental agreement is still unsigned 4 hours after it was sent, and again at 9 AM ET the next morning.",
    cadence: "Every 5 minutes, once per step. Texts 8 AM to 9 PM ET only; email when the renter has no SMS consent.",
    emailWorkflows: ["agreement_sign_reminder"],
    cronJob: "renter-reminders-every-5-min",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Needs proposed/renter-reminders-v1.sql.",
  },
  {
    key: "service_digest",
    title: "Service Digest",
    audience: "Team",
    channels: ["Email"],
    trigger: "Vehicles are due for service, or driver documents expire within 30 days.",
    cadence: "Daily at 8:30 AM ET, to team@drivereal.com.",
    emailWorkflows: ["service_digest"],
    cronJob: "ops-reminders-daily",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. It has never sent, because its daily job has always failed.",
  },
  {
    key: "renewal_reminders",
    title: "Renewal Reminders",
    audience: "Team",
    channels: ["Email"],
    trigger: "A registration, Fleet Insurance, renter license, Renters Insurance, inspection or service date is 60, 30 or 7 days out, or expires today.",
    cadence: "Daily at 8:30 AM ET, one email to team@drivereal.com listing what reached a reminder that day. Each item goes out once per reminder.",
    emailWorkflows: ["renewal_reminders"],
    cronJob: "ops-reminders-daily",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Team only; renters never get these. Items and costs match Fleet > Renewals. A reminder that already went out is never sent again, and turning it on sends only the reminders reached that day or already passed, once.",
  },
  {
    key: "document_expiring",
    title: "Document Expiring",
    audience: "Renters",
    channels: ["SMS", "Email"],
    trigger: "A renter document is about to expire.",
    cadence: "Not running.",
    emailWorkflows: [],
    control: { kind: "code", reason: "Built but switched off in code. Needs a release to turn on." },
    previews: [],
  },
  {
    key: "rental_ended_notice",
    title: "Rental Ended Notice",
    audience: "Renters",
    channels: ["SMS", "Email"],
    trigger: "Staff end a rental (car returned).",
    cadence: "Once per rental: an email, plus a text from the main line when the renter has SMS consent.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on (SOP D14; approved for go-live, card t310s1681). Needs proposed/renter-reminders-v1.sql (once-per-rental claim table).",
  },
  {
    key: "partner_rental_notice",
    title: "Owner Rental Notice",
    audience: "Owners",
    channels: ["SMS", "Email"],
    trigger: "Staff start a rental on an owner's car.",
    cadence: "Once per rental: an email to the owner, plus a text 8 AM–9 PM ET when the owner gave SMS consent. Never names the renter.",
    emailWorkflows: ["partner_rental_notice"],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Needs migration 20261117070000_partner_portal_v2 (once-per-rental claim table and owner consent fields).",
  },
  {
    key: "partner_submission_alert",
    title: "Owner Submission Alert",
    audience: "Team",
    channels: ["Email"],
    trigger: "Someone submits a vehicle on drivereal.com/owners or adds one in the owner portal.",
    cadence: "Once per submission, to team@drivereal.com.",
    emailWorkflows: ["partner_submission_alert"],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on.",
  },
  {
    key: "rental_lifecycle",
    title: "Rental Notices",
    audience: "Renters",
    channels: ["SMS", "Email"],
    trigger: "A rental starts or ends, or an incident is logged.",
    cadence: "Not running.",
    emailWorkflows: [],
    control: { kind: "code", reason: "Built but switched off in the server environment. Needs a release to turn on." },
    previews: [],
  },
  {
    key: "fleet_link_resends",
    title: "FLEET Link Resends",
    audience: "Applicants",
    channels: ["SMS", "Email"],
    trigger: "FLEET asks the site to resend an applicant's upload link (files still missing) or a renter's agreement signing link (sent, not signed).",
    cadence: "Only when FLEET asks. Signing link: not within 4 hours of the last send, at most 3 FLEET resends a week. Upload link: not within 24 hours of any missing-items message. 8 AM–9 PM ET only.",
    emailWorkflows: ["fleet_upload_link_resend"],
    control: { kind: "setting" },
    previews: ["missing_items_1"],
    defaultOn: false,
    note: "Off until turned on. Same wording renters already get: the staff Resend signing email and text, and the Missing Items step-1 message. Texts come from the 888 line, need SMS consent and respect STOP. Refused while someone is handed off to staff.",
  },
  {
    key: "rental_agreement_amendments",
    title: "Updated Agreements (FLEET)",
    audience: "Renters",
    channels: ["SMS", "Email"],
    trigger: "FLEET asks the site to send an updated rental agreement to an active rental, for example a new weekly rate the renter agreed to.",
    cadence: "Only when FLEET asks. 8 AM–9 PM ET only. One open updated agreement per rental. FLEET may propose $200–$1,000/week; anything else is for staff.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Needs proposed/rental-rate-amendments-v1.sql. Sends the same agreement and signing link staff send, with the new rate and an amendment notice. The new rate starts only after the renter signs, from the effective date or the next rent week, never back-dated; Stripe is never changed automatically. A rate increase needs the renter's logged consent (a real text on our lines, or a call). Refused while someone is handed off to staff. Staff can always send one from the rental page (Send Updated Agreement).",
  },
  {
    key: "fleet_document_uploads",
    title: "Document Uploads (FLEET)",
    audience: "Team",
    channels: [],
    trigger: "FLEET files a document onto a driver's profile, for example a license photo or an old paper agreement sent to the team inbox.",
    cadence: "Only when FLEET asks. PDF, JPEG, PNG, WebP or HEIC, up to 20 MB. A repeat of the same file is not saved twice.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Files are team only and saved as not reviewed; nothing is verified or approved and the driver is not told. Signed agreements and rental applications are never filed this way (eSign and staff only); an old agreement goes under Other and never counts as the current one. A file staff already verified is never replaced. Every upload is in the audit log.",
  },
  {
    key: "fleet_vehicle_maintenance",
    title: "Vehicle Maintenance (FLEET)",
    audience: "Team",
    channels: [],
    trigger: "FLEET records a mileage reading, the next oil service due, or a monthly inspection on a vehicle.",
    cadence: "Only when FLEET asks. One photo per call: JPEG, PNG, WebP, or HEIC, up to 20 MB. A repeat of the same idempotency key is not saved twice.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Writes the mileage log (odometer_readings), the oil next due miles and date (maintenance_schedules), and the monthly inspection with history (maintenance_schedules and maintenance_records). Sends nothing to renters — no oil-change text, email, or reminder. Staff can always record the same facts on the vehicle Service tab. Reads stay available while this switch is Off. Current mileage still comes from the odometer trigger, not from a direct edit. Needs migration 20261123120100_maintenance_schedule_explicit_next_due.sql before a next due that differs from last service plus the interval is kept.",
  },
  {
    key: "fleet_expenses",
    title: "Expenses (FLEET)",
    audience: "Team",
    channels: [],
    trigger: "FLEET records an expense on a vehicle (repair, maintenance, registration and so on), with an optional receipt.",
    cadence: "Only when FLEET asks. One receipt per expense: PDF, JPEG, PNG, WebP or HEIC, up to 20 MB. A repeat of the same idempotency key is not saved twice.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Saves to the same list as Back Office → Expenses, with the receipt stored the same way, and notes it was added by FLEET. A likely duplicate (same vehicle, date, amount and vendor, or the same invoice number) is flagged to FLEET but still saved. Sends nothing to anyone and changes no rental, payment or billing record. Reading a vehicle's expenses stays available while this switch is Off. Staff can edit or delete any entry in Expenses.",
  },
  {
    key: "fleet_rental_records",
    title: "Rental Records (FLEET)",
    audience: "Team",
    channels: [],
    trigger: "FLEET adds a Pickup or Return photo to a rental, or sets a rental's pickup odometer.",
    cadence: "Only when FLEET asks. One photo per call: JPEG, PNG, WebP or HEIC, up to 20 MB. A repeat of the same photo or idempotency key is not saved twice.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. A photo is saved under Ours on the driver's Pickup or Return tab; the renter's copy has the location and camera data removed, and the renter is not notified. A pickup odometer change adds a correcting reading and keeps the old one as history; lowering a reading needs a reason. Does not change the rental's status, payments, vehicle or driver.",
  },
  {
    key: "fleet_add_driver_billing",
    title: "Add Driver Billing (FLEET)",
    audience: "Team",
    channels: [],
    trigger: "FLEET adds or removes the $100/Week charge for an approved Add Driver request, when staff ask.",
    cadence: "Only when FLEET asks. One weekly line per approved request; a repeat never adds a second line.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Staff can always do the same with Bill Weekly and Stop Billing on the request. Add puts one $100/Week line on the rental's weekly subscription with proration off, tagged with the rental, renter, plate and reason; Remove deletes that line and takes the driver off the rental. Charges no card now and sends nothing to anyone. Reading billing status stays available while this switch is Off. Approving a request in the back office adds the line on its own and does not depend on this switch. Needs migration 20261128190000_add_driver_billing.sql.",
  },
  {
    key: "tracker_health_sync",
    title: "Tracker Sync",
    audience: "Team",
    channels: [],
    trigger: "Every 5 minutes, reads each One Step GPS tracker's last report.",
    cadence: "Every 5 minutes with the automations sweep. Needs the ONESTEP_GPS_API_KEY secret; without it nothing runs.",
    emailWorkflows: [],
    cronJob: "automations",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Read only on the One Step side. Writes only Last Ping, location and the reported odometer on the matched car (by device id, then serial or IMEI). Never changes a car's status or a rental. A tracker quiet for 24 hours shows Offline on Vehicles and the car's Tracker tab.",
  },
  {
    key: "tracker_offline_alerts",
    title: "Tracker Offline Alerts",
    audience: "Team",
    channels: ["Email"],
    trigger: "A working car's tracker has not reported in 24 hours.",
    cadence: "Checked every 5 minutes. One email to team@drivereal.com per offline episode for each car.",
    emailWorkflows: ["tracker_offline_alerts"],
    cronJob: "automations",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Team only; renters never get these. Needs Tracker Sync on, or Last Ping never changes. A car alerts again only after it reports and then goes quiet again.",
  },
  {
    key: "fleet_card_charges",
    title: "Card Charges (FLEET)",
    audience: "Team",
    channels: [],
    trigger: "FLEET charges a renter's saved card once for rent, a late fee, a toll, a ticket or another fee.",
    cadence: "Only when FLEET asks. One charge per request, with no maximum amount. A repeat of the same request never charges twice, and a declined card is never retried.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Uses the same charge as Charge Card in Payments: the charge is recorded first, then the card on file is charged once. A paid charge shows on every page and the renter gets the usual Payment Received email unless they are on the DNC List. A declined card stays owed and the renter gets no text or email. Tolls and tickets keep the pass-through amount separate, so only our fee counts as revenue.",
  },
  {
    key: "fleet_team_tasks",
    title: "Team Tasks (FLEET)",
    audience: "Team",
    channels: [],
    trigger: "FLEET adds a team task, or marks one done, reopened or cancelled.",
    cadence: "Only when FLEET asks. A repeat of the same idempotency key is not saved twice.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Tasks show on the Tasks tab and on the linked vehicle or renter profile. Team only: renters never see them and nothing is sent to anyone. Reading tasks stays available while this switch is Off. Needs migration 20270102060000_team_tasks_pinned_notes.sql.",
  },
  {
    key: "background_report_imports",
    title: "Background Reports (FLEET)",
    audience: "Team",
    channels: [],
    trigger: "FLEET files a background report onto the driver's Screening tab: a background screening order (from the receipt emailed to team@) or its result, a DMV license check, or another check, with its files.",
    cadence: "Only when FLEET asks. One entry per driver per screening order; a repeat updates it and adds new files. Files follow the Document Uploads (FLEET) switch.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Needs migration 20261121193000_background_reports.sql. A record, never a decision: nobody is approved, verified or declined, and the background check and license status stay with staff. Matched by the driver's id, or by name only when exactly one applicant has that exact name. Team only; the driver is not told. Staff can always add a report by hand (Screening tab, Add Background Report).",
  },
  {
    key: "renter_insurance_cards",
    title: "Insurance ID Cards To Portal",
    audience: "Renters",
    channels: [],
    trigger: "An emailed insurance ID card (the intake inbox, or a team inbox card FLEET hands over, Spam included) is read in Fleet Inbox and its VIN and name match exactly one renter on an active or reserved rental.",
    cadence: "Each time a card arrives. The same file is never saved twice.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    note: "Storing only: the card is saved to the renter's Documents as \"Insurance ID Card\" and on the driver profile, not reviewed, and nobody is marked insured or verified. Nothing is sent to the renter. Older cards stay as history; a card staff already verified stays current until staff review the new one. No match, two matches, a different name or an expired card goes to Fleet Inbox (Needs Attention) with one bell notice instead.",
  },
  {
    key: "auto_refund_reservation_on_insurance_decline",
    title: "Auto-Refund Reservation On Insurance Decline",
    audience: "Renters",
    channels: [],
    trigger: "A manager or owner marks the Renter Policy as declined after the Reservation Fee was paid.",
    cadence: "Once, immediately, through the same refund path as Refund Reservation. One refund per reservation.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Refunds the paid Reservation Fee in full (insurance declined) and tells FLEET. Needs proposed/reservation-fee-refunds-v1.sql. Never names the insurance company. A fee kept for a missed pickup is not refunded.",
  },
  {
    key: "renter_add_driver",
    title: "Add Driver (Portal)",
    audience: "Renters",
    channels: [],
    trigger: "A renter with an active rental asks to add a driver who lives at the same address, from the Driver Portal Documents tab.",
    cadence: "Only when a renter asks. The renter uploads the license front and back, then pays $100 by Stripe Checkout.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Off hides the Add Driver button and refuses new requests and payments; staff can still work requests that exist. A paid request waits in Drivers → Add Driver for staff to start the insurance step, then record Approved (with the insurance card, which then shows in the renter's portal) or Denied (with a note). Nothing is sent to an insurer automatically and no text or email is added. A refund after a denial is a staff action in Payments. Needs migration 20261128170100_add_driver_requests.sql.",
  },
  {
    key: "renter_pay_early",
    title: "Pay Early (Portal)",
    audience: "Renters",
    channels: [],
    trigger: "A renter on weekly autopay taps Pay Early in the Driver Portal Payments tab and confirms.",
    cadence: "Only when a renter asks, at most one week ahead.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Off hides the Pay Early button and the server refuses. On: the renter's saved card is charged one week of rent for the next autopay week, then the weekly subscription is moved out one week (no proration, no credit), so autopay never charges that week. If Stripe refuses the move, the payment stays paid and staff get a bell to move autopay by hand. No text is added; the usual payment receipt applies.",
  },
  {
    key: "paid_week_invoice_hold",
    title: "Hold Paid Week Invoice",
    audience: "Team",
    channels: [],
    trigger: "Stripe drafts a weekly renewal invoice for a week the site shows already paid (an early or one-time payment).",
    cadence: "Once per draft invoice.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. On: the draft is set to not finalize on its own (Stripe auto_advance off), so the card is not charged, and staff get a Paid Week Invoice Held bell to void it or mark it paid outside Stripe. Never marks anything paid by itself. Needs the Stripe webhook endpoint to send invoice.created.",
  },
  {
    key: "prepaid_link_autopay_shift",
    title: "Prepaid Week Skips Autopay",
    audience: "Team",
    channels: [],
    trigger: "A one-time rent payment (Payment Link) is recorded and the site shows the renter's next autopay week, or more, paid in full.",
    cadence: "Once per payment, and once per renewal draft Stripe creates for a paid week.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. On: the weekly subscription's next charge moves out past the paid weeks (trial_end, no proration, no credit), the same move as Pay Early, so autopay stays On and shows the right Next Charge. If Stripe already drafted the renewal for a paid week, that invoice is marked paid outside Stripe (no charge) and its row is closed as void so the money counts once. Partial payments, daily plans, paused or ending subscriptions are never moved. Staff get one bell either way. Needs the Stripe webhook endpoint to send invoice.created for the draft case.",
  },
  {
    key: "waitlist_joined_notice",
    title: "Waitlist Joined Notice",
    audience: "Applicants",
    channels: ["Email", "SMS"],
    trigger: "An approved or ready applicant is added to the waitlist because no cars are Available.",
    cadence: "Once when they join. Email goes out right away. Texts need SMS consent and wait for 8 AM–9 PM ET.",
    emailWorkflows: ["application_waitlist_joined"],
    cronJob: "automations-every-5-min",
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. Tells them no cars are available, that they are on the waitlist, and that it's first come, first served when a car comes back or we add one. Never gives a waitlist position. Never awards a car. Staff alerts when a car opens up are a separate Team Alert switch.",
  },
  {
    key: "car_taken_notice",
    title: "Car Taken Text",
    audience: "Applicants",
    channels: ["SMS"],
    trigger: "Several agreements went out on the same car and one applicant paid the Reservation Fee first. Everyone else who had an agreement on that car is put on the waitlist and gets this text, once.",
    cadence: "Once per agreement, right after the winning payment. Texts wait for 8 AM to 9 PM ET.",
    emailWorkflows: [],
    cronJob: "automations-every-5-min",
    control: { kind: "setting" },
    previews: [],
    smsPreviews: CAR_TAKEN_SMS_PREVIEWS,
    defaultOn: false,
    note: "Off until turned on. Off still marks their agreements Car Taken, frees them for another car and puts them on the waitlist; only the text is skipped (turning it on later does not send old ones). Wording is the Car Taken text under Waitlist Texts, with their first name filled in. First come, first served: never a waitlist position. Needs text consent, respects STOP, DNC, Blacklist and Pause Bots When Staff Text. Never names a plate, another renter or an insurance company. Skips anyone who already paid (staff get a Reservation Fee Paid After Car Taken alert instead). Needs migration 20261129220000_first_to_pay_reservations.sql.",
  },
  {
    key: "waitlist_car_available",
    title: "Waitlist Car Available Text",
    audience: "Applicants",
    channels: ["SMS"],
    trigger: "Available cars go from none to at least one (a car comes back or is added to the fleet). Everyone on the waitlist gets this text at the same time.",
    cadence: "Once per person per opening. Texts wait for 8 AM to 9 PM ET.",
    emailWorkflows: [],
    cronJob: "automations-every-5-min",
    control: { kind: "setting" },
    previews: [],
    smsPreviews: WAITLIST_CAR_AVAILABLE_SMS_PREVIEWS,
    defaultOn: false,
    note: "Off until turned on. Wording is the Car Available text under Waitlist Texts, with their first name filled in. First come, first served: never a waitlist position. Needs text consent, respects STOP, DNC, Blacklist and Pause Bots When Staff Text. Skips anyone already renting or holding a car. Never awards a car. Needs migration 20261229210000_waitlist_car_taken.sql.",
  },
  {
    key: "staff_text_pause",
    title: "Pause Bots When Staff Text",
    audience: "Team",
    channels: ["SMS", "Email"],
    trigger: "A person on the team texts someone from the 888 or 813 Quo line (not the site's or FLEET's own texts).",
    cadence: "Sends nothing. Holds that person's automatic messages for 48 hours after the latest staff text: missing-items messages, the Follow-Up, pickup and agreement reminders, rent and late-fee notices, the late-pickup release message, and FLEET link resends. FLEET is told to hold its own texts too.",
    emailWorkflows: [],
    control: { kind: "setting" },
    previews: [],
    defaultOn: false,
    note: "Off until turned on. A light pause, not a Needs Staff flag. The team can resume the bots or add 48 hours on the driver profile. Team texts, receipts, team alerts and roadside replies are never held.",
  },
];

export const AUTOMATION_KEYS = AUTOMATIONS.map((a) => a.key);

/** Which catalog entry a tracked email workflow belongs to, for setting-controlled entries only. */
export function settingKeyForEmailWorkflow(workflow: string | undefined | null): string | null {
  if (!workflow) return null;
  const hit = AUTOMATIONS.find((a) => a.control.kind === "setting" && a.emailWorkflows.includes(workflow));
  return hit ? hit.key : null;
}

type SwitchMark = { at: string; by: string | null };
/** off: default-on entries turned off. on: default-off entries turned on. */
export type AutomationControlsValue = { off: Record<string, SwitchMark>; on?: Record<string, SwitchMark> };

const DEFAULT_OFF = new Set(AUTOMATIONS.filter((a) => a.defaultOn === false).map((a) => a.key));
export function isDefaultOff(key: string): boolean { return DEFAULT_OFF.has(key); }

/**
 * Parse the stored value. Returns null when a row exists but is malformed —
 * that is a failure, not "nothing turned off", so callers must hold sends.
 * Unknown keys inside a well-formed value are ignored.
 */
export function readAutomationControls(value: unknown): AutomationControlsValue | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const out: AutomationControlsValue = { off: {}, on: {} };
  for (const field of ["off", "on"] as const) {
    const m = (value as Record<string, unknown>)[field];
    if (m === undefined) continue;
    if (!m || typeof m !== "object" || Array.isArray(m)) return null;
    for (const [k, v] of Object.entries(m as Record<string, unknown>)) {
      if (!AUTOMATION_KEYS.includes(k)) continue;
      const rec = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
      out[field]![k] = { at: String(rec.at ?? ""), by: rec.by == null ? null : String(rec.by) };
    }
  }
  return out;
}

/** "absent" = no row yet (legacy default: everything on). "error" = could not read or parse: hold. */
export type AutomationControlsState =
  | { status: "ok" | "absent"; value: AutomationControlsValue }
  | { status: "error"; value: null };

export function isAutomationOn(controls: AutomationControlsValue, key: string): boolean {
  if (DEFAULT_OFF.has(key)) return Boolean(controls.on?.[key]);
  return !controls.off[key];
}

/** Build the next stored value for a switch change. */
export function nextAutomationControls(
  current: AutomationControlsValue,
  key: string,
  on: boolean,
  at: string,
  by: string | null,
): AutomationControlsValue {
  const off = { ...current.off };
  const onMap = { ...(current.on ?? {}) };
  if (DEFAULT_OFF.has(key)) {
    if (on) onMap[key] = { at, by }; else delete onMap[key];
  } else if (on) delete off[key];
  else off[key] = { at, by };
  return { off, on: onMap };
}

/** Status words shown on each card. Kept separate so "on" never hides "not running". */
export type AutomationHealth =
  | "Running"
  | "Job Failing"
  | "No Schedule"
  | "Health Unknown"
  | "On Demand";

export function automationHealth(def: AutomationDef, cron: Record<string, { active: boolean; lastStatus: string | null }> | null): AutomationHealth {
  if (!def.cronJob) return "On Demand";
  if (!cron) return "Health Unknown";
  const job = cron[def.cronJob];
  if (!job || !job.active) return "No Schedule";
  if (job.lastStatus === "failed") return "Job Failing";
  if (job.lastStatus === "succeeded") return "Running";
  return "Health Unknown";
}
