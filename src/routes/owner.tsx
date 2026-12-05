import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { createContext, useContext, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Nav } from "@/components/site/Nav";
import { Logo } from "@/components/site/Logo";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Banknote, Car, Info, Lock, Menu, Percent, Receipt, Scale, Settings, UserRound, Wallet } from "lucide-react";
import {
  claimMyPartnerAccess,
  getMyPartnerPortal,
  getMyPartnerFinancials,
  getMyPayoutReceiptUrl,
  getMySubmissionPhotoUrl,
  getMyVehicleReceipts,
  updateMyPartnerProfile,
  startMyPayoutSetup,
  refreshMyPayoutSetup,
  type PartnerPortalData,
  type PartnerFinancials,
} from "@/lib/partner-portal.functions";
import { getMyPartnerInbox } from "@/lib/partner-inbox.functions";
import { startPartnerVehicle, finishPartnerIntake } from "@/lib/partner-intake.functions";
import { PARTNER_STRIPE_CONNECT_ENABLED, intakeFileProblem, type PartnerPortalVehicle } from "@/lib/partner-portal";
import { resolvePhotoUrl } from "@/lib/photoUrl";
import { PhoneInput } from "@/components/ui/phone-input";
import {
  EMPTY_FILES, EMPTY_VEHICLE, Field, PartnerVehicleFields, Select, US_STATES, filesPayload, validateVehicle, vehiclePayload,
  type VehicleFiles, type VehicleFormState,
} from "@/components/partner/PartnerVehicleFields";
import { newIdempotencyKey, uploadPlanned } from "@/components/partner/partner-upload";
import { ViewAsProvider, useViewAsServerFn, useViewOnly, viewOnlyToast } from "@/components/portal/view-as";
import { ViewAsBar } from "@/components/portal/ViewAsBar";
import { ExperienceSwitcher } from "@/components/ExperienceSwitcher";
import { recordPartnerPreview } from "@/lib/partner-preview.functions";
import { getMyVehicleClaims } from "@/lib/vehicle-claims.functions";
import { OwnerClaimsSection } from "@/components/claims/OwnerClaimsSection";
import { canViewAsDriver, isViewOnlyError, parseViewAs, partnerViewAsHref, type ViewAsState } from "@/lib/driver-view-as";
import { availableExperiences, experienceHref, isPortalPreview, storeExperience, type Experience } from "@/lib/experience";
import { tierFromRoles, type StaffTier } from "@/lib/roles";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  PARTNER_ACCOUNT_SECTIONS,
  PARTNER_PORTAL_NAV,
  accountSectionFor,
  isAccountTab,
  isPartnerPortalTab,
  isServiceExpense,
  partnerNavItemFor,
  partnerPortalNavLabel,
  partnerPortalSectionLocked,
  type PartnerPortalTab,
} from "@/lib/partner-portal-nav";
import { PortalTopBar } from "@/components/portal/PortalTopBar";
import { PartnerOverview } from "@/components/partner/PartnerOverview";
import { OwnerAgreementsCard } from "@/components/partner/OwnerAgreementsCard";
import { PartnerInboxPage } from "@/components/partner/PartnerInbox";
import { PartnerPayouts } from "@/components/partner/PartnerPayouts";
import { OwnerTaxSummary } from "@/components/partner/OwnerTaxSummary";
import { FleetPerformancePanel } from "@/components/admin/accounting/FleetPerformancePanel";
import { OwnerEarningsHeader } from "@/components/partner/OwnerEarningsHeader";
import { OWNER_EARNINGS_MONTHS } from "@/lib/owner-earnings";
import { etToday } from "@/lib/money-rules";
import { ExpenseReceiptsModal, type ReceiptExpense } from "@/components/partner/ExpenseReceiptsModal";
import { SortableColumnHeader } from "@/components/admin/SortableColumnHeader";
import { VehicleCell } from "@/components/admin/VehicleCell";
import { vehicleSortText } from "@/lib/admin-table-sort";
import { useTableSort } from "@/lib/use-table-sort";
import { vinLast6 } from "@/lib/vehicle-label";
import { accountFeePct, earningsFeeLabel } from "@/lib/partner-fee";
import { earningsLine } from "@/lib/partner-portal";
import { partnerBellFeed, partnerInboxFeed, EMPTY_PARTNER_INBOX, type PartnerInbox } from "@/lib/partner-inbox";
import { partnerAlerts, partnerSearchItems } from "@/lib/partner-overview";
import { sortFeed } from "@/lib/portal-topbar";

type PortalTab = PartnerPortalTab;
type PortalSearch = { tab?: PortalTab; email?: string; signup?: string; setup?: string; fixture?: "1"; sample?: "prospect" };

export const Route = createFileRoute("/owner")({
  head: () => ({ meta: [{ title: "Owner Portal | REAL RENTALS" }, { name: "robots", content: "noindex" }] }),
  validateSearch: (raw: Record<string, unknown>): PortalSearch => ({
    tab: isPartnerPortalTab(raw.tab) ? raw.tab : undefined,
    email: typeof raw.email === "string" ? raw.email.slice(0, 160) : undefined,
    signup: raw.signup === "1" || raw.signup === 1 ? "1" : undefined,
    setup: typeof raw.setup === "string" ? raw.setup.slice(0, 10) : undefined,
    fixture: import.meta.env.DEV && (raw.fixture === "1" || raw.fixture === 1) ? "1" : undefined,
    sample: import.meta.env.DEV && raw.sample === "prospect" ? "prospect" : undefined,
  }),
  component: PartnerPage,
});

function PartnerPage() {
  const search = Route.useSearch();
  // Local preview only. Vite strips this in a production build (import.meta.env.DEV is false).
  if (import.meta.env.DEV && search.fixture === "1") {
    return <DevFixture initialTab={search.tab ?? "overview"} sample={search.sample} />;
  }
  const viewAs = typeof window === "undefined" ? null : parseViewAs(window.location.search, "partner");
  if (viewAs) return <PartnerViewAsGate state={viewAs} search={search} />;
  return <PartnerGate search={search} />;
}

/** Staff View As a partner (Owner/Manager only; the server checks again on every read). */
const PreviewPartnerCtx = createContext<string | null>(null);
/** Adds the View As partner id to a portal READ. Never sent with a write. */
function usePreviewPartnerData() {
  const id = useContext(PreviewPartnerCtx);
  return id ? { previewPartnerId: id } : {};
}

function PartnerViewAsGate({ state, search }: { state: ViewAsState; search: PortalSearch }) {
  const [tier, setTier] = useState<StaffTier | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    supabase.auth.getSession().then(async ({ data }) => {
      const uid = data.session?.user?.id;
      if (!uid) { if (live) setTier(null); return; }
      const { data: rows } = await supabase.from("user_roles").select("role").eq("user_id", uid);
      if (live) setTier(tierFromRoles(((rows ?? []) as any[]).map((r) => String(r.role))));
    });
    return () => { live = false; };
  }, []);
  if (tier === undefined) {
    return <div className="min-h-screen flex flex-col bg-white"><Nav /><div className="container-real py-32 text-center text-muted-foreground">Loading…</div></div>;
  }
  // Not staff: the normal partner sign-in and portal. Never claims a partner record for staff.
  if (!canViewAsDriver(tier)) return <PartnerGate search={search} />;
  return <PartnerViewAs state={state} tier={tier} initialTab={search.tab ?? "overview"} />;
}

