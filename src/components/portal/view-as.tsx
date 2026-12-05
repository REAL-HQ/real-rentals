// Browser side of staff "View As" (see src/lib/driver-view-as.ts).
// useViewAsServerFn is a drop-in for useServerFn in Driver Portal code. Outside
// a View As session it is exactly useServerFn. Inside one, known reads pass
// through (real driver) or answer from sample data (Demo Driver), and every
// other call is refused with a "View Only" toast before it reaches the server.
import { useMemo, type ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import { ViewAsCtx, type ViewAsContextValue, type ViewAsResolve } from "@/components/portal/view-as-context";
import {
  DemoEmptyError,
  VIEW_ONLY,
  VIEW_ONLY_DETAIL,
  ViewOnlyError,
  viewAsCallAction,
  type PortalCallKind,
  type ViewAsState,
} from "@/lib/driver-view-as";
import { buildDemoPortal, type DemoPortal } from "@/lib/driver-view-as-demo";
import { demoSubmissionPhotoUrl } from "@/lib/demo-vehicle-photos";
import {
  getDriverDashboard,
  getMyRentalHistory,
  getDriverDocuments,
  getDriverIssues,
  getDriverReferrals,
  getDriverProfile,
  getDriverPictures,
  getMyPaymentBanner,
} from "@/lib/portal.functions";
import { getMyVault } from "@/lib/documents.functions";
import { getMyAgreements, getAgreementPdf } from "@/lib/agreements.functions";
import { getDriverStaffPhotos, openDriverStaffPhoto } from "@/lib/driver-staff-photos.functions";
import { getMyCharges } from "@/lib/charges.functions";
import { getRentalBilling } from "@/lib/rental-payments.functions";
import { getPortalPaymentHistory } from "@/lib/portal-payment-history.functions";
import { getRenterPortal, getRenterPortalFileUrl, getRenterVendors } from "@/lib/renter-portal.functions";
import { getMyAddDriverState } from "@/lib/add-driver-requests.functions";
import { getMyCheckoutInspection, listConditionMedia } from "@/lib/inspections.functions";
import { getPortalNotices } from "@/lib/portal-notices.functions";
import { getPortalDocumentUpdates } from "@/lib/portal-document-update.functions";
import { getMyCar } from "@/lib/my-car-card.functions";
import { getMyNextSteps } from "@/lib/next-steps.functions";
import { getPortalMyRental } from "@/lib/portal-my-rental.functions";
import { getPortalPickupChecklist } from "@/lib/portal-pickup-checklist.functions";
import { getDriverReceipts } from "@/lib/driver-receipts.functions";
import { getDriverAgreements, getDriverAgreementPdf } from "@/lib/driver-agreement-view.functions";
import { getDriverDocExpiry } from "@/lib/driver-doc-expiry.functions";
import { getMyApplicationTimeline } from "@/lib/application-timeline.functions";
import { getMyOwnerTaxSummary } from "@/lib/owner-tax-summary.functions";
import { getMyVehicleClaims } from "@/lib/vehicle-claims.functions";
import { getMyPartnerPortal, getMyPartnerFinancials, getMyPartnerPerformance, getMyPayoutReceiptUrl, getMySubmissionPhotoUrl, getMyVehicleReceipts } from "@/lib/partner-portal.functions";
import { getMyPartnerInbox } from "@/lib/partner-inbox.functions";

type Entry = { kind: PortalCallKind; sample?: keyof DemoPortal; submissionPhoto?: true };

/** Every Driver Portal read. Anything not listed is treated as a write. */
const PORTAL_CALLS = new Map<unknown, Entry>([
  [getDriverDashboard, { kind: "demo", sample: "dashboard" }],
  [getMyRentalHistory, { kind: "demo", sample: "rentalHistory" }],
  [getDriverDocuments, { kind: "demo", sample: "documents" }],
  [getMyVault, { kind: "demo", sample: "vault" }],
  [getMyAgreements, { kind: "demo", sample: "agreements" }],
  [getDriverIssues, { kind: "demo", sample: "issues" }],
  [getDriverReferrals, { kind: "demo", sample: "referrals" }],
  [getDriverProfile, { kind: "demo", sample: "profile" }],
  [getDriverPictures, { kind: "demo", sample: "pictures" }],
  [getDriverStaffPhotos, { kind: "demo", sample: "staffPhotos" }],
  [getMyPaymentBanner, { kind: "demo", sample: "paymentBanner" }],
  [getMyCharges, { kind: "demo", sample: "charges" }],
  [getRentalBilling, { kind: "demo", sample: "billing" }],
  [getPortalPaymentHistory, { kind: "demo", sample: "paymentHistory" }],
  [getRenterPortal, { kind: "demo", sample: "renterPortal" }],
  [getRenterVendors, { kind: "demo", sample: "vendors" }],
  [getMyAddDriverState, { kind: "demo", sample: "addDriver" }],
  [getMyCheckoutInspection, { kind: "demo", sample: "checkoutInspection" }],
  [listConditionMedia, { kind: "demo", sample: "conditionMedia" }],
  // Partner Portal reads.
  [getMyPartnerPortal, { kind: "demo", sample: "partnerPortal" }],
  [getMyPartnerInbox, { kind: "demo", sample: "partnerInbox" }],
  [getMyPartnerFinancials, { kind: "demo", sample: "partnerFinancials" }],
  [getMySubmissionPhotoUrl, { kind: "demo", submissionPhoto: true }],
  // Reads behind switches that are Off today: no sample data, quietly empty in the demo.
  [getPortalNotices, { kind: "read" }],
  [getPortalDocumentUpdates, { kind: "read" }],
  [getMyCar, { kind: "read" }],
  [getMyNextSteps, { kind: "read" }],
  [getPortalMyRental, { kind: "read" }],
  [getPortalPickupChecklist, { kind: "read" }],
  [getDriverReceipts, { kind: "read" }],
  [getDriverAgreements, { kind: "read" }],
  [getDriverDocExpiry, { kind: "read" }],
  [getMyApplicationTimeline, { kind: "read" }],
  // Opening a file. Sample documents have no file behind them.
  [getAgreementPdf, { kind: "file" }],
  [openDriverStaffPhoto, { kind: "file" }],
  [getRenterPortalFileUrl, { kind: "file" }],
  [getDriverAgreementPdf, { kind: "file" }],
  [getMyPayoutReceiptUrl, { kind: "file" }],
  // Earnings expense receipts: signed image links for the owner's own car (server checks ownership and View As staff).
  [getMyVehicleReceipts, { kind: "file" }],
  // Owner Earnings reads (Performance, Tax Summary). Real owners read live; the Demo Owner shows empty.
  [getMyPartnerPerformance, { kind: "read" }],
  [getMyOwnerTaxSummary, { kind: "read" }],
  // Owner Claims: read only list of the owner's own cars' claims. Demo shows the empty state.
  [getMyVehicleClaims, { kind: "read" }],
]);

export function portalCallKind(fn: unknown): PortalCallKind {
  return PORTAL_CALLS.get(fn)?.kind ?? "write";
}

export { useViewAs, useViewOnly, useViewAsServerFn } from "@/components/portal/view-as-context";

export function viewOnlyToast() {
  toast.info(VIEW_ONLY, { id: "view-only", description: VIEW_ONLY_DETAIL });
}

/** How one portal call behaves for this View As session. Pure apart from the toast. */
export function resolveViewAsCall<F extends (...a: any[]) => Promise<any>>(
  state: ViewAsState,
  demo: DemoPortal | null,
  fn: F,
  call: F,
): F {
  const entry = PORTAL_CALLS.get(fn);
  const action = viewAsCallAction(state, entry?.kind ?? "write");
  if (action === "server") return call;
  if (action === "sample" && demo && entry?.submissionPhoto) {
    return (async (opts?: { data?: { submissionId?: string } }) => ({
      url: demoSubmissionPhotoUrl(String(opts?.data?.submissionId ?? "")),
    })) as unknown as F;
  }
  if (action === "sample" && demo && entry?.sample) {
    const key = entry.sample;
    return (async () => structuredClone(demo[key])) as unknown as F;
  }
  if (action === "empty") return (async () => { throw new DemoEmptyError(); }) as unknown as F;
  return (async () => {
    viewOnlyToast();
    throw new ViewOnlyError();
  }) as unknown as F;
}

/** One cache per View As identity: Demo Driver, each real driver, Demo Partner, each real partner. */
export function viewAsCacheKey(state: ViewAsState): string {
  return state.mode === "driver" ? `driver:${state.driverId}` : state.mode === "partner" ? `partner:${state.partnerId}` : `demo-${state.portal}`;
}

export function ViewAsProvider({ state, children }: { state: ViewAsState; children: ReactNode }) {
  const driverKey = viewAsCacheKey(state);
  // Portal queries use fixed keys (e.g. ["driver-dashboard"]). A separate query
  // cache per View As identity keeps demo data, one real driver's data and the
  // app's own cache from ever being served for another.
  const client = useMemo(() => new QueryClient(), [driverKey]);
  const value = useMemo<ViewAsContextValue>(() => {
    const demo = state.mode === "demo" ? buildDemoPortal(new Date()) : null;
    const resolve: ViewAsResolve = (fn, call) => resolveViewAsCall(state, demo, fn, call);
    return { state, resolve };
  }, [driverKey]);
  return (
    <QueryClientProvider client={client}>
      <ViewAsCtx.Provider value={value}>{children}</ViewAsCtx.Provider>
    </QueryClientProvider>
  );
}
