import { dailyRateLabel } from "@/lib/rent-standing";
import { PhoneInput } from "@/components/ui/phone-input";
import { chargeTypeLabel, enumDisplayLabel, formatStatusLabel } from "@/lib/ui-display-labels";
import { createFileRoute, Link } from "@tanstack/react-router";
import { initialPortalTab, rememberPayIntent, wantsPay } from "@/lib/portal-pay-link";
import { AddDriverCard } from "@/components/portal/AddDriverCard";
import { addDriverReturn } from "@/lib/add-driver-requests";
import { SigningPanel } from "@/components/esign/SigningPanel";
import { StandaloneDocumentView } from "@/components/esign/StandaloneDocumentView";
import { layoutToText } from "@/lib/agreement-layout";
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { QueryClientContext, useQuery } from "@tanstack/react-query";
import { invalidateLedger } from "@/lib/ledger-refresh";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase/client";
import { getMyPortalGate } from "@/lib/portal-access.functions";
import { PORTAL_OPENS_AT_PICKUP_MESSAGE, PORTAL_OPENS_AT_PICKUP_TITLE } from "@/lib/portal-pickup-gate";
import { useBusinessPhone } from "@/lib/company.functions";
import {
  getDriverDashboard,
  getMyRentalHistory,
  getDriverDocuments,
  getDriverIssues,
  createDriverIssue,
  getDriverReferrals,
  createDriverReferral,
  getDriverProfile,
  updateDriverProfile,
  getDriverPictures,
  getMyPaymentBanner,
  type DriverDashboard,
} from "@/lib/portal.functions";
import { RenterPaymentBanner } from "@/components/portal/RenterPaymentBanner";
import { RENTER_PAYMENT_BANNER_ENABLED, renterPaymentBanner } from "@/lib/renter-payment-banner";
import {
  getRentalBilling,
  payRentalBalance,
  type RentalBilling,
} from "@/lib/rental-payments.functions";
import { getMyAgreements, signMyAgreement, getAgreementPdf } from "@/lib/agreements.functions";
import { recordReservationFeeSmsConsent } from "@/lib/sms-consent-signing.functions";
import { ReservationFeeNextStep } from "@/components/esign/ReservationFeeNextStep";
import type { ReservationFeeSigningStep } from "@/lib/reservation-fee";
import { portalAgreementState, portalAgreementStatusLabel } from "@/lib/portal-agreement-state";
import { saveAgreementPdf } from "@/lib/agreement-download";
import { DocumentVault } from "@/components/admin/DocumentVault";
import { DocumentUpdateCard } from "@/components/portal/DocumentUpdateCard";
import { PORTAL_DOCUMENT_UPDATE_ENABLED } from "@/lib/portal-document-update";
import { getPortalDocumentUpdates } from "@/lib/portal-document-update.functions";
import { MyRentalCard } from "@/components/portal/MyRentalCard";
import { PORTAL_MY_RENTAL_ENABLED } from "@/lib/portal-my-rental";
import { getPortalMyRental } from "@/lib/portal-my-rental.functions";
import { PaymentHistoryCard } from "@/components/portal/PaymentHistoryCard";
import { PORTAL_PAYMENT_HISTORY_ENABLED } from "@/lib/portal-payment-history";
import { DRIVER_DOC_EXPIRY_CARD_ENABLED } from "@/lib/driver-doc-expiry";
import { DRIVER_AGREEMENT_VIEW_ENABLED } from "@/lib/driver-agreement-view";
import { DriverStaffPhotos } from "@/components/portal/DriverStaffPhotos";
import { getDriverStaffPhotos, openDriverStaffPhoto } from "@/lib/driver-staff-photos.functions";
import { ConditionUploader } from "@/components/admin/InspectionsPanel";
import { CONDITION_SECTIONS, ROLE_SUBSECTION, groupConditionPhotos } from "@/lib/condition-photos";
import {
  listConditionMedia,
  getMyCheckoutInspection,
  signCheckoutInspection,
} from "@/lib/inspections.functions";
import { getMyCharges } from "@/lib/charges.functions";
import { searchPreviewDrivers, recordDriverPreview } from "@/lib/driver-preview.functions";
import { getStripeEnvironment } from "@/lib/stripe";
import { NEXT_STEPS_CARD_ENABLED } from "@/lib/next-steps";
import { getMyNextSteps } from "@/lib/next-steps.functions";
import { NextStepsCard } from "@/components/portal/NextStepsCard";
import { Nav } from "@/components/site/Nav";
import { Logo } from "@/components/site/Logo";
import { toast } from "sonner";
import {
  LayoutDashboard,
  Car,
  FileText,
  Image as ImageIcon,
  CreditCard,
  Wallet,
  Wrench,
  AlertTriangle,
  Users,
  Settings as SettingsIcon,
  Info,
  Download,
  Phone,
  MapPin,
  ArrowRight,
  CheckCircle2,
  XCircle,
  RefreshCw,
  Store,
} from "lucide-react";
import { ApplicantHome } from "@/components/portal/ApplicantHome";
import { APPLICATION_TIMELINE_ENABLED } from "@/lib/application-timeline";
import { ApplicationTimelineSection } from "@/components/portal/ApplicationTimeline";
import { PickupChecklistCard } from "@/components/portal/PickupChecklistCard";
import { PORTAL_PICKUP_CHECKLIST_ENABLED } from "@/lib/portal-pickup-checklist";
import { PICKUP_CHECKLIST_ENABLED } from "@/lib/pickup-checklist";
import { getPortalPickupChecklist } from "@/lib/portal-pickup-checklist.functions";
import { PortalNotices } from "@/components/portal/PortalNotices";
import { PORTAL_NOTICES_ENABLED } from "@/lib/portal-notices";
import { getPortalNotices } from "@/lib/portal-notices.functions";
import { DriverReceipts } from "@/components/portal/DriverReceipts";
import { DRIVER_RECEIPTS_ENABLED } from "@/lib/driver-receipts";
import { getDriverReceipts } from "@/lib/driver-receipts.functions";
import { DriverHelpLink } from "@/components/portal/DriverHelp";
import { WhatToDoGuides } from "@/components/portal/WhatToDoGuides";
import { DRIVER_HELP_ENABLED } from "@/lib/driver-help";
import { MyCarCard } from "@/components/portal/MyCarCard";
import { RenterPortalCard } from "@/components/portal/RenterPortalCard";
import { RenterVendors } from "@/components/portal/RenterVendors";
import { RENTER_PORTAL_ENABLED } from "@/lib/renter-portal";
import { MY_CAR_CARD_ENABLED } from "@/lib/my-car-card";
import { getMyCar } from "@/lib/my-car-card.functions";
import { tierFromRoles, type StaffTier } from "@/lib/roles";
import { availableExperiences, storeExperience, type Experience } from "@/lib/experience";
import { ExperienceSwitcher } from "@/components/ExperienceSwitcher";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { fmtDate } from "@/lib/date-format";
import { buildRoadsideIssue, ROADSIDE_TYPES } from "@/lib/driver-issues";
import { DANGER_BADGE } from "@/lib/badge-tone";

export const Route = createFileRoute("/portal")({
  head: () => ({
    meta: [{ title: "Driver Portal — REAL RENTALS" }, { name: "robots", content: "noindex" }],
  }),
  component: Portal,
});