function PartnerViewAs({ state, tier, initialTab }: { state: ViewAsState; tier: StaffTier | null; initialTab: PortalTab }) {
  const partnerId = state.mode === "partner" ? state.partnerId : null;
  const [name, setName] = useState<string | null>(null);
  const [viewError, setViewError] = useState<string | null>(null);
  const record = useServerFn(recordPartnerPreview);
  useEffect(() => {
    if (!partnerId) return;
    let live = true;
    const k = `partner-preview-session:${partnerId}`;
    let sessionKey = sessionStorage.getItem(k);
    if (!sessionKey) { sessionKey = crypto.randomUUID(); sessionStorage.setItem(k, sessionKey); }
    record({ data: { partnerId, event: "start", sessionKey } })
      .then((r) => live && setName(r.name))
      .catch((e) => live && setViewError(e instanceof Error && e.message === "Forbidden" ? "Only Admin and Manager accounts can View As an owner." : "Could not open this owner."));
    const end = () => { sessionStorage.removeItem(k); record({ data: { partnerId, event: "end", sessionKey: sessionKey! } }).catch(() => {}); };
    window.addEventListener("pagehide", end);
    return () => { live = false; window.removeEventListener("pagehide", end); };
  }, [partnerId]);
  const options = availableExperiences(tier, false);
  function choose(e: Experience) {
    storeExperience(e);
    if (e !== "partner") window.location.assign(experienceHref(e));
  }
  function exit() {
    const back = options.find((e) => !isPortalPreview(e));
    if (back) storeExperience(back);
    window.location.assign("/admin");
  }
  const bar = (
    <ViewAsBar
      state={state}
      driverName={name}
      onPickDemo={() => window.location.assign(partnerViewAsHref())}
      onPickDriver={(id) => window.location.assign(partnerViewAsHref({ partnerId: id }))}
      onExit={exit}
    />
  );
  const switcher = <ExperienceSwitcher value="partner" options={options} onChange={choose} />;
  return (
    <ViewAsProvider state={state}>
      <PreviewPartnerCtx.Provider value={partnerId}>
        <ViewAsChrome.Provider value={{ bar, switcher, exit }}>
          {viewError ? <Shell><p className="text-real-red text-sm">{viewError}</p></Shell> : <PartnerDashboard initialTab={initialTab} />}
        </ViewAsChrome.Provider>
      </PreviewPartnerCtx.Provider>
    </ViewAsProvider>
  );
}

/** View As bar and role switcher, drawn by Shell in place of the partner's Nav and Sign Out. */
const ViewAsChrome = createContext<{ bar: React.ReactNode; switcher: React.ReactNode; exit: () => void } | null>(null);

function PartnerGate({ search }: { search: PortalSearch }) {
  const [session, setSession] = useState<any>(null);
  const [checking, setChecking] = useState(true);
  const [access, setAccess] = useState<"unknown" | "yes" | "no">("unknown");
  const [reason, setReason] = useState<string | null>(null);
  const claim = useServerFn(claimMyPartnerAccess);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => { setSession(data.session); setChecking(false); });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) { setAccess("unknown"); return; }
    let cancelled = false;
    // Links a confirmed login to its partner record (or a prospect record from
    // the /owners form) and grants the partner role. Idempotent.
    claim()
      .then((r) => { if (!cancelled) { setAccess(r.linked ? "yes" : "no"); setReason(r.linked ? null : (r.reason ?? null)); } })
      .catch(() => { if (!cancelled) { setAccess("no"); setReason("error"); } });
    return () => { cancelled = true; };
  }, [session, claim]);

  async function signOut() { await supabase.auth.signOut(); toast.success("Signed out"); }

  if (checking || (session && access === "unknown")) {
    return (
      <div className="min-h-screen flex flex-col bg-white">
        <Nav />
        <div className="container-real py-32 text-center text-muted-foreground">Loading…</div>
      </div>
    );
  }
  if (!session) return <PartnerSignIn initialEmail={search.email ?? ""} />;
  if (access !== "yes") return <NoAccess email={session.user.email ?? ""} reason={reason} onSignOut={signOut} />;
  return <PartnerDashboard initialTab={search.tab ?? (search.setup ? "bank" : "overview")} />;
}

function DevFixture({ initialTab, sample }: { initialTab: PortalTab; sample?: "prospect" }) {
  const [pack, setPack] = useState<{ portal: PartnerPortalData; financials: PartnerFinancials; inbox: PartnerInbox } | null>(null);
  useEffect(() => {
    let cancelled = false;
    Promise.all([import("@/lib/partner-portal-fixture"), import("@/lib/driver-view-as-demo")]).then(([m, demo]) => {
      if (!cancelled) setPack({ ...(sample === "prospect" ? m.prospectFixture() : m.activeFixture()), inbox: demo.demoPartnerInbox() });
    });
    return () => { cancelled = true; };
  }, [sample]);
  if (!pack) return <Shell><p className="text-muted-foreground">Loading Preview…</p></Shell>;
  return <PartnerDashboard initialTab={initialTab} preview={pack.portal} previewFinancials={pack.financials} previewInbox={pack.inbox} />;
}

export function PartnerDashboard({ initialTab, preview, previewFinancials, previewInbox }: { initialTab: PortalTab; preview?: PartnerPortalData; previewFinancials?: PartnerFinancials; previewInbox?: PartnerInbox }) {
  const fetchPortal = useViewAsServerFn(getMyPartnerPortal);
  const fetchFin = useViewAsServerFn(getMyPartnerFinancials);
  const fetchInbox = useViewAsServerFn(getMyPartnerInbox);
  const previewData = usePreviewPartnerData();
  const chrome = useContext(ViewAsChrome);
  const portalQ = useQuery({ queryKey: ["partner", "portal"], queryFn: () => fetchPortal({ data: previewData }), enabled: !preview });
  // The Overview and the top bar share these with the Earnings and Service tabs (same query key).
  const earningsOpen = preview ? preview.sections.earnings : Boolean(portalQ.data?.sections.earnings);
  const finQ = useQuery({ queryKey: ["partner", "financials", 6], queryFn: () => fetchFin({ data: { months: 6, ...previewData } }), enabled: !previewFinancials && earningsOpen });
  const inboxQ = useQuery({ queryKey: ["partner", "inbox"], queryFn: () => fetchInbox({ data: previewData }), enabled: !previewInbox && Boolean(preview ?? portalQ.data), retry: false });
  // Old ?tab=account links open Settings.
  const [tab, setTab] = useState<PortalTab>(initialTab === "add" ? "vehicles" : initialTab === "account" ? "settings" : initialTab === "payouts" ? "earnings" : initialTab);
  useEffect(() => {
    if (initialTab !== "account" || typeof window === "undefined") return;
    const url = new URL(window.location.href);
    url.searchParams.set("tab", "settings");
    window.history.replaceState(null, "", url.toString());
  }, [initialTab]);
  const [addOpen, setAddOpen] = useState(initialTab === "add");

  function go(t: PortalTab) {
    // Plan step 5: Payments is part of Earnings now.
    if (t === "payouts") t = "earnings";
    if (t === "add") {
      setAddOpen(true);
      return;
    }
    setTab(t);
    const url = new URL(window.location.href);
    url.searchParams.set("tab", t);
    url.searchParams.delete("setup");
    window.history.replaceState(null, "", url.toString());
    window.scrollTo?.({ top: 0 });
  }

  function openAdd() {
    setAddOpen(true);
  }

  if (!preview && portalQ.isLoading) return <Shell><p className="text-muted-foreground">Loading…</p></Shell>;
  if (!preview && (portalQ.error || !portalQ.data)) return <Shell><p className="text-real-red">{(portalQ.error as Error)?.message ?? "Could not load your portal."}</p></Shell>;
  const data = preview ?? portalQ.data;
  if (!data) return <Shell><p className="text-real-red">Could not load your portal.</p></Shell>;
  const locked = (t: PortalTab) => partnerPortalSectionLocked(data.sections, t);
  const fin = previewFinancials ?? finQ.data;
  const finLoaded = fin && !("locked" in fin) ? fin : null;
  const inbox = previewInbox ?? inboxQ.data ?? EMPTY_PARTNER_INBOX;
  const alerts = partnerAlerts(data, finLoaded);
  const underReview = data.submissions.filter((s) => s.status === "under_review").length;
  const subtitle = tab === "overview"
    ? "Vehicles, Earnings And Payments At A Glance"
    : `${data.partner.status === "active" ? "Active Owner" : "Application Under Review"} · ${data.vehicles.length} vehicle${data.vehicles.length === 1 ? "" : "s"} in the program${underReview ? ` · ${underReview} under review` : ""}`;
  const displayName = data.partner.businessName || data.partner.name;

  const topBar = (openMenu: () => void) => (
    <PortalTopBar
      portal="partner"
      userKey={data.partner.id}
      onMenu={openMenu}
      searchLabel="Search your vehicles, payments and service"
      searchPlaceholder="Search Vehicles, Payments, Service..."
      searchItems={partnerSearchItems(data, finLoaded)}
      onSearchSelect={(item) => go(item.tab as PortalTab)}
      primary={{ label: "Add", actions: [{ id: "add-vehicle", label: "Add Vehicle", icon: Car, onSelect: openAdd }] }}
      inbox={{ items: partnerInboxFeed(inbox), onOpen: () => go("inbox") }}
      notifications={{ items: partnerBellFeed(alerts, inbox), onSelect: (n) => go((n.tab ?? "inbox") as PortalTab), onViewAll: () => go("inbox") }}
      sticky={!chrome}
      profile={{
        name: displayName,
        email: data.partner.email ?? "",
        badge: data.partner.status === "active" ? "Owner" : "Applicant",
        items: [
          { id: "settings", label: "Settings", icon: Settings, onSelect: () => go("settings") },
        ],
        onSignOut: () => { if (chrome) chrome.exit(); else void supabase.auth.signOut(); },
        signOutLabel: chrome ? "Exit View As" : "Logout",
      }}
    />
  );

  return (
    <>
    <Shell partnerName={displayName} tab={tab} onGo={go} locked={locked} topBar={topBar}>
      <header className="border-b border-border pb-6 mb-6">
        <h1 className="text-2xl font-semibold">{tab === "overview" ? "Overview" : isAccountTab(tab) ? "Settings" : partnerPortalNavLabel(tab)}</h1>
        <p className="text-sm text-muted-foreground mt-1">{subtitle}</p>
      </header>
      {tab === "overview" && <OwnerAgreementsCard preview={Boolean(preview) || Boolean(previewData?.previewPartnerId)} />}
      {tab === "overview" && <PartnerOverview data={data} financials={fin} onGo={go} />}
      {tab === "vehicles" && <VehiclesTab data={data} onAdd={openAdd} />}
      {tab === "earnings" && (locked("earnings") ? <LockedCard /> : <EarningsTab preview={previewFinancials} vehicles={data.vehicles} payoutsLocked={locked("payouts")} />)}
      {/* Tax Summary (plan upgrade 11): real data only, so the demo fixture never shows it. */}
      {tab === "earnings" && !locked("earnings") && !previewFinancials && <div className="mt-8"><OwnerTaxSummary previewData={previewData} /></div>}
      {tab === "earnings" && !locked("earnings") && !previewFinancials && (
        <div className="mt-8" data-testid="owner-performance">
          <h2 className="mb-3 text-lg font-semibold">Performance</h2>
          <FleetPerformancePanel
            owner={previewData}
            renderPhoto={(id, name) => {
              const src = resolvePhotoUrl(data.vehicles.find((v) => v.id === id)?.photoPath ?? null);
              return src ? <img src={src} alt={name} loading="lazy" className="h-full w-full object-cover" /> : null;
            }}
          />
        </div>
      )}
      {tab === "service" && (locked("service") ? <LockedCard /> : <ServiceTab data={data} preview={previewFinancials} />)}
      {tab === "payouts" && (locked("payouts") ? <LockedCard /> : <PayoutsTab preview={previewFinancials} vehicles={data.vehicles} />)}
      {tab === "inbox" && (
        <PartnerInboxPage userKey={data.partner.id} inbox={previewInbox ?? inboxQ.data} loading={!previewInbox && inboxQ.isLoading} failed={!previewInbox && inboxQ.isError} alerts={sortFeed(partnerBellFeed(alerts, inbox))} onGo={go} readOnly={Boolean(preview) || Boolean(previewInbox) || Boolean(previewData?.previewPartnerId)} onRefresh={previewInbox ? undefined : () => void inboxQ.refetch()} />
      )}
      {isAccountTab(tab) && <AccountTab tab={tab} data={data} onGo={go} locked={locked} />}
    </Shell>
      <Dialog open={addOpen} onOpenChange={setAddOpen}>
        <DialogContent className="max-h-[90vh] w-[calc(100vw-2rem)] max-w-5xl overflow-y-auto bg-white sm:max-w-5xl">
          <DialogHeader>
            <DialogTitle>Add Vehicle</DialogTitle>
          </DialogHeader>
          <AddVehicleTab onDone={() => { setAddOpen(false); go("vehicles"); }} />
        </DialogContent>
      </Dialog>
    </>
  );
}

function AccountTab({ tab, data, onGo, locked }: { tab: PortalTab; data: PartnerPortalData; onGo: (t: PortalTab) => void; locked: (t: PortalTab) => boolean }) {
  const section = accountSectionFor(tab);
  return (
    <div className="space-y-6" data-testid="partner-account">
      <nav aria-label="Account sections" className="flex flex-wrap gap-1 border-b border-border">
        {PARTNER_ACCOUNT_SECTIONS.map((item) => {
          const active = section === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onGo(item.id)}
              aria-current={active ? "page" : undefined}
              className={`min-h-11 shrink-0 px-4 text-sm -mb-px border-b-2 ${active ? "border-real-red text-real-red font-medium" : "border-transparent text-muted-foreground hover:text-foreground"}`}
            >
              {locked(item.id) ? <Lock className="mr-1.5 inline h-3.5 w-3.5" /> : null}
              {item.label}
            </button>
          );
        })}
      </nav>
      {section === "profile" && <ProfileTab data={data} section="profile" />}
      {section === "bank" && (locked("bank") ? <LockedCard /> : <BankTab data={data} />)}
      {section === "alerts" && <ProfileTab data={data} section="alerts" />}
    </div>
  );
}

function LockedCard() {
  return (
    <div className="rounded-xl bg-soft p-6 text-sm" data-testid="partner-locked">
      <div className="flex items-center gap-2 font-medium"><Lock className="h-4 w-4 text-real-red" /> Unlocks When Your First Car Is Listed</div>
      <p className="mt-2 text-muted-foreground">Once our team reviews your vehicle and lists it, this section opens with your earnings, expenses, payouts and bank setup.</p>
    </div>
  );
}