const TABS = [
  { id: "dashboard", label: "Dashboard", icon: LayoutDashboard },
  { id: "vehicle", label: "Vehicle", icon: Car },
  { id: "documents", label: "Documents", icon: FileText },
  { id: "pictures", label: "Pictures", icon: ImageIcon },
  { id: "payments", label: "Payments", icon: CreditCard },
  { id: "deposit", label: "Deposit", icon: Wallet },
  { id: "maintenance", label: "Maintenance", icon: Wrench },
  { id: "issue", label: "Report Issue", icon: AlertTriangle },
  { id: "vendors", label: "Vendors", icon: Store },
  { id: "referrals", label: "Referrals", icon: Users },
  { id: "settings", label: "Settings", icon: SettingsIcon },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** Card stays unloaded unless DRIVER_DOC_EXPIRY_CARD_ENABLED is exactly true. */
function DocExpiryGate({ onOpenDocuments }: { onOpenDocuments: () => void }) {
  const [View, setView] = useState<
    null | ((props: { onOpenDocuments: () => void }) => React.ReactNode)
  >(null);
  useEffect(() => {
    if (DRIVER_DOC_EXPIRY_CARD_ENABLED !== true) return;
    let live = true;
    void import("@/components/portal/DriverDocExpiryCard").then((mod) => {
      if (live) setView(() => mod.DriverDocExpiryCard);
    });
    return () => {
      live = false;
    };
  }, []);
  if (DRIVER_DOC_EXPIRY_CARD_ENABLED !== true || View == null) return null;
  return <View onOpenDocuments={onOpenDocuments} />;
}

/** Card stays unloaded unless DRIVER_AGREEMENT_VIEW_ENABLED is exactly true. */
function DriverAgreementGate() {
  const [View, setView] = useState<null | (() => React.ReactNode)>(null);
  useEffect(() => {
    if (DRIVER_AGREEMENT_VIEW_ENABLED !== true) return;
    let live = true;
    void import("@/components/portal/DriverAgreementCard").then((mod) => {
      if (live) setView(() => mod.DriverAgreementCard);
    });
    return () => {
      live = false;
    };
  }, []);
  if (DRIVER_AGREEMENT_VIEW_ENABLED !== true || View == null) return null;
  return <View />;
}

/**
 * Tabs that only make sense once a vehicle is actually assigned.
 *
 * An approved applicant has an account from the moment we approve them, which
 * is well before they have a car. Showing them a Deposit tab reading $0 and a
 * Maintenance tab listing nothing is worse than not showing it: it reads like
 * something is broken.
 *
 * What is left — Dashboard, Documents, Payments, Pictures, Report Issue,
 * Referrals, Settings — all render truthfully with no active rental.
 * Pictures stays because the condition photos from a returned rental are
 * still the driver's to look at. Payments shows outstanding tolls and
 * citations from any earlier rental and nothing at all otherwise, Report
 * Issue files against a null rental by design, and Referrals needs no
 * vehicle. The three below are the ones that cannot mean anything yet.
 */
const RENTAL_TABS = new Set<Tab>(["vehicle", "deposit", "maintenance"]);


/** Staff read-only "Viewing as" preview: the selected driver's account id, or null. */
const PreviewDriverCtx = createContext<string | null>(null);
function usePreviewDriver() {
  return useContext(PreviewDriverCtx);
}
/** Portal read: in preview, asks the server for that driver's data (server re-checks Owner/Manager). */
function usePortalRead<F extends (...a: any[]) => Promise<any>>(fn: F): (..._a: any[]) => ReturnType<F> {
  const id = usePreviewDriver();
  const f = useServerFn(fn) as any;
  return (..._a: any[]) => f({ data: id ? { previewDriverId: id } : {} });
}
/** Portal write: refused in preview (and refused again on the server for staff). */
function usePortalWrite<F extends (...a: any[]) => Promise<any>>(fn: F): F {
  const id = usePreviewDriver();
  const f = useServerFn(fn) as any;
  return (id ? async () => { throw new Error("Driver Preview is read-only."); } : f) as F;
}
/** Portal read that also sends the caller's payload. Preview id is added here, never trusted alone. */
function usePortalCall<F extends (opts: { data: any }) => Promise<any>>(fn: F) {
  const id = usePreviewDriver();
  const f = useServerFn(fn) as any;
  return (data: Record<string, unknown>) =>
    f({ data: { ...data, ...(id ? { previewDriverId: id } : {}) } });
}
function usePreviewNull<F extends (...a: any[]) => Promise<any>>(fn: F, empty: Awaited<ReturnType<F>>): F {
  const id = usePreviewDriver();
  const f = useServerFn(fn) as any;
  return (id ? async () => empty : f) as F;
}
function ReadOnlyNote({ what }: { what: string }) {
  return <div className="rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">{what} are disabled in Driver Preview.</div>;
}

function PortalOpensAtPickup() {
  return (
    <div className="min-h-screen flex flex-col">
      <Nav />
      <div className="container-real py-32 text-center max-w-lg">
        <h1 className="text-2xl font-semibold">{PORTAL_OPENS_AT_PICKUP_TITLE}</h1>
        <p className="mt-3 text-muted-foreground text-sm leading-relaxed">{PORTAL_OPENS_AT_PICKUP_MESSAGE}</p>
        <button
          type="button"
          onClick={() => {
            void supabase.auth.signOut().then(() => {
              if (typeof window !== "undefined") window.location.assign("/login");
            });
          }}
          className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-real-red text-white px-6 py-2.5 text-sm font-medium"
        >
          Get My Secure Link
        </button>
      </div>
    </div>
  );
}

function Portal() {
  const [session, setSession] = useState<any>(null);
  const [checking, setChecking] = useState(true);
  const [isDriver, setIsDriver] = useState(false);
  const [staffTier, setStaffTier] = useState<StaffTier | null>(null);
  const wantsPreview = typeof window !== "undefined" && /^"?1"?$/.test(new URLSearchParams(window.location.search).get("preview") ?? "");
  const [tab, setTab] = useState<Tab>(() => (addDriverReturn(typeof window === "undefined" ? "" : window.location.search) ? "documents" : initialPortalTab<Tab>(typeof window === "undefined" ? "" : window.location.search, "dashboard", typeof window === "undefined" ? null : window.localStorage)) as Tab);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setChecking(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) {
      setIsDriver(false);
      return;
    }
    supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", session.user.id)
      .then(({ data }) => {
        const roles = ((data ?? []) as any[]).map((r) => String(r.role));
        setIsDriver(roles.includes("driver"));
        setStaffTier(tierFromRoles(roles));
      });
  }, [session]);

  // The Driver Portal opens at pickup (t466u). Checked for every signed-in
  // non-staff account, driver role or not: Reserved creates the login well
  // before pickup, and nothing before pickup may open the portal.
  const fetchGate = useServerFn(getMyPortalGate);
  const { data: gateData, isError: gateFailed } = useQuery({
    queryKey: ["portal-gate", session?.user?.id ?? null],
    queryFn: () => fetchGate(),
    enabled: Boolean(session),
  });
  const gate = gateData?.gate ?? null;

  // Shares PortalBody's query key, so this costs no extra request — it only
  // lets the shell know whether there is a rental before it draws the nav.
  const fetchDashboard = usePortalRead(getDriverDashboard);
  const { data: dash } = useQuery({
    queryKey: ["driver-dashboard"],
    queryFn: () => fetchDashboard(),
    enabled: isDriver,
  });
  const hasRental = Boolean(dash?.rental);
  const visibleTabs = useMemo(
    () => TABS.filter((t) => hasRental || !RENTAL_TABS.has(t.id)),
    [hasRental],
  );

  // A rental ending while someone is sitting on the Vehicle tab must not leave them
  // staring at a tab that is no longer in the nav.
  useEffect(() => {
    if (!visibleTabs.some((t) => t.id === tab)) setTab("dashboard");
  }, [visibleTabs, tab]);

  if (checking || (session && !gateData && !gateFailed)) {
    return (
      <div className="min-h-screen flex flex-col">
        <Nav />
        <div className="container-real py-32 text-center text-muted-foreground">Loading…</div>
      </div>
    );
  }
  if (!session) {
    return (
      <div className="min-h-screen flex flex-col">
        <Nav />
        <div className="container-real py-32 text-center max-w-lg">
          <h1 className="text-2xl font-semibold">Driver Portal</h1>
          <p className="mt-3 text-muted-foreground text-sm">
            Please sign in to access your driver portal.
          </p>
          <Link
            to="/login"
            search={(typeof window !== "undefined" && wantsPay(window.location.search) ? { pay: "balance" } : {}) as any}
            onClick={() => { if (typeof window !== "undefined" && wantsPay(window.location.search)) rememberPayIntent(window.localStorage); }}
            className="mt-6 inline-flex min-h-11 items-center rounded-lg bg-real-red text-white px-6 py-2.5 text-sm font-medium"
          >
            Sign In
          </Link>
        </div>
      </div>
    );
  }
  // Fails closed for renters: an unreadable gate does not open the portal.
  if (!staffTier && (gate === "pre_pickup" || gateFailed)) {
    return <PortalOpensAtPickup />;
  }
  if (!isDriver && wantsPreview && availableExperiences(staffTier, false).includes("driver")) {
    return <DriverPreview tier={staffTier} />;
  }
  if (!isDriver) {
    return <ApplicantHome />;
  }

  const current = TABS.find((t) => t.id === tab)!;

  return (
    <div className="min-h-screen flex flex-col bg-white">
      <div className="flex flex-1 min-h-0">
        <aside className="hidden md:flex w-60 flex-col bg-[#0b0b0d] text-white sticky top-0 h-screen">
          <div className="px-4 py-3 flex items-center justify-center">
            <Logo offset={false} />
          </div>
          <nav className="flex-1 px-3 py-4 space-y-1">
            {visibleTabs.map((t) => {
              const Icon = t.icon;
              const active = tab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition ${
                    active
                      ? "bg-real-red text-white"
                      : "text-white/70 hover:bg-white/5 hover:text-white"
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span>{t.label}</span>
                </button>
              );
            })}
            {DRIVER_HELP_ENABLED ? <DriverHelpLink /> : null}
          </nav>
        </aside>
        <div className="flex-1 min-w-0 flex flex-col">
          <Nav />
          <div className="md:hidden bg-[#0b0b0d] text-white">
            <div className="flex overflow-x-auto px-2 py-2 gap-1">
              {visibleTabs.map((t) => (
                <button
                  key={t.id}
                  onClick={() => setTab(t.id)}
                  className={`min-h-11 px-3 rounded-lg text-sm whitespace-nowrap ${
                    tab === t.id ? "bg-real-red" : "bg-white/5 text-white/70"
                  }`}
                >
                  {t.label}
                </button>
              ))}
              {DRIVER_HELP_ENABLED ? <DriverHelpLink compact /> : null}
            </div>
          </div>
          <main className="flex-1 min-w-0 bg-white">
            <header className="bg-white border-b border-border px-4 py-4 md:px-8 md:py-6">
              <h1 className="text-2xl font-semibold">{current.label}</h1>
            </header>
            <div className="p-4 md:p-8">
              <PortalBody tab={tab} onNavigate={setTab} />
            </div>
          </main>
        </div>
      </div>
    </div>
  );
}

function PortalBody({ tab, onNavigate }: { tab: Tab; onNavigate: (t: Tab) => void }) {
  const previewId = usePreviewDriver();
  const fetchDashboard = usePortalRead(getDriverDashboard);
  const { data, isLoading, error } = useQuery({
    queryKey: ["driver-dashboard"],
    queryFn: () => fetchDashboard(),
  });

  if (isLoading) return <div className="text-sm text-muted-foreground">Loading…</div>;
  if (error)
    return (
      <div className="text-sm text-real-red">
        Could not load your portal. {(error as Error).message}
      </div>
    );
  if (!data) return null;

  const body =
    tab === "dashboard" ? (
      <DashboardView data={data} onNavigate={onNavigate} />
    ) : tab === "documents" ? (
      <DocumentsView />
    ) : tab === "pictures" ? (
      <PicturesView />
    ) : tab === "settings" ? (
      <SettingsView />
    ) : tab === "issue" ? (
      <IssuesView />
    ) : tab === "referrals" ? (
      <ReferralsView />
    ) : tab === "vehicle" ? (
      <div className="space-y-6">
        {RENTER_PORTAL_ENABLED ? (
          <RenterPortalCard
            onOpenDocuments={() => onNavigate("documents")}
            onOpenSettings={() => onNavigate("settings")}
            onOpenPictures={() => onNavigate("pictures")}
            previewDriverId={previewId}
            readOnly={!!previewId}
          />
        ) : null}
        <VehicleView data={data} />
      </div>
    ) : tab === "vendors" ? (
      RENTER_PORTAL_ENABLED ? (
        <RenterVendors previewDriverId={previewId} readOnly={!!previewId} />
      ) : (
        <Stub label="Vendors" />
      )
    ) : tab === "payments" ? (
      <PaymentsView data={data} />
    ) : tab === "deposit" ? (
      <DepositView data={data} />
    ) : tab === "maintenance" ? (
      <MaintenanceView data={data} />
    ) : (
      <Stub label={TABS.find((t) => t.id === tab)!.label} />
    );

  return (
    <div className="space-y-6">
      {PORTAL_NOTICES_ENABLED ? <PortalNoticesGate onNavigate={onNavigate} /> : null}
      {RENTER_PAYMENT_BANNER_ENABLED === true ? <RenterPaymentBannerGate /> : null}
      {body}
    </div>
  );
}

function PortalNoticesGate({ onNavigate }: { onNavigate: (t: Tab) => void }) {
  const read = usePortalRead(getPortalNotices);
  return <PortalNotices onNavigate={onNavigate} read={() => read()} />;
}

function RenterPaymentBannerGate() {
  const phone = useBusinessPhone();
  const previewId = usePreviewDriver();
  const fetchBanner = usePortalRead(getMyPaymentBanner);
  const { data } = useQuery({
    queryKey: ["renter-payment-banner", previewId],
    queryFn: () => fetchBanner(),
    enabled: RENTER_PAYMENT_BANNER_ENABLED === true,
  });
  if (!data) return null;
  const model = renterPaymentBanner(
    { hasActiveRental: data.active, weeklyRate: data.weeklyRate, nextPaymentDue: data.nextPaymentDue },
    new Date(),
    phone.display,
  );
  if (!model) return null;
  return <RenterPaymentBanner model={model} phone={phone} />;
}

function Stub({ label }: { label: string }) {
  const businessPhone = useBusinessPhone();
  return (
    <div className="rounded-2xl border border-border p-10 text-center">
      <h2 className="text-lg font-semibold">{label}</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        This section isn't available yet. Driver support can help you in the meantime.
      </p>
      <div className="mt-5 flex items-center justify-center gap-2">
        <a
          href={businessPhone.tel}
          className="inline-flex items-center gap-1.5 rounded-lg bg-real-red text-white px-4 py-2 text-sm font-medium"
        >
          <Phone className="w-4 h-4" /> Call Support
        </a>
        <a
          href="mailto:team@drivereal.com"
          className="inline-flex items-center rounded-lg border border-border px-4 py-2 text-sm hover:bg-soft"
        >
          Email Support
        </a>
      </div>
    </div>
  );
}

type DueRental = { weekly_rate: number; next_payment_due: string | null; next_due?: { date: string; amount: number } | null };
/** The shared ledger's next due amount (rental-ledger.ts), else the weekly rate. */
function nextDueAmount(rental: DueRental): number {
  return rental.next_due?.amount ?? rental.weekly_rate;
}
/** The shared ledger's next due date, else the rental's own date. */
function nextDueDate(rental: DueRental): string | null {
  return rental.next_due?.date ?? rental.next_payment_due;
}