function PartnerNavLinks({ tab, onGo, locked, onPick }: {
  tab?: PortalTab;
  onGo?: (t: PortalTab) => void;
  locked?: (t: PortalTab) => boolean;
  onPick?: () => void;
}) {
  return (
    <nav className="flex-1 space-y-0.5 px-2.5 pb-4 overflow-y-auto overflow-x-hidden" aria-label="Owner portal sections" data-testid="partner-portal-nav">
      {PARTNER_PORTAL_NAV.map((item) => {
        const Icon = item.icon;
        const active = (tab ? partnerNavItemFor(tab) : undefined) === item.id;
        const isLocked = locked?.(item.id) ?? false;
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => { onGo?.(item.id); onPick?.(); }}
            aria-current={active ? "page" : undefined}
            className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm text-left transition ${
              active ? "bg-real-red text-white" : "text-white/70 hover:bg-white/5 hover:text-white"
            }`}
          >
            {isLocked ? <Lock className="w-4 h-4 shrink-0" /> : <Icon className="w-4 h-4 shrink-0" />}
            <span className="truncate">{item.label}</span>
          </button>
        );
      })}
    </nav>
  );
}

function Shell({ partnerName, children, tab, onGo, locked, topBar }: {
  partnerName?: string;
  children: React.ReactNode;
  tab?: PortalTab;
  onGo?: (t: PortalTab) => void;
  locked?: (t: PortalTab) => boolean;
  /** The portal top bar (search, Add, Inbox, bell, avatar). Without it the loading screens keep the plain header. */
  topBar?: (openMenu: () => void) => React.ReactNode;
}) {
  const chrome = useContext(ViewAsChrome);
  const [mobileNav, setMobileNav] = useState(false);
  const identity = (
    <div className="px-4 py-3 border-t border-white/10">
      <div className="text-[11px] tracking-wider text-white/50">Owner</div>
      <div className="text-sm mt-0.5 truncate">{partnerName ?? ""}</div>
    </div>
  );
  const drawer = (
    <Sheet open={mobileNav} onOpenChange={setMobileNav}>
      <SheetContent side="left" onOpenAutoFocus={(e) => e.preventDefault()} className="w-[280px] p-0 bg-[#0b0b0d] border-r-0 text-white overflow-x-hidden flex flex-col [&>button]:text-white [&>button]:bg-transparent! [&>button]:ring-offset-0 [&>button]:focus:ring-white/40">
        <SheetTitle className="sr-only">Navigation</SheetTitle>
        <div className="px-4 py-3 flex items-center justify-center"><Logo offset={false} /></div>
        {chrome?.switcher}
        {identity}
        <PartnerNavLinks tab={tab} onGo={onGo} locked={locked} onPick={() => setMobileNav(false)} />
      </SheetContent>
    </Sheet>
  );
  const mobileBar = (
    <div className="md:hidden flex items-center gap-2 px-3 py-2 border-b border-border bg-white min-w-0">
      <button
        type="button"
        aria-label="Open Navigation"
        onClick={() => setMobileNav(true)}
        className="w-11 h-11 -ml-1 grid place-items-center rounded-lg shrink-0 hover:bg-soft"
      >
        <Menu className="w-5 h-5" strokeWidth={1.75} />
      </button>
      <div className="text-sm font-medium truncate">{tab ? partnerPortalNavLabel(tab) : ""}</div>
    </div>
  );
  const header = topBar ? topBar(() => setMobileNav(true)) : null;
  if (chrome) {
    return (
      <div className="min-h-screen flex bg-white" data-testid="partner-view-as">
        <aside className="hidden md:flex w-[220px] shrink-0 flex-col bg-[#0b0b0d] text-white sticky top-0 h-screen overflow-x-hidden">
          <div className="px-4 py-3 flex items-center justify-center"><Logo offset={false} /></div>
          {chrome.switcher}
          {identity}
          <PartnerNavLinks tab={tab} onGo={onGo} locked={locked} />
        </aside>
        {drawer}
        <div className="flex-1 min-w-0 flex flex-col overflow-x-hidden">
          {chrome.bar}
          <div className="md:hidden bg-[#0b0b0d] pt-3">{chrome.switcher}</div>
          {header ?? mobileBar}
          <main className="flex-1 p-5 md:p-8 w-full min-w-0">{children}</main>
        </div>
      </div>
    );
  }
  return (
    <div className="min-h-screen flex bg-white">
      <aside className="hidden md:flex w-[220px] shrink-0 flex-col bg-[#0b0b0d] text-white sticky top-0 h-screen overflow-x-hidden">
        <div className="px-4 py-3 flex items-center justify-center"><Logo offset={false} /></div>
        {identity}
        <PartnerNavLinks tab={tab} onGo={onGo} locked={locked} />
      </aside>
      {drawer}
      <div className="flex-1 min-w-0 flex flex-col overflow-x-hidden">
        {header ?? <><Nav />{mobileBar}</>}
        <main className="flex-1 p-5 md:p-8 w-full min-w-0">{children}</main>
      </div>
    </div>
  );
}

function money(n: number | null | undefined) {
  return `$${Number(n ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
function fmtDate(d: string | null | undefined) {
  if (!d) return "Not Set";
  const dt = new Date(`${d.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(dt.getTime()) ? d : dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
}
function monthLabel(m: string) {
  const [y, mo] = m.split("-").map(Number);
  return new Date(Date.UTC(y, mo - 1, 15)).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
}

const STATUS_STYLE: Record<string, string> = {
  rented: "bg-green-100 text-green-800",
  listed: "bg-blue-50 text-blue-800",
  preparing: "bg-amber-50 text-amber-800",
  in_service: "bg-muted text-muted-foreground",
  inactive: "bg-muted text-muted-foreground",
};

function VehiclesTab({ data, onAdd }: { data: PartnerPortalData; onAdd: () => void }) {
  return (
    <div className="space-y-8">
      {data.vehicles.length === 0 && data.submissions.length === 0 && (
        <div className="rounded-xl bg-soft p-6 text-sm text-muted-foreground">No vehicles yet. <button className="text-real-red underline" onClick={onAdd}>Add Your First Vehicle</button>.</div>
      )}
      {data.vehicles.length > 0 && (
        <div className="grid md:grid-cols-2 gap-4" data-testid="partner-vehicles">
          {data.vehicles.map((v) => <VehicleCard key={v.id} v={v} />)}
        </div>
      )}
      {data.submissions.length > 0 && (
        <section>
          <h2 className="text-sm font-semibold tracking-wider text-muted-foreground mb-3">Submitted Vehicles</h2>
          <div className="space-y-2">
            {data.submissions.map((s) => (
              <SubmissionRow key={s.id} s={s} />
            ))}
          </div>
        </section>
      )}
      <div className="rounded-xl bg-soft p-5 text-sm flex items-start gap-2">
        <Info className="h-4 w-4 mt-0.5 text-real-red shrink-0" />
        <p>We handle renters, payments, maintenance and recovery. For privacy, renter identities and rental paperwork stay with our team. You'll always see when your car is rented and what it earned.</p>
      </div>
      <button type="button" onClick={onAdd} className="rounded-lg bg-real-red px-5 py-2.5 text-sm font-medium text-white">+ Add Another Vehicle</button>
    </div>
  );
}

function SubmissionRow({ s }: { s: PartnerPortalData["submissions"][number] }) {
  const photoFn = useViewAsServerFn(getMySubmissionPhotoUrl);
  const previewData = usePreviewPartnerData();
  const photoQ = useQuery({ queryKey: ["partner", "sub-photo", s.id], queryFn: () => photoFn({ data: { submissionId: s.id, ...previewData } }), staleTime: 5 * 60_000, enabled: s.photoCount > 0 && !s.photoUrl });
  const photo = s.photoUrl || photoQ.data?.url;
  const label = s.status === "approved" ? "Approved" : s.status === "declined" ? "Not Accepted" : "Under Review";
  return (
    <div className="rounded-lg border border-border bg-white p-3 flex items-center gap-3 text-sm">
      <div className="h-12 w-16 rounded bg-soft overflow-hidden shrink-0">{photo ? <img src={photo} alt={s.label} className="h-full w-full object-cover" /> : null}</div>
      <div className="flex-1 min-w-0">
        <div className="font-medium truncate">{s.label}</div>
        <div className="text-xs text-muted-foreground">{s.vin ? `VIN …${vinLast6(s.vin)} · ` : ""}Submitted {fmtDate(s.createdAt)} · {s.photoCount} photo{s.photoCount === 1 ? "" : "s"}{s.hasRegistration ? " · Registration on file" : ""}</div>
      </div>
      <span className={`rounded-md px-2 py-0.5 text-[11px] ${s.status === "approved" ? "bg-green-100 text-green-800" : s.status === "declined" ? "bg-muted text-muted-foreground" : "bg-amber-50 text-amber-800"}`}>{label}</span>
    </div>
  );
}

function VehicleCard({ v }: { v: PartnerPortalVehicle }) {
  const photo = resolvePhotoUrl(v.photoPath);
  const active = v.rentals.find((r) => r.active);
  return (
    <div className="rounded-xl bg-soft overflow-hidden" data-testid="partner-vehicle-card">
      {photo && <div className="aspect-[16/9] bg-white"><img src={photo} alt={v.label} className="w-full h-full object-cover" /></div>}
      <div className="p-4">
        <div className="flex items-start justify-between gap-2">
          <div className="font-medium">{v.label}</div>
          <span className={`rounded-md px-2 py-0.5 text-[11px] whitespace-nowrap ${STATUS_STYLE[v.status]}`}>{v.statusLabel}</span>
        </div>
        <div className="text-xs text-muted-foreground mt-1">{[v.color, v.plate ? `Plate ${v.plate}` : "", v.vin ? `VIN …${vinLast6(v.vin)}` : ""].filter(Boolean).join(" · ")}</div>
        {v.weeklyRate ? <div className="text-xs text-muted-foreground mt-1">Listed at {money(v.weeklyRate)}/week</div> : null}
        <div className="mt-4 pt-4 border-t border-border">
          <div className="text-[11px] tracking-wider text-muted-foreground mb-2">Rental Activity</div>
          {active ? <div className="text-sm">On rent since {fmtDate(active.start)}</div> : <div className="text-sm text-muted-foreground">Not on rent right now.</div>}
          {v.rentals.filter((r) => !r.active).slice(0, 4).map((r, i) => (
            <div key={i} className="text-xs text-muted-foreground mt-1">Rented {fmtDate(r.start)} to {fmtDate(r.end)}</div>
          ))}
        </div>
      </div>
    </div>
  );
}

function AddVehicleTab({ onDone }: { onDone: () => void }) {
  const qc = useQueryClient();
  const start = useViewAsServerFn(startPartnerVehicle);
  const finish = useViewAsServerFn(finishPartnerIntake);
  const [vehicle, setVehicle] = useState<VehicleFormState>(EMPTY_VEHICLE);
  const [files, setFiles] = useState<VehicleFiles>(EMPTY_FILES);
  const [errors, setErrors] = useState<Record<string, string | undefined>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const idem = useRef(newIdempotencyKey());
  const viewOnly = useViewOnly();

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // View As: say View Only first, before any field checks.
    if (viewOnly) { viewOnlyToast(); return; }
    const errs: Record<string, string | undefined> = { ...validateVehicle(vehicle) };
    const { list, meta } = filesPayload(files);
    const fp = meta.map(intakeFileProblem).find(Boolean);
    if (fp) errs.files = fp;
    for (const k of Object.keys(errs)) if (!errs[k]) delete errs[k];
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setBusy("Saving…");
    try {
      const started = await start({ data: { idempotencyKey: idem.current, vehicle: vehiclePayload(vehicle), files: meta } });
      const up = await uploadPlanned(started.uploads, list, (d, t) => setBusy(`Uploading ${d}/${t}…`));
      await finish({ data: { submissionId: started.submissionId, idempotencyKey: idem.current, uploaded: up.uploaded } });
      toast.success(up.failed.length ? `Vehicle submitted. ${up.failed.length} file(s) didn't upload.` : "Vehicle submitted for review.");
      idem.current = newIdempotencyKey();
      setVehicle(EMPTY_VEHICLE); setFiles(EMPTY_FILES);
      await qc.invalidateQueries({ queryKey: ["partner", "portal"] });
      onDone();
    } catch (err: any) {
      if (isViewOnlyError(err)) return;
      toast.error(err?.message || "Could not submit. Try again. It won't be duplicated.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-5xl" data-testid="partner-add-vehicle">
      <p className="md:col-span-2 text-sm text-muted-foreground">Add another car to the program. Our team reviews it and lists it when it's ready.</p>
      <PartnerVehicleFields value={vehicle} onChange={setVehicle} errors={errors as any} files={files} onFiles={setFiles} disabled={!!busy} showIdUpload={false} />
      {errors.files && <div className="md:col-span-2 text-xs text-real-red">{errors.files}</div>}
      <div className="md:col-span-2">
        <button disabled={!!busy} className="rounded-lg bg-real-red px-6 py-3 text-sm font-medium text-white disabled:opacity-60">{busy ?? "Submit Vehicle"}</button>
      </div>
    </form>
  );
}

function EarningsTab({ preview, vehicles, payoutsLocked = false }: { preview?: PartnerFinancials; vehicles: PartnerPortalVehicle[]; payoutsLocked?: boolean }) {
  const fetchFin = useViewAsServerFn(getMyPartnerFinancials);
  const fetchReceipts = useViewAsServerFn(getMyVehicleReceipts);
  const previewData = usePreviewPartnerData();
  // Plan step 5: 24 months so the Year dropdown covers this year and last. The table below keeps the last 6.
  const q = useQuery({ queryKey: ["partner", "financials", OWNER_EARNINGS_MONTHS], queryFn: () => fetchFin({ data: { months: OWNER_EARNINGS_MONTHS, ...previewData } }), enabled: !preview });
  const [open, setOpen] = useState<{ vehicleId: string; expenseId: string } | null>(null);
  const [signed, setSigned] = useState<Record<string, string>>({});
  const candidate = preview ?? q.data;
  const ready = candidate && !("locked" in candidate) ? candidate : null;
  const months = ready ? ready.months.slice(0, 6) : [];
  const feePct = !ready ? null : ready.feePct === undefined ? accountFeePct({ splitPct: ready.splitPct }) : ready.feePct;
  const byId = new Map(vehicles.map((v) => [v.id, v]));
  const monthSort = useTableSort(months, {
    month: { kind: "date", get: (m) => m.month },
    revenue: { kind: "number", firstDir: "desc", get: (m) => earningsLine(m, feePct).revenue },
    fee: { kind: "number", firstDir: "desc", get: (m) => earningsLine(m, feePct).fee },
    earnings: { kind: "number", firstDir: "desc", get: (m) => earningsLine(m, feePct).earnings },
    expenses: { kind: "number", firstDir: "desc", get: (m) => earningsLine(m, feePct).expenses },
    net: { kind: "number", firstDir: "desc", get: (m) => earningsLine(m, feePct).net },
  });
  const expenseSort = useTableSort(ready?.expenses ?? [], {
    date: { kind: "date", get: (e) => e.date },
    vehicle: { kind: "text", get: (e) => expenseVehicleText(byId.get(e.vehicleId), e.vehicleLabel) },
    category: { kind: "text", get: (e) => e.label },
    amount: { kind: "number", firstDir: "desc", get: (e) => e.amount },
  });
  if (!preview && q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!preview && (q.error || !q.data)) return <p className="text-sm text-real-red">Could not load earnings.</p>;
  const loaded = preview ?? q.data;
  if (!loaded) return <p className="text-sm text-real-red">Could not load earnings.</p>;
  if ("locked" in loaded) return <LockedCard />;
  const full = loaded;
  const f = { ...full, months: full.months.slice(0, 6) };
  const feeLabel = earningsFeeLabel(feePct);
  const lines = f.months.map((m) => earningsLine(m, feePct));
  const total = lines.reduce(
    (a, m) => ({ revenue: a.revenue + m.revenue, fee: a.fee + m.fee, earnings: a.earnings + m.earnings, expenses: a.expenses + m.expenses, net: a.net + m.net }),
    { revenue: 0, fee: 0, earnings: 0, expenses: 0, net: 0 },
  );
  const fullCostTotal = Math.round(f.expenses.reduce((a, e) => a + e.amount, 0) * 100) / 100;
  const openVehicle = open ? byId.get(open.vehicleId) ?? null : null;
  const openExpenses = (open ? f.expenses.filter((e) => e.vehicleId === open.vehicleId) : []) as ReceiptExpense[];
  const receiptUrls: Record<string, string> = {};
  for (const e of openExpenses) {
    if (e.previewUrl) receiptUrls[e.id] = e.previewUrl;
    if (signed[e.id]) receiptUrls[e.id] = signed[e.id];
  }
  async function openReceipts(vehicleId: string, expenseId: string) {
    setOpen({ vehicleId, expenseId });
    const rows = f.expenses.filter((e) => e.vehicleId === vehicleId);
    if (rows.every((e) => e.previewUrl || !e.hasReceipt)) return;
    try {
      const r = await fetchReceipts({ data: { vehicleId, ...previewData } });
      setSigned((cur) => {
        const next = { ...cur };
        for (const row of r.receipts) next[row.expenseId] = row.url;
        return next;
      });
    } catch (err: unknown) {
      if (isViewOnlyError(err)) return;
      toast.error(err instanceof Error ? err.message : "Could not open receipts");
    }
  }
  return (
    <div className="space-y-8" data-testid="partner-earnings">
      <OwnerEarningsHeader fin={full} vehicles={vehicles} today={etToday()} />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <Stat icon={Banknote} label="Revenue" value={money(total.revenue)} testId="partner-stat-revenue" />
        <Stat icon={Percent} label={feeLabel} value={money(total.fee)} testId="partner-stat-fee" />
        <Stat icon={Wallet} label="Earnings" value={money(total.earnings)} testId="partner-stat-earnings" />
        <Stat icon={Receipt} label="Your Expenses" value={money(total.expenses)} testId="partner-stat-expenses" />
        <Stat icon={Scale} label="Net" value={money(total.net)} strong testId="partner-stat-net" className="col-span-2 lg:col-span-1" />
      </div>
      <div className="rounded-xl bg-soft overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-white text-[11px] tracking-wider text-muted-foreground">
            <tr>
              <SortableColumnHeader label="Month" className="text-left p-3" {...monthSort.header("month")} />
              <SortableColumnHeader label="Revenue" align="right" className="text-right p-3" {...monthSort.header("revenue")} />
              <SortableColumnHeader label={feeLabel} align="right" className="text-right p-3" {...monthSort.header("fee")} />
              <SortableColumnHeader label="Earnings" align="right" className="text-right p-3" {...monthSort.header("earnings")} />
              <SortableColumnHeader label="Your Expenses" align="right" className="text-right p-3" {...monthSort.header("expenses")} />
              <SortableColumnHeader label="Net" align="right" className="text-right p-3" {...monthSort.header("net")} />
            </tr>
          </thead>
          <tbody>
            {monthSort.rows.map((m) => {
              const line = earningsLine(m, feePct);
              return (
                <tr key={m.month} className="border-t border-border">
                  <td className="p-3">{monthLabel(m.month)}</td>
                  <td className="p-3 text-right tabular-nums">{money(line.revenue)}</td>
                  <td className="p-3 text-right tabular-nums">{money(line.fee)}</td>
                  <td className="p-3 text-right tabular-nums">{money(line.earnings)}</td>
                  <td className="p-3 text-right tabular-nums text-muted-foreground">{money(line.expenses)}</td>
                  <td className="p-3 text-right tabular-nums font-medium">{money(line.net)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <section>
        <h2 className="text-sm font-semibold tracking-wider text-muted-foreground mb-3">Expenses On Your Vehicles</h2>
        {f.expenses.length === 0 ? <div className="rounded-xl bg-soft p-5 text-sm text-muted-foreground">No expenses in the last 6 months.</div> : (
          <div className="rounded-xl bg-soft overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-white text-[11px] tracking-wider text-muted-foreground">
                <tr>
                  <SortableColumnHeader label="Date" className="text-left p-3" {...expenseSort.header("date")} />
                  <SortableColumnHeader label="Vehicle" className="text-left p-3" {...expenseSort.header("vehicle")} />
                  <SortableColumnHeader label="Category" className="text-left p-3" {...expenseSort.header("category")} />
                  <SortableColumnHeader label="Full Cost" align="right" className="text-right p-3" {...expenseSort.header("amount")} />
                  <th className="relative p-3"><span className="sr-only">Receipts</span></th>
                </tr>
              </thead>
              <tbody>{expenseSort.rows.map((e) => {
                const v = byId.get(e.vehicleId);
                return (
                  <tr key={e.id} className="border-t border-border" data-testid="partner-expense-row">
                    <td className="p-3 whitespace-nowrap">{fmtDate(e.date)}</td>
                    <td className="p-3 min-w-[220px]">
                      <VehicleCell
                        size="lg"
                        photoUrl={resolvePhotoUrl(v?.photoPath ?? null)}
                        vehicle={{
                          year: v?.year,
                          make: v?.make,
                          model: v?.model,
                          label: e.vehicleLabel,
                          plate: v?.plate,
                          vin: v?.vin,
                        }}
                      />
                    </td>
                    <td className="p-3">{e.label}</td>
                    <td className="p-3 text-right tabular-nums">{money(e.amount)}</td>
                    <td className="p-3 text-right">
                      <button type="button" className="text-sm text-real-red underline whitespace-nowrap" data-testid="view-receipts" aria-label={`View receipts for ${e.vehicleLabel}`} onClick={() => void openReceipts(e.vehicleId, e.id)}>View</button>
                    </td>
                  </tr>
                );
              })}</tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-xs text-muted-foreground" data-testid="partner-expense-note">Full Cost is the whole bill. Your Expenses above is your share of these costs, per your agreement ({fullCostTotal ? `${money(fullCostTotal)} full cost, ${money(total.expenses)} your share` : "none yet"}). Estimates from payments received and recorded costs. Your payout statement is the final record.</p>
      </section>
      {/* Plan step 5: Payouts live on Earnings now (the old Payments tab). */}
      <section data-testid="partner-earnings-payouts">
        <h2 className="text-sm font-semibold tracking-wider text-muted-foreground mb-3">Payouts</h2>
        {payoutsLocked ? <LockedCard /> : <PayoutsTab preview={preview ?? full} vehicles={vehicles} />}
      </section>
      {open ? (
        <ExpenseReceiptsModal
          vehicle={openVehicle}
          expenses={openExpenses}
          initialId={open.expenseId}
          receiptUrls={receiptUrls}
          onClose={() => setOpen(null)}
        />
      ) : null}
    </div>
  );
}

function ServiceTab({ data, preview }: { data: PartnerPortalData; preview?: PartnerFinancials }) {
  const fetchFin = useViewAsServerFn(getMyPartnerFinancials);
  const fetchClaims = useViewAsServerFn(getMyVehicleClaims);
  const previewData = usePreviewPartnerData();
  const q = useQuery({ queryKey: ["partner", "financials", 6], queryFn: () => fetchFin({ data: { months: 6, ...previewData } }), enabled: !preview });
  const candidate = preview ?? q.data;
  const ready = candidate && !("locked" in candidate) ? candidate : null;
  const byId = new Map(data.vehicles.map((v) => [v.id, v]));
  const serviceExpenses = ready ? ready.expenses.filter((e) => isServiceExpense(e.category)) : [];
  const expenseSort = useTableSort(serviceExpenses, {
    date: { kind: "date", get: (e) => e.date },
    vehicle: { kind: "text", get: (e) => expenseVehicleText(byId.get(e.vehicleId), e.vehicleLabel) },
    category: { kind: "text", get: (e) => e.label },
    amount: { kind: "number", firstDir: "desc", get: (e) => e.amount },
  });
  if (!preview && q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!preview && (q.error || !q.data)) return <p className="text-sm text-real-red">Could not load service records.</p>;
  const loaded = preview ?? q.data;
  if (!loaded) return <p className="text-sm text-real-red">Could not load service records.</p>;
  if ("locked" in loaded) return <LockedCard />;
  const inService = data.vehicles.filter((v) => v.status === "in_service");
  const claimPhoto = (id: string, name: string) => {
    const url = resolvePhotoUrl(byId.get(id)?.photoPath ?? null);
    return url ? <img src={url} alt={name} className="h-full w-full object-cover" loading="lazy" /> : null;
  };
  return (
    <div className="space-y-8" data-testid="partner-service">
      <section>
        <h2 className="text-sm font-semibold tracking-wider text-muted-foreground mb-3">Vehicles In Service</h2>
        {inService.length === 0 ? (
          <div className="rounded-xl bg-soft p-5 text-sm text-muted-foreground">No vehicles are in service right now.</div>
        ) : (
          <div className="space-y-2">
            {inService.map((v) => (
              <div key={v.id} className="rounded-lg border border-border bg-white p-3 flex items-center justify-between gap-3 text-sm" data-testid="partner-service-vehicle">
                <div className="min-w-0">
                  <VehicleCell size="lg" photoUrl={resolvePhotoUrl(v.photoPath ?? null)} vehicle={{ year: v.year, make: v.make, model: v.model, label: v.label, plate: v.plate, vin: v.vin }} />
                </div>
                <span className={`rounded-md px-2 py-0.5 text-[11px] whitespace-nowrap ${STATUS_STYLE[v.status]}`}>{v.statusLabel}</span>
              </div>
            ))}
          </div>
        )}
      </section>
      <section>
        <h2 className="text-sm font-semibold tracking-wider text-muted-foreground mb-3">Service And Maintenance</h2>
        {serviceExpenses.length === 0 ? (
          <div className="rounded-xl bg-soft p-5 text-sm text-muted-foreground">No service or maintenance expenses in the last 6 months.</div>
        ) : (
          <div className="rounded-xl bg-soft overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-white text-[11px] tracking-wider text-muted-foreground">
                <tr>
                  <SortableColumnHeader label="Date" className="text-left p-3" {...expenseSort.header("date")} />
                  <SortableColumnHeader label="Vehicle" className="text-left p-3" {...expenseSort.header("vehicle")} />
                  <SortableColumnHeader label="Category" className="text-left p-3" {...expenseSort.header("category")} />
                  <SortableColumnHeader label="Full Cost" align="right" className="text-right p-3" {...expenseSort.header("amount")} />
                </tr>
              </thead>
              <tbody>
                {expenseSort.rows.map((e) => {
                  const v = byId.get(e.vehicleId);
                  return (
                  <tr key={e.id} className="border-t border-border" data-testid="partner-service-row">
                    <td className="p-3 whitespace-nowrap">{fmtDate(e.date)}</td>
                    <td className="p-3 min-w-[220px]">
                      <VehicleCell size="lg" photoUrl={resolvePhotoUrl(v?.photoPath ?? null)} vehicle={{ year: v?.year, make: v?.make, model: v?.model, label: e.vehicleLabel, plate: v?.plate, vin: v?.vin }} />
                    </td>
                    <td className="p-3">{e.label}</td>
                    <td className="p-3 text-right tabular-nums">{money(e.amount)}</td>
                  </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <p className="mt-2 text-xs text-muted-foreground">Full Cost is the whole bill. Your share is taken out per your agreement and shows as Your Expenses on Earnings. Your payout statement is the final record.</p>
      </section>
      <OwnerClaimsSection fetchClaims={fetchClaims} previewData={previewData} renderPhoto={claimPhoto} disabled={Boolean(preview)} />
    </div>
  );
}

function expenseVehicleText(vehicle: { year?: number | null; make?: string | null; model?: string | null; plate?: string | null; vin?: string | null } | undefined, label: string) {
  return vehicleSortText({ year: vehicle?.year, make: vehicle?.make, model: vehicle?.model, label, plate: vehicle?.plate, vin: vehicle?.vin });
}

function Stat({ label, value, icon: Icon, strong, testId, className = "" }: { label: string; value: string; icon: typeof Banknote; strong?: boolean; testId?: string; className?: string }) {
  return (
    <div className={`rounded-xl bg-soft p-4 ${className}`} data-testid={testId}>
      <div className="flex items-center gap-2 text-[11px] tracking-wider text-muted-foreground">
        <span className="grid h-7 w-7 shrink-0 place-items-center rounded-md bg-white text-foreground">
          <Icon className="h-3.5 w-3.5" aria-hidden />
        </span>
        <span>{label}</span>
      </div>
      <div className={`mt-2 text-lg tabular-nums ${strong ? "font-semibold" : ""}`}>{value}</div>
    </div>
  );
}

function PayoutsTab({ preview, vehicles }: { preview?: PartnerFinancials; vehicles: PartnerPortalVehicle[] }) {
  const fetchFin = useViewAsServerFn(getMyPartnerFinancials);
  const previewData = usePreviewPartnerData();
  const receipt = useViewAsServerFn(getMyPayoutReceiptUrl);
  const q = useQuery({ queryKey: ["partner", "financials", 6], queryFn: () => fetchFin({ data: { months: 6, ...previewData } }), enabled: !preview });
  if (!preview && q.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (!preview && (q.error || !q.data)) return <p className="text-sm text-real-red">Could not load payments.</p>;
  const loaded = preview ?? q.data;
  if (!loaded) return <p className="text-sm text-real-red">Could not load payments.</p>;
  if ("locked" in loaded) return <LockedCard />;
  async function open(id: string) {
    try { const { url } = await receipt({ data: { payoutId: id, ...previewData } }); window.open(url, "_blank", "noopener"); }
    catch (e: any) { if (isViewOnlyError(e)) return; toast.error(e?.message || "Could not open the receipt"); }
  }
  return <PartnerPayouts financials={loaded} vehicles={vehicles} onOpenReceipt={open} />;
}

function BankTab({ data }: { data: PartnerPortalData }) {
  const startSetup = useViewAsServerFn(startMyPayoutSetup);
  const refresh = useViewAsServerFn(refreshMyPayoutSetup);
  const viewOnly = useViewOnly();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    // View As never refreshes bank setup (that call writes to the partner record).
    if (viewOnly || !PARTNER_STRIPE_CONNECT_ENABLED || !data.partner.payoutSetupStarted) return;
    refresh().then(() => qc.invalidateQueries({ queryKey: ["partner", "portal"] })).catch(() => {});
  }, [data.partner.payoutSetupStarted, refresh, qc]);
  async function go() {
    setBusy(true);
    try {
      const r = await startSetup();
      if (r.ok) window.location.href = r.url;
      else toast.info(r.reason === "disabled" ? "Bank setup opens soon. We'll email you." : "Bank setup isn't available yet.");
    } catch (e: any) { if (isViewOnlyError(e)) return; toast.error(e?.message || "Could not start bank setup"); }
    finally { setBusy(false); }
  }
  return (
    <div className="space-y-4 max-w-2xl" data-testid="partner-bank">
      <div className="rounded-xl bg-soft p-5 text-sm">
        <div className="font-medium">How You Get Paid</div>
        <p className="mt-2 text-muted-foreground">Payouts go straight to your bank account. Bank details are entered on a secure page hosted by Stripe, our payments provider. Real Rentals never sees or stores your account or routing number.</p>
      </div>
      {data.partner.payoutsEnabled ? (
        <div className="rounded-xl border border-green-200 bg-green-50 p-5 text-sm text-green-900">Bank account connected. Payouts are on.</div>
      ) : PARTNER_STRIPE_CONNECT_ENABLED ? (
        <button type="button" onClick={go} disabled={busy} className="rounded-lg bg-real-red px-6 py-3 text-sm font-medium text-white disabled:opacity-60">
          {busy ? "Opening…" : data.partner.payoutSetupStarted ? "Finish Bank Setup" : "Add Bank Account"}
        </button>
      ) : (
        <div className="rounded-xl border border-border p-5 text-sm text-muted-foreground">Bank setup is opening soon. Until then your account manager arranges payouts with you directly.</div>
      )}
    </div>
  );
}

function ProfileTab({ data, section = "profile" }: { data: PartnerPortalData; section?: "profile" | "alerts" }) {
  const save = useViewAsServerFn(updateMyPartnerProfile);
  const viewOnly = useViewOnly();
  const qc = useQueryClient();
  const p = data.partner;
  const [form, setForm] = useState({
    phone: p.phone ?? "", business_name: p.businessName ?? "", address_line1: p.address.line1 ?? "", address_line2: p.address.line2 ?? "",
    city: p.address.city ?? "", state: p.address.state ?? "", postal_code: p.address.postalCode ?? "", smsConsent: p.smsConsent, notifyRentals: p.notifyRentals,
  });
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof form, v: any) => setForm((f) => ({ ...f, [k]: v }));
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    // View As: say View Only first, before any field checks.
    if (viewOnly) { viewOnlyToast(); return; }
    if (form.phone.replace(/\D/g, "").length < 10) { toast.error(section === "alerts" ? "Add your phone number under Profile first" : "Enter a 10-digit phone number"); return; }
    setBusy(true);
    try {
      await save({ data: { ...form, business_name: form.business_name || null, address_line1: form.address_line1 || null, address_line2: form.address_line2 || null, city: form.city || null, state: form.state || null, postal_code: form.postal_code || null } });
      toast.success("Profile saved");
      await qc.invalidateQueries({ queryKey: ["partner", "portal"] });
    } catch (err: any) { if (isViewOnlyError(err)) return; toast.error(err?.message || "Could not save"); }
    finally { setBusy(false); }
  }
  return (
    <form onSubmit={submit} className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-4xl" data-testid={section === "alerts" ? "partner-alerts" : "partner-profile"}>
      <div className="md:col-span-2 text-sm text-muted-foreground">{p.name} · {p.email}</div>
      {section === "profile" && (
        <>
          <div>
            <label className="text-[10px] tracking-wider text-muted-foreground">Phone</label>
            <PhoneInput mode="us" value={form.phone} onValueChange={(v) => set("phone", v)} className="mt-1 w-full bg-soft rounded-lg px-5 py-3 text-sm" />
          </div>
          <Field label="Business Name (Optional)" value={form.business_name} onChange={(v) => set("business_name", v)} />
          <Field label="Street Address" value={form.address_line1} onChange={(v) => set("address_line1", v)} />
          <Field label="Apt / Suite" value={form.address_line2} onChange={(v) => set("address_line2", v)} />
          <Field label="City" value={form.city} onChange={(v) => set("city", v)} />
          <div className="grid grid-cols-2 gap-4">
            <Select label="State" value={form.state} onChange={(v) => set("state", v)} options={US_STATES} />
            <Field label="ZIP" value={form.postal_code} onChange={(v) => set("postal_code", v.replace(/[^0-9-]/g, "").slice(0, 10))} />
          </div>
        </>
      )}
      {section === "alerts" && (
        <>
          <label className="md:col-span-2 flex items-start gap-3 text-sm">
            <input type="checkbox" checked={form.notifyRentals} onChange={(e) => set("notifyRentals", e.target.checked)} className="mt-0.5 h-[18px] w-[18px]" />
            <span>Tell me when one of my vehicles goes out on rent.</span>
          </label>
          <label className="md:col-span-2 flex items-start gap-3 text-xs text-muted-foreground">
            <input type="checkbox" checked={form.smsConsent} onChange={(e) => set("smsConsent", e.target.checked)} className="mt-0.5 h-[18px] w-[18px]" />
            <span>Also text me those updates (8 AM to 9 PM ET). Msg &amp; data rates may apply. Reply STOP to opt out.</span>
          </label>
        </>
      )}
      <div className="md:col-span-2"><button disabled={busy} className="rounded-lg bg-real-red px-6 py-3 text-sm font-medium text-white disabled:opacity-60">{busy ? "Saving…" : section === "alerts" ? "Save Alerts" : "Save Profile"}</button></div>
    </form>
  );
}

// ---- Sign in (mirrors admin sign-in but lands at /partner) ----
function PartnerSignIn({ initialEmail = "" }: { initialEmail?: string }) {
  const navigate = useNavigate();
  useEffect(() => {
    void navigate({
      to: "/login",
      search: { role: "partner", ...(initialEmail ? { email: initialEmail } : {}) } as any,
      replace: true,
    });
  }, [navigate, initialEmail]);
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <p className="text-sm text-muted-foreground">Taking you to sign in…</p>
    </div>
  );
}

function NoAccess({ email, reason, onSignOut }: { email: string; reason: string | null; onSignOut: () => void }) {
  const message =
    reason === "email_unconfirmed" ? "Confirm your email first. Open the link we sent you, then come back here."
    : reason === "not_approved" ? "Your owner login is set up after we approve you. Watch your email for a link."
    : reason === "no_partner_record" ? "We couldn't find an approved owner record for this email. If you've already applied, wait for your approval email."
    : reason === "linked_to_another_account" ? "This email's owner record is already linked to a different login. Contact us and we'll sort it out."
    : "Your account is signed in but isn't linked to an owner record yet. Contact us and we'll grant access.";
  return (
    <div className="min-h-screen flex flex-col">
      <Nav />
      <div className="container-real py-32 text-center max-w-lg">
        <h1 className="text-2xl font-semibold">No Owner Access Yet</h1>
        <p className="mt-3 text-sm text-muted-foreground">{message}</p>
        {email && <p className="mt-3 text-muted-foreground text-xs">Signed in as {email}</p>}
        <div className="mt-6 flex justify-center gap-3">
          <a href="/owners" className="rounded-lg bg-real-red px-6 py-2 text-sm text-white">Submit A Vehicle</a>
          <button onClick={onSignOut} className="rounded-lg border border-border px-6 py-2 text-sm">Sign Out</button>
        </div>
      </div>
    </div>
  );
}