function fmt(amount: number) {
  return amount.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function PortalDocumentUpdate() {
  const previewId = usePreviewDriver();
  const fetchUpdates = usePortalRead(getPortalDocumentUpdates);
  const { data, isError, isLoading, refetch } = useQuery({
    queryKey: ["portal-document-update", previewId ?? "self"],
    queryFn: () => fetchUpdates(),
    enabled: PORTAL_DOCUMENT_UPDATE_ENABLED === true,
  });
  if (PORTAL_DOCUMENT_UPDATE_ENABLED !== true) return null;
  if (isLoading || isError || !data?.length) return null;
  return (
    <DocumentUpdateCard
      items={data}
      readOnly={previewId != null}
      onUploaded={() => {
        void refetch();
      }}
    />
  );
}

function DocumentsView() {
  const docsPreviewId = usePreviewDriver();
  const fetchDocs = usePortalRead(getDriverDocuments);
  const { data, isLoading } = useQuery({
    queryKey: ["driver-documents"],
    queryFn: () => fetchDocs(),
  });
  const shared = (data ?? []).filter((d) => d.kind === "receipt");
  const portalDocuments = useMemo(() => data ?? [], [data]);

  return (
    <div className="w-full space-y-5">
      <AgreementsView />

      <div className="rounded-2xl border border-border bg-white p-5">
        <h3 className="font-semibold">Your Documents</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Every upload stays on file. The newest file in each category is marked Latest, with its upload date and time.
        </p>
        <div className="mt-4">
          <DocumentVault
            mode="driver"
            readOnly={Boolean(docsPreviewId)}
            initialDocuments={portalDocuments}
            externalLoading={isLoading}
          />
        </div>
      </div>

      <AddDriverCard previewDriverId={docsPreviewId} />

      {!isLoading && shared.length > 0 ? (
        <div className="rounded-2xl border border-border bg-white p-5">
          <h3 className="font-semibold">Shared By Our Team</h3>
          <ul className="mt-3 divide-y divide-border">
            {shared.map((d) => (
              <li key={d.id} className="py-3 flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium ">{enumDisplayLabel(d.kind)}</div>
                  <div className="text-xs text-muted-foreground">
                    Added {fmtDate(d.created_at)}
                    {d.notes ? ` · ${d.notes}` : ""}
                  </div>
                </div>
                {d.url ? (
                  <a
                    href={d.url}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1.5 text-xs text-real-red hover:underline shrink-0"
                  >
                    <Download className="w-3.5 h-3.5" /> Open
                  </a>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}

function AgreementsView() {
  const fetchAgreements = usePortalRead(getMyAgreements);
  const sign = usePortalWrite(signMyAgreement);
  const recordFeeConsent = useServerFn(recordReservationFeeSmsConsent);
  const getPdf = useServerFn(getAgreementPdf);
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["driver-agreements"],
    queryFn: () => fetchAgreements(),
  });
  const [openId, setOpenId] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [smsChecked, setSmsChecked] = useState(false);
  // $50 Reservation Fee step after a portal signature: the same Checkout the email links to.
  const [feeStep, setFeeStep] = useState<ReservationFeeSigningStep | null>(null);
  const [feeSms, setFeeSms] = useState<{ needed: boolean; ticket: string | null }>({ needed: false, ticket: null });

  if (isLoading) return null;
  const feeCard = feeStep ? (
    <div className="rounded-2xl border border-border bg-white p-5">
      <h3 className="font-semibold">Agreement Signed</h3>
      <ReservationFeeNextStep
        step={feeStep}
        smsConsent={feeSms.needed && feeSms.ticket ? {
          checked: smsChecked,
          onChange: setSmsChecked,
          onCommit: async (checked) => {
            await recordFeeConsent({ data: { ticket: feeSms.ticket as string, consent: checked } });
          },
        } : null}
      />
    </div>
  ) : null;
  // Drafts are not issued agreements and never reach the driver. Voided rows
  // stay visible, neutrally, with no signing call to action.
  const rows = (data ?? [])
    .map((a) => ({ ...a, state: portalAgreementState(a) }))
    .filter((a) => a.state === "awaiting_signature" || a.state === "signing");
  if (rows.length === 0) return feeCard;

  return (
    <>
    {feeCard}
    <div className="rounded-2xl border border-border bg-white p-5">
      <h3 className="font-semibold">Agreements To Sign</h3>
      <ul className="mt-3 divide-y divide-border">
        {rows.map((a) => (
          <li key={a.id} className="py-3">
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <div className="text-sm font-medium truncate">{a.title}</div>
                <div className="text-xs text-muted-foreground">
                  {a.state === "signed" && a.signed_at
                    ? `Signed ${fmtDate(a.signed_at)}`
                    : portalAgreementStatusLabel(a.state)}
                </div>
              </div>
              <div className="flex items-center gap-3 shrink-0">
                {a.state === "signed" && a.document_id ? (
                  <button
                    onClick={async () => {
                      try {
                        saveAgreementPdf(await getPdf({ data: { agreementId: a.id } }));
                      } catch (e: any) {
                        toast.error(e?.message || "Could not download the PDF");
                      }
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-real-red"
                  >
                    <Download className="w-3.5 h-3.5" /> PDF
                  </button>
                ) : null}
                {a.state === "signed" || a.state === "awaiting_signature" ? (
                  <button
                    onClick={() => {
                      setOpenId(openId === a.id ? null : a.id);
                      setName("");
                      setAgree(false);
                    }}
                    className="text-xs font-semibold text-real-red"
                  >
                    {a.state === "signed" ? "View" : openId === a.id ? "Close" : "Review & Sign"}
                  </button>
                ) : null}
              </div>
            </div>

            {openId === a.id && (a.state === "signed" || a.state === "awaiting_signature") ? (
              <div className="mt-3 rounded-xl border border-border bg-muted/30 p-4">
                {a.source === "standalone" && a.source_pdf ? (
                  <StandaloneDocumentView source={a.source_pdf} />
                ) : (
                  <pre className="whitespace-pre-wrap font-sans text-[13px] leading-6 max-h-72 overflow-y-auto">
                    {layoutToText(a.body)}
                  </pre>
                )}
                {a.state === "awaiting_signature" ? (
                  <div className="mt-4">
                    <SigningPanel
                      body={a.body}
                      defaultName={name}
                      busy={busy}
                      document={a.source === "standalone"}
                      smsConsent={a.source !== "standalone" && a.smsConsentNeeded ? { checked: smsChecked, onChange: setSmsChecked } : null}
                      onSubmit={async (v) => {
                        setBusy(true);
                        try {
                          const res = await sign({
                            data: {
                              agreementId: a.id,
                              signerName: v.signerName,
                              agree: true,
                              adoption: v.adoption,
                              ...(a.source !== "standalone" && a.smsConsentNeeded ? { smsConsent: smsChecked } : {}),
                            },
                          });
                          setFeeStep((res as any)?.reservationFee ?? null);
                          setSmsChecked(false);
                          setFeeSms({
                            needed: (res as { smsConsentNeeded?: boolean })?.smsConsentNeeded === true,
                            ticket: (res as { smsConsentTicket?: string | null })?.smsConsentTicket ?? null,
                          });
                          toast.success(a.source === "standalone" ? "Document signed" : "Agreement signed");
                          setOpenId(null);
                          await refetch();
                        } catch (e: any) {
                          toast.error(e?.message || "Could not record your signature");
                        } finally {
                          setBusy(false);
                        }
                      }}
                    />
                  </div>
                ) : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </div>
    </>
  );
}

function IssuesView() {
  return <IssuesViewInner />;
}

function RoadsideHelpForm({ onReported }: { onReported: () => void }) {
  const businessPhone = useBusinessPhone();
  const submitIssue = usePortalWrite(createDriverIssue);
  const [kind, setKind] = useState<string>(ROADSIDE_TYPES[0].kind);
  const [location, setLocation] = useState("");
  const [drivable, setDrivable] = useState<boolean | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (drivable === null) return;
    setBusy(true);
    try {
      const res = await submitIssue({ data: buildRoadsideIssue({ kind, location, drivable, note }) });
      if ("error" in res) throw new Error(res.error);
      toast.success("Roadside request sent. Keep the number above handy.");
      setLocation("");
      setNote("");
      setDrivable(null);
      setKind(ROADSIDE_TYPES[0].kind);
      onReported();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send roadside request");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form
      onSubmit={submit}
      className="rounded-2xl border border-[#D03020] bg-white p-5"
      data-testid="need-roadside-help"
    >
      <h3 className="font-semibold text-[#D03020]">Need Roadside Help</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Breakdown, flat, lockout, accident, or a tow. Call this number, then send the details.
      </p>
      <a
        href={businessPhone.tel}
        className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#D03020] px-4 py-2.5 text-base font-semibold text-white"
      >
        <Phone className="w-5 h-5" />
        {businessPhone.display}
      </a>

      <div className="mt-5 text-sm font-medium">What Happened</div>
      <div className="mt-2 flex flex-wrap gap-2">
        {ROADSIDE_TYPES.map((t) => (
          <button
            key={t.kind}
            type="button"
            onClick={() => setKind(t.kind)}
            className={`rounded-lg px-3 py-1.5 text-sm border transition ${
              kind === t.kind
                ? "border-[#D03020] text-[#D03020] bg-[#D03020]/5"
                : "border-border text-muted-foreground hover:bg-soft"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      <label className="block mt-4 text-sm font-medium" htmlFor="roadside-location">
        Where Are You
      </label>
      <input
        id="roadside-location"
        value={location}
        onChange={(e) => setLocation(e.target.value)}
        placeholder="Optional. Cross street, exit, or address"
        className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm bg-white outline-none focus:border-real-red"
      />

      <div className="mt-4 text-sm font-medium">Is The Car Drivable</div>
      <div className="mt-2 flex gap-2">
        {[
          { id: true, label: "Yes" },
          { id: false, label: "No" },
        ].map((opt) => (
          <button
            key={opt.label}
            type="button"
            onClick={() => setDrivable(opt.id)}
            className={`rounded-lg px-3 py-1.5 text-sm border transition ${
              drivable === opt.id
                ? "border-[#D03020] text-[#D03020] bg-[#D03020]/5"
                : "border-border text-muted-foreground hover:bg-soft"
            }`}
          >
            {opt.label}
          </button>
        ))}
      </div>

      <label className="block mt-4 text-sm font-medium" htmlFor="roadside-note">
        Anything Else
      </label>
      <textarea
        id="roadside-note"
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        placeholder="Optional. What you see, or what you already tried"
        className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm bg-white outline-none focus:border-real-red"
      />

      <button
        type="submit"
        disabled={busy || drivable === null}
        className="mt-5 inline-flex items-center justify-center rounded-lg bg-[#D03020] text-white px-5 py-2.5 text-sm font-semibold disabled:opacity-50"
      >
        {busy ? "Sending…" : "Send Roadside Request"}
      </button>
    </form>
  );
}

function ProfileForm({ profile, onSaved }: { profile: any; onSaved: () => void }) {
  const save = usePortalWrite(updateDriverProfile);
  const [f, setF] = useState({
    full_name: profile?.full_name ?? "",
    email: profile?.email ?? "",
    phone: profile?.phone ?? "",
    address: profile?.address ?? "",
    city: profile?.city ?? "",
    state: profile?.state ?? "",
    zip: profile?.zip ?? "",
  });
  const [busy, setBusy] = useState(false);

  const phoneChanged =
    String(f.phone).replace(/\D/g, "").slice(-10) !==
    String(profile?.phone ?? "")
      .replace(/\D/g, "")
      .slice(-10);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await save({ data: f });
      if ("error" in res) throw new Error(res.error);
      toast.success("Details updated");
      onSaved();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save your details");
    } finally {
      setBusy(false);
    }
  }

  const field = (key: keyof typeof f, label: string, type = "text") => (
    <div>
      <div className="text-[10px] tracking-wider text-muted-foreground font-semibold">
        {label}
      </div>
      <input
        type={type}
        value={f[key]}
        onChange={(e) => setF((p) => ({ ...p, [key]: e.target.value }))}
        className="mt-1.5 w-full rounded-lg border border-border px-3 py-2 text-sm"
      />
    </div>
  );

  return (
    <form onSubmit={submit} className="rounded-2xl border border-border bg-white p-5">
      <h3 className="font-semibold">Your Details</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Keep these current — we use them to reach you about your rental.
      </p>
      <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-3">
        {field("full_name", "Full name")}
        <div>
          <div className="text-[10px] tracking-wider text-muted-foreground font-semibold">Phone</div>
          <PhoneInput
            value={f.phone}
            onValueChange={(phone) => setF((p) => ({ ...p, phone }))}
            className="mt-1.5 w-full rounded-lg border border-border px-3 py-2 text-sm"
          />
        </div>
        {/* Read-only. The address is the account identity and the one every
            agreement, receipt and password reset goes to, so it changes through
            the request box below rather than in place. */}
        <div className="sm:col-span-2">
          <label className="block">
            <span className="text-[10px] tracking-wider text-muted-foreground font-semibold">
              Email
            </span>
            <div className="mt-1 w-full rounded-lg bg-soft px-4 py-2.5 text-sm text-muted-foreground">
              {f.email || "—"}
            </div>
            <span className="mt-1 block text-[11px] text-muted-foreground">
              Ask us below to change this — it's how you sign in.
            </span>
          </label>
        </div>
        <div className="sm:col-span-2">{field("address", "Street address")}</div>
        {field("city", "City")}
        <div className="grid grid-cols-2 gap-3">
          {field("state", "State")}
          {field("zip", "ZIP")}
        </div>
      </div>
      {phoneChanged ? (
        <p className="mt-3 text-xs text-muted-foreground">
          Changing your number turns text updates off until you opt in again from the new phone.
        </p>
      ) : null}
      <button
        type="submit"
        disabled={busy}
        className="mt-4 inline-flex items-center rounded-lg bg-real-red text-white px-4 py-2 text-sm font-medium disabled:opacity-50"
      >
        {busy ? "Saving…" : "Save Changes"}
      </button>
    </form>
  );
}

/**
 * The renter's sign-off on the car's condition at handover.
 *
 * Our checklist and any optional photos only record our side of it. Until the
 * renter agrees to that record, a damage dispute at return is our word against
 * theirs — so this puts the full inspection and any checkout photos in front
 * of them, with room to note anything they disagree with, before they sign.
 */
function CheckoutSignOffCard() {
  const fetchInspection = usePreviewNull(getMyCheckoutInspection, null);
  const sign = usePortalWrite(signCheckoutInspection);
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["checkout-inspection"],
    queryFn: () => fetchInspection(),
  });

  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [agree, setAgree] = useState(false);
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);

  if (isLoading || !data) return null;

  const signed = !!data.signedAt;
  const failed = data.items.filter((i) => i.result === "fail");

  async function submit() {
    setBusy(true);
    try {
      const res = await sign({
        data: {
          inspectionId: data!.id,
          signerName: name.trim(),
          agree: true,
          notes: notes.trim() || null,
        },
      });
      if ("error" in res) throw new Error(res.error);
      toast.success("Thanks — your sign-off is on file");
      setOpen(false);
      await refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not record your signature");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className={`rounded-2xl border bg-white p-5 ${signed ? "border-border" : "border-real-red/40"}`}
    >
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h3 className="font-semibold">Vehicle Inspection Report: Pickup</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            {signed
              ? `You signed this on ${fmtDate(data.signedAt as string)}.`
              : "Please review how the car was handed over and confirm you agree. This protects you if there is ever a question about damage."}
          </p>
        </div>
        {signed ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-emerald-100 text-emerald-800 px-2.5 py-1 text-xs font-medium">
            <CheckCircle2 className="w-3.5 h-3.5" /> Signed
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-real-red/10 text-real-red px-2.5 py-1 text-xs font-medium">
            <AlertTriangle className="w-3.5 h-3.5" /> Needs your signature
          </span>
        )}
      </div>

      <dl className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
        <Fact label="Vehicle" value={data.vehicleLabel} />
        <Fact
          label="Odometer"
          value={data.odometer ? `${data.odometer.toLocaleString()} mi` : "—"}
        />
        <Fact label="Fuel" value={data.fuelLevel ? data.fuelLevel.replace(/_/g, " ") : "—"} />
        <Fact
          label="Inspected"
          value={data.completedAt ? fmtDate(data.completedAt) : "—"}
        />
      </dl>

      {failed.length > 0 ? (
        <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50 p-3">
          <div className="text-sm font-semibold text-amber-900">Noted before you took the car</div>
          <ul className="mt-1 space-y-0.5 text-sm text-amber-900/90">
            {failed.map((i) => (
              <li key={i.label}>
                • {i.label}
                {i.notes ? ` — ${i.notes}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {data.media.length > 0 ? (
        <div className="mt-4">
          <div className="text-[10px] tracking-wider text-muted-foreground font-semibold">
            Photos taken at handover
          </div>
          <div className="mt-2 grid grid-cols-3 sm:grid-cols-5 gap-2">
            {data.media.map((m) => (
              <a
                key={m.id}
                href={m.url ?? "#"}
                target="_blank"
                rel="noreferrer"
                className="block overflow-hidden rounded-lg border border-border"
              >
                {m.media_type === "video" ? (
                  <div className="h-20 w-full bg-soft flex items-center justify-center text-[11px] text-muted-foreground">
                    Video
                  </div>
                ) : (
                  <img
                    src={m.url ?? ""}
                    alt={m.angle ?? "condition"}
                    loading="lazy"
                    className="h-20 w-full object-cover"
                  />
                )}
              </a>
            ))}
          </div>
        </div>
      ) : null}

      {data.driverNotes ? (
        <div className="mt-4 rounded-xl border border-border bg-soft p-3 text-sm">
          <span className="font-medium">Your note:</span> {data.driverNotes}
        </div>
      ) : null}

      {!signed ? (
        <div className="mt-4">
          {!open ? (
            <button
              onClick={() => setOpen(true)}
              className="rounded-lg bg-real-red text-white px-5 py-2.5 text-sm font-semibold"
            >
              Review &amp; Sign
            </button>
          ) : (
            <div className="space-y-3 rounded-xl border border-border bg-soft p-4">
              <details className="text-sm">
                <summary className="cursor-pointer font-medium">
                  See The Full {data.items.length}-Point Checklist
                </summary>
                <ul className="mt-2 space-y-1">
                  {data.items.map((i) => (
                    <li key={`${i.section}-${i.label}`} className="flex justify-between gap-3">
                      <span className="text-muted-foreground">{i.label}</span>
                      <span className="shrink-0">{i.result}</span>
                    </li>
                  ))}
                </ul>
              </details>

              <div>
                <div className="text-[10px] tracking-wider text-muted-foreground font-semibold">
                  Anything you disagree with or want noted?
                </div>
                <textarea
                  value={notes}
                  onChange={(e) => setNotes(e.target.value)}
                  rows={2}
                  placeholder="e.g. scratch on the rear bumper was already there"
                  className="mt-1.5 w-full rounded-lg border border-border px-3 py-2 text-sm bg-white"
                />
              </div>

              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Type your full legal name"
                className="w-full rounded-lg border border-border px-3 py-2 text-sm bg-white"
              />
              <label className="flex items-start gap-2 text-xs">
                <input
                  type="checkbox"
                  checked={agree}
                  onChange={(e) => setAgree(e.target.checked)}
                  className="mt-0.5"
                />
                <span>
                  I have reviewed the {data.media.length > 0 ? "photos and " : ""}checklist above and agree this is the condition of
                  the vehicle as I received it. Typing my name is my legal electronic signature.
                </span>
              </label>
              <div className="flex gap-2">
                <button
                  disabled={busy || !agree || name.trim().length < 2}
                  onClick={submit}
                  className="rounded-lg bg-real-red text-white px-5 py-2.5 text-sm font-semibold disabled:opacity-40"
                >
                  {busy ? "Signing…" : "Sign"}
                </button>
                <button
                  onClick={() => setOpen(false)}
                  className="rounded-lg border border-border px-4 py-2.5 text-sm"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[10px] tracking-wider text-muted-foreground font-semibold">
        {label}
      </dt>
      <dd className="mt-0.5 ">{value}</dd>
    </div>
  );
}

function PicturesView() {
  const picsPreviewId = usePreviewDriver();
  const fetchPics = usePortalRead(getDriverPictures);
  const loadStaffPhotos = usePortalRead(getDriverStaffPhotos);
  const openStaffPhoto = usePortalCall(openDriverStaffPhoto);
  const fetchCondition = usePreviewNull(listConditionMedia, [] as any);
  const fetchDashboard = usePortalRead(getDriverDashboard);

  const { data: dash } = useQuery({
    queryKey: ["driver-dashboard"],
    queryFn: () => fetchDashboard(),
  });
  const { data: pics, isLoading } = useQuery({
    queryKey: ["driver-pictures"],
    queryFn: () => fetchPics(),
  });
  const {
    data: condition,
    isLoading: loadingCondition,
    refetch: refetchCondition,
  } = useQuery({ queryKey: ["driver-condition"], queryFn: () => fetchCondition({ data: {} }) });

  const vehicleId = dash?.vehicle?.id ?? null;
  const rentalId = dash?.rental?.id ?? null;
  const media = condition ?? [];
  const grouped = useMemo(() => {
    return groupConditionPhotos(
      media.map((m: any) => ({
        ...m,
        phase: m.phase ?? null,
        capturedByRole: m.captured_by_role ?? null,
      })),
    );
  }, [media]);

  return (
    <div className="w-full space-y-5">
      <DriverStaffPhotos
        cacheKey={picsPreviewId ?? "self"}
        load={() => loadStaffPhotos()}
        open={(photo) => openStaffPhoto({ id: photo.id, kind: photo.kind })}
      />
      <CheckoutSignOffCard />

      {vehicleId ? (
        <>
          <div className="rounded-2xl border border-border bg-white p-5">
            <h3 className="font-semibold">Proof Of Condition</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              Photograph the car at pickup and return — and if something happens mid-rental. Prefer the
              camera so date and time stay on the file. You can see ours too.
            </p>
          </div>

          {CONDITION_SECTIONS.map((section) => {
            const bucket = grouped[section.key];
            const ours = bucket.staff;
            const yours = bucket.driver;
            return (
              <div key={section.key} className="space-y-3">
                <div className="rounded-2xl border border-border bg-white p-5 pb-3">
                  <h3 className="font-semibold">{section.title}</h3>
                  <p className="mt-1 text-sm text-muted-foreground">{section.blurb}</p>
                </div>

                <ConditionUploader
                  title={ROLE_SUBSECTION.staff}
                  hint="Taken by our team."
                  vehicleId={vehicleId}
                  rentalId={rentalId}
                  phase={section.uploadPhase}
                  media={ours}
                  readOnly
                  onChanged={() => refetchCondition()}
                />

                {picsPreviewId ? (
                  <ReadOnlyNote what={`${section.title} · ${ROLE_SUBSECTION.driver}`} />
                ) : (
                  <ConditionUploader
                    title={ROLE_SUBSECTION.driver}
                    hint="Prefer the camera so date and time stay on the file."
                    vehicleId={vehicleId}
                    rentalId={rentalId}
                    phase={section.uploadPhase}
                    media={yours}
                    defaultAngle={section.key === "during" ? "damage" : "front"}
                    onChanged={() => refetchCondition()}
                  />
                )}
              </div>
            );
          })}
        </>
      ) : (
        <div className="rounded-2xl border border-border bg-white p-5">
          <h3 className="font-semibold">Proof Of Condition</h3>
          <div className="mt-6 rounded-xl border border-dashed border-border p-8 text-center">
            <ImageIcon className="w-6 h-6 mx-auto text-muted-foreground" strokeWidth={1.75} />
            <div className="mt-3 text-sm font-medium">No Vehicle Assigned Yet</div>
            <p className="mt-1 text-xs text-muted-foreground">
              Once a vehicle is assigned you can upload pickup and return photos here.
            </p>
          </div>
        </div>
      )}

      {!isLoading && (pics ?? []).length > 0 ? (
        <div className="rounded-2xl border border-border bg-white p-5">
          <h3 className="font-semibold">Listing Photos</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Photos of the vehicle on your active rental.
          </p>
          <div className="mt-4 grid grid-cols-2 md:grid-cols-3 gap-3">
            {(pics ?? []).map((p) => (
              <a
                key={p.url}
                href={p.url}
                target="_blank"
                rel="noreferrer"
                className="group block overflow-hidden rounded-xl border border-border"
              >
                <img
                  src={p.url}
                  alt={p.label}
                  loading="lazy"
                  className="h-40 w-full object-cover transition-transform group-hover:scale-[1.03]"
                />
                <div className="px-3 py-2 text-xs text-muted-foreground truncate">{p.label}</div>
              </a>
            ))}
          </div>
        </div>
      ) : null}

      {loadingCondition ? (
        <div className="text-sm text-muted-foreground">Loading photos…</div>
      ) : null}
    </div>
  );
}

function SettingsView() {
  const fetchProfile = usePortalRead(getDriverProfile);
  const submitIssue = usePortalWrite(createDriverIssue);
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["driver-profile"],
    queryFn: () => fetchProfile(),
  });
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  async function requestChange(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await submitIssue({
        data: {
          title: "Account Detail Update Request",
          body: note,
          kind: "account",
          severity: "low",
        },
      });
      if ("error" in res) throw new Error(res.error);
      toast.success("Request sent. Our team will update your details.");
      setNote("");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send request");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-6">
      {isLoading ? (
        <div className="rounded-2xl border border-border bg-white p-5 text-sm text-muted-foreground">
          Loading…
        </div>
      ) : (
        <ProfileForm profile={data ?? null} onSaved={() => refetch()} />
      )}

      <div className="rounded-2xl border border-border bg-white p-5">
        <h3 className="font-semibold">Application</h3>
        <dl className="mt-4 divide-y divide-border">
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-sm text-muted-foreground">Status</dt>
            <dd className="text-sm font-medium text-right">
              {data?.status ? formatStatusLabel(data.status) : "—"}
            </dd>
          </div>
          <div className="py-2.5 flex items-center justify-between gap-4">
            <dt className="text-sm text-muted-foreground">Applied</dt>
            <dd className="text-sm font-medium text-right">
              {data?.applied_at ? fmtDate(data.applied_at) : "—"}
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">
          Your rental status, rates and approval are managed by our team. Use the form below to ask
          about those.
        </p>
      </div>

      <form onSubmit={requestChange} className="rounded-2xl border border-border bg-white p-5">
        <h3 className="font-semibold">Request A Change</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Anything else you need updated — our team will take care of it.
        </p>
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={4}
          placeholder="e.g. New phone number is (813) 555-0143"
          className="mt-3 w-full rounded-lg border border-border px-3 py-2 text-sm"
        />
        <button
          type="submit"
          disabled={busy || note.trim().length < 3}
          className="mt-3 inline-flex items-center rounded-lg bg-real-red text-white px-4 py-2 text-sm font-medium disabled:opacity-50"
        >
          {busy ? "Sending…" : "Send Request"}
        </button>
      </form>

      <div className="rounded-2xl border border-border bg-white p-5 flex items-center justify-between gap-4">
        <div>
          <h3 className="font-semibold">Session</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Sign out of the driver portal on this device.
          </p>
        </div>
        <button
          onClick={async () => {
            await supabase.auth.signOut();
            window.location.href = "/portal";
          }}
          className="rounded-lg border border-border px-4 py-2 text-sm hover:bg-soft"
        >
          Sign Out
        </button>
      </div>
    </div>
  );
}

function IssuesViewInner() {
  const businessPhone = useBusinessPhone();
  const fetchIssues = usePortalRead(getDriverIssues);
  const submitIssue = usePortalWrite(createDriverIssue);
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["driver-issues"],
    queryFn: () => fetchIssues(),
  });
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [severity, setSeverity] = useState("normal");
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await submitIssue({ data: { title, body, severity } });
      if ("error" in res) throw new Error(res.error);
      toast.success("Issue reported. Our team will follow up.");
      setTitle("");
      setBody("");
      setSeverity("normal");
      refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not submit issue");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-6">
      <RoadsideHelpForm onReported={() => refetch()} />
      <WhatToDoGuides phone={businessPhone} />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      <form onSubmit={submit} className="rounded-2xl border border-border bg-white p-5">
        <h3 className="font-semibold">Report An Issue</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Mechanical problems, accidents, or anything else we should know about.
        </p>
        <label className="block mt-4 text-xs tracking-wider text-muted-foreground">
          What's Wrong?
        </label>
        <input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="e.g. Check engine light is on"
          className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm bg-white outline-none focus:border-real-red"
          required
        />
        <label className="block mt-4 text-xs tracking-wider text-muted-foreground">
          Details
        </label>
        <textarea
          value={body}
          onChange={(e) => setBody(e.target.value)}
          rows={4}
          placeholder="When it started, any noises, whether the car is drivable…"
          className="mt-1 w-full rounded-lg border border-border px-3 py-2 text-sm bg-white outline-none focus:border-real-red"
        />
        <label className="block mt-4 text-xs tracking-wider text-muted-foreground">
          Urgency
        </label>
        <div className="mt-1 flex gap-2">
          {[
            { id: "low", label: "Low" },
            { id: "normal", label: "Normal" },
            { id: "urgent", label: "Urgent" },
          ].map((s) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setSeverity(s.id)}
              className={`rounded-lg px-3 py-1.5 text-xs border transition ${
                severity === s.id
                  ? "border-real-red text-real-red bg-real-red/5"
                  : "border-border text-muted-foreground hover:bg-soft"
              }`}
            >
              {s.label}
            </button>
          ))}
        </div>
        <button
          type="submit"
          disabled={busy}
          className="mt-5 inline-flex items-center justify-center rounded-lg bg-real-red text-white px-5 py-2.5 text-sm font-semibold disabled:opacity-50"
        >
          {busy ? "Submitting…" : "Submit Issue"}
        </button>
        <p className="mt-3 text-xs text-muted-foreground">
          If the vehicle is unsafe to drive, call us right away at{" "}
          <a href={businessPhone.tel} className="text-real-red hover:underline">
            {businessPhone.display}
          </a>
          .
        </p>
      </form>

      <div className="rounded-2xl border border-border bg-white p-5">
        <h3 className="font-semibold">Your Reports</h3>
        {isLoading ? (
          <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
        ) : (data ?? []).length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-border p-8 text-center">
            <AlertTriangle className="w-6 h-6 mx-auto text-muted-foreground" strokeWidth={1.75} />
            <div className="mt-3 text-sm font-medium">No Reports Yet</div>
            <p className="mt-1 text-xs text-muted-foreground">
              Anything you report shows up here with its status.
            </p>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {(data ?? []).map((i) => (
              <li key={i.id} className="py-3">
                <div className="flex items-center justify-between gap-3">
                  <div className="text-sm font-medium">{i.title}</div>
                  <span
                    className={`text-[10px] tracking-wider px-2 py-0.5 rounded-full ${
                      i.status === "resolved"
                        ? "bg-emerald-100 text-emerald-800"
                        : i.status === "open"
                          ? "bg-amber-100 text-amber-800"
                          : "bg-gray-100 text-gray-700"
                    }`}
                  >
                    {formatStatusLabel(i.status)}
                  </span>
                </div>
                {i.body && (
                  <p className="mt-1 text-xs text-muted-foreground line-clamp-2">{i.body}</p>
                )}
                <div className="mt-1 text-[11px] text-muted-foreground">
                  {fmtDate(i.created_at)} · {i.severity}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      </div>
    </div>
  );
}

function ReferralsView() {
  const fetchReferrals = usePortalRead(getDriverReferrals);
  const submitReferral = usePortalWrite(createDriverReferral);
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["driver-referrals"],
    queryFn: () => fetchReferrals(),
  });
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);

  const earned = (data ?? [])
    .filter((r) => r.status === "paid")
    .reduce((s, r) => s + r.reward_amount, 0);
  const pending = (data ?? []).filter((r) => r.status !== "paid").length;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await submitReferral({ data: { email } });
      if ("error" in res) throw new Error(res.error);
      toast.success("Referral sent to our team.");
      setEmail("");
      refetch();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not submit referral");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full space-y-6">
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <MetricTile label="Rewards Earned" value={fmt(earned)} sub="Paid out to date" />
        <MetricTile label="Referrals Pending" value={`${pending}`} sub="Awaiting first rental" />
        <MetricTile label="Total Referrals" value={`${(data ?? []).length}`} />
      </div>

      <form onSubmit={submit} className="rounded-2xl border border-border bg-white p-5">
        <h3 className="font-semibold">Refer A Driver</h3>
        <p className="mt-1 text-sm text-muted-foreground">
          Send us their email and we'll take it from there. You earn once they start renting.
        </p>
        <div className="mt-4 flex flex-col sm:flex-row gap-2">
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="driver@email.com"
            required
            className="flex-1 rounded-lg border border-border px-3 py-2 text-sm bg-white outline-none focus:border-real-red"
          />
          <button
            type="submit"
            disabled={busy}
            className="rounded-lg bg-real-red text-white px-5 py-2.5 text-sm font-semibold disabled:opacity-50"
          >
            {busy ? "Sending…" : "Send Referral"}
          </button>
        </div>
      </form>

      <div className="rounded-2xl border border-border bg-white p-5">
        <h3 className="font-semibold">Your Referrals</h3>
        {isLoading ? (
          <p className="mt-3 text-sm text-muted-foreground">Loading…</p>
        ) : (data ?? []).length === 0 ? (
          <div className="mt-6 rounded-xl border border-dashed border-border p-8 text-center">
            <Users className="w-6 h-6 mx-auto text-muted-foreground" strokeWidth={1.75} />
            <div className="mt-3 text-sm font-medium">No Referrals Yet</div>
            <p className="mt-1 text-xs text-muted-foreground">
              Refer a driver above to start earning.
            </p>
          </div>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {(data ?? []).map((r) => (
              <li key={r.id} className="py-3 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-sm truncate">{r.referred_email ?? "Referred driver"}</div>
                  <div className="text-xs text-muted-foreground">
                    {fmtDate(r.created_at)}
                  </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <span className="text-sm font-medium">{fmt(r.reward_amount)}</span>
                  <span
                    className={`text-[10px] tracking-wider px-2 py-0.5 rounded-full ${
                      r.status === "paid"
                        ? "bg-emerald-100 text-emerald-800"
                        : "bg-gray-100 text-gray-700"
                    }`}
                  >
                    {formatStatusLabel(r.status)}
                  </span>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * What an approved applicant sees before a vehicle is assigned.
 *
 * This space used to read "No Active Rental" and stop there, which was both
 * accurate and useless. The time between approval and pickup is when the two
 * things that actually hold a rental up — documents and a signed agreement —
 * need doing, so the panel points at them instead of reporting an absence.
 *
 * It deliberately claims nothing about where they are in the queue or how long
 * a vehicle will take. We would be making that up.
 */
function PreRentalPanel({
  onNavigate,
  status,
}: {
  onNavigate: (t: Tab) => void;
  status: string | null;
}) {
  // Having no active rental is not the same as being approved. Nothing revokes
  // the driver role when an application is rejected or a rental ends, so this
  // panel is reached in those states too — and telling somebody who was turned
  // down that they are approved and we are lining up their vehicle is a lie
  // the old copy did not tell.
  const approved = status === "approved" || status === "active";
  return (
    <div className="rounded-2xl border border-border bg-white p-6 md:p-8">
      <div className="text-[11px] tracking-[0.25em] font-semibold text-real-red">
        {approved ? "You're Approved" : "Your Application"}
      </div>
      <h2 className="mt-3 text-2xl font-semibold">
        {approved ? "Let's Get You On The Road." : "Everything In One Place."}
      </h2>
      <p className="mt-2 text-sm text-muted-foreground max-w-xl">
        {approved
          ? "Two things to finish while we line up your vehicle. We'll email you as soon as one is assigned, and it'll appear here."
          : "Your documents and details are here whenever you need them. Our team will be in touch about next steps."}
      </p>

      <div className="mt-6 grid grid-cols-1 sm:grid-cols-2 gap-4">
        <button
          type="button"
          onClick={() => onNavigate("documents")}
          className="text-left rounded-xl border border-border p-5 hover:border-real-red/50 transition min-h-11"
        >
          <FileText className="w-5 h-5 text-real-red" strokeWidth={1.75} />
          <div className="mt-3 font-semibold">Your Documents</div>
          <div className="mt-1 text-sm text-muted-foreground">
            Upload or replace your licence, and read your rental agreement. Insurance is included.
          </div>
          <div className="mt-3 text-sm text-real-red font-medium inline-flex items-center gap-1">
            Upload Missing Documents <ArrowRight className="w-3.5 h-3.5" />
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigate("settings")}
          className="text-left rounded-xl border border-border p-5 hover:border-real-red/50 transition min-h-11"
        >
          <SettingsIcon className="w-5 h-5 text-real-red" strokeWidth={1.75} />
          <div className="mt-3 font-semibold">Your Details</div>
          <div className="mt-1 text-sm text-muted-foreground">
            Check your phone, email and address are right — that's where we send everything.
          </div>
          <div className="mt-3 text-sm text-real-red font-medium inline-flex items-center gap-1">
            Open Settings <ArrowRight className="w-3.5 h-3.5" />
          </div>
        </button>
      </div>
    </div>
  );
}

function MyCarGate({ onNavigate }: { onNavigate: (t: Tab) => void }) {
  const read = usePortalRead(getMyCar);
  return (
    <MyCarCard
      read={() => read()}
      onPayments={() => onNavigate("payments")}
      onDocuments={() => onNavigate("documents")}
    />
  );
}

function NextStepsSection() {
  const fetchSteps = usePortalRead(getMyNextSteps);
  const previewId = usePreviewDriver();
  const { data, isLoading, error } = useQuery({
    queryKey: ["driver-next-steps", previewId],
    queryFn: () => fetchSteps(),
    enabled: NEXT_STEPS_CARD_ENABLED,
  });
  if (!NEXT_STEPS_CARD_ENABLED) return null;
  return <NextStepsCard data={data} loading={isLoading} failed={Boolean(error)} />;
}

function PortalMyRental() {
  const previewId = usePreviewDriver();
  const fetchRental = usePortalRead(getPortalMyRental);
  const { data, isError, isLoading } = useQuery({
    queryKey: ["portal-my-rental", previewId ?? "self"],
    queryFn: () => fetchRental(),
    enabled: PORTAL_MY_RENTAL_ENABLED === true,
  });
  if (PORTAL_MY_RENTAL_ENABLED !== true) return null;
  if (isLoading || isError || !data?.active) return null;
  return <MyRentalCard rental={data} />;
}

function PortalPickupChecklist() {
  const previewId = usePreviewDriver();
  const fetchChecklist = usePortalRead(getPortalPickupChecklist);
  const { data } = useQuery({
    queryKey: ["portal-pickup-checklist", previewId ?? "self"],
    queryFn: () => fetchChecklist(),
  });
  if (!data?.show) return null;
  return <PickupChecklistCard items={data.items} />;
}

function PickupChecklistSlot({ onNavigate }: { onNavigate: (tab: "documents" | "payments") => void }) {
  const previewId = usePreviewDriver();
  const [card, setCard] = useState<ReactNode>(null);
  useEffect(() => {
    if (PICKUP_CHECKLIST_ENABLED !== true) return;
    if (previewId) return;
    let live = true;
    void import("@/lib/pickup-checklist-client").then(async (mod) => {
      const checklist = await mod.loadPickupChecklist();
      if (!live || !checklist) return;
      const ui = await import("@/components/portal/PickupReadinessCard");
      if (!live) return;
      setCard(<ui.PickupReadinessCard checklist={checklist} onNavigate={onNavigate} />);
    });
    return () => {
      live = false;
    };
  }, [onNavigate, previewId]);
  return card;
}

function DashboardView({
  data,
  onNavigate,
}: {
  data: DriverDashboard;
  onNavigate: (t: Tab) => void;
}) {
  const { rental, vehicle, payments, maintenance, notifications } = data;
  const applicationStatus = data.applicationStatus;
  const activeMaint = maintenance.filter((m) => m.status !== "completed");
  const lastPayment = payments.find((p) => p.status === "paid");
  const businessPhone = useBusinessPhone();

  return (
    <div className="space-y-6">
      {MY_CAR_CARD_ENABLED ? <MyCarGate onNavigate={onNavigate} /> : null}
      <div className="rounded-2xl border border-[#D03020] bg-[#D03020]/5 p-5" data-testid="roadside-dashboard">
        <h3 className="font-semibold text-[#D03020]">Need Roadside Help</h3>
        <p className="mt-1 text-sm text-[#111114]">
          Breakdown, flat, lockout, accident, or a tow. Call this number, then send the details.
        </p>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <a
            href={businessPhone.tel}
            className="inline-flex items-center gap-2 rounded-lg bg-[#D03020] px-4 py-2.5 text-base font-semibold text-white"
          >
            <Phone className="w-5 h-5" />
            {businessPhone.display}
          </a>
          <button
            type="button"
            onClick={() => onNavigate("issue")}
            className="inline-flex items-center rounded-lg border border-[#D03020] px-4 py-2.5 text-sm font-semibold text-[#D03020]"
          >
            Send Roadside Request
          </button>
        </div>
      </div>
      <PortalDocumentUpdate />
      <PortalMyRental />
      {PORTAL_PICKUP_CHECKLIST_ENABLED ? <PortalPickupChecklist /> : null}
      {DRIVER_DOC_EXPIRY_CARD_ENABLED ? (
        <DocExpiryGate onOpenDocuments={() => onNavigate("documents")} />
      ) : null}
      {DRIVER_AGREEMENT_VIEW_ENABLED ? <DriverAgreementGate /> : null}
      {PICKUP_CHECKLIST_ENABLED === true ? <PickupChecklistSlot onNavigate={onNavigate} /> : null}
      {activeMaint.length > 0 && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-amber-900 text-sm flex items-start gap-3">
          <Wrench className="w-4 h-4 mt-0.5 shrink-0" />
          <div>
            <div className="font-semibold">Upcoming Maintenance</div>
            <div className="mt-1">
              {activeMaint
                .slice(0, 2)
                .map(
                  (m) =>
                    `${m.item}${m.due_date ? ` (due ${fmtDate(m.due_date)})` : ""}`,
                )
                .join(" • ")}
            </div>
          </div>
        </div>
      )}

      {!rental ? (
        <>
          <PreRentalPanel onNavigate={onNavigate} status={data.applicationStatus} />
          {NEXT_STEPS_CARD_ENABLED && !rental && data.applicationStatus === "approved" ? (
            <NextStepsSection />
          ) : null}
          {APPLICATION_TIMELINE_ENABLED && !rental && applicationStatus !== "approved" && applicationStatus !== "active" ? (
            <ApplicationTimelineSection />
          ) : null}
        </>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <div className="lg:col-span-2 rounded-2xl border border-border overflow-hidden bg-white">
            <div className="aspect-[16/9] bg-soft relative">
              {vehicle?.photo ? (
                <img
                  src={vehicle.photo}
                  alt=""
                  className="absolute inset-0 w-full h-full object-cover"
                />
              ) : (
                <div className="absolute inset-0 flex items-center justify-center text-muted-foreground">
                  <Car className="w-12 h-12" />
                </div>
              )}
            </div>
            <div className="p-5 flex items-center justify-between gap-4 flex-wrap">
              <div>
                <div className="text-xs tracking-wider text-muted-foreground">
                  Your Rental
                </div>
                <div className="mt-1 text-xl font-semibold">
                  {vehicle
                    ? `${vehicle.year ?? ""} ${vehicle.make ?? ""} ${vehicle.model ?? ""}`.trim()
                    : "Vehicle"}
                </div>
                {vehicle?.trim && (
                  <div className="text-sm text-muted-foreground">
                    {vehicle.trim}
                    {vehicle.color ? ` • ${vehicle.color}` : ""}
                  </div>
                )}
              </div>
              <span className="inline-flex items-center rounded-full bg-real-red/10 text-real-red px-3 py-1 text-xs font-medium">
                {rental.status === "active" ? "Active" : rental.status}
              </span>
            </div>
          </div>

          <div className="rounded-2xl border border-border p-5 bg-white flex flex-col">
            <div className="text-xs tracking-wider text-muted-foreground">
              Next Payment Due
            </div>
            <div className="mt-2 text-3xl font-semibold">{fmt(nextDueAmount(rental))}</div>
            <div className="mt-1 text-sm text-muted-foreground">
              {nextDueDate(rental)
                ? `Due ${fmtDate(nextDueDate(rental)!)}`
                : "Scheduled by your rental agreement"}
            </div>
            <button
              type="button"
              onClick={() => onNavigate("payments")}
              className="mt-4 inline-flex items-center justify-center rounded-lg bg-real-red text-white px-5 py-3 text-sm font-semibold hover:bg-red-700 transition active:scale-95"
            >
              Pay Now <ArrowRight className="w-4 h-4 ml-2" />
            </button>
            <div className="mt-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-xs p-3">
              Pay On Time To Avoid A $50 Late Fee.
            </div>
          </div>
        </div>
      )}

      {rental && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <MetricTile
            label="Next Payment Due"
            value={fmt(nextDueAmount(rental))}
            sub={
              nextDueDate(rental) ? fmtDate(nextDueDate(rental)!) : "—"
            }
          />
          <MetricTile
            label="Deposit Held"
            value={rental.deposit_amount == null ? "Not Set" : fmt(rental.deposit_amount)}
            sub={rental.deposit_held == null ? "Not Set" : rental.deposit_held ? "On File" : "None Collected"}
            tooltip="Your refundable deposit is held for the duration of your rental and refunded 14 to 30 days after your rental ends, less any unpaid balance."
          />
          <MetricTile
            label="Weeks Rented"
            value={`${rental.weeks_rented}`}
            sub={
              rental.start_date ? `Since ${fmtDate(rental.start_date)}` : "—"
            }
          />
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="rounded-2xl border border-border bg-white p-5">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">Recent Invoices & Receipts</h3>
            {lastPayment && (
              <span className="text-xs text-muted-foreground">
                Last paid{" "}
                {lastPayment.paid_date ? fmtDate(lastPayment.paid_date) : ""}
              </span>
            )}
          </div>
          {payments.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">No payments yet.</p>
          ) : (
            <ul className="mt-4 divide-y divide-border">
              {payments.slice(0, 6).map((p) => (
                <li key={p.id} className="py-3 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-sm">
                      {p.paid_date ? fmtDate(p.paid_date) : "Pending"}
                    </div>
                    <div className="text-xs text-muted-foreground ">
                      {p.type} · {formatStatusLabel(p.status)}
                    </div>
                  </div>
                  <div className="text-sm font-medium">{fmt(p.amount)}</div>
                  <button
                    type="button"
                    onClick={() => onNavigate("payments")}
                    className="inline-flex items-center gap-1 text-xs text-real-red hover:underline"
                  >
                    Details
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="rounded-2xl border border-border bg-white p-5">
          <h3 className="font-semibold">Prepay & Save</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            Pay 4 weeks up front and lock in a discount. Ask driver support for current prepay
            offers in your market.
          </p>
          <a
            href={businessPhone.tel}
            className="mt-4 inline-flex items-center justify-center gap-2 rounded-lg border border-real-red text-real-red px-5 py-2.5 text-sm font-semibold hover:bg-real-red hover:text-white transition"
          >
            <Phone className="w-4 h-4" /> Ask About Prepay
          </a>
        </div>
      </div>

      {notifications.length > 0 && (
        <div className="rounded-2xl border border-border bg-white p-5">
          <h3 className="font-semibold">Notifications</h3>
          <ul className="mt-3 divide-y divide-border">
            {notifications.slice(0, 5).map((n) => (
              <li key={n.id} className="py-3">
                <div className="text-sm font-medium">{n.title}</div>
                {n.body && <div className="text-xs text-muted-foreground mt-0.5">{n.body}</div>}
              </li>
            ))}
          </ul>
        </div>
      )}

      <MyRentalsCard />
    </div>
  );
}

/**
 * The driver's own rentals, past and present.
 *
 * Every other portal read asks for the ACTIVE rental, which is right for "what
 * am I driving?" and wrong for "what did I drive?": a rental that ended simply
 * disappeared, so a driver could not see the dates, the car or the agreement of
 * something they had lived with for months. Read-only, their own rentals only,
 * and silent when there is nothing to show rather than printing an empty box.
 */
function MyRentalsCard() {
  const fetchHistory = usePortalRead(getMyRentalHistory);
  const { data } = useQuery({
    queryKey: ["driver-rental-history"],
    queryFn: () => fetchHistory(),
  });
  const rows = (data ?? []) as Awaited<ReturnType<typeof getMyRentalHistory>>;
  if (!rows.length) return null;
  return (
    <div className="rounded-2xl border border-border bg-white p-5" data-testid="my-rentals">
      <div className="text-sm font-semibold">My Rentals</div>
      <ul className="mt-3 space-y-3">
        {rows.map((r) => {
          const car = r.vehicle
            ? [r.vehicle.year, r.vehicle.make, r.vehicle.model].filter(Boolean).join(" ")
            : null;
          return (
            <li
              key={r.id}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm"
              data-rental={r.id}
            >
              <span className="font-medium">{car ?? "Vehicle not recorded"}</span>
              {r.vehicle?.plate && (
                <span className="font-mono text-xs text-muted-foreground">{r.vehicle.plate}</span>
              )}
              <span className="text-muted-foreground">
                {r.start_date ?? "Start date not recorded"} →{" "}
                {r.end_date ?? (r.open_ended ? "Open-ended" : "End date not recorded")}
              </span>
              <span className="rounded-full bg-soft px-2 py-0.5 text-xs">{r.phase}</span>
              {r.agreement?.signed_at && (
                <span className="text-xs text-muted-foreground">Agreement signed</span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function MetricTile({
  label,
  value,
  sub,
  tooltip,
}: {
  label: string;
  value: string;
  sub?: string;
  tooltip?: string;
}) {
  return (
    <div className="rounded-2xl border border-border bg-white p-5">
      <div className="text-xs tracking-wider text-muted-foreground flex items-center gap-1.5">
        {label}
        {tooltip && (
          <TooltipProvider>
            <Tooltip>
              <TooltipTrigger asChild>
                <button
                  type="button"
                  aria-label={`About ${label}`}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <Info className="w-3.5 h-3.5" />
                </button>
              </TooltipTrigger>
              <TooltipContent className="max-w-xs text-xs">{tooltip}</TooltipContent>
            </Tooltip>
          </TooltipProvider>
        )}
      </div>
      <div className="mt-2 text-2xl font-semibold">{value}</div>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
    </div>
  );
}

function VehicleView({ data }: { data: DriverDashboard }) {
  if (!data.vehicle) return <Stub label="Vehicle" />;
  const v = data.vehicle;
  return (
    <div className="rounded-2xl border border-border bg-white overflow-hidden">
      <div className="aspect-[16/9] bg-soft relative">
        {v.photo ? (
          <img src={v.photo} alt="" className="absolute inset-0 w-full h-full object-cover" />
        ) : null}
      </div>
      <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-4 text-sm">
        <Field label="Year" value={v.year} />
        <Field label="Make" value={v.make} />
        <Field label="Model" value={v.model} />
        <Field label="Trim" value={v.trim} />
        <Field label="Color" value={v.color} />
        <Field label="Plate" value={v.plate} />
        <Field label="VIN" value={v.vin_last6 ? `…${v.vin_last6}` : null} />
        <Field label="Status" value={v.status} />
      </div>
    </div>
  );
}

function Field({ label, value }: { label: string; value: any }) {
  return (
    <div>
      <div className="text-xs tracking-wider text-muted-foreground">{label}</div>
      <div className="mt-0.5">{value ?? "—"}</div>
    </div>
  );
}

/**
 * Tolls and citations billed to this renter. Only charges that have actually
 * been billed are shown — a charge still being worked out is not something to
 * put in front of them.
 */
function MyChargesCard() {
  const fetchCharges = usePortalRead(getMyCharges);
  const { data, isLoading } = useQuery({
    queryKey: ["driver-charges"],
    queryFn: () => fetchCharges(),
  });

  if (isLoading) return null;
  const rows = data ?? [];
  if (rows.length === 0) return null;

  const outstanding = rows
    .filter((c) => c.status === "rebilled")
    .reduce((s, c) => s + c.amount + c.admin_fee, 0);

  return (
    <div className="rounded-2xl border border-border bg-white p-5">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h3 className="font-semibold">Tolls &amp; Citations</h3>
        {outstanding > 0 ? (
          <span className="text-sm font-semibold text-real-red">
            {fmt(outstanding)} outstanding
          </span>
        ) : null}
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        Charges incurred on your vehicle while it was rented to you.
      </p>
      <ul className="mt-3 divide-y divide-border">
        {rows.map((c) => (
          <li key={c.id} className="py-2.5 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="text-sm font-medium ">
                {chargeTypeLabel(c.charge_type)}
              </div>
              <div className="text-xs text-muted-foreground">
                {fmtDate(c.occurred_at)}
                {c.location ? ` · ${c.location}` : ""}
                {c.agency ? ` · ${c.agency}` : ""}
                {c.renter_pay_by ? ` · Pay By ${fmtDate(c.renter_pay_by)}` : ""}
              </div>
            </div>
            <div className="text-right shrink-0">
              <div className="text-sm font-semibold tabular-nums">
                {fmt(c.amount + c.admin_fee)}
              </div>
              <div className="text-[11px] text-muted-foreground ">
                {c.status === "rebilled" ? "due" : c.status}
              </div>
            </div>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">
        Think one of these is not yours? Report it below and we will look into it.
      </p>
    </div>
  );
}

function DriverReceiptsGate() {
  const read = usePortalRead(getDriverReceipts);
  return <DriverReceipts read={() => read()} />;
}

function PaymentsView({ data }: { data: DriverDashboard }) {
  const [billing, setBilling] = useState<RentalBilling | null>(null);
  const [busy, setBusy] = useState(false);
  const previewId = usePreviewDriver();
  const queryClient = useContext(QueryClientContext) ?? null;
  const loadBilling = () => getRentalBilling({ data: previewId ? { previewDriverId: previewId } : {} });

  useEffect(() => {
    loadBilling()
      .then(setBilling)
      .catch(() => setBilling(null));
  }, []);

  async function payNow() {
    if (previewId) { toast.error("Driver Preview is read-only."); return; }
    if (!billing?.rentalId || billing.processing || billing.outstandingCents < 50) return;
    setBusy(true);
    try {
      const res = await payRentalBalance({
        data: {
          rentalId: billing.rentalId,
          amountCents: billing.outstandingCents,
          environment: getStripeEnvironment(),
        },
      });
      if ("error" in res) throw new Error(res.error);
      toast.success("Payment submitted");
      // The dashboard's Next Payment Due and the banner read the shared ledger too.
      void queryClient?.invalidateQueries({ queryKey: ["driver-dashboard"] });
      void queryClient?.invalidateQueries({ queryKey: ["renter-payment-banner"] });
      invalidateLedger(queryClient);
      const b = await loadBilling();
      setBilling(b);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Payment failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      {DRIVER_RECEIPTS_ENABLED ? <DriverReceiptsGate /> : null}
      <MyChargesCard />

      {billing && billing.rentalId && (
        <div className="rounded-2xl border border-border bg-white p-5">
          <div className="flex items-center justify-between mb-4">
            <h3 className="font-semibold">Autopay</h3>
            {billing.autopayActive ? (
              <span className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-full bg-emerald-100 text-emerald-800">
                <CheckCircle2 className="w-3 h-3" /> Active
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-xs px-2 py-1 rounded-full bg-gray-100 text-gray-700">
                <XCircle className="w-3 h-3" /> Off
              </span>
            )}
          </div>
          <div className="grid sm:grid-cols-3 gap-4 text-sm">
            <div>
              <div className="text-[10px] tracking-wider text-muted-foreground">
                {billing.dailyRate ? "Daily Rate" : "Weekly Rate"}
              </div>
              <div className="mt-1 font-medium">{billing.dailyRate ? dailyRateLabel(billing.dailyRate) : fmt(billing.weeklyRate)}</div>
            </div>
            <div>
              <div className="text-[10px] tracking-wider text-muted-foreground">
                Next Charge
              </div>
              <div className="mt-1 font-medium">
                {billing.nextChargeDate
                  ? fmtDate(billing.nextChargeDate)
                  : "—"}
              </div>
            </div>
            <div>
              <div className="text-[10px] tracking-wider text-muted-foreground">Card</div>
              <div className="mt-1 font-medium ">
                {billing.card ? `${billing.card.brand} ····${billing.card.last4}` : "None"}
              </div>
            </div>
          </div>
          {billing.paymentStatus === "past_due" && (
            <div className="mt-4 rounded-lg bg-red-50 border border-red-200 text-red-800 text-sm p-3">
              Your rent payment is past due. Update your card or pay the balance below.
            </div>
          )}
          {billing.processing && (
            <div className="mt-4 rounded-lg bg-amber-50 border border-amber-200 text-amber-900 text-sm p-3">
              A payment is being confirmed by the card processor. Please don't pay again; your balance updates once it is confirmed.
            </div>
          )}
          <div className="mt-4 flex flex-wrap gap-2">
            {!billing.processing && billing.outstandingCents >= 50 && (
              <button
                onClick={payNow}
                disabled={busy}
                className="rounded-lg bg-real-red text-white text-sm px-4 py-2 disabled:opacity-50"
              >
                {busy ? "Charging…" : `Pay Now — ${fmt(billing.outstandingCents / 100)}`}
              </button>
            )}
            <UpdateCardButton />
          </div>
        </div>
      )}

      {PORTAL_PAYMENT_HISTORY_ENABLED === true ? (
        <PaymentHistoryCard previewDriverId={previewId ?? undefined} />
      ) : (
      <div className="rounded-2xl border border-border bg-white p-5">
        <h3 className="font-semibold">All Payments</h3>
        {data.payments.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">No payments on file yet.</p>
        ) : (
          <table className="mt-4 w-full text-sm">
            <thead className="text-xs tracking-wider text-muted-foreground text-left">
              <tr>
                <th className="py-2">Date</th>
                <th>Type</th>
                <th>Status</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.payments.map((p) => (
                <tr key={p.id}>
                  <td className="py-2">
                    {p.paid_date ? fmtDate(p.paid_date) : "—"}
                  </td>
                  <td className="">{p.type}</td>
                  <td className="">
                    <span
                      className={`inline-flex items-center gap-1 text-xs px-2 py-0.5 rounded-full ${
                        p.status === "paid"
                          ? "bg-emerald-100 text-emerald-800"
                          : ["failed", "unpaid", "overdue", "past_due", "late", "collections"].includes(String(p.status))
                            ? DANGER_BADGE
                            : p.status === "pending"
                              ? "bg-amber-100 text-amber-800"
                              : "bg-gray-100 text-gray-700"
                      }`}
                    >
                      {formatStatusLabel(p.status)}
                    </span>
                  </td>
                  <td className="text-right">{fmt(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      )}
    </div>
  );
}

function UpdateCardButton() {
  return (
    <button
      onClick={() => toast.info("Contact support to update your card on file.")}
      className="inline-flex items-center gap-1.5 rounded-lg border border-border bg-white text-sm px-4 py-2 hover:bg-soft"
    >
      <RefreshCw className="w-4 h-4" /> Update Card
    </button>
  );
}

function DepositView({ data }: { data: DriverDashboard }) {
  const r = data.rental;
  return (
    <div className="w-full rounded-2xl border border-border bg-white p-6">
      <h3 className="font-semibold">Refundable Deposit</h3>
      <div className="mt-4 text-3xl font-semibold">{r?.deposit_amount == null ? "Not Set" : fmt(r.deposit_amount)}</div>
      <div className="mt-1 text-sm text-muted-foreground">
        {r?.deposit_held == null ? "Not Set" : r.deposit_held ? "Currently held on your rental." : "Not yet collected."}
      </div>
      <div className="mt-5 rounded-lg bg-soft p-4 text-sm text-muted-foreground">
        Your deposit is refunded 14 to 30 days after your rental ends, less any unpaid balance,
        tolls, or vehicle-condition charges spelled out in your rental agreement.
      </div>
    </div>
  );
}

function MaintenanceView({ data }: { data: DriverDashboard }) {
  return (
    <div className="space-y-6">
      <div className="rounded-2xl border border-border bg-white p-5">
        <h3 className="font-semibold">Upcoming For Your Vehicle</h3>
        {data.maintenance.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">
            Nothing scheduled. We'll notify you when routine service is due.
          </p>
        ) : (
          <ul className="mt-3 divide-y divide-border">
            {data.maintenance.map((m) => (
              <li key={m.id} className="py-3 flex items-center justify-between gap-4">
                <div>
                  <div className="text-sm font-medium">{m.item}</div>
                  <div className="text-xs text-muted-foreground ">
                    {m.category} · {m.status}
                  </div>
                </div>
                <div className="text-xs text-muted-foreground">
                  {m.due_date ? fmtDate(m.due_date) : "TBD"}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="rounded-2xl border border-border bg-white p-5">
        <h3 className="font-semibold">Preferred Shops In Your Market</h3>
        {data.shops.length === 0 ? (
          <p className="mt-3 text-sm text-muted-foreground">No shops listed for your market yet.</p>
        ) : (
          <ul className="mt-3 grid grid-cols-1 md:grid-cols-2 gap-3">
            {data.shops.map((s) => (
              <li key={s.id} className="rounded-xl border border-border p-4">
                <div className="font-medium">{s.name}</div>
                {s.address && (
                  <div className="mt-1 text-xs text-muted-foreground flex items-center gap-1.5">
                    <MapPin className="w-3 h-3" /> {s.address}
                  </div>
                )}
                {s.phone && (
                  <a
                    href={`tel:${s.phone}`}
                    className="mt-1 text-xs text-real-red flex items-center gap-1.5 hover:underline"
                  >
                    <Phone className="w-3 h-3" /> {s.phone}
                  </a>
                )}
                {s.services && s.services.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {s.services.map((srv) => (
                      <span
                        key={srv}
                        className="inline-flex items-center rounded-full bg-soft px-2 py-0.5 text-[10px] text-muted-foreground"
                      >
                        {srv}
                      </span>
                    ))}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

/**
 * Driver Preview for Owners/Managers. Shows the real portal navigation with no
 * driver data: staff accounts have no driver record, and this view never reads
 * another driver's data (no impersonation, no new access path).
 */
function DriverPreview({ tier }: { tier: StaffTier | null }) {
  const [tab, setTab] = useState<Tab>(() => (addDriverReturn(typeof window === "undefined" ? "" : window.location.search) ? "documents" : initialPortalTab<Tab>(typeof window === "undefined" ? "" : window.location.search, "dashboard", typeof window === "undefined" ? null : window.localStorage)) as Tab);
  const [picking, setPicking] = useState(false);
  const [driverName, setDriverName] = useState<string | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const options = availableExperiences(tier, false);
  const current = TABS.find((t) => t.id === tab)!;
  const driverId = typeof window !== "undefined" ? new URLSearchParams(window.location.search).get("driver") : null;
  const validId = driverId && /^[0-9a-f-]{36}$/i.test(driverId) ? driverId : null;
  const record = useServerFn(recordDriverPreview);

  useEffect(() => {
    if (!validId) return;
    let live = true;
    // One key per genuine preview session (survives Strict Mode re-runs and refresh).
    const k = `driver-preview-session:${validId}`;
    let sessionKey = sessionStorage.getItem(k);
    if (!sessionKey) { sessionKey = crypto.randomUUID(); sessionStorage.setItem(k, sessionKey); }
    record({ data: { driverId: validId, event: "start", sessionKey } })
      .then((r) => live && setDriverName(r.name))
      .catch((e) => live && setPreviewError(e instanceof Error ? e.message : "Could not open this driver."));
    const end = () => { sessionStorage.removeItem(k); record({ data: { driverId: validId, event: "end", sessionKey: sessionKey! } }).catch(() => {}); };
    window.addEventListener("pagehide", end);
    return () => { live = false; window.removeEventListener("pagehide", end); };
  }, [validId]);

  function choose(e: Experience) {
    storeExperience(e);
    if (e !== "driver") window.location.assign("/admin");
  }
  function exitPreview() { window.location.assign("/portal?preview=1"); }
  function openDriver(id: string) { window.location.assign(`/portal?preview=1&driver=${encodeURIComponent(id)}`); }

  const nav = (onPick?: () => void) => TABS.map((t) => {
    const Icon = t.icon;
    const active = tab === t.id;
    return (
      <button key={t.id} type="button" onClick={() => { setTab(t.id); onPick?.(); }}
        className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition ${active ? "bg-real-red text-white" : "text-white/70 hover:bg-white/5 hover:text-white"}`}>
        <Icon className="w-4 h-4" /> {t.label}
      </button>
    );
  });
  return (
    <div className="min-h-screen flex bg-white">
      <aside className="hidden md:flex w-60 flex-col bg-[#0b0b0d] text-white sticky top-0 h-screen">
        <div className="px-4 py-3 flex items-center justify-center"><Logo offset={false} /></div>
        <ExperienceSwitcher value="driver" options={options} onChange={choose} />
        <nav className="flex-1 px-3 space-y-1">
          {nav()}
          {DRIVER_HELP_ENABLED ? <DriverHelpLink /> : null}
        </nav>
      </aside>
      <main className="flex-1 min-w-0">
        <div className="md:hidden bg-[#0b0b0d] pt-3">
          <ExperienceSwitcher value="driver" options={options} onChange={choose} />
          <div className="flex gap-1 overflow-x-auto px-3 pb-3 [&>button]:w-auto [&>button]:shrink-0">
            {nav()}
            {DRIVER_HELP_ENABLED ? <DriverHelpLink compact /> : null}
          </div>
        </div>
        {validId ? (
          <div role="status" className="sticky top-0 z-20 flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
            <span className="flex-1 min-w-[180px]"><strong>Viewing As {driverName ?? "Driver"}</strong> — Read-Only. You are still signed in as yourself.</span>
            <button type="button" onClick={() => setPicking(true)} className="min-h-9 rounded-lg border border-amber-300 bg-white px-3 text-sm font-medium">Change Driver</button>
            <button type="button" onClick={exitPreview} className="min-h-9 rounded-lg bg-real-red px-3 text-sm font-medium text-white">Exit Preview</button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50 px-4 py-2.5 text-sm text-amber-900">
            <span className="flex-1 min-w-[180px]"><strong>Preview Driver</strong> — sample layout only. No driver data is loaded.</span>
            <button type="button" onClick={() => setPicking(true)} className="min-h-9 rounded-lg bg-real-red px-3 text-sm font-medium text-white">Select Driver</button>
          </div>
        )}
        <div className="w-full p-6 md:p-10">
          {validId ? (
            previewError ? (
              <div className="text-sm text-real-red">{previewError}</div>
            ) : (
              <PreviewDriverCtx.Provider value={validId}>
                <PortalBody tab={tab} onNavigate={setTab} />
              </PreviewDriverCtx.Provider>
            )
          ) : (
            <>
              <h1 className="text-2xl font-semibold">{current.label}</h1>
              <div className="mt-6 rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
                A driver sees their own {current.label.toLowerCase()} information here.
              </div>
            </>
          )}
        </div>
      </main>
      {picking && <DriverPicker onClose={() => setPicking(false)} onPick={openDriver} />}
    </div>
  );
}

function DriverPicker({ onClose, onPick }: { onClose: () => void; onPick: (id: string) => void }) {
  const search = useServerFn(searchPreviewDrivers);
  const [q, setQ] = useState("");
  const [page, setPage] = useState(0);
  const [debounced, setDebounced] = useState("");
  useEffect(() => { const t = setTimeout(() => { setDebounced(q); setPage(0); }, 250); return () => clearTimeout(t); }, [q]);
  const { data, isLoading, error } = useQuery({
    queryKey: ["preview-driver-search", debounced, page],
    queryFn: () => search({ data: { q: debounced, page } }),
  });
  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 p-4 pt-[10vh]" onClick={onClose}>
      <div role="dialog" aria-label="Select Driver" className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold">Select Driver</h2>
          <button type="button" onClick={onClose} className="text-sm text-muted-foreground">Close</button>
        </div>
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search Name, Email, Phone Or ID"
          className="mt-3 w-full min-h-11 rounded-lg border border-border px-3 text-sm outline-none focus:ring-2 focus:ring-real-red" />
        <div className="mt-3 max-h-[50vh] overflow-y-auto divide-y divide-border">
          {isLoading && <div className="py-6 text-center text-sm text-muted-foreground">Searching…</div>}
          {error && <div className="py-6 text-center text-sm text-real-red">{(error as Error).message}</div>}
          {data && data.rows.length === 0 && <div className="py-6 text-center text-sm text-muted-foreground">No Drivers Found</div>}
          {data?.rows.map((r) => (
            <button key={r.id} type="button" onClick={() => onPick(r.id)} className="w-full py-3 text-left hover:bg-soft px-2 rounded-lg">
              <div className="text-sm font-medium">{r.name || "Unnamed Driver"}</div>
              <div className="text-xs text-muted-foreground">{[r.email, r.phone, r.status].filter(Boolean).join(" · ")}</div>
            </button>
          ))}
        </div>
        <div className="mt-3 flex justify-between">
          <button type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)} className="text-sm disabled:opacity-40">Previous</button>
          <button type="button" disabled={!data?.hasMore} onClick={() => setPage((p) => p + 1)} className="text-sm disabled:opacity-40">Next</button>
        </div>
      </div>
    </div>
  );
}
