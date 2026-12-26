import { LinkedVehicleCell } from "./VehicleCell";
import { InsuranceReminderBanner } from "./InsuranceReminderBanner";
import { enumDisplayLabel, formatStatusLabel } from "@/lib/ui-display-labels";
import { isForSaleVehicleStatus } from "@/lib/fleet-summary";
import { LeadActivity } from "./LeadActivity";
import { ApplicantContactHistory } from "./ApplicantContactHistory";
import { legacyApplicantNotesError } from "@/lib/applicant-contact-notes";
import { AppSelect } from "@/components/ui/app-select";
import { CLOSED_CONTACT_FILTER_KEY, isClosedContactStatus, isContactClosed } from "@/lib/contact-closed";
import { OnboardingChecklist } from "./OnboardingChecklist";
import { getOnboardingChecklist } from "@/lib/onboarding-checklist.functions";
import {
  ONBOARDING_CHECKLIST_ENABLED,
  onboardingCohort,
  type OnboardingChecklistResult,
} from "@/lib/onboarding-checklist";
import {
  documentStatusLabel,
  DriverDocExpiryCell,
  DriverDocExpiryFilter,
  DriverDocExpiryHeader,
  DriverDocExpiryNotice,
} from "./DriverDocExpiry";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";
import { getDriverDocExpiry } from "@/lib/driver-doc-expiry-column.functions";
import {
  DRIVER_DOC_EXPIRY_ENABLED,
  DRIVER_DOC_EXPIRY_ROW_CAP,
  documentListStatus,
  documentRowIndex,
  type DriverDocExpiryResult,
} from "@/lib/driver-doc-expiry-column";
import { ApplicationDocGaps } from "./ApplicationDocGaps";
import { getApplicationDocGaps } from "@/lib/application-doc-gaps.functions";
import {
  APPLICATION_DOC_GAPS_ENABLED,
  APPLICATION_DOC_GAPS_ROW_CAP,
  type ApplicationDocGapsResult,
} from "@/lib/application-doc-gaps";
import { ApplicationResumeReminders } from "./ApplicationResumeReminders";
import { APPLICATION_RESUME_REMINDERS_ENABLED } from "@/lib/application-resume-reminders-flag";
import { RecordedRentalCloseout } from "./RecordedRentalCloseout";
import { RecordRentalDialog } from "./RecordRentalDialog";
import { RECORD_RENTAL_CONTRACT_ENABLED } from "@/lib/record-rental-contract";
import { END_RENTAL_PRESERVES_APPLICATION_ENABLED } from "@/lib/end-rental-preserves-application";
import { updateApplicationLifecycle, type LifecyclePatch } from "@/lib/application-lifecycle.functions";
import {
  applicationFilterCount,
  applicationStatusChoiceDisabled,
  applicationStatusLabel,
  applicationStatusMenu,
  canDeclineApplication,
  visibleDriverActivity,
  type ApplicationStatusEvent,
  type ClosureReason,
} from "@/lib/application-status";
import type { StaffTier } from "@/lib/roles";
import { getApplicationStatusHistory, listDriverActiveSets } from "@/lib/application-status.functions";
import { CloseApplicationDialog } from "./CloseApplicationDialog";
import { DeclineApplicationDialog } from "./DeclineApplicationDialog";
import { EditDriverProfileDialog } from "./EditDriverProfileDialog";
import { listDriverProfileUpdates } from "@/lib/driver-profile-edit.functions";
import { ConfirmDialog } from "./modal";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useAdminSearchState } from "@/lib/use-admin-search-state";
import { supabase } from "@/integrations/supabase/client";
import { displayPersonName } from "@/lib/display-normalize";
import { easternDay, STALLED_APPLICATIONS_ENABLED } from "@/lib/stalled-applications";
import { listStalledApplications, type StalledApplicationRow } from "@/lib/stalled-applications.functions";
import { StalledApplications } from "./StalledApplications";
import type { Application, DriverScreening as DriverScreeningRow, Vehicle } from "./types";
import { toast } from "sonner";
import { AttributionDetails } from "./AttributionDetails";
import { useServerFn } from "@tanstack/react-start";
import { staffReservationFeeLink } from "@/lib/agreements.functions";
import {
  mergeDuplicateApplications,
  approveApplication,
  reissueApplicantLink,
} from "@/lib/applications.functions";
import { resendApprovalEmail } from "@/lib/approval-resend.functions";
import { canShowApprovalResend } from "@/lib/approval-resend";
import { ActivateRentalDialog } from "./ActivateRentalDialog";
import { ACTIVATE_FROM_LIST } from "@/lib/driver-list-activation";
import { createDriverReadVersions } from "@/lib/latest-driver-reads";
import { DriverDocumentUploadDialog } from "./DriverDocumentUploadDialog";
import { useDriverDocumentUpload } from "./use-driver-document-upload";
import { ReserveCarDialog } from "./ReserveCarDialog";
import { PickupLinkDialog } from "./PickupLinkDialog";
import { NextStepCard } from "./NextStepCard";
import { RenterCreditsCard } from "./RenterCreditsCard";
import { ReturnFlowDialog } from "./ReturnFlowDialog";
import { DriverSwapDialog } from "./DriverSwapDialog";
import { RETURN_FLOW_ENABLED } from "@/lib/return-flow";
import { DriverRentalDetails } from "./DriverRentalDetails";
import { DriverContactsEditor } from "./DriverContactsEditor";
import { DriverAddressesEditor } from "./DriverAddressesEditor";
import { nextStep, type FixTarget } from "@/lib/next-step";
import { AdminTableScroll } from "./AdminTableScroll";
import { DepositDialog } from "./DepositDialog";
import { DriverStatement } from "./DriverStatement";
import { NO_PAY_CELLS, type PayCells } from "@/lib/driver-payment-status";
import { getDriverPayStatuses } from "@/lib/driver-payment-status.functions";
import { endRental, getActivationReadiness, type ActivationReadiness } from "@/lib/rentals.functions";
import { clearReservationAfterActivate, getOpenReservationForApplication, getReservationDepositSettings, releaseUnpaidReservationFee } from "@/lib/reservations.functions";
import { ReleaseReservationFeeDialog } from "./ReleaseReservationFeeDialog";
import { getPickupNotBooked } from "@/lib/pickup-not-booked.functions";
import type { PickupNotBookedState } from "@/lib/pickup-not-booked";
import { reservationBlocksStart } from "@/lib/reservations";
import { approvalEmailMessage } from "@/lib/approval-email";
import {
  activationEntryState,
  missingRequiredCategories,
  ACTIVATION_READINESS_REFRESH_EVENT,
  notifyActivationReadinessRefresh,
  primaryStep,
  screeningRequirementsComplete,
} from "@/lib/activation-readiness";
import { ActivationRequirementList } from "./ActivationRequirementList";
import { TermsConfirmedControl } from "./TermsConfirmedControl";
import { confirmStaffTermsMoveForward, getStaffTermsState } from "@/lib/staff-terms.functions";
import { moveForwardEnabled, termsConfirmedRequirement, TERMS_AFTER_APPROVAL, type StaffTermsState } from "@/lib/staff-terms";
import { DriverEvidenceUpload } from "./DriverEvidenceUpload";
import { ChecklistInspectionFiles } from "./ChecklistInspectionFiles";
import { checklistDocumentCategories } from "./checklist-actions";
import { CHECKLIST_EVIDENCE_ENABLED, EVIDENCE_FIELDS, PICKUP_PAYMENT_METHODS, evidenceTone, latestEvidenceEvent, requirementEvidence, type EvidenceEvent, type EvidencePresentationMap, type EvidenceField, type EvidenceProjection } from "@/lib/checklist-evidence";
import { pickupAmountCents } from "@/lib/pickup-payment";
import { getChecklistEvidence, saveChecklistEvidence } from "@/lib/checklist-evidence.functions";
import { ChecklistEvidenceControl } from "./ChecklistEvidenceControl";
import { driverLifecycle, reservationStageDone, firstContact, fleetMarksByStage, stageStartedAt, type ContactActivity, type FleetLifecycleMark } from "@/lib/driver-lifecycle";
import { getFleetLifecycleMarks } from "@/lib/fleet-lifecycle.functions";
import { checklistEvidenceItems, lifecycleReadiness, pickupPhotosOnFileFromRequirements, railStageFacts, railStageNotes, type FleetInsuranceApplied } from "@/lib/checklist-readiness";
import { getLeadActivity } from "@/lib/lead-activity.functions";
import type { ActivationRequirementKey } from "@/lib/activation-readiness";
import { scoreApplication } from "@/lib/scoring.functions";
import {
  InsuranceVerificationCard,
  InterviewTab,
  useDriverScreening,
} from "./DriverScreening";
import { RenterPolicyStatusCard } from "./RenterPolicyStatusCard";
import { InsuranceDecisionCard } from "./InsuranceDecision";
import { CardPendingBadge, InsuranceCardPendingCard } from "./InsuranceCardPending";
import { RenterTags } from "./RenterTags";
import { listRenterTags } from "@/lib/renter-history.functions";
import type { RenterTags as RenterTagInfo } from "@/lib/renter-history";
import { isInsuranceDeclinedDetail } from "@/lib/insurance-decision";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";
import {
  MoreVertical,
  Search,
  Check,
  ChevronDown,
  Mail,
  Phone,
  PhoneOff,
  MapPin,
  Car,
  CreditCard,
  ShieldCheck,
  Activity,
  User as UserIcon,
  FileText,
  Star,
  Trash2,
  Copy,
  GitMerge,
  MessageSquare,
  Upload,
  PhoneOutgoing,
  BadgeDollarSign,
  Globe,
  Sparkles,
  AlertTriangle,
  Wallet,
  CalendarDays,
  Link2 as LinkIcon,
  ListFilter,
  Loader2,
  Repeat,
  Pencil,
} from "lucide-react";
import { issueCardOnFileLink, removeCardOnFile } from "@/lib/payments.functions";
import { publicAppUrl } from "@/lib/public-app-url";
import {
  cardEmailHref,
  cardLinkFresh,
  cardTextHref,
  forgetCachedCardLink,
  readCachedCardLink,
  rememberCachedCardLink,
  type CachedCardLink,
} from "@/lib/card-link-cache";
import { AgreementsCard } from "./AgreementsCard";
import { rowOpenProps, rowHref } from "@/lib/row-click";
import { ContactStatusCell } from "./ContactStatusCell";
import { ApplicationStatusCell } from "./ApplicationStatusCell";
import { RecordPaymentDialog } from "./RentPaymentActions";
import { RenterPayments } from "./RenterPayments";
import { LateFeesCard } from "./LateFeesCard";
import { ApprovedNotRentingList } from "./ApprovedNotRenting";
import { listApprovedNotRenting } from "@/lib/booking-funnel.functions";
import type { ApprovedNotRentingResult } from "@/lib/booking-funnel";
import { getDriverListRow, listDriverRows, type DriverListResult } from "@/lib/drivers-list.functions";
import {
  CONTACT_STATUSES,
  contactStatusLabel,
  readContactStatus,
  type ContactStatusState,
} from "@/lib/contact-status";
import {
  chargeCardOnRental,
  startRentalAutopay,
  stopRentalAutopay,
  type ChargeReason,
} from "@/lib/rental-payments.functions";
import { getRentalAutopayStatus } from "@/lib/autopay-status.functions";
import { autopayRowLabel } from "@/lib/autopay-status";
import { AUTOPAY_START_OFF_MESSAGE, RENTAL_AUTOPAY_START_ENABLED } from "@/lib/rental-autopay-flag";
import { requestApplicationDocuments } from "@/lib/admin-communications.functions";
import { getStripeEnvironment } from "@/lib/stripe";
import { SourceBadge } from "./SourceBadge";
import { DriverSubmissionMarks } from "./DriverSubmissionMarks";
import {
  Timeline,
  buildDriverTimeline,
  StatusPill,
  LifecycleRail,
  ReadinessSummary,
  ReadinessStatePill,
  ReadinessCell,
  ReadinessMetrics,
  SectionCard,
  MicroLabel,
  EmptyState,
  SegmentedTabs,
  segmentedTabClass,
} from "./ui";
import {
  computeReadiness,
  type ReadinessDocument,
  type ReadinessResult,
} from "@/lib/readiness";

import { requiredDocCounts } from "@/lib/required-docs";
import {
  DOCUMENT_REVIEW_AGING_ENABLED,
  DOCUMENT_REVIEW_AGING_ROW_CAP,
  type DocumentReviewAgingResult,
} from "@/lib/document-review-aging";
import { getDocumentReviewAging } from "@/lib/document-review-aging.functions";
import { DocumentReviewAging } from "./DocumentReviewAging";
import { buildReadinessIndex } from "@/lib/readiness-index";
import { ApplicantDocuments, REQUIRED_VAULT_CATEGORIES } from "./ApplicantDocuments";
import { TripMediaPanel } from "./TripMediaPanel";
import { adminListDriverDocuments, type AdminVaultDocument, type VaultDocument } from "@/lib/documents.functions";
import { InterviewDrawer } from "./InterviewDrawer";
import { RecordCallDialog } from "./RecordCallDialog";
import { acknowledgeApplication } from "@/lib/applications.functions";
import { ClipboardList, Clock as ClockIcon, ExternalLink, Eye } from "lucide-react";
import { storeExperience } from "@/lib/experience";
import { viewAsHref } from "@/lib/driver-view-as";
import { WaitlistPanel } from "./WaitlistPanel";
import { DeleteDriverDialog } from "./DeleteDriverDialog";
import { RecentlyDeletedDialog } from "./RecentlyDeletedDialog";
import { listWaitlist, listWaitlistHolds, setWaitlistHold } from "@/lib/waitlist.functions";
import { IdentityReviewCard } from "@/components/admin/IdentityReviewCard";
import { ApplicationQuickReview } from "@/components/admin/ApplicationQuickReview";
import { VehicleCombobox } from "@/components/admin/VehicleCombobox";
import { formatVehicleIdentityLine } from "@/lib/vehicle-label";
import { APPLICATION_QUICK_REVIEW_ENABLED, isPendingReviewStatus } from "@/lib/application-quick-review";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { fmtActivityStamp, fmtDate, fmtDateTime } from "@/lib/date-format";
import { DocumentsExpiringList } from "./DocumentsExpiring";
import { FleetNeedsStaffBanner } from "./FleetNeedsStaffBanner";
import { DANGER_BADGE, DANGER_BADGE_BORDERED } from "@/lib/badge-tone";
import { driverStatusDisplay } from "@/lib/driver-status-display";
import { BotTextPauseBanner } from "./BotTextPauseBanner";
import { listFleetNeedsStaff, type FleetNeedsStaffFlag } from "@/lib/fleet-review.functions";
import { listBlacklist } from "@/lib/blacklist.functions";
import type { BlacklistEntry } from "@/lib/blacklist";
import { BlacklistCard, BlacklistedBadge } from "@/components/admin/BlacklistCard";
import { DncBadge, useDnc } from "@/components/admin/DncGuard";
import { DncCard, openDncDialog } from "@/components/admin/DncControls";
import { NewRentalCard } from "@/components/admin/NewRentalCard";
import { MOVE_TO_DNC_LABEL, REMOVE_FROM_DNC_LABEL } from "@/lib/dnc";
import { AdditionalDriversSection } from "@/components/admin/AdditionalDriversSection";
import { AddDriverRequestsSection } from "@/components/admin/AddDriverRequests";
import { CollectionsCard } from "@/components/admin/CollectionsCard";
import { BackgroundReportsCard } from "@/components/admin/BackgroundReportsCard";
import { DmvLicenseCheckCard } from "@/components/admin/DmvLicenseCheckCard";
import { BlacklistMatchAlert } from "@/components/admin/BlacklistMatchAlert";
import { CONTACT_PEOPLE_FIELDS, CONTACT_PEOPLE_LABELS } from "@/lib/application-contacts";
import { formatUsPhoneInput } from "@/lib/us-phone";
import { listExpiringRenterDocuments, type ExpiringRenterDocuments } from "@/lib/document-expiry.functions";
import type { ExpiryScope } from "@/lib/document-expiry";
import { STATUS_COLORS, STATUS_TEXT, STATUS_TINT } from "@/lib/status-colors";

const DEPOSIT_STATUSES = ["not_paid", "partially_paid", "paid", "refunded"] as const;
const PAYMENT_STATUSES = ["current", "late", "past_due", "collections"] as const;
const CHECK_STATUSES = ["pending", "passed", "failed"] as const;
const CHECK_STATUS_LABELS = { pending: "Pending", passed: "Passed", failed: "Failed" } as const;

const statusBadge: Record<string, string> = {
  new: "bg-[rgba(0,122,255,0.12)] text-[#0062CC]",
  reviewing: "bg-[rgba(255,204,51,0.20)] text-[#946800]",
  approved: "bg-[rgba(76,217,100,0.14)] text-[#1F7F36]",
  active: "bg-[rgba(76,217,100,0.14)] text-[#1F7F36]",
  suspended: "bg-[rgba(255,59,48,0.10)] text-[#D70015]",
  declined: DANGER_BADGE,
  closed: "bg-[rgba(142,142,147,0.14)] text-[#636366]",
};

/**
 * The list's readiness cell.
 *
 * State, then coverage, then document progress. Qualification is deliberately
 * absent from this cell: in a table row there is no space to carry the
 * coverage that makes it meaningful, and a bare "100" next to a name is the
 * exact misreading this whole model exists to prevent.
 */
function formatPhone(p?: string | null): string {
  if (!p) return "—";
  const d = p.replace(/\D/g, "");
  const n = d.length === 11 && d.startsWith("1") ? d.slice(1) : d;
  if (n.length === 10) return `${n.slice(0, 3)}-${n.slice(3, 6)}-${n.slice(6)}`;
  return p;
}

function smsHref(p?: string | null): string {
  if (!p) return "";
  const d = p.replace(/[^\d+]/g, "");
  return `sms:${d}`;
}

function formatDuration(ms: number): string {
  const totalMin = Math.max(0, Math.floor(ms / 60000));
  if (totalMin < 60) return `${totalMin}m`;
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h < 24) return `${h}h ${m}m`;
  const d = Math.floor(h / 24);
  return `${d}d ${h % 24}h`;
}

function useNow(intervalMs = 30000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(t);
  }, [intervalMs]);
  return now;
}


function payCells(e: PayCells | undefined): PayCells { return e ?? NO_PAY_CELLS; }

function panelTier(isOwner: boolean, isManager: boolean): StaffTier {
  if (isOwner) return "owner";
  if (isManager) return "manager";
  return "coordinator";
}

export function DriversPanel({
  externalSearch = "",
  initialOpenId,
  isOwner = false,
  isManager = false,
  canManageWaitlist = false,
  canViewOnboarding = false,
  canIssueCardLink = false,
  urlFilter,
  previewDrivers,
  previewBookingOutcomes,
  previewMenuOpen = false,
}: {
  /** Owner + Manager: may Add/Remove Waitlist (server enforces the same). */
  canManageWaitlist?: boolean;
  /** Manager and above. Quick review and the driver statement are not mounted otherwise. */
  isManager?: boolean;
  /** Owner + Manager (team). The checklist stays unmounted while its flag is false. */
  canViewOnboarding?: boolean;
  /** Owner + Manager. The card-link server function requires a manager. */
  canIssueCardLink?: boolean;
  externalSearch?: string;
  initialOpenId?: string;
  /**
   * ?filter= from the address bar. "waitlist", "active", "completed-booking"
   * and "cancelled-booking" are honoured for every staff tier.
   * "documents-expiring" and "approved-not-renting" are honoured for a manager.
   */
  urlFilter?: string;
  /** Verification recordings are Owner-only. See VerificationRecording. */
  isOwner?: boolean;
  /** Skip the drivers fetch. Screenshots and tests pass the rows. */
  previewDrivers?: Application[];
  /** Skip the booking-outcome read. */
  previewBookingOutcomes?: { completed: string[]; cancelled: string[] };
  /** Force the Filters menu open so a static render can show it. */
  previewMenuOpen?: boolean;
} = {}) {
  const [drivers, setDrivers] = useState<Application[]>(previewDrivers ?? []);
  // Whether the applications fetch has come back, as distinct from having
  // come back empty. A deep link needs to tell those apart.
  const [driversLoaded, setDriversLoaded] = useState(previewDrivers != null);
  const [vehicles, setVehicles] = useState<Vehicle[]>([]);
  /*
   * Which applicant is open is a fact about the URL, not about this
   * component.
   *
   * It used to be local state seeded once from `initialOpenId` behind a
   * one-shot ref. That made the sidebar's "Drivers" unable to close the
   * drawer — the tab was already "drivers", nothing re-rendered, and the
   * selection lived somewhere the navigation could not reach. Derived from
   * the id in the address bar, ?tab=drivers is the list and
   * ?tab=drivers&id=… is that applicant, always, including on a refresh, a
   * pasted link and the back button.
   *
   * An id naming nobody in the list resolves to null, so a stale or
   * hand-edited link lands on the listing rather than a blank screen.
   */
  const navigate = useNavigate();
  const openId = initialOpenId ?? null;
  const stalledOn = STALLED_APPLICATIONS_ENABLED === true && canManageWaitlist;
  const setOpenId = useCallback((id: string | null) => {
    void navigate({ to: "/admin", resetScroll: false, search: (prev) => ({ ...prev, tab: "drivers", id: id ?? undefined, recordTab: undefined, ...(prev.filter === "waitlist" ? { filter: undefined } : {}) }) });
  }, [navigate]);
  const [localFilter, setLocalFilter] = useAdminSearchState<string>("filter", "all");
  /*
   * Contact Status filter — a SECOND, independent filter.
   *
   * Deliberately its own piece of state rather than another value in
   * `filter`: "Approved" is where the paperwork is and "Follow-Up" is where
   * the conversation is, and staff narrow by both at once ("approved people I
   * still owe a call"). Folding them into one control would make them
   * mutually exclusive, which is exactly the confusion the two columns exist
   * to end. Separate URL state preserves both filters across refresh.
   */
  const [contactFilter, setContactFilter] = useAdminSearchState<string>("contact", "all");
  const [onboardingResult, setOnboardingResult] = useState<OnboardingChecklistResult | null>(null);
  const [onboardingFailed, setOnboardingFailed] = useState(false);
  const [docExpiry, setDocExpiry] = useState<DriverDocExpiryResult | null>(null);
  const [docFilter, setDocFilter] = useAdminSearchState<string>("docs", "all");
  /*
   * False for a Coordinator: the server sent operational fields only, so
   * anything computed from licence, insurance or document data would be
   * computed from values this caller was never given. The readiness cell
   * says so rather than showing a score built on absent data.
   */
  const [canSeeSensitive, setCanSeeSensitive] = useState(true);
  const [docGaps, setDocGaps] = useState<ApplicationDocGapsResult | null>(null);
  const [reviewAging, setReviewAging] = useState<DocumentReviewAgingResult | null>(null);
  // Waitlist and the manager lists live in the URL so a chip, a bookmark,
  // and the back button agree. Manager lists are ignored for a coordinator.
  const urlListFilter =
    urlFilter === "waitlist" ||
    urlFilter === "active" ||
    urlFilter === "completed-booking" ||
    urlFilter === "cancelled-booking" ||
    ((urlFilter === "documents-expiring" || urlFilter === "approved-not-renting") && canManageWaitlist) ||
    (urlFilter === "stalled" && stalledOn)
      ? urlFilter
      : null;
  const restrictedFilter = ((localFilter === "documents-expiring" || localFilter === "approved-not-renting") && !canManageWaitlist) || (localFilter === "stalled" && !stalledOn);
  const filter = urlListFilter ?? (restrictedFilter ? "all" : localFilter);
  const setFilter = useCallback((f: string) => {
    if ((f === "documents-expiring" || f === "approved-not-renting") && !canManageWaitlist) return;
    if (f === "stalled" && !stalledOn) return;
    setLocalFilter(f);
  }, [setLocalFilter, canManageWaitlist, stalledOn]);
  const loadExpiring = useServerFn(listExpiringRenterDocuments);
  const [expiringDocs, setExpiringDocs] = useState<ExpiringRenterDocuments | null>(null);
  const [expiringFailed, setExpiringFailed] = useState(false);
  // Scope picked by staff lives in the URL; until one is picked, the server's default applies.
  const [expiryParam, setExpiryParam] = useAdminSearchState<"" | ExpiryScope>("expiry", "", ["", "renting", "approved"]);
  const [defaultExpiryScope, setDefaultExpiryScope] = useState<ExpiryScope>("approved");
  const expiringScope: ExpiryScope = expiryParam || defaultExpiryScope;
  const setExpiringScope = setExpiryParam as (scope: ExpiryScope) => void;
  useEffect(() => {
    if (!canManageWaitlist) return;
    let live = true;
    loadExpiring({ data: undefined })
      .then((result) => {
        if (!live) return;
        setExpiringDocs(result);
        setDefaultExpiryScope(result.defaultScope);
        setExpiringFailed(false);
      })
      .catch(() => {
        if (!live) return;
        setExpiringFailed(true);
      });
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canManageWaitlist]);
  // Live waitlist size (entries not yet promoted) — never hard-coded.
  const loadWaitlist = useServerFn(listWaitlist);
  const [waitlistCount, setWaitlistCount] = useState<number | null>(null);
  useEffect(() => {
    loadWaitlist()
      .then((r) => setWaitlistCount(r.entries.filter((e) => e.status !== "promoted").length))
      .catch(() => setWaitlistCount(null));
  }, [loadWaitlist]);
  // Drivers held on the waitlist. A display status only: the application
  // stage underneath is never changed, so Remove restores it automatically.
  const loadStalled = useServerFn(listStalledApplications);
  const [stalledRows, setStalledRows] = useState<StalledApplicationRow[] | null>(null);
  const [stalledTruncated, setStalledTruncated] = useState(false);
  const [stalledRelatedTruncated, setStalledRelatedTruncated] = useState(false);
  const [stalledFailed, setStalledFailed] = useState(false);
  useEffect(() => {
    if (!stalledOn) return;
    let cancelled = false;
    setStalledFailed(false);
    loadStalled()
      .then((result) => {
        if (!cancelled) {
          setStalledRows(result.rows);
          setStalledTruncated(result.truncated);
          setStalledRelatedTruncated(result.relatedTruncated);
          setStalledFailed(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setStalledFailed(true);
          setStalledRows([]);
          setStalledTruncated(false);
          setStalledRelatedTruncated(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [loadStalled, stalledOn]);
  const loadHolds = useServerFn(listWaitlistHolds);
  const holdFn = useServerFn(setWaitlistHold);
  const [held, setHeld] = useState<Set<string>>(new Set());
  const [holdPositions, setHoldPositions] = useState<Map<string, number>>(new Map());
  // FLEET's Needs Staff queue (fleet_review_decisions). Empty until installed.
  const loadNeedsStaff = useServerFn(listFleetNeedsStaff);
  const [needsStaffFlags, setNeedsStaffFlags] = useState<FleetNeedsStaffFlag[] | null>(null);
  const needsStaff = useMemo(() => new Map((needsStaffFlags ?? []).map((f) => [f.applicationId, f])), [needsStaffFlags]);
  // Internal DNC List (dnc_list): badge only; the shared DncProvider holds the list.
  const { lookup: dncLookup } = useDnc();
  // Active Renter Blacklist entries (renter_blacklist). Empty until installed.
  const loadBlacklist = useServerFn(listBlacklist);
  const [blacklistEntries, setBlacklistEntries] = useState<BlacklistEntry[] | null>(null);
  const blacklisted = useMemo(
    () => new Map((blacklistEntries ?? []).filter((e) => e.applicationId).map((e) => [e.applicationId as string, e])),
    [blacklistEntries],
  );
  useEffect(() => {
    let cancelled = false;
    loadBlacklist()
      .then((r) => { if (!cancelled) setBlacklistEntries(r.entries); })
      .catch(() => { if (!cancelled) setBlacklistEntries([]); });
    return () => { cancelled = true; };
  }, [loadBlacklist]);
  const applyBlacklist = useCallback((applicationId: string, entry: BlacklistEntry | null) => {
    setBlacklistEntries((list) => {
      const rest = (list ?? []).filter((e) => e.applicationId !== applicationId);
      return entry ? [...rest, entry] : rest;
    });
  }, []);
  useEffect(() => {
    let cancelled = false;
    loadNeedsStaff()
      .then((r) => { if (!cancelled) setNeedsStaffFlags(r.flags); })
      .catch(() => { if (!cancelled) setNeedsStaffFlags([]); });
    return () => { cancelled = true; };
  }, [loadNeedsStaff]);
  // Active filter and its count use one set. While Record Rental is
  // uninstalled that set is every rentals.status = 'active' row, so an
  // existing renter is not dropped for a missing pickup reading or payment.
  // A failed read stays "…" instead of looking like zero renters.
  // openRentals is that installed set, so a stored Active with no rental
  // still reads as Marked Active, No Rental.
  const [activeRenters, setActiveRenters] = useState<Set<string>>(new Set());
  const [listActivateId, setListActivateId] = useState<string | null>(null);
  const [pendingProfileTab, setPendingProfileTab] = useState<string | null>(null);
  const [listUploadId, setListUploadId] = useState<string | null>(null);
  const [listRecordPay, setListRecordPay] = useState<{
    rentalId: string;
    driverName: string;
    weeklyRate: number | null;
  } | null>(null);
  const [activationRefresh, setActivationRefresh] = useState(0);
  const [readVersions] = useState(createDriverReadVersions);
  useEffect(() => () => readVersions.invalidateAll(), [readVersions]);
  const refreshActivationContext = useCallback(() => setActivationRefresh((n) => n + 1), []);

  const [openRentals, setOpenRentals] = useState<Set<string>>(new Set());
  const [activeReadFailed, setActiveReadFailed] = useState(false);
  const [completedBookingIds, setCompletedBookingIds] = useState<Set<string>>(new Set(previewBookingOutcomes?.completed ?? []));
  const [cancelledBookingIds, setCancelledBookingIds] = useState<Set<string>>(new Set(previewBookingOutcomes?.cancelled ?? []));
  const [bookingReadFailed, setBookingReadFailed] = useState(false);
  const loadActiveSets = useServerFn(listDriverActiveSets);
  // Returning ("2nd Rental") and swapped tags; re-read with the rental sets. A failed read shows no tags.
  const loadRenterTags = useServerFn(listRenterTags);
  const [renterTags, setRenterTags] = useState<Record<string, RenterTagInfo>>({});
  useEffect(() => {
    if (previewBookingOutcomes) return;
    let cancelled = false;
    loadRenterTags()
      .then((r) => { if (!cancelled) setRenterTags(r.tags); })
      .catch(() => { if (!cancelled) setRenterTags({}); });
    return () => { cancelled = true; };
  }, [loadRenterTags, activationRefresh, previewBookingOutcomes]);
  const refreshActiveRenters = useCallback(() => {
    const current = readVersions.begin("active-rentals");
    loadActiveSets()
      .then((sets) => {
        if (!current()) return;
        const recordRentalEnabled = RECORD_RENTAL_CONTRACT_ENABLED as boolean;
        const filterIds = recordRentalEnabled === true ? sets.authoritativeIds : sets.openRentalIds;
        setActiveRenters(new Set(filterIds));
        setOpenRentals(new Set(sets.openRentalIds));
        setActiveReadFailed(false);
        setCompletedBookingIds(new Set(sets.completedBookingIds ?? []));
        setCancelledBookingIds(new Set(sets.cancelledBookingIds ?? []));
        setBookingReadFailed(sets.bookingOutcomesFailed === true);
      })
      .catch(() => {
        if (current()) setActiveReadFailed(true);
      });
  }, [loadActiveSets, readVersions]);
  useEffect(() => {
    if (previewBookingOutcomes) return;
    refreshActiveRenters();
  }, [refreshActiveRenters, activationRefresh, previewBookingOutcomes]);
  // A committed readiness change anywhere in this tab (vehicle, screening,
  // document) re-reads the list's activation context so row readiness and the
  // Activate dialog's vehicle list never lag behind what was just saved.
  useEffect(() => {
    const onReadinessChanged = () => refreshActivationContext();
    window.addEventListener(ACTIVATION_READINESS_REFRESH_EVENT, onReadinessChanged);
    return () => window.removeEventListener(ACTIVATION_READINESS_REFRESH_EVENT, onReadinessChanged);
  }, [refreshActivationContext]);
  const loadFunnel = useServerFn(listApprovedNotRenting);
  const [funnel, setFunnel] = useState<ApprovedNotRentingResult | null>(null);
  const [funnelFailed, setFunnelFailed] = useState(false);
  const [funnelLoading, setFunnelLoading] = useState(canManageWaitlist);
  const viewingFunnel = filter === "approved-not-renting";
  useEffect(() => {
    if (!canManageWaitlist) return;
    let cancelled = false;
    setFunnelLoading(true);
    setFunnelFailed(false);
    loadFunnel()
      .then((r) => {
        if (cancelled) return;
        setFunnel(r);
        setFunnelFailed(false);
      })
      .catch(() => {
        if (!cancelled) {
          setFunnel(null);
          setFunnelFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) setFunnelLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [canManageWaitlist, loadFunnel, viewingFunnel, activationRefresh]);
  const [holdBusy, setHoldBusy] = useState<string | null>(null);
  const refreshHolds = useCallback(
    () =>
      loadHolds()
        .then((r) => {
          setHeld(new Set(r.holds.map((h) => h.application_id)));
          setHoldPositions(new Map(r.holds.filter((h) => h.position != null).map((h) => [h.application_id, h.position as number])));
        })
        .catch(() => undefined),
    [loadHolds],
  );
  useEffect(() => {
    void refreshHolds();
  }, [refreshHolds]);
  async function toggleHold(id: string, on: boolean) {
    if (holdBusy) return;
    setHoldBusy(id);
    try {
      const r = await holdFn({ data: { applicationId: id, on } });
      if (!r.ok) return void toast.error(r.error);
      await refreshHolds();
      toast.success(on ? "Added To Waitlist" : "Removed From Waitlist");
    } catch {
      toast.error("You don't have permission to change the waitlist.");
    } finally {
      setHoldBusy(null);
    }
  }
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [merging, setMerging] = useState(false);
  const [screenings, setScreenings] = useState<Record<string, DriverScreeningRow>>({});
  const [docCounts, setDocCounts] = useState<Record<string, number>>({});
  const [docRows, setDocRows] = useState<ReadinessDocument[]>([]);
  const runMerge = useServerFn(mergeDuplicateApplications);
  const acknowledge = useServerFn(acknowledgeApplication);
  const now = useNow();

  /**
   * Open an applicant and record that somebody looked.
   *
   * The dashboard's "New" count means unacknowledged, so it only falls when
   * this runs. Fire-and-forget: the record opens whether or not the stamp
   * lands, because failing to write a timestamp is no reason to refuse
   * somebody the page they asked for.
   */
  const openDriver = useCallback(
    (a: Application) => {
      setOpenId(a.id);
      if (!(a as any).reviewed_at) {
        void acknowledge({ data: { id: a.id } })
          .then(() =>
            setDrivers((rows) =>
              rows.map((r) =>
                r.id === a.id
                  ? ({ ...r, reviewed_at: new Date().toISOString() } as Application)
                  : r,
              ),
            ),
          )
          .catch(() => {});
      }
    },
    [acknowledge, setOpenId],
  );

  /*
   * The open applicant, resolved from the URL.
   *
   * The list read is capped by PostgREST (1000 rows, newest first), so an
   * older applicant named by ?tab=drivers&id= is not in `drivers`. One
   * follow-up read, the same projection as the list, opens that profile.
   * A deleted id, or a vehicle id pasted by hand, stays closed.
   */
  const loadDriverRow = useServerFn(getDriverListRow);
  const [linkedDriver, setLinkedDriver] = useState<Application | null>(null);
  const [linkedFor, setLinkedFor] = useState<string | null>(null);
  const [linkMiss, setLinkMiss] = useState<string | null>(null);
  const open = useMemo(() => {
    if (!openId) return null;
    const listed = drivers.find((d) => d.id === openId);
    if (listed) return listed;
    if (linkedDriver && (linkedDriver.id === openId || linkedFor === openId)) return linkedDriver;
    return null;
  }, [openId, drivers, linkedDriver, linkedFor]);
  useEffect(() => {
    if (previewDrivers || !openId) return;
    if (drivers.some((d) => d.id === openId) || linkedDriver?.id === openId) {
      setLinkMiss((miss) => (miss === openId ? null : miss));
      return;
    }
    // A merged duplicate resolves to the surviving profile, whose id differs.
    // Show that profile and move the address there. Do not ask again.
    if (linkedFor === openId && linkedDriver) {
      if (linkedDriver.id !== openId) setOpenId(linkedDriver.id);
      return;
    }
    let cancel = false;
    void loadDriverRow({ data: { id: openId } })
      .then((row) => {
        if (cancel) return;
        if (row) {
          setLinkedDriver(row as unknown as Application);
          setLinkedFor(openId);
          setLinkMiss(null);
        } else setLinkMiss(openId);
      })
      .catch(() => {
        if (!cancel) setLinkMiss(openId);
      });
    return () => {
      cancel = true;
    };
  }, [previewDrivers, openId, drivers, linkedDriver, linkedFor, loadDriverRow, setOpenId]);

  /*
   * A URL naming an applicant we have not loaded yet is not "no applicant".
   *
   * The list arrives asynchronously, so for the few hundred milliseconds
   * before it does, a deep link resolves to nothing and the LIST renders —
   * then the drawer replaces it. The same holds while the one-row read for
   * someone past the list cap is in flight.
   */
  const resolvingDeepLink =
    Boolean(openId) && !open && linkMiss !== openId && (!driversLoaded || previewDrivers == null);

  // Opening an applicant from a dashboard link should still clear their
  // unacknowledged flag, exactly as clicking the row does.
  const acknowledged = useRef<string | null>(null);
  useEffect(() => {
    if (!open || acknowledged.current === open.id) return;
    acknowledged.current = open.id;
    if ((open as any).reviewed_at) return;
    void acknowledge({ data: { id: open.id } })
      .then(() =>
        setDrivers((rows) =>
          rows.map((r) =>
            r.id === open.id
              ? ({ ...r, reviewed_at: new Date().toISOString() } as Application)
              : r,
          ),
        ),
      )
      .catch(() => {});
  }, [open, acknowledge]);

  /*
   * ONE read of the applications list, and it is a server read.
   *
   * This was supabase.from("applications").select("*") in the browser, which
   * only ever worked because RLS let every staff tier read the whole row.
   * Security migration 0031 ends a Coordinator's direct read of that table —
   * and rightly: the row carries the licence number and expiry, the date of
   * birth, the address and the card digits. listDriverRows reads it through
   * the service role instead and decides BY TIER what comes back, so a
   * Coordinator's rows arrive with the sensitive fields absent rather than
   * blanked or hidden.
   */
  const loadDriverRows = useServerFn(listDriverRows);
  const loadOnboarding = useServerFn(getOnboardingChecklist);
  const refreshOnboarding = useCallback(() => {
    const current = readVersions.begin("onboarding");
    if (ONBOARDING_CHECKLIST_ENABLED !== true || canViewOnboarding !== true) return;
    void loadOnboarding()
      .then((result) => {
        if (!current()) return;
        setOnboardingResult(result);
        setOnboardingFailed(result.failed === true);
      })
      .catch(() => { if (current()) setOnboardingFailed(true); });
  }, [loadOnboarding, canViewOnboarding, readVersions]);
  useEffect(() => {
    refreshOnboarding();
  }, [refreshOnboarding, activationRefresh]);
  const loadDocExpiry = useServerFn(getDriverDocExpiry);
  useEffect(() => {
    if (DRIVER_DOC_EXPIRY_ENABLED !== true || !driversLoaded || canSeeSensitive !== true) return;
    let cancel = false;
    void loadDocExpiry()
      .then((result) => {
        if (!cancel) setDocExpiry(result);
      })
      .catch(() => {
        if (!cancel) {
          setDocExpiry({
            failed: true,
            truncated: false,
            cap: DRIVER_DOC_EXPIRY_ROW_CAP,
            drivers: [],
          });
        }
      });
    return () => {
      cancel = true;
    };
  }, [loadDocExpiry, driversLoaded, canSeeSensitive, activationRefresh]);
  const loadDocGaps = useServerFn(getApplicationDocGaps);
  useEffect(() => {
    if (APPLICATION_DOC_GAPS_ENABLED !== true || !driversLoaded || canSeeSensitive !== true) return;
    let cancel = false;
    void loadDocGaps()
      .then((result) => {
        if (!cancel) setDocGaps(result);
      })
      .catch(() => {
        if (!cancel) {
          setDocGaps({
            failed: true,
            truncated: false,
            cap: APPLICATION_DOC_GAPS_ROW_CAP,
            applications: [],
          });
        }
      });
    return () => {
      cancel = true;
    };
  }, [loadDocGaps, driversLoaded, canSeeSensitive, activationRefresh]);
  const refreshDrivers = useCallback(
    () => {
      const current = readVersions.begin("drivers");
      void loadDriverRows({ data: undefined })
        .then((res: DriverListResult) => {
          if (!current()) return;
          setDrivers((res?.rows ?? []) as unknown as Application[]);
          setCanSeeSensitive(!!res?.canSeeSensitive);
          setDriversLoaded(true);
        })
        .catch(() => { if (current()) setDriversLoaded(true); });
    },
    [loadDriverRows, readVersions],
  );

  useEffect(() => {
    let live = true;
    let reported = false;
    const current = readVersions.begin("activation-context");
    const failed = () => {
      if (live && current() && !reported) { reported = true; toast.error("Driver context could not refresh. Recheck to retry; no readiness decision was changed."); }
    };
    if (!previewDrivers) refreshDrivers();
    supabase
      .from("vehicles")
      .select("*")
      .then(({ data, error }) => {
        if (!live || !current()) return;
        if (error) return failed();
        setVehicles((data as any) || []);
      }, failed);
    supabase
      .from("driver_screenings")
      .select("*")
      .then(({ data, error }) => {
        if (!live || !current()) return;
        if (error) return failed();
        const map: Record<string, DriverScreeningRow> = {};
        (data || []).forEach((s) => {
          map[s.lead_id] = s as DriverScreeningRow;
        });
        setScreenings(map);
      }, failed);
    // The document vault, in bulk. One source.
    //
    // This used to union `documents` with `lead_documents` and de-duplicate by
    // category name. lead_documents is retired — nothing writes it and nothing
    // reads it — so the union is gone and with it the chance of the two
    // disagreeing about the same applicant.
    void (async () => {
      const { data, error } = await supabase
        .from("documents")
        .select("driver_id,category,review_status,is_current")
        .not("driver_id", "is", null);
      if (!live || !current()) return;
      if (error) return failed();
      const rows: ReadinessDocument[] = (
        (data ?? []) as {
          driver_id: string;
          category: string;
          review_status: string | null;
          is_current: boolean | null;
        }[]
      ).map((d) => ({
        lead_id: d.driver_id,
        category: d.category,
        review_status: d.review_status,
        is_current: d.is_current,
      }));
setDocCounts(requiredDocCounts(rows));
      setDocRows(rows);
    })().catch(failed);
    // refreshDrivers is a useCallback over the server function, so this
    // still runs once on mount — but it is named here rather than silenced,
    // because a loader missing from the dependency list is how a list stops
    // refreshing after somebody changes how it loads.
    return () => { live = false; };
  }, [refreshDrivers, readVersions, activationRefresh, previewDrivers]);

  const loadReviewAging = useServerFn(getDocumentReviewAging);
  useEffect(() => {
    if (DOCUMENT_REVIEW_AGING_ENABLED !== true || !driversLoaded || canSeeSensitive !== true) return;
    let cancel = false;
    void loadReviewAging()
      .then((result) => {
        if (!cancel) setReviewAging(result);
      })
      .catch(() => {
        if (!cancel) {
          setReviewAging({
            failed: true,
            truncated: false,
            cap: DOCUMENT_REVIEW_AGING_ROW_CAP,
            categories: [],
          });
        }
      });
    return () => {
      cancel = true;
    };
  }, [loadReviewAging, driversLoaded, canSeeSensitive, activationRefresh]);

  const vehicleMap = useMemo(() => Object.fromEntries(vehicles.map((v) => [v.id, v])), [vehicles]);

  // Readiness for the whole list, from the three result sets already loaded
  // above. No per-row query: the list stays three round trips whether it holds
  // nineteen applicants or nineteen thousand.
  const readinessIndex = useMemo(
    () => buildReadinessIndex(drivers, Object.values(screenings), docRows),
    [drivers, screenings, docRows],
  );

  const docRowsById = useMemo(() => documentRowIndex(docExpiry), [docExpiry]);

  // Group by primary_application_id (falls back to id). Primary row = the one
  // whose id === groupKey; others render as collapsed history.
  // Declined and Unqualified leads are Closed: out of every list by default,
  // found in the Closed tab, or by picking that Contact status on purpose.
  // Someone who is renting right now is never hidden by their Contact Status.
  const isClosedLead = (a: Application) => isContactClosed(a as any) && !activeRenters.has(a.id);
  const grouped = useMemo(() => {
    const q = externalSearch.trim().toLowerCase();
    const showClosed = isClosedContactStatus(contactFilter);
    const documentLabelById = new Map<string, string>();
    const filteredRows = (
      filter === CLOSED_CONTACT_FILTER_KEY
        ? drivers
        : filter === "all"
        ? drivers
        : filter === "waitlist"
          ? drivers.filter((a) => !activeRenters.has(a.id) && (held.has(a.id) || a.status === "waitlist"))
          : filter === "needs_staff"
            ? drivers.filter((a) => needsStaff.has(a.id))
          : filter === "blacklisted"
            ? drivers.filter((a) => blacklisted.has(a.id))
          : filter === "active"
            ? drivers.filter((a) => activeRenters.has(a.id))
          : filter === "completed-booking"
            ? drivers.filter((a) => completedBookingIds.has(a.id))
          : filter === "cancelled-booking"
            ? drivers.filter((a) => cancelledBookingIds.has(a.id))
            : drivers.filter((a) => a.status === filter && !held.has(a.id))
    )
      .filter((a) => (filter === CLOSED_CONTACT_FILTER_KEY ? isClosedLead(a) : showClosed || !isClosedLead(a)))
      // readContactStatus already answers New for a row that has no value, so
      // filtering by New finds the leads nobody has worked yet.
      .filter((a) => contactFilter === "all" || readContactStatus(a).state.status === contactFilter)
      .filter((a) => {
        if (DRIVER_DOC_EXPIRY_ENABLED !== true) return true;
        const status = documentListStatus(docExpiry, a.id, docRowsById);
        documentLabelById.set(a.id, documentStatusLabel(status, docRowsById.get(a.id)?.separateLabel ?? null));
        return docFilter === "all" || status === docFilter;
      })
      .filter((a) => {
      if (!q) return true;
      const hay =
        `${a.full_name ?? ""} ${a.email ?? ""} ${a.phone ?? ""} ${a.city ?? ""} ${a.state ?? ""}`.toLowerCase();
      return hay.includes(q);
    });
    const byKey = new Map<string, { primary: Application; history: Application[]; documentLabel: string }>();
    for (const row of filteredRows) {
      const key = row.primary_application_id ?? row.id;
      const entry = byKey.get(key) ?? { primary: row, history: [], documentLabel: documentLabelById.get(row.id) ?? "" };
      if (row.id === key) {
        entry.primary = row;
        entry.documentLabel = documentLabelById.get(row.id) ?? "";
      } else entry.history.push(row);
      byKey.set(key, entry);
    }
    // Sort history within each group newest-first
    for (const g of byKey.values()) {
      g.history.sort((a, b) => (b.created_at ?? "").localeCompare(a.created_at ?? ""));
    }
    // Sort by received time, newest first. Filters narrow the set but keep
    // the same chronological order.
    const groups = Array.from(byKey.values());
    return groups.sort((a, b) => {
      return (b.primary.created_at ?? "").localeCompare(a.primary.created_at ?? "");
    });
  }, [drivers, filter, contactFilter, docFilter, docExpiry, docRowsById, externalSearch, held, activeRenters, needsStaff, blacklisted, completedBookingIds, cancelledBookingIds]);
  const sortedDrivers = useTableSort(grouped, {
    name: { kind: "text", get: (g) => g.primary.full_name },
    contact: { kind: "status", get: (g) => contactStatusLabel(readContactStatus(g.primary).state.status) },
    status: { kind: "status", get: (g) => driverStatusDisplay(g.primary.status, needsStaff.get(g.primary.id), blacklisted.get(g.primary.id)).label },
    phone: { kind: "text", get: (g) => g.primary.phone },
    email: { kind: "text", get: (g) => g.primary.email },
    readiness: {
      kind: "status",
      get: (g) => (canSeeSensitive ? readinessIndex.get(g.primary.id)?.stateLabel ?? "" : "Manager Only"),
    },
    documents: { kind: "status", get: (g) => g.documentLabel },
    applied: { kind: "date", get: (g) => g.primary.created_at },
  });

  const funnelRows = useMemo(() => {
    const q = externalSearch.trim().toLowerCase();
    return (funnel?.rows ?? []).filter((r) => {
      if (contactFilter !== "all" && readContactStatus(r.contact).state.status !== contactFilter) return false;
      if (!isClosedContactStatus(contactFilter) && isContactClosed(r.contact as any)) return false;
      if (!q) return true;
      return r.fullName.toLowerCase().includes(q);
    });
  }, [funnel, contactFilter, externalSearch]);

  const saveLifecycle = useServerFn(updateApplicationLifecycle);
  const approveFromList = useServerFn(approveApplication);
  const [closingId, setClosingId] = useState<string | null>(null);
  const [closingBusy, setClosingBusy] = useState(false);
  function applySaved(id: string, patch: Partial<Application>) {
    setDrivers((rows) => rows.map((row) => row.id === id ? { ...row, ...patch } : row));
    refreshActiveRenters();
  }
  async function update(
    id: string,
    patch: Partial<Application> & { closure_reason?: ClosureReason; closure_notes?: string | null; decline_reason?: string },
  ): Promise<boolean> {
    try {
      const saved = await saveLifecycle({ data: { id, patch: patch as LifecyclePatch } });
      applySaved(id, saved as Partial<Application>);
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Application update failed");
      return false;
    }
  }

  /*
   * Fold a saved Contact Status back into the one list.
   *
   * `update` above is the separate server-authorized lifecycle writer. The write already happened,
   * server-side and audited, inside setContactStatus — all that is left is to
   * show it. Separate function, so nobody later adds contact fields to the
   * lifecycle patch or vice versa.
   *
   * The cast is because `Application` comes from the generated database types,
   * which will not carry the contact_* columns until the migration is applied
   * and the types are regenerated.
   */
  function applyFunnelContact(id: string, st: ContactStatusState) {
    setFunnel((prev) =>
      prev
        ? {
            ...prev,
            rows: prev.rows.map((r) =>
              r.id === id
                ? {
                    ...r,
                    contact: {
                      contact_status: st.status,
                      contact_status_note: st.note,
                      contact_follow_up_on: st.followUpOn,
                      contact_status_at: st.changedAt,
                      contact_status_by: st.changedBy,
                    },
                  }
                : r,
            ),
          }
        : prev,
    );
    applyContactStatus(id, st);
  }

  function saveStalledContact(applicationId: string, state: ContactStatusState) {
    setStalledRows(
      (rows) =>
        rows?.map((row) =>
          row.id === applicationId
            ? {
                ...row,
                lastContactOn: state.changedAt ? easternDay(new Date(state.changedAt)) : row.lastContactOn,
                contact: {
                  contact_status: state.status,
                  contact_status_note: state.note,
                  contact_follow_up_on: state.followUpOn,
                  contact_status_at: state.changedAt,
                  contact_status_by: state.changedBy,
                },
              }
            : row,
        ) ?? rows,
    );
    applyContactStatus(applicationId, state);
  }

  function applyContactStatus(id: string, st: ContactStatusState) {
    setDrivers((arr) =>
      arr.map((x) =>
        x.id === id
          ? ({
              ...x,
              contact_status: st.status,
              contact_status_note: st.note,
              contact_follow_up_on: st.followUpOn,
              contact_status_at: st.changedAt,
              contact_status_by: st.changedBy,
            } as unknown as Application)
          : x,
      ),
    );
  }

  async function markContacted(id: string) {
    const target = drivers.find((x) => x.id === id);
    if (target?.contacted_at) return;
    if (await update(id, { contacted_at: new Date().toISOString() })) toast.success("Marked contacted");
  }

  // Owner-only, through the Owner-checked deletion functions (driver-deletion.functions.ts).
  // No raw deletes from the browser: they cascaded agreements and documents.
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deletedParam, setDeletedParam] = useAdminSearchState<"" | "1">("deleted", "", ["", "1"]);
  const showDeleted = deletedParam === "1";
  const setShowDeleted = (open: boolean) => setDeletedParam(open ? "1" : "");
  function remove(id: string) {
    if (!isOwner) return void toast.error("Only the Admin can delete drivers. Set the status to Closed instead.");
    setDeleting(id);
  }

  async function handleMerge() {
    if (
      !confirm(
        "Merge existing duplicate leads by phone/email? This links older rows to the newest and cannot be undone.",
      )
    )
      return;
    setMerging(true);
    try {
      const res = await runMerge();
      toast.success(`Linked ${res.merged} duplicate rows.`);
      refreshDrivers();
    } catch (e: any) {
      toast.error(e?.message || "Merge failed");
    } finally {
      setMerging(false);
    }
  }

  function toggleExpand(id: string) {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  if (openId && linkMiss === openId && !open) {
    return (
      <div data-testid="driver-profile-missing" className="max-w-lg">
        <button
          type="button"
          onClick={() => setOpenId(null)}
          className="mb-4 inline-flex h-9 items-center rounded-md border border-[#EDEDF0] bg-white px-3 text-sm font-medium text-[#111114] hover:bg-[#FAFAFB]"
        >
          Back To Drivers
        </button>
        <EmptyState
          title="Profile Not Available"
          hint="This person is not on the Drivers list. The DNC tab still has their entry."
        />
      </div>
    );
  }

  // Resolving a deep link: say so, rather than showing the list we are about
  // to replace.
  if (resolvingDeepLink) {
    return (
      <div className="flex items-center gap-2 px-1 py-16 text-[13px] text-[#9A9AA3]">
        <Loader2 className="w-4 h-4 animate-spin" /> Opening…
      </div>
    );
  }

  const deleteDialog = deleting ? (
    <DeleteDriverDialog
      applicationId={deleting}
      mode="soft"
      onClose={() => setDeleting(null)}
      onDone={() => {
        const id = deleting;
        setDeleting(null);
        setDrivers((a) => a.filter((x) => x.id !== id));
        setOpenId(null);
      }}
    />
  ) : null;

  if (open) {
    return (
      <>
      <DriverDetail
        /*
         * Keyed by applicant, so switching applicants rebuilds the drawer
         * rather than carrying one person's state onto the next.
         *
         * Today the list is unreachable while the drawer is open, so `open`
         * always passes through null between two applicants and this never
         * fires — but that is an accident of the current layout, not a
         * guarantee. The drawer now holds the document vault, and readiness
         * reads it without a loading guard, so the first "open the next
         * applicant" control anybody adds would show A's documents against
         * B's name until the fetch returned. An editing patch reuses the
         * same id, so this does not remount on every field change.
         */
        key={open.id}
        driver={open}
        vehicles={vehicles}
        onUpdate={(p) => update(open.id, p)}
        onSaved={(p) => applySaved(open.id, p)}
        blacklistEntry={blacklisted.get(open.id) ?? null}
        onBlacklistChanged={(entry) => applyBlacklist(open.id, entry)}
        onReserved={() => setFunnel((current) => current ? { ...current, rows: current.rows.filter((row) => row.id !== open.id) } : current)}
        hasActiveRental={openRentals.has(open.id)}
        onCloseApplication={async (reason, notes) => update(open.id, { status: "closed", closure_reason: reason, closure_notes: notes })}
        initialTab={pendingProfileTab}
        onInitialTabConsumed={() => setPendingProfileTab(null)}
        onRentalStarted={() => {
          setDrivers((a) => a.map((x) => (x.id === open.id ? { ...x, status: "active" } : x)));
          refreshActiveRenters();
        }}
        onRentalChanged={() => refreshActiveRenters()}
        onDelete={() => remove(open.id)}
        onScreeningChange={(s) => setScreenings((prev) => ({ ...prev, [open.id]: s }))}
        onSharedReadinessRefresh={refreshOnboarding}
        onVaultChange={(count) => setDocCounts((prev) => ({ ...prev, [open.id]: count }))}
        isOwner={isOwner}
        isManager={isManager}
        canViewOnboarding={canViewOnboarding}
        onboardingResult={onboardingResult}
        onboardingFailed={onboardingFailed}
        canIssueCardLink={canIssueCardLink}
      />
      {deleteDialog}
      </>
    );
  }

  const FILTER_LABEL: Record<string, string> = {
    all: "All", new: "New", reviewing: "Reviewing", approved: "Approved", waitlist: "Waitlist",
    active: "Active", suspended: "Suspended", declined: "Declined", closed: "Closed Apps",
    [CLOSED_CONTACT_FILTER_KEY]: "Closed",
    needs_staff: "Needs Staff", blacklisted: "Blacklisted",
  };
  const PRIMARY_FILTER_ORDER = ["all", "new", "reviewing", "approved", "waitlist", "active", CLOSED_CONTACT_FILTER_KEY];
  const openDrivers = drivers.filter((a) => !isClosedLead(a));
  const MENU_FILTER_ORDER = ["needs_staff", "blacklisted", "suspended", "declined", "closed"];
  const bookingCount = (ids: Set<string>) => (bookingReadFailed && ids.size === 0 ? "…" : openDrivers.filter((a) => ids.has(a.id)).length);
  const filterCount = (s: string) => {
    if (s === "active" && activeReadFailed && activeRenters.size === 0) return "…";
    if (s === "completed-booking") return bookingCount(completedBookingIds);
    if (s === "cancelled-booking") return bookingCount(cancelledBookingIds);
    if (s === "needs_staff") return needsStaffFlags == null ? "…" : openDrivers.filter((a) => needsStaff.has(a.id)).length;
    if (s === "blacklisted") return blacklistEntries == null ? "…" : openDrivers.filter((a) => blacklisted.has(a.id)).length;
    if (s === CLOSED_CONTACT_FILTER_KEY) return drivers.filter((a) => isClosedLead(a)).length;
    const count = applicationFilterCount(s, openDrivers, held, activeRenters, waitlistCount);
    return count == null ? "…" : count;
  };
  const expiryCounts = { expired: 0, expiring: 0, ok: 0, unknown: 0 };
  for (const row of docExpiry?.drivers ?? []) {
    if (row.status === "expired" || row.status === "expiring" || row.status === "ok" || row.status === "unknown") {
      expiryCounts[row.status] += 1;
    }
  }
  const documentsExpiringCount = expiringFailed
    ? "—"
    : expiringDocs
      ? (expiringDocs.defaultScope === "renting" ? expiringDocs.renting.length : expiringDocs.approved.length)
      : "…";
  const awaitingReservationCount = funnelFailed || !funnel ? (funnelLoading ? "…" : "—") : funnel.rows.length;
  const filterLabelWithCount = (s: string) => {
    if (s === "completed-booking") return `Completed Booking (${bookingCount(completedBookingIds)})`;
    if (s === "cancelled-booking") return `Cancelled Booking (${bookingCount(cancelledBookingIds)})`;
    if (s === "documents-expiring") return `Documents Expiring (${documentsExpiringCount})`;
    if (s === "approved-not-renting") return `Approved, Awaiting Reservation (${awaitingReservationCount})`;
    if (s === "stalled") return `Stalled (${stalledRows == null ? "…" : stalledRows.length})`;
    return `${FILTER_LABEL[s] ?? s} (${filterCount(s)})`;
  };
  const filterButtons = PRIMARY_FILTER_ORDER.map((s) => (
    <button
      key={s}
      type="button"
      role="tab"
      aria-selected={filter === s}
      onClick={() => setFilter(s)}
      className={segmentedTabClass(filter === s)}
    >
      {filterLabelWithCount(s)}
    </button>
  ));
  const menuFilterButtons = MENU_FILTER_ORDER.map((s) => (
    <DropdownMenuCheckboxItem
      key={s}
      checked={filter === s}
      onCheckedChange={() => setFilter(s)}
      className="bg-white text-xs text-foreground focus:bg-muted"
    >
      {filterLabelWithCount(s)}
    </DropdownMenuCheckboxItem>
  ));
  if (stalledOn) {
    menuFilterButtons.push(
      <DropdownMenuCheckboxItem
        key="stalled"
        data-stalled-filter
        checked={filter === "stalled"}
        onCheckedChange={() => setFilter("stalled")}
        className="bg-white text-xs text-foreground focus:bg-muted"
      >
        Stalled ({stalledRows == null ? "…" : stalledRows.length})
      </DropdownMenuCheckboxItem>,
    );
  }
  const hiddenFilter = PRIMARY_FILTER_ORDER.includes(filter) ? null : filter;
  const activeContact = CONTACT_STATUSES.find((cs) => cs.key === contactFilter);
  const activeFilterCount = Number(hiddenFilter !== null) + Number(contactFilter !== "all") + Number(docFilter !== "all");
  return (
    <div className="max-lg:min-w-0">
      {deleteDialog}
      {closingId ? (
        <CloseApplicationDialog
          busy={closingBusy}
          onCancel={() => { if (!closingBusy) setClosingId(null); }}
          onConfirm={(reason, notes) => {
            const id = closingId;
            setClosingBusy(true);
            void update(id, { status: "closed", closure_reason: reason, closure_notes: notes })
              .then((ok) => { if (ok) setClosingId(null); })
              .finally(() => setClosingBusy(false));
          }}
        />
      ) : null}
      {driversLoaded ? (
        <BlacklistMatchAlert
          canClear={isOwner}
          onOpenApplication={(id) => {
            const a = drivers.find((d) => d.id === id);
            if (a) openDriver(a);
          }}
        />
      ) : null}
      {APPLICATION_DOC_GAPS_ENABLED === true && driversLoaded && canSeeSensitive ? (
        <ApplicationDocGaps canView={canSeeSensitive} result={docGaps} />
      ) : null}
      {showDeleted && (
        <RecentlyDeletedDialog
          onClose={() => setShowDeleted(false)}
          onRestored={() => refreshDrivers()}
        />
      )}
      {ONBOARDING_CHECKLIST_ENABLED === true && (
        <OnboardingChecklist canView={canViewOnboarding} result={onboardingResult} failed={onboardingFailed} />
      )}
      <div className="admin-sticky-bar mb-4 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 text-xs">
        <div className="flex min-w-0 items-center gap-2 overflow-x-auto pb-1">
          <SegmentedTabs label="Driver Status">{filterButtons}</SegmentedTabs>
          {hiddenFilter ? (
            <button
              type="button"
              aria-label="Clear Status Filter"
              title="Clear Status Filter"
              onClick={() => setFilter("all")}
              className="shrink-0 whitespace-nowrap rounded-md bg-black px-3 py-1.5 text-white"
            >
              {filterLabelWithCount(hiddenFilter)} ×
            </button>
          ) : null}
          {activeContact ? (
            <button
              type="button"
              aria-label="Clear Contact Filter"
              title="Clear Contact Filter"
              onClick={() => setContactFilter("all")}
              className="shrink-0 whitespace-nowrap rounded-md border border-border bg-white px-3 py-1.5"
            >
              Contact: {activeContact.label} ×
            </button>
          ) : null}
          {docFilter !== "all" ? (
            <button
              type="button"
              aria-label="Clear Documents Filter"
              title="Clear Documents Filter"
              onClick={() => setDocFilter("all")}
              className="shrink-0 whitespace-nowrap rounded-md border border-border bg-white px-3 py-1.5"
            >
              Documents ×
            </button>
          ) : null}
          <DropdownMenu open={previewMenuOpen ? true : undefined}>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                aria-label={activeFilterCount > 0 ? `Filters (${activeFilterCount})` : "Filters"}
                className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-white px-3 py-1.5 hover:bg-soft ${activeFilterCount > 0 ? "border-foreground" : ""}`}
              >
                <ListFilter className="h-3.5 w-3.5" /> Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="w-72 bg-white text-foreground">
              <DropdownMenuLabel className="text-[11px] font-medium text-muted-foreground">Status</DropdownMenuLabel>
              {menuFilterButtons}
              <DropdownMenuCheckboxItem
                data-completed-booking-filter
                checked={filter === "completed-booking"}
                onCheckedChange={() => setFilter("completed-booking")}
                className="bg-white text-xs text-foreground focus:bg-muted"
              >
                {filterLabelWithCount("completed-booking")}
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                data-cancelled-booking-filter
                checked={filter === "cancelled-booking"}
                onCheckedChange={() => setFilter("cancelled-booking")}
                className="bg-white text-xs text-foreground focus:bg-muted"
              >
                {filterLabelWithCount("cancelled-booking")}
              </DropdownMenuCheckboxItem>
              {canManageWaitlist ? (
                <DropdownMenuCheckboxItem
                  data-documents-expiring-filter
                  checked={filter === "documents-expiring"}
                  onCheckedChange={() => setFilter("documents-expiring")}
                  className="bg-white text-xs text-foreground focus:bg-muted"
                >
                  Documents Expiring ({documentsExpiringCount})
                </DropdownMenuCheckboxItem>
              ) : null}
              {canManageWaitlist ? (
                <DropdownMenuCheckboxItem
                  data-approved-not-renting-filter
                  checked={filter === "approved-not-renting"}
                  onCheckedChange={() => setFilter("approved-not-renting")}
                  className="bg-white text-xs text-foreground focus:bg-muted"
                >
                  Approved, Awaiting Reservation ({awaitingReservationCount})
                </DropdownMenuCheckboxItem>
              ) : null}
              <DropdownMenuSeparator />
              <div className="px-2 py-1.5" onPointerDown={(event) => event.stopPropagation()}>
                <label htmlFor="drivers-contact-filter" className="mb-1.5 block text-[11px] font-medium text-muted-foreground">Contact</label>
                <AppSelect
                  id="drivers-contact-filter"
                  aria-label="Contact Status"
                  data-contact-filter
                  value={contactFilter}
                  onChange={(e) => setContactFilter(e.target.value)}
                  className="w-full rounded-md border border-border bg-white px-2 py-1.5 text-xs text-foreground"
                >
                  <option value="all">All ({openDrivers.length})</option>
                  {CONTACT_STATUSES.map((cs) => (
                    <option key={cs.key} value={cs.key}>
                      {cs.label} ({drivers.filter((a) => readContactStatus(a).state.status === cs.key).length})
                    </option>
                  ))}
                </AppSelect>
              </div>
              {DRIVER_DOC_EXPIRY_ENABLED === true && driversLoaded && canSeeSensitive ? (
                <div className="px-2 py-1.5 [&_select]:w-full" onPointerDown={(event) => event.stopPropagation()}>
                  <DriverDocExpiryFilter
                    canView={canSeeSensitive}
                    value={docFilter}
                    onChange={setDocFilter}
                    counts={expiryCounts}
                    tncTracked={docExpiry?.tncTracked === true}
                  />
                </div>
              ) : null}
              {isOwner ? (
                <>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onSelect={() => setShowDeleted(true)} className="bg-white text-xs text-foreground focus:bg-muted">
                    Recently Deleted
                  </DropdownMenuItem>
                </>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
        <button
          type="button"
          onClick={handleMerge}
          disabled={merging}
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-white px-3 py-1.5 hover:bg-soft disabled:opacity-50"
        >
          <GitMerge className="h-3.5 w-3.5" /> {merging ? "Merging…" : "Merge Duplicates"}
        </button>
      </div>
      {filter === "documents-expiring" ? (
        <DocumentsExpiringList
          result={expiringDocs}
          failed={expiringFailed}
          scope={expiringScope}
          onScope={setExpiringScope}
          onOpen={(id) => setOpenId(id)}
        />
      ) : filter === "approved-not-renting" ? (
        <ApprovedNotRentingList
          rows={funnelRows}
          populationEmpty={!!funnel && funnel.rows.length === 0}
          failed={funnelFailed}
          loading={funnelLoading && !funnel}
          onOpen={(id) => {
            const match = drivers.find((d) => d.id === id);
            if (match) openDriver(match);
            else setOpenId(id);
          }}
          onContactSaved={applyFunnelContact}
        />
      ) : filter === "stalled" && stalledOn ? (
        <StalledApplications
          rows={stalledRows ?? []}
          loading={stalledRows == null && !stalledFailed}
          failed={stalledFailed}
          truncated={stalledTruncated}
          relatedTruncated={stalledRelatedTruncated}
          onContactSaved={saveStalledContact}
        />
      ) : (
      <>
      {DRIVER_DOC_EXPIRY_ENABLED === true && driversLoaded && canSeeSensitive ? (
        <DriverDocExpiryNotice canView={canSeeSensitive} meta={docExpiry} />
      ) : null}
      {DOCUMENT_REVIEW_AGING_ENABLED === true ? (
        <DocumentReviewAging canView={canSeeSensitive} result={reviewAging} />
      ) : null}
      {APPLICATION_RESUME_REMINDERS_ENABLED === true ? <ApplicationResumeReminders /> : null}
      <AdminTableScroll className="max-lg:min-w-0 rounded-lg border border-border bg-white">
          {/* Fits 1024, 1280 and 1512 with no dead space: Name takes the width the fixed columns leave, the actions column is a narrow fixed slot. */}
          <table className="w-full table-fixed text-sm" data-testid="drivers-table">
            <thead className="bg-[#FAFAFB] text-[11px] tracking-wider text-muted-foreground">
              <tr>
                <SortableColumnHeader label="Name" className="max-lg:w-[28%] text-left font-medium px-2 py-2.5 border-b border-border" {...sortedDrivers.header("name")} />
                <SortableColumnHeader label="Contact" className="w-[11%] text-left font-medium px-3 py-2.5 border-b border-border" {...sortedDrivers.header("contact")} />
                <SortableColumnHeader label="Status" className="w-[13%] text-left font-medium px-3 py-2.5 border-b border-border" {...sortedDrivers.header("status")} />
                <SortableColumnHeader label="Phone" className="w-[12%] text-left font-medium px-3 py-2.5 border-b border-border" {...sortedDrivers.header("phone")} />
                <SortableColumnHeader label="Email" className="w-[16%] xl:w-[18%] text-left font-medium px-2 py-2.5 border-b border-border" {...sortedDrivers.header("email")} />
                <SortableColumnHeader label="Readiness" className="w-[13%] text-left font-medium px-3 py-2.5 border-b border-border" {...sortedDrivers.header("readiness")} />
                {DRIVER_DOC_EXPIRY_ENABLED === true && driversLoaded && canSeeSensitive ? (
                  <DriverDocExpiryHeader {...sortedDrivers.header("documents")} />
                ) : null}
                <SortableColumnHeader label="Applied" className="w-[11%] text-left font-medium px-2 py-2.5 border-b border-border" {...sortedDrivers.header("applied")} />
                <th className="w-10 px-2 py-2.5 border-b border-border text-right sticky right-0 bg-[#FAFAFB]"><span className="sr-only">Actions</span></th>
              </tr>
            </thead>
            <tbody>
              {sortedDrivers.rows.flatMap(({ primary: a, history }) => {
                const veh = a.vehicle_id ? vehicleMap[a.vehicle_id] : null;
                const isExpanded = expanded.has(a.id);
                const createdMs = a.created_at ? new Date(a.created_at).getTime() : null;
                const contactedMs = a.contacted_at ? new Date(a.contacted_at).getTime() : null;
                const isWaiting = !contactedMs && (a.status ?? "new") === "new";
                const waitingMs = createdMs ? now - createdMs : 0;
                const respondedMs = createdMs && contactedMs ? contactedMs - createdMs : null;
                const waitColor =
                  waitingMs < 15 * 60_000
                    ? "bg-[rgba(76,217,100,0.14)] text-[#1F7F36]"
                    : waitingMs < 60 * 60_000
                      ? "bg-[rgba(255,204,51,0.20)] text-[#946800]"
                      : DANGER_BADGE;
                const statusDisplay = driverStatusDisplay(a.status, needsStaff.get(a.id), blacklisted.get(a.id));
                const rows = [
                  <tr
                    key={a.id}
                    {...rowOpenProps(() => openDriver(a), rowHref({ tab: "drivers", id: a.id }))}
                    className="cursor-pointer border-b border-border last:border-0 hover:bg-soft/60 focus-visible:outline-none focus-visible:bg-soft/60 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#D03020]/40 transition-colors"
                  >
                    <td className="px-2 py-2.5 font-medium whitespace-nowrap">
                      {/* The name fills its column and truncates only when it must; badges never shrink. */}
                      <div className="flex min-w-0 items-center gap-2 max-lg:max-w-[12rem]" data-testid="driver-name-cell">
                      <span className="min-w-0 truncate" title={a.full_name ?? undefined}>{a.full_name ? displayPersonName(a.full_name) : a.full_name}</span>
                      <SourceBadge
                        source={a.gclid ? "google" : "organic"}
                        campaign={a.utm_campaign}
                        className="shrink-0"
                      />
                      <RenterTags tags={renterTags[a.id]} />
                      <DncBadge
                        entry={dncLookup({ applicationId: a.id, phone: a.phone, email: a.email })}
                        className="shrink-0"
                      />
                      <DriverSubmissionMarks
                        linkedDuplicateCount={history.length}
                        resubmissionCount={a.resubmission_count}
                        onToggleDuplicates={() => toggleExpand(a.id)}
                      />
                      </div>
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <ContactStatusCell
                        applicationId={a.id}
                        row={a}
                        onSaved={(st) => applyContactStatus(a.id, st)}
                      />
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      <ApplicationStatusCell
                        applicationId={a.id}
                        row={a}
                        status={a.status || null}
                        display={statusDisplay}
                        held={held.has(a.id)}
                        holdPosition={holdPositions.get(a.id)}
                        hasOpenRental={openRentals.has(a.id)}
                        isActiveRenter={activeRenters.has(a.id)}
                        tier={panelTier(isOwner, isManager)}
                        onContactSaved={(st) => applyContactStatus(a.id, st)}
                        onChoose={(status) => {
                          const tier = panelTier(isOwner, isManager);
                          if (status === ACTIVATE_FROM_LIST) {
                            if (!openRentals.has(a.id) && (isOwner || isManager)) { refreshActivationContext(); setListActivateId(a.id); }
                            return;
                          }
                          if (applicationStatusChoiceDisabled(a.status, status, tier)) return;
                          if (status === "approved") {
                            const who = a.full_name ? displayPersonName(a.full_name) : "this applicant";
                            if (!window.confirm(`Approve ${who}? This sends the Approval Confirmation email.`)) return;
                            void approveFromList({ data: { id: a.id, sendAgreement: false } })
                              .then((res) => {
                                if (!res.ok) throw new Error(res.error ?? "Could not approve");
                                applySaved(a.id, { status: "approved" });
                                toast.success(`Approved — Login Details Send At Reserved. ${approvalEmailMessage(res.approvalEmail)}`.trim());
                              })
                              .catch((error) => {
                                toast.error(error instanceof Error ? error.message : "Could not approve");
                              });
                            return;
                          }
                          if (status === "closed" && a.status !== "closed") {
                            setClosingId(a.id);
                            return;
                          }
                          void update(a.id, { status });
                        }}
                      />
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {a.phone ? (
                        <a
                          href={`tel:${a.phone}`}
                          className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground hover:underline"
                        >
                          <Phone className="w-3 h-3" /> {formatPhone(a.phone)}
                        </a>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-2 py-2.5 whitespace-nowrap">
                      {a.email ? (
                        <a href={`mailto:${a.email}`} title={a.email} className="flex items-center gap-1 min-w-0 text-[11px] text-muted-foreground hover:text-foreground hover:underline">
                          <Mail className="w-3 h-3 shrink-0" />
                          <span className="truncate">{a.email}</span>
                        </a>
                      ) : (
                        <span className="text-[11px] text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2.5 whitespace-nowrap">
                      {canSeeSensitive ? (
                        <ReadinessCell
                          result={readinessIndex.get(a.id)}
                          docCount={docCounts[a.id] ?? 0}
                        />
                      ) : (
                        <span
                          data-readiness-withheld
                          title="Readiness is computed from licence, insurance and document data, which this list does not send to a Coordinator."
                          className="inline-flex items-center rounded-full bg-[#F2F2F4] px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap text-[#55555E]"
                        >
                          Manager Only
                        </span>
                      )}
                    </td>
                    {DRIVER_DOC_EXPIRY_ENABLED === true && driversLoaded && canSeeSensitive ? (
                      <td className="px-3 py-2.5 whitespace-nowrap">
                        <DriverDocExpiryCell
                          status={documentListStatus(docExpiry, a.id, docRowsById)}
                          separateLabel={docRowsById.get(a.id)?.separateLabel ?? null}
                        />
                      </td>
                    ) : null}
                    <td className="px-2 py-2.5 text-[11px] text-muted-foreground whitespace-nowrap">
                      {a.created_at ? (
                        <>
                          <div>{fmtDate(a.created_at)}</div>
                          <div className="text-[10px] opacity-70">
                            {new Date(a.created_at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
                          </div>
                        </>
                      ) : "—"}
                    </td>
                    <td className="px-2 py-2.5 text-right sticky right-0 bg-white">
                      <DropdownMenu>
                        <DropdownMenuTrigger className="h-7 w-7 inline-flex items-center justify-center rounded hover:bg-soft text-muted-foreground">
                          <MoreVertical className="w-4 h-4" />
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-52 bg-white">
                          <DropdownMenuItem onClick={() => openDriver(a)}>
                            <ExternalLink className="w-4 h-4 mr-2" /> Open
                          </DropdownMenuItem>
                          {(isOwner || isManager) && !openRentals.has(a.id) && (
                            <DropdownMenuItem onClick={() => { refreshActivationContext(); setListActivateId(a.id); }}>
                              <Car className="w-4 h-4 mr-2" /> Activate
                            </DropdownMenuItem>
                          )}
                          {(isOwner || isManager) && (
                            <>
                              <DropdownMenuSeparator />
                              <DropdownMenuItem
                                onClick={() => {
                                  void (async () => {
                                    const { data } = await supabase
                                      .from("rentals")
                                      .select("id, weekly_rate")
                                      .eq("application_id", a.id)
                                      .eq("status", "active")
                                      .maybeSingle();
                                    if (data?.id) {
                                      setListRecordPay({
                                        rentalId: data.id as string,
                                        driverName: a.full_name ? displayPersonName(a.full_name) : "Driver",
                                        weeklyRate: data.weekly_rate == null ? null : Number(data.weekly_rate),
                                      });
                                      return;
                                    }
                                    // No active rental — open the Payments tab so staff can still manage terms / card.
                                    setPendingProfileTab("payments");
                                    openDriver(a);
                                  })();
                                }}
                              >
                                <CreditCard className="w-4 h-4 mr-2" /> Record Payment
                              </DropdownMenuItem>
                              <DropdownMenuItem onClick={() => setListUploadId(a.id)}>
                                <Upload className="w-4 h-4 mr-2" /> Upload Docs
                              </DropdownMenuItem>
                            </>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            onClick={() =>
                              window.dispatchEvent(
                                new CustomEvent("open-messages", { detail: { applicationId: a.id } }),
                              )
                            }
                          >
                            <MessageSquare className="w-4 h-4 mr-2" /> Send Message
                          </DropdownMenuItem>
                          {a.phone ? (
                            <DropdownMenuItem onClick={() => (window.location.href = `tel:${a.phone}`)}>
                              <Phone className="w-4 h-4 mr-2" /> Call
                            </DropdownMenuItem>
                          ) : null}
                          {(canManageWaitlist || !contactedMs) && <DropdownMenuSeparator />}
                          {canManageWaitlist && (
                            <DropdownMenuItem
                              disabled={holdBusy === a.id}
                              onClick={() => void toggleHold(a.id, !held.has(a.id))}
                            >
                              <ClockIcon className="w-4 h-4 mr-2" />{" "}
                              {held.has(a.id) ? "Remove Waitlist" : "Add Waitlist"}
                            </DropdownMenuItem>
                          )}
                          {!contactedMs && (
                            <DropdownMenuItem onClick={() => markContacted(a.id)}>
                              <PhoneOutgoing className="w-4 h-4 mr-2" /> Mark Contacted
                            </DropdownMenuItem>
                          )}
                          <DropdownMenuSeparator />
                          <DropdownMenuItem
                            className="text-real-red focus:text-real-red"
                            onClick={() => remove(a.id)}
                          >
                            <Trash2 className="w-4 h-4 mr-2" /> Delete
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </td>
                  </tr>,
                ];
                if (isExpanded) {
                  for (const h of history) {
                    rows.push(
                      <tr
                        key={h.id}
                        {...rowOpenProps(() => openDriver(h), rowHref({ tab: "drivers", id: h.id }))}
                        className="cursor-pointer bg-soft/30 border-b border-border text-xs text-muted-foreground hover:bg-soft/60"
                      >
                        <td className="pl-10 pr-4 py-2 italic">↳ earlier submission</td>
                        {/* A superseded submission has no conversation of its
                            own: the contact status belongs to the person, and
                            it is on their primary row above. */}
                        <td className="px-4 py-2">—</td>
                        <td className="px-4 py-2">{formatStatusLabel(h.status)}</td>
                        <td className="px-4 py-2">{h.phone ? formatPhone(h.phone) : "—"}</td>
                        <td className="px-4 py-2">{h.email || "—"}</td>
                        <td className="px-4 py-2">—</td>
                        {DRIVER_DOC_EXPIRY_ENABLED === true && driversLoaded && canSeeSensitive ? (
                          <td className="px-4 py-2">
                            <DriverDocExpiryCell
                              status={documentListStatus(docExpiry, h.id, docRowsById)}
                              separateLabel={docRowsById.get(h.id)?.separateLabel ?? null}
                            />
                          </td>
                        ) : null}
                        <td className="px-4 py-2">
                          <div>{fmtDate(h.created_at!)}</div>
                          <div className="opacity-70">
                            {new Date(h.created_at!).toLocaleTimeString([], {
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </div>
                        </td>
                        <td />
                      </tr>,
                    );
                  }
                }
                return rows;
              })}
              {grouped.length === 0 && (
                <tr>
                  <td colSpan={(DRIVER_DOC_EXPIRY_ENABLED === true && driversLoaded && canSeeSensitive ? 9 : 8)} className="p-4">
                    <EmptyState
                      title="No Drivers Yet"
                      hint="Drivers appear here as soon as someone completes the quote form or an application."
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
      </AdminTableScroll>
      </>
      )}
      {listActivateId ? (() => {
        const driver = drivers.find((d) => d.id === listActivateId);
        if (!driver) return null;
        return (
          <ActivateRentalDialog
            key={driver.id}
            driver={driver}
            vehicles={vehicles}
            isOwner={!!isOwner}
            onClose={() => setListActivateId(null)}
            onActivated={() => {
              setListActivateId(null);
              refreshActivationContext();
              refreshActiveRenters();
            }}
          />
        );
      })() : null}
      {listUploadId ? (
        <ListDocUpload
          applicationId={listUploadId}
          onClose={() => setListUploadId(null)}
          onUploaded={() => {
            // Vault changed from the list: re-read documents (and the rest of
            // the activation context) and tell an open Activate dialog to recheck.
            refreshActivationContext();
            notifyActivationReadinessRefresh({ applicationId: listUploadId });
          }}
        />
      ) : null}
      {listRecordPay ? (
        <RecordPaymentDialog
          open
          onOpenChange={(v) => { if (!v) setListRecordPay(null); }}
          rentalId={listRecordPay.rentalId}
          driverName={listRecordPay.driverName}
          weeklyRate={listRecordPay.weeklyRate}
          onSaved={() => { setListRecordPay(null); refreshDrivers(); }}
        />
      ) : null}
      {filter === "waitlist" && (
        <div className="mt-6">
          <div className="mb-4">
            <h2 className="text-[15px] font-semibold text-[#111114]">Waitlist Signups</h2>
            <p className="text-[12px] text-[#55555E] mt-0.5">People Who Joined The Waitlist Before Applying</p>
          </div>
          <WaitlistPanel
            canManage={canManageWaitlist}
            onEntriesChange={(n) => setWaitlistCount(n)}
            onPromoted={() => refreshDrivers()}
          />
        </div>
      )}
    </div>
  );
}


function ListDocUpload({ applicationId, onClose, onUploaded }: { applicationId: string; onClose: () => void; onUploaded?: () => void }) {
  const upload = useDriverDocumentUpload(applicationId, async () => { onUploaded?.(); onClose(); });
  return (
    <DriverDocumentUploadDialog
      label="Documents"
      hint="Images Or PDF · Drag And Drop Or Browse · 15 MB Max"
      onClose={onClose}
      upload={async (file, ctx) => {
        await upload("other" as any, file, ctx.onProgress);
      }}
    />
  );
}

function DriverDetail({
  driver,
  vehicles,
  onUpdate,
  onSaved,
  onReserved,
  onDelete,
  onScreeningChange,
  onSharedReadinessRefresh,
  onVaultChange,
  isOwner,
  isManager = false,
  canIssueCardLink,
  hasActiveRental,
  onRentalStarted,
  onRentalChanged,
  onCloseApplication,
  blacklistEntry,
  onBlacklistChanged,
  initialTab = null,
  onInitialTabConsumed,
}: {
  driver: Application;
  vehicles: Vehicle[];
  onUpdate: (patch: Partial<Application> & { decline_reason?: string }) => Promise<boolean>;
  onSaved: (patch: Partial<Application>) => void;
  onReserved?: () => void;
  onDelete: () => void;
  onScreeningChange?: (s: DriverScreeningRow) => void;
  /** Re-reads the shared checklist after a vault or screening edit. No-ops while the flag is off. */
  onSharedReadinessRefresh?: () => void;
  onVaultChange?: (requiredCount: number) => void;
  isOwner: boolean;
  /** Manager and above. The quick review panel is not mounted otherwise. */
  isManager?: boolean;
  canIssueCardLink: boolean;
  /** True only when a rentals row with status 'active' exists for this driver. */
  hasActiveRental: boolean;
  onRentalStarted?: () => void;
  onRentalChanged?: () => void;
  onCloseApplication?: (reason: ClosureReason, notes: string | null) => Promise<boolean>;
  /** Active Renter Blacklist entry, or null. */
  blacklistEntry?: BlacklistEntry | null;
  onBlacklistChanged?: (entry: BlacklistEntry | null) => void;
  initialTab?: string | null;
  onInitialTabConsumed?: () => void;
  canViewOnboarding?: boolean;
  onboardingResult?: OnboardingChecklistResult | null;
  onboardingFailed?: boolean;
}) {
  const rentalActiveFlag = hasActiveRental;
  const rentalActive = hasActiveRental;
  const veh = driver.vehicle_id ? vehicles.find((v) => v.id === driver.vehicle_id) : null;
  const initials = (driver.full_name || "?")
    .split(/\s+/)
    .map((s) => s[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
  const trips = Number(driver.trips_completed);
  // The 200-trip threshold that used to sit beside this is gone with the
  // submission gate. Trip volume is still a readiness factor and still shown
  // to staff; it is no longer a pass/fail badge on the record.
  const { screening, setScreening } = useDriverScreening(driver.id);

  const [interviewOpen, setInterviewOpen] = useState(false);
  const [editProfileOpen, setEditProfileOpen] = useState(false);
  const [resendApprovalOpen, setResendApprovalOpen] = useState(false);
  const [resendApprovalBusy, setResendApprovalBusy] = useState(false);
  const resendApproval = useServerFn(resendApprovalEmail);
  const showResendApproval = (isManager || isOwner) && canShowApprovalResend(driver.status, driver.email);
  // Internal DNC List: header badge, More Actions item and contact warnings.
  const { lookup: dncLookup, confirmContact } = useDnc();
  const dncWho = { applicationId: driver.id, phone: driver.phone, email: driver.email };
  const dncEntry = dncLookup(dncWho);
  const [profileAudits, setProfileAudits] = useState<{ at: string; summary: string }[]>([]);
  const [profileAuditNonce, setProfileAuditNonce] = useState(0);
  const loadProfileUpdates = useServerFn(listDriverProfileUpdates);
  const [recordCallOpen, setRecordCallOpen] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const [closeBusy, setCloseBusy] = useState(false);
  const [contactHistoryOn, setContactHistoryOn] = useState(false);
  const [legacyNotesDirty, setLegacyNotesDirty] = useState(false);
  const loadStatusHistory = useServerFn(getApplicationStatusHistory);
  const loadProfileRenterTags = useServerFn(listRenterTags);
  const [profileRenterTags, setProfileRenterTags] = useState<RenterTagInfo | null>(null);
  useEffect(() => {
    let cancelled = false;
    setProfileRenterTags(null);
    loadProfileRenterTags()
      .then((r) => { if (!cancelled) setProfileRenterTags(r.tags[driver.id] ?? null); })
      .catch(() => { if (!cancelled) setProfileRenterTags(null); });
    return () => { cancelled = true; };
  }, [loadProfileRenterTags, driver.id]);
  const [statusEvents, setStatusEvents] = useState<ApplicationStatusEvent[]>([]);
  useEffect(() => {
    let cancelled = false;
    loadStatusHistory({ data: { applicationId: driver.id } })
      .then((rows) => {
        if (!cancelled) setStatusEvents(rows);
      })
      .catch(() => {
        if (!cancelled) setStatusEvents([]);
      });
    return () => {
      cancelled = true;
    };
  }, [driver.id, driver.status, loadStatusHistory]);
  useEffect(() => {
    let cancelled = false;
    void loadProfileUpdates({ data: { applicationId: driver.id } })
      .then((rows) => {
        if (!cancelled) setProfileAudits(rows);
      })
      .catch(() => {
        if (!cancelled) setProfileAudits([]);
      });
    return () => {
      cancelled = true;
    };
  }, [driver.id, profileAuditNonce, loadProfileUpdates]);
  // Controlled so the Documents strip and the readiness remedies can send the
  // operator straight to the tab that answers them.
  const [tab, setTab] = useAdminSearchState<string>("recordTab", "overview", ["overview", "application", "documents", "screening", "rental", "pictures", "payments", "activity", "notes"]);
  useEffect(() => {
    if (!initialTab) return;
    setTab(initialTab);
    onInitialTabConsumed?.();
  }, [initialTab, onInitialTabConsumed]);
  /*
   * The document vault for this applicant, loaded by the drawer itself.
   *
   * It used to be loaded by <ApplicantDocuments>, which lives inside the
   * Documents tab — and Radix unmounts an inactive tab, so on the Overview
   * tab the vault had never been fetched. Readiness therefore computed with
   * zero documents and told the operator the licence and insurance were still
   * needed, on the very screen they land on, for an applicant whose licence
   * and insurance were sitting in the vault marked current. Nothing was
   * missing; nothing had been asked for.
   *
   * One fetch, at the drawer, feeding both the readiness model and the tab.
   * Still one vault and one server function — the tab renders what this holds
   * instead of holding its own copy.
   */
  const listVaultDocs = useServerFn(adminListDriverDocuments);
  const [vaultDocs, setVaultDocs] = useState<AdminVaultDocument[]>([]);
  const [vaultLoading, setVaultLoading] = useState(true);
  const refreshVault = useCallback(async () => {
    try {
      setVaultDocs(await listVaultDocs({ data: { applicationId: driver.id } }));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not load documents");
    } finally {
      setVaultLoading(false);
    }
  }, [driver.id, listVaultDocs]);
  useEffect(() => {
    setVaultLoading(true);
    void refreshVault();
  }, [refreshVault]);

  // Current and not rejected — the same rule activation readiness enforces on
  // the server (missingRequiredCategories), so the two never disagree.
  const vaultDocCount = useMemo(
    () => REQUIRED_VAULT_CATEGORIES.length - missingRequiredCategories(vaultDocs).length,
    [vaultDocs],
  );
  useEffect(() => {
    if (!vaultLoading) onVaultChange?.(vaultDocCount);
    // onVaultChange is parent-owned; depending on it would loop.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vaultDocCount, vaultLoading]);
  // ---- Derive lifecycle stages from driver + screening ------------------
  const scrStatus = String((screening as any)?.status ?? "").toLowerCase();
  const dStatus = String(driver.status ?? "").toLowerCase();
  // Contacted from real records (contacted_at, Contact Status, a screening
  // row past New Lead, a delivered text or a call). A missing screening row
  // used to read as "past New Lead" and checked Contacted for nobody-reached
  // applicants.
  const loadContactActivity = useServerFn(getLeadActivity);
  const loadFleetMarks = useServerFn(getFleetLifecycleMarks);
  const [contactActivity, setContactActivity] = useState<ContactActivity[]>([]);
  const [fleetMarks, setFleetMarks] = useState<FleetLifecycleMark[]>([]);
  const [fleetInsuranceApplied, setFleetInsuranceApplied] = useState<FleetInsuranceApplied>(null);
  useEffect(() => {
    let cancelled = false;
    setContactActivity([]);
    setFleetMarks([]);
    setFleetInsuranceApplied(null);
    void loadContactActivity({ data: { applicationId: driver.id, limit: 200 } })
      .then((r) => { if (!cancelled) setContactActivity(r.rows ?? []); })
      .catch(() => {});
    void loadFleetMarks({ data: { applicationId: driver.id } })
      .then((r) => { if (!cancelled) { setFleetMarks(r.marks ?? []); setFleetInsuranceApplied(r.insuranceApplied ?? null); } })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [driver.id, loadContactActivity, loadFleetMarks]);
  const contact = firstContact({
    contactedAt: driver.contacted_at ?? null,
    contactStatus: (driver as any).contact_status ?? null,
    contactStatusAt: (driver as any).contact_status_at ?? null,
    screeningStatus: screening ? scrStatus : null,
    activity: contactActivity,
  });
  const contacted = contact.contacted;
  const screeningDone = !!screening?.interview_completed_at;
  // From the vault, not from lead_documents. lead_documents only ever held
  // files a staff member uploaded in the back office, so an applicant who sent
  // everything through the application still read as having sent nothing.
  const docsComplete = vaultDocCount >= REQUIRED_VAULT_CATEGORIES.length;
  const insuranceOk = !!(screening as any)?.insurance_verified;
  // Active Renter = an actual active rental (rentals table), never the
  // application stage alone. rentalActive is declared below with the lookup.
  const approved = dStatus === "approved" || dStatus === "active";
  const active = rentalActiveFlag;

  // ---- Readiness -------------------------------------------------------
  //
  // One deterministic model over the application row, the screening row and
  // the document vault. This used to be a hand-written ladder here, which is
  // how the profile and the drivers list came to disagree about the same
  // applicant. Nothing is derived locally any more; if a rule needs changing
  // it changes in src/lib/readiness.ts and every surface follows.
  const readiness = useMemo(
    () => computeReadiness(driver, screening, vaultDocs),
    [driver, screening, vaultDocs],
  );

  // ---- Primary action -------------------------------------------------
  const approve = useServerFn(approveApplication);
  const closeRental = useServerFn(endRental);
  const [returnFlowOpen, setReturnFlowOpen] = useState(false);
  const [swapOpen, setSwapOpen] = useState(false);
  const [activateOpen, setActivateOpen] = useState(false);
  const [reserveOpen, setReserveOpen] = useState(false);
  const [bookPickupOpen, setBookPickupOpen] = useState(false);
  const [releaseFeeOpen, setReleaseFeeOpen] = useState(false);
  const [releasingFee, setReleasingFee] = useState(false);
  const releaseFee = useServerFn(releaseUnpaidReservationFee);
  const [pickupLinkOpen, setPickupLinkOpen] = useState(false);
  const [pickupGap, setPickupGap] = useState<PickupNotBookedState | null>(null);
  const navigate = useNavigate();
  const [hasReservation, setHasReservation] = useState(false);
  const [reservationId, setReservationId] = useState<string | null>(null);
  const [reservationDepositStatus, setReservationDepositStatus] = useState<string | null>(null);
  const [reservationFeeAmount, setReservationFeeAmount] = useState<number | null>(null);
  const [reservationFeeDue, setReservationFeeDue] = useState<string | null>(null);
  const [reservationFeeRequired, setReservationFeeRequired] = useState(false);
  const [blockStartWhenPending, setBlockStartWhenPending] = useState(false);
  // Rental tab: Activate Rental entry and the server's readiness checklist.
  // Loaded only for Manager+ (the server refuses a Coordinator) and only while
  // no rental is running.
  const activationEntry = activationEntryState({ isManager, rentalActive });
  const checkActivation = useServerFn(getActivationReadiness);
  const [rentalTabReadiness, setRentalTabReadiness] = useState<ActivationReadiness | null>(null);
  const [rentalTabReadinessLoading, setRentalTabReadinessLoading] = useState(false);
  const [rentalTabReadinessFailed, setRentalTabReadinessFailed] = useState(false);
  // Terms Confirmed row (Move Forward). Manager+ only, like the rest of the checklist.
  const loadStaffTerms = useServerFn(getStaffTermsState);
  const moveForwardFn = useServerFn(confirmStaffTermsMoveForward);
  const [staffTerms, setStaffTerms] = useState<StaffTermsState | null>(null);
  const [staffTermsNonce, setStaffTermsNonce] = useState(0);
  const [readinessNonce, setReadinessNonce] = useState(0);
  // Saved check-offs only (checklist_evidence_events) — never local checkmarks.
  const loadEvidence = useServerFn(getChecklistEvidence);
  const saveEvidence = useServerFn(saveChecklistEvidence);
  const [evidenceEvents, setEvidenceEvents] = useState<EvidenceEvent[]>([]);
  const [evidenceSaving, setEvidenceSaving] = useState(false);
  const [pickupPaymentOpen, setPickupPaymentOpen] = useState(false);
  const loadOpenReservation = useServerFn(getOpenReservationForApplication);
  const loadPickupGap = useServerFn(getPickupNotBooked);
  const loadReservationDepositSettings = useServerFn(getReservationDepositSettings);
  const clearReservation = useServerFn(clearReservationAfterActivate);
  useEffect(() => {
    if (rentalActive || !approved) {
      setHasReservation(false);
      setReservationId(null);
      setReservationFeeRequired(false);
      setReservationDepositStatus(null);
      setReservationFeeAmount(null);
      setReservationFeeDue(null);
      return;
    }
    let cancelled = false;
    setReservationDepositStatus(null);
    setReservationFeeAmount(null);
    setReservationFeeDue(null);
    void Promise.all([
      loadOpenReservation({ data: { applicationId: driver.id } }),
      // A settings failure must not blank the reservation and fee facts.
      loadReservationDepositSettings().catch(() => ({ blockStartWhenPending: false })),
    ])
      .then(([open, settings]) => {
        if (cancelled) return;
        setHasReservation(!!open.reservation);
        setReservationId(open.reservation?.id ?? null);
        setReservationFeeRequired(open.reservation?.depositRequired === true);
        setReservationDepositStatus(open.feeDisplayStatus ?? open.reservation?.depositStatus ?? null);
        setReservationFeeAmount(typeof open.feeAmount === "number" ? open.feeAmount : null);
        setReservationFeeDue(open.feeDueDate ?? null);
        setBlockStartWhenPending(settings.blockStartWhenPending === true);
      })
      .catch(() => {
        if (cancelled) return;
        setHasReservation(false);
        setReservationId(null);
        setReservationDepositStatus(null);
        setReservationFeeAmount(null);
        setReservationFeeDue(null);
      });
    return () => {
      cancelled = true;
    };
  }, [driver.id, isManager, rentalActive, approved, loadOpenReservation, loadReservationDepositSettings, readinessNonce]);
  useEffect(() => {
    if (!isManager || !approved || rentalActive) {
      setPickupGap(null);
      return;
    }
    let cancelled = false;
    void loadPickupGap({ data: { applicationId: driver.id } })
      .then((row) => { if (!cancelled) setPickupGap(row); })
      .catch(() => { if (!cancelled) setPickupGap(null); });
    return () => { cancelled = true; };
  }, [driver.id, isManager, approved, rentalActive, loadPickupGap, readinessNonce]);
  // Pickup is never completed by the account's payment standing: a paid $50
  // Reservation Fee made it "Current" and showed Pickup Complete green before
  // the car was picked up (t493u). Only a running rental completes it.
  const [evidenceLoading, setEvidenceLoading] = useState(true);
  const [evidenceFailed, setEvidenceFailed] = useState(false);
  const refreshEvidenceEvents = useCallback(async () => {
    if (!CHECKLIST_EVIDENCE_ENABLED || !isManager) return;
    setEvidenceLoading(true);
    setEvidenceFailed(false);
    try { setEvidenceEvents((await loadEvidence({ data: { applicationId: driver.id } })).events); }
    catch { setEvidenceEvents([]); setEvidenceFailed(true); }
    finally { setEvidenceLoading(false); }
  }, [driver.id, isManager]);
  useEffect(() => { setEvidenceEvents([]); void refreshEvidenceEvents(); }, [refreshEvidenceEvents]);
  let safeEvents: EvidenceEvent[] = evidenceEvents;
  try { for (const f of EVIDENCE_FIELDS) latestEvidenceEvent(evidenceEvents, driver.id, f); }
  catch { safeEvents = []; }
  // One shared readiness source for the checklist rows and the lifecycle
  // stepper (checklist-readiness.ts), so the two never disagree.
  const checklistInput = {
    applicationId: driver.id,
    documents: vaultDocs,
    events: safeEvents,
    requirements: rentalTabReadinessLoading || rentalTabReadinessFailed ? null : rentalTabReadiness?.requirements ?? null,
    // Pickup completes only with a real running rental, never a paid fee.
    rentalActive: rentalActiveFlag,
    inspectionPassed: !rentalTabReadinessLoading && !rentalTabReadinessFailed && rentalTabReadiness?.vehicleId === driver.vehicle_id && rentalTabReadiness.requirements.some((r) => r.key === "inspection" && r.met === true) === true,
    fleetInsuranceApplied,
    // Pickup photos (staff or FLEET, before or after pickup), from the same server read.
    pickupPhotosOnFile: !rentalTabReadinessLoading && !rentalTabReadinessFailed && rentalTabReadiness?.vehicleId === driver.vehicle_id && pickupPhotosOnFileFromRequirements(rentalTabReadiness?.requirements),
  };
  const evidenceItems: EvidenceProjection[] = CHECKLIST_EVIDENCE_ENABLED && isManager ? checklistEvidenceItems(checklistInput) : [];
  const stepperReadiness = lifecycleReadiness({ ...checklistInput, items: evidenceItems.length ? evidenceItems : undefined });
  // One click on a checklist circle: Missing/Not Collected -> Upload Due (Yellow);
  // Upload Due -> Not Collected (Red). A file on record (Green) is never changed here.
  async function toggleEvidence(fields: EvidenceProjection[]) {
    if (evidenceSaving) return;
    const open = fields.filter((f) => !f.complete && (!f.uploaded || f.field === "insurance_quote" || f.field === "screening"));
    if (!open.length) return;
    const next: "collected" | "not_collected" = open.every((f) => f.status === "upload_due") ? "not_collected" : "collected";
    setEvidenceSaving(true);
    try {
      for (const f of open) {
        if ((next === "collected" && f.status === "upload_due") || (next === "not_collected" && f.status === "not_collected")) continue;
        const base = { applicationId: driver.id, field: f.field, expectedRevision: f.revision, idempotencyKey: crypto.randomUUID(), note: "" };
        await saveEvidence({ data: next === "collected" ? { ...base, state: "collected", source: "other" } : { ...base, state: "not_collected", source: null } });
      }
      toast.success(open.every((f) => f.field === "insurance_quote") ? next === "collected" ? "Insurance Quote Marked Applied — Upload The Quote When It Arrives" : "Insurance Quote Marked Not Applied" : next === "collected" ? open.every((f) => f.field === "pickup") ? "Pickup Checked Off — Use Activate Rental To Start The Rental" : "Checked Off — Upload The File When You Have It" : open.every((f) => f.field === "pickup") ? "Pickup Marked Not Done" : "Marked Not Collected");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save This Check-Off.");
    } finally {
      await refreshEvidenceEvents();
      setEvidenceSaving(false);
      readinessChanged();
    }
  }
  async function confirmPickupPayment(method: string, amount: string) {
    const item = pickupItems[0];
    const cents = pickupAmountCents(amount);
    if (!item || cents === null || evidenceSaving) return;
    setEvidenceSaving(true);
    try {
      await saveEvidence({ data: {
        applicationId: driver.id, field: "pickup", expectedRevision: item.revision,
        idempotencyKey: crypto.randomUUID(), state: "collected", source: "other",
        note: `Payment Confirmed: ${method}; Amount Received: $${(cents / 100).toFixed(2)}`,
      } });
      setPickupPaymentOpen(false);
      toast.success("Pickup Payment Confirmed — Use Activate Rental To Start The Rental");
      await refreshEvidenceEvents();
      readinessChanged();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Confirm Pickup Payment.");
    } finally { setEvidenceSaving(false); }
  }
  const evidencePresentation: EvidencePresentationMap | undefined = CHECKLIST_EVIDENCE_ENABLED && isManager ? Object.fromEntries((rentalTabReadiness?.requirements ?? []).flatMap((r) => {
    // Insurance Declined (audited decision): a deliberate choice, shown as settled with no check-off control.
    if ((r.key === "insurance_verified" || r.key === "insurance_quote") && r.met === true && isInsuranceDeclinedDetail(r.detail)) {
      return [[r.key, { tone: "green", label: r.detail ?? "Declined", fields: [] }]];
    }
    const presentation = requirementEvidence(r.key, evidenceItems);
    if (!presentation) {
      if (r.key === "interview") return [[r.key, {
        tone: r.met === true ? "green" : "red", label: r.met === true ? "Complete" : "Call Complete", fields: [],
        onToggle: () => setRecordCallOpen(true),
        toggleLabel: r.met === true ? "Edit Call Notes" : "Record Interview Completion",
        toggleTitle: r.met === true ? "Edit The Saved Call Notes Without Changing Completion." : "Record A Completed Qualification Call.",
      }]];
      if (r.key === "approved") return [[r.key, {
        tone: r.met === true ? "green" : "red", label: r.met === true ? "Complete" : "Approval Required", fields: [],
        onToggle: () => r.met === true ? openSection("application", "") : requestApprove(),
        toggleLabel: r.met === true ? "View Approved Application" : "Review And Approve Application",
        toggleTitle: r.met === true ? "View The Approved Application." : "Confirm, Then Run The Existing Approval Checks.",
      }]];
      if (r.key === "rental_active") return [[r.key, {
        tone: r.met === true ? "green" : "red", label: r.met === true ? "Complete" : "Completed By Activation", fields: [],
        onToggle: () => r.met === true ? setTab("rental") : setActivateOpen(true),
        toggleLabel: r.met === true ? `View ${r.label}` : `Open Activate Rental For ${r.label}`,
        toggleTitle: "Pickup And Active Status Come Only From A Real Running Rental.",
      }]];
      return [];
    }
    if (r.key === "insurance_verified" && r.met !== true) presentation.label = "Optional · Record After Signing";
    if (r.key === "screening" && presentation.tone === "yellow") presentation.label = presentation.fields.every((f) => f.uploaded) ? "Check Off Required" : "Upload Due";
    if (r.key === "inspection" && presentation.tone === "yellow") presentation.label = "Upload Due · Written Override Required";
    // A payment confirmation records receipt only; it never creates a charge or starts a rental.
    if (r.key === "pickup" && presentation.tone === "yellow") {
      const latest = latestEvidenceEvent(safeEvents, driver.id, "pickup");
      presentation.label = latest?.state === "collected" && latest.note.startsWith("Payment Confirmed:") ? "Payment Confirmed · Activate To Finish" : "Checked Off · Payment Details Due";
    }
    if (r.key === "pickup" && presentation.fields.every((f) => f.status === "missing")) presentation.label = "Not Done";
    if (r.enforcement === "advisory" && r.key !== "pickup" && r.key !== "insurance_quote" && presentation.fields.every((f) => f.status === "missing")) presentation.label = "Advisory";
    const toggleable = presentation.fields.some((f) => !f.complete && (!f.uploaded || f.field === "insurance_quote" || f.field === "screening")) && !(r.key === "signed_agreement" && r.met === true && presentation.fields.every((f) => f.status !== "upload_due"));
    const quoteApplied = r.key === "insurance_quote" && presentation.fields.every((f) => f.status === "upload_due");
    const quoteToggle = r.key === "insurance_quote"
      ? { toggleLabel: quoteApplied ? "Insurance Quote: Applied. Click To Mark Not Applied" : "Mark Applied", toggleTitle: quoteApplied ? "Upload The Quote When It Arrives To Complete This Step." : "Mark Insurance As Applied For. Turns Yellow Until The Quote Is Uploaded." }
      : null;
    return [[r.key, toggleable ? { ...presentation, onToggle: r.key === "pickup" ? () => setPickupPaymentOpen(true) : () => void toggleEvidence(presentation.fields), busy: evidenceSaving, toggleLabel: r.key === "pickup" ? "Confirm Pickup Payment" : quoteToggle?.toggleLabel ?? presentation.toggleLabel, toggleTitle: r.key === "pickup" ? "Confirm The Amount Received And Payment Method." : quoteToggle?.toggleTitle ?? presentation.toggleTitle } : presentation]];
  })) : undefined;
  const pickupItems = evidenceItems.filter((i) => i.field === "pickup");
  const pickupEvidenceTone = evidenceTone(pickupItems);
  // Screening's color is the Screening checklist row (the insurance quote is an insurance step).
  const screeningEvidenceTone = isManager ? stepperReadiness.screeningTone : null;
  // Agreement, Insurance and Inspection on the rail come from the checklist's
  // own facts (checklist-readiness.ts railStageFacts), so they cannot disagree.
  const rail = railStageFacts({ requirements: checklistInput.requirements, items: evidenceItems, isManager, inspectionPassed: checklistInput.inspectionPassed });
  const agreementEvidenceTone = rail.agreementTone;
  const inspectionEvidenceTone = rail.inspectionTone;
  const screeningComplete = !rentalTabReadinessLoading && !rentalTabReadinessFailed && (screeningRequirementsComplete(rentalTabReadiness?.requirements ?? []) || stepperReadiness.screeningComplete);
  const insuranceComplete = rail.insuranceComplete;
  const insuranceEvidenceTone = rail.insuranceTone;
  const { stages: lifecycle, current: currentStage, percent: percentComplete } = driverLifecycle({
    contacted, interviewComplete: screeningDone, screening: screeningComplete,
    // Same definition as the Documents card ("N of 3 required received"):
    // current, not-rejected license front, gig profile and income proof.
    // A staff check-off (collected) also counts, as before.
    documentsReceived: !vaultLoading && (missingRequiredCategories(vaultDocs).length === 0 || stepperReadiness.documentsReceived),
    approved, rentalActive: rentalActiveFlag,
    // Green only once the $50 Reservation Fee is actually paid.
    reserved: reservationStageDone({ feeStatus: reservationDepositStatus, hasReservation, feeRequired: reservationFeeRequired, rentalActive: rentalActiveFlag }),
    insuranceComplete,
    pickup: isManager && pickupItems.some((i) => i.status === "upload_due"),
    // Saved Yellow/Red evidence stays visible; only a real passed inspection or signed agreement is Green.
    inspection: rail.inspectionDone,
    agreement: rail.agreementDone,
  });
  const fleetByStage = fleetMarksByStage(fleetMarks);
  const lastRequiredDocAt = vaultDocs
    .filter((d) => (REQUIRED_VAULT_CATEGORIES as readonly string[]).includes(d.category) && d.is_current !== false && d.review_status !== "rejected")
    .map((d) => d.created_at).sort().at(-1) ?? null;
  const stageStartIso = stageStartedAt(lifecycle, currentStage?.key, {
    applied: driver.created_at ?? null,
    contacted: contact.at,
    documents: lastRequiredDocAt,
    approved: fleetByStage.approved?.at ?? null,
    agreement: fleetByStage.agreement?.at ?? null,
    reserved: fleetByStage.reserved?.at ?? null,
  });
  const timeInStage = stageStartIso ? formatDuration(Date.now() - new Date(stageStartIso).getTime()) : undefined;

  function readinessChanged() {
    setReadinessNonce((n) => n + 1);
    notifyActivationReadinessRefresh({ applicationId: driver.id });
    onSharedReadinessRefresh?.();
  }
  const refreshEvidence = useCallback(async () => {
    await refreshVault();
    readinessChanged();
  }, [refreshVault]);
  // Renter uploads and external staff updates become visible when staff return to the profile.
  useEffect(() => {
    const refresh = () => { void refreshVault(); void refreshEvidenceEvents(); };
    window.addEventListener("focus", refresh);
    return () => window.removeEventListener("focus", refresh);
  }, [refreshVault, refreshEvidenceEvents]);
  const agreementSignedForTerms = rentalTabReadiness?.requirements.some((r) => r.key === "signed_agreement" && r.met === true) === true;
  useEffect(() => {
    if (!isManager || !approved) { setStaffTerms(null); return; }
    let cancelled = false;
    loadStaffTerms({ data: { applicationId: driver.id } })
      .then((r) => { if (!cancelled) setStaffTerms(r as StaffTermsState); })
      .catch(() => { if (!cancelled) setStaffTerms(null); });
    return () => { cancelled = true; };
  }, [driver.id, isManager, approved, loadStaffTerms, staffTermsNonce, readinessNonce]);
  // Always in the list right after Application Approved: grey "After Approval"
  // before approval, Move Forward (Manager/Owner) once approved, then who/when.
  const termsAgreementSigned = agreementSignedForTerms || rentalActive;
  const termsConfirmedRow = termsConfirmedRequirement(staffTerms, { approved, agreementSigned: termsAgreementSigned });
  const termsVehicles = useMemo(() => vehicles.filter((v: any) => !isForSaleVehicleStatus(v.status)).map((v: any) => ({ id: String(v.id), unit_number: v.unit_number ?? null, year: v.year ?? null, make: v.make ?? null, model: v.model ?? null, license_plate: v.license_plate ?? v.plate ?? null, vin: v.vin ?? null, status: v.status ?? null })), [vehicles]);
  function renderChecklistEvidence(key: ActivationRequirementKey) {
    if (key === "terms_confirmed") {
      if (!isManager) return null;
      if (termsAgreementSigned && !staffTerms?.latest) return null;
      return (
        <TermsConfirmedControl
          state={staffTerms}
          vehicles={termsVehicles}
          enabled={moveForwardEnabled({ approved: dStatus === "approved", isManager, agreementSigned: termsAgreementSigned }) && staffTerms?.ready !== false}
          disabledReason={dStatus !== "approved" ? TERMS_AFTER_APPROVAL : staffTerms?.ready === false ? "Move Forward Is Not Set Up Yet" : "Approve The Application First"}
          onSubmit={async ({ terms, retry, licenseNumber }) => {
            const r = await moveForwardFn({ data: { applicationId: driver.id, terms, retry, ...(licenseNumber ? { licenseNumber } : {}) } });
            // Confirm Terms saves the rate, dates, deposit, vehicle (and a blank
            // licence number) to the applicant: show them on the profile now.
            const saved = (r as any).saved as Partial<Application> | undefined;
            if (saved && Object.keys(saved).length) onSaved(saved);
            setStaffTermsNonce((n) => n + 1);
            return r.ok ? { ok: true, delivery: r.delivery } : { ok: false, error: r.error };
          }}
        />
      );
    }
    if (!isManager || vaultLoading || key === "insurance_document") return null;
    if (key === "inspection") return <ChecklistInspectionFiles applicationId={driver.id} vehicleId={driver.vehicle_id ?? null} documents={vaultDocs} onUploaded={refreshEvidence} />;
    const categories = checklistDocumentCategories(key);
    const category = categories[0];
    if (!category) return null;
    return <DriverEvidenceUpload applicationId={driver.id} category={category} categories={categories} documents={vaultDocs} onUploaded={refreshEvidence} />;
  }

  useEffect(() => {
    // The header's next step comes from the server's answer on every tab
    // (re-checked on tab change so a fix made in a section shows up).
    // Active rentals still need document-derived lifecycle facts. Skipping
    // this read left a verified written Agreement yellow forever after Pickup.
    if (!isManager || activateOpen) return;
    let cancelled = false;
    setRentalTabReadinessLoading(true);
    setRentalTabReadinessFailed(false);
    checkActivation({ data: { applicationId: driver.id, vehicleId: driver.vehicle_id ?? null } })
      .then((r) => {
        if (!cancelled) setRentalTabReadiness(r);
      })
      .catch(() => {
        if (!cancelled) {
          setRentalTabReadiness(null);
          setRentalTabReadinessFailed(true);
        }
      })
      .finally(() => {
        if (!cancelled) setRentalTabReadinessLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, isManager, activateOpen, driver.id, driver.vehicle_id, driver.status, checkActivation, readinessNonce]);
  const [recordOpen, setRecordOpen] = useState(false);
  const [recordCloseOpen, setRecordCloseOpen] = useState(false);
  const [approving, setApproving] = useState(false);
  const [approveOpen, setApproveOpen] = useState(false);
  const [declineOpen, setDeclineOpen] = useState(false);
  const [declining, setDeclining] = useState(false);
  const [depositRentalId, setDepositRentalId] = useState<string | null>(null);
  const [activeRentalId, setActiveRentalId] = useState<string | null>(null);
  const [rentalStatus, setRentalStatus] = useState<string | null>(null);
  const [rentalLookupNonce, setRentalLookupNonce] = useState(0);
  const refreshRentalUi = () => {
    setRentalLookupNonce((n) => n + 1);
    onRentalChanged?.();
  };
  const [rentalLookupLoading, setRentalLookupLoading] = useState(true);
  const [rentalLookupFailed, setRentalLookupFailed] = useState(false);

  // The rental is what deposit disposition and ending hang off, so look it up
  // once the driver is active.
  useEffect(() => {
    let cancelled = false;
    setRentalLookupLoading(true);
    setRentalLookupFailed(false);
    supabase
      .from("rentals")
      .select("id,status")
      .eq("application_id", driver.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data, error }) => {
        if (cancelled) return;
        setActiveRentalId((data?.id as string) ?? null);
        setRentalStatus((data?.status as string) ?? null);
        setRentalLookupFailed(!!error);
        setRentalLookupLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [driver.id, driver.status, rentalLookupNonce]);

  async function doEndRental() {
    if (!activeRentalId) return;
    // Return Mileage: prefilled from a return inspection on this car, if one exists (one observation, not two).
    const { data: r } = await supabase.from("rentals").select("vehicle_id,start_date").eq("id", activeRentalId).maybeSingle();
    const { data: insp } = r?.vehicle_id
      ? await supabase.from("inspections").select("odometer").eq("vehicle_id", r.vehicle_id).eq("inspection_type", "return")
          .not("completed_at", "is", null).gte("completed_at", r.start_date ?? "1970-01-01").order("completed_at", { ascending: false }).limit(1).maybeSingle()
      : { data: null };
    const entered = window.prompt(
      "End this rental? The vehicle is released and any running automations stop.\n\nReturn Mileage (odometer now):",
      insp?.odometer != null ? String(insp.odometer) : "",
    );
    if (entered === null) return;
    const digits = entered.replace(/[^\d]/g, "");
    if (!digits && !confirm("End without recording Return Mileage?")) return;
    try {
      const res: any = await closeRental({ data: { rentalId: activeRentalId, vehicleStatus: "available", returnMileage: digits ? Number(digits) : null } });
      if (res && res.ok === false) { toast.error(res.error ?? "Could not end the rental"); return; }
      toast.success("Rental ended — settle the deposit next");
      setDepositRentalId(activeRentalId);
      refreshRentalUi();
      // The installed end_rental_tx also closes the application. The proposed
      // SQL leaves the application status alone; until it is installed the
      // flag stays false and this screen matches the database.
      if (END_RENTAL_PRESERVES_APPLICATION_ENABLED !== true) {
        onSaved({ status: "closed" });
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not end the rental");
    }
  }

  // Approval is only the vetting decision. Agreements are prepared and sent explicitly.
  // Every profile path opens the confirm dialog first. approveOnly is the commit.
  function requestApprove() {
    if (approving || approveOpen) return;
    setApproveOpen(true);
  }
  async function approveOnly(): Promise<boolean> {
    if (approving) return false; // a double click must not approve twice
    setApproving(true);
    try {
      const res = await approve({ data: { id: driver.id, sendAgreement: false } });
      if (!res.ok) throw new Error(res.error ?? "Could not approve");
      toast.success(`Approved — Login Details Send At Reserved. ${approvalEmailMessage(res.approvalEmail)}`.trim());
      onSaved({ status: "approved" });
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not approve this driver");
      return false;
    } finally {
      setApproving(false);
    }
  }

  // The header's single next step (order unchanged). A Coordinator is sent to
  // the Rental tab instead of Activate Rental: the server refuses them.
  const step = primaryStep({ screeningDone, docsComplete, insuranceOk, approved, rentalActive, isManager });
  // One next step for the header and the Overview card, from the server's
  // readiness when it is loaded (see src/lib/next-step.ts).
  const canReserve = isManager && approved && !rentalActive && pickupGap?.openRental !== true;
  const pickupNotBooked = isManager && pickupGap?.show === true && !hasReservation && !rentalActive;
  // Swap Vehicle from the profile: same Manager/Owner gate as the booking page; the vehicle_swap flag is checked inside the popup.
  const canSwap = (isManager || isOwner) && rentalActive && Boolean(activeRentalId);
  const next = nextStep({
    step,
    entry: activationEntry,
    readiness: rentalTabReadiness,
    loading: rentalTabReadinessLoading,
    failed: rentalTabReadinessFailed,
    canReserve,
    hasReservation: hasReservation || pickupGap?.openRental === true,
    pickupNotBooked,
  });
  function openSection(tabValue: string, anchor: string) {
    setTab(tabValue);
    // Let the tab render, then bring the exact card into view.
    window.setTimeout(() => document.getElementById(anchor)?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
  }
  function runTarget(t: FixTarget | { kind: "rental" } | { kind: "none" }) {
    if (t.kind === "section") openSection(t.tab, t.anchor);
    else if (t.kind === "interview") setInterviewOpen(true);
    else if (t.kind === "record_call") setRecordCallOpen(true);
    else if (t.kind === "approve") requestApprove();
    else if (t.kind === "reserve") { if (!reserveOpen) setReserveOpen(true); }
    else if (t.kind === "book_pickup") { if (!bookPickupOpen) setBookPickupOpen(true); }
    else if (t.kind === "release_reservation_fee") setReleaseFeeOpen(true);
    else if (t.kind === "bookings_reserved") {
      void navigate({
        to: "/admin",
        search: {
          tab: "bookings",
          view: "reserved",
          ...(reservationId ? { id: reservationId } : {}),
        } as never,
      });
    }
    else if (t.kind === "activate") {
      if (reservationBlocksStart({ depositStatus: reservationDepositStatus, blockStartWhenPending })) {
        toast.error("The Reservation Payment Is Still Pending. Record It Or Turn Off Block Start When Pending In Settings → Deposits.");
        return;
      }
      if (!activateOpen) setActivateOpen(true);
    }
    else if (t.kind === "rental") setTab("rental");
  }
  const nextIcon =
    next.target.kind === "interview" || next.target.kind === "record_call" ? ClipboardList
      : next.target.kind === "approve" ? Check
        : next.target.kind === "section" && next.target.tab === "documents" ? FileText
          : next.target.kind === "section" && next.target.tab === "screening" ? ShieldCheck
            : Car;
  const canDecline = canDeclineApplication(driver.status, panelTier(isOwner, isManager), hasActiveRental || rentalStatus === "active");
  async function confirmDecline(reason: string) {
    if (declining) return;
    setDeclining(true);
    try {
      const ok = await onUpdate({ status: "declined", decline_reason: reason });
      if (ok) {
        setDeclineOpen(false);
        toast.success("Application Declined");
      }
    } finally {
      setDeclining(false);
    }
  }
  const primaryAction = {
    label: next.target.kind === "approve" && approving ? "Approving…" : next.label,
    onClick: () => runTarget(next.target),
    icon: nextIcon,
    disabled: next.busy || (next.target.kind === "approve" && approving),
  };
  const PrimaryIcon = primaryAction.icon;

  const stageTargets: Partial<Record<string, () => void>> = {
    screening: () => setTab("screening"),
    // The rail's Documents step opens the files (its old receipt checkbox was a
    // duplicate of the Next Step checklist and was removed, t306s1653).
    documents: () => openSection("documents", "profile-documents"),
    docs: () => openSection("documents", "profile-documents"),
    profile: () => openSection("documents", "profile-documents"),
    insurance: () => openSection("screening", "profile-insurance"),
    approved: () => setTab("application"),
    reserved: () => { if (isManager && !hasReservation) setReserveOpen(true); },
    inspection: () => openSection("rental", "profile-vehicle"),
    agreement: () => openSection("documents", "profile-agreements"),
    pickup: () => setTab("rental"),
    active: () => setTab("rental"),
  };

  const btnSecondary =
    "inline-flex items-center gap-1.5 rounded-md border border-[#EDEDF0] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[#55555E] hover:border-[#C4C4CB] hover:text-[#111114] transition-colors";
  const btnPrimary =
    "inline-flex items-center gap-1.5 rounded-md border border-[#D03020] bg-[#D03020] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#B52A1C] transition-colors";

  // Real, timestamped events only — nothing inferred, nothing scheduled.
  const activity = useMemo(() => {
    const ev: { at: string; label: string; detail?: string }[] = [];
    const push = (at: unknown, label: string, detail?: string) => {
      if (typeof at === "string" && !Number.isNaN(new Date(at).getTime())) ev.push({ at, label, detail });
    };
    push(driver.created_at, "Application Submitted", driver.gclid ? "Google Ads" : driver.utm_source || undefined);
    push(driver.contacted_at, "Contacted");
    push((screening as any)?.created_at, "Screening Started");
    push((driver as any).documents_requested_at, "Documents Requested");
    for (const d of vaultDocs) {
      push(d.created_at, "Document Received", d.label || d.category.replace(/_/g, " "));
      if (d.reviewed_at && d.review_status !== "uploaded") {
        push(d.reviewed_at, d.review_status === "verified" ? "Document Verified" : "Replacement Requested", d.label || d.category.replace(/_/g, " "));
      }
    }
    push((driver as any).approved_at, "Approved");
    push((driver as any).agreement_signed_at, "Agreement Signed");
    push((driver as any).pickup_at, "Vehicle Picked Up");
    push((driver as any).return_at, "Vehicle Returned");
    for (const row of profileAudits) push(row.at, row.summary);
    for (const event of statusEvents) {
      if (!event.at) continue;
      const detail = [
        event.action === "closed" ? event.reasonLabel : applicationStatusLabel(event.status),
        event.notes,
        event.actor,
      ]
        .filter(Boolean)
        .join(" · ");
      ev.push({
        at: event.at,
        label: event.action === "closed" ? "Application Closed" : "Application Reopened",
        detail: detail || undefined,
      });
    }
    return visibleDriverActivity(ev);
  }, [driver, screening, vaultDocs, statusEvents, profileAudits]);

  const summaryRow = (
    <div className="grid gap-4 md:grid-cols-2">
      <SectionCard title="Driver Summary">
        <div className="space-y-2 text-[12px]">
          {driver.phone && (
            <div className="flex items-center gap-2 text-[#111114]">
              <Phone className="w-3.5 h-3.5 text-[#9A9AA3] shrink-0" /> {formatPhone(driver.phone)}
            </div>
          )}
          {driver.email && (
            <div className="flex items-center gap-2 text-[#111114] min-w-0">
              <Mail className="w-3.5 h-3.5 text-[#9A9AA3] shrink-0" /> <span className="truncate">{driver.email}</span>
            </div>
          )}
          {(driver.city || driver.state) && (
            <div className="flex items-center gap-2 text-[#111114]">
              <MapPin className="w-3.5 h-3.5 text-[#9A9AA3] shrink-0" />{" "}
              {[driver.city, driver.state].filter(Boolean).join(", ")}
            </div>
          )}
          <div className="flex items-center gap-2 text-[#55555E]">
            <Globe className="w-3.5 h-3.5 text-[#9A9AA3] shrink-0" />{" "}
            {driver.gclid ? "Google Ads" : driver.utm_source || "Direct"}
          </div>
        </div>
      </SectionCard>

      <SectionCard title="Rental Need">
        <dl className="space-y-2 text-[12px]">
          <Row2
            label="Needed By"
            value={
              (screening as any)?.needed_by_date
                ? fmtDate((screening as any).needed_by_date)
                : "—"
            }
          />
          <Row2
            label={(driver as { billing_cadence?: string | null; daily_rate?: number | null }).billing_cadence === "daily" || (driver as { daily_rate?: number | null }).daily_rate ? "Daily Rate" : "Weekly Rate"}
            value={(driver as { daily_rate?: number | null }).daily_rate ? `$${Number((driver as { daily_rate?: number | null }).daily_rate).toLocaleString()}/day` : driver.weekly_rent ? `$${Number(driver.weekly_rent).toLocaleString()}` : "Not Set"}
          />
          <Row2
            label="Drive Type"
            value={
              ((screening as any)?.drive_type as string | undefined)?.replace("_", " ") ??
              ((driver as any).drive_type as string | null)?.replace("_", " ") ??
              "—"
            }
          />
          <Row2
            label="Expected Duration"
            value={
              (driver as any).expected_duration
                ? (DURATION_LABEL[(driver as any).expected_duration as string] ??
                  ((driver as any).expected_duration as string))
                : "—"
            }
          />
          <Row2
            label="Current Vehicle"
            value={veh ? `${veh.year} ${veh.make} ${veh.model}` : "Unassigned"}
          />
        </dl>
      </SectionCard>

    </div>
  );

  const readinessCard = <ReadinessSummary result={readiness} showNextSteps={false} />;

  const factsCard = (
    <SectionCard title="Driver Facts">
      <div className="grid grid-cols-2 md:grid-cols-4 lg:grid-cols-2 2xl:grid-cols-4 gap-3">
        <Fact
          label="Platforms"
          value={
            (driver.platforms?.length
              ? driver.platforms.join(", ")
              : (screening as any)?.gig_apps?.join(", ")) || "—"
          }
        />
        <Fact
          label="Trips"
          value={Number.isNaN(trips) || !driver.trips_completed ? "—" : trips.toLocaleString()}
        />
        <Fact label="Rating" value={driver.rating ? `${driver.rating}/5` : "—"} />
        <Fact label="Years Licensed" value={driver.years_licensed ?? "—"} />
        <Fact label="Weekly Hours" value={driver.weekly_hours ?? "—"} />
        <Fact label="Accidents (3y)" value={(screening as any)?.accidents_last_3yr ?? "—"} />
        <Fact label="License Points" value={(screening as any)?.license_points ?? "—"} />
        <Fact label="Card On File" value={driver.card_last4 && driver.card_last4 !== "Card" ? `····${driver.card_last4}` : driver.card_last4 === "Card" || driver.stripe_payment_method_id ? "Saved" : "Not Saved"} />
      </div>
    </SectionCard>
  );

  // Secondary actions. Documents, insurance and vehicle are reached from the
  // Next Step card's fix buttons and the tabs, so they are not repeated here.
  const moreActions = (
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-[10px] font-semibold tracking-[0.14em] text-[#9A9AA3] mr-1">Actions</span>
      <button className={btnSecondary} onClick={() => setTab("notes")}>
        <FileText className="w-3.5 h-3.5" /> Add Note
      </button>
      {activeRentalId ? (
        <>
          <button className={btnSecondary} onClick={() => setDepositRentalId(activeRentalId)}>
            <Wallet className="w-3.5 h-3.5" /> Deposit Disposition
          </button>
          {rentalActive ? (
            <>
              {canSwap ? (
                <button className={btnSecondary} onClick={() => setSwapOpen(true)} data-testid="driver-swap-actions">
                  <Repeat className="w-3.5 h-3.5" /> Swap
                </button>
              ) : null}
              {RETURN_FLOW_ENABLED ? (
                <button className={btnPrimary} onClick={() => setReturnFlowOpen(true)} data-testid="driver-return-open">
                  <Car className="w-3.5 h-3.5" /> Return
                </button>
              ) : (
                <button className={btnSecondary} onClick={doEndRental}>
                  <Car className="w-3.5 h-3.5" /> End Rental
                </button>
              )}
              {returnFlowOpen && RETURN_FLOW_ENABLED && activeRentalId ? (
                <ReturnFlowDialog
                  rentalId={activeRentalId}
                  onClose={() => setReturnFlowOpen(false)}
                  onCompleted={() => { setReturnFlowOpen(false); refreshRentalUi(); }}
                />
              ) : null}
            </>
          ) : null}
        </>
      ) : null}
    </div>
  );

  const activityCard = (
    <SectionCard title="Recent Activity">
      {activity.length === 0 ? (
        <p className="text-[12px] text-[#9A9AA3]">No recorded activity yet.</p>
      ) : (
        <ol className="space-y-2.5">
          {activity.map((e, i) => (
            <li key={`${e.at}-${i}`} className="grid grid-cols-[minmax(0,172px)_minmax(0,1fr)] gap-3 text-[12px]" data-testid="driver-activity-row">
              <span className="text-[#9A9AA3] tabular-nums whitespace-nowrap">
                {fmtActivityStamp(e.at)}
              </span>
              <span className="min-w-0 text-[#111114]">
                {e.label}
                {e.detail && <span className="text-[#9A9AA3] "> · {e.detail}</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
    </SectionCard>
  );

  const tabs = [
    ["overview", "Overview"],
    ["application", "Application"],
    ["documents", "Documents"],
    ["screening", "Screening"],
    ["rental", "Rental"],
    ["pictures", "Pictures"],
    ["payments", "Payments"],
    ["activity", "Activity"],
    ["notes", "Notes"],
  ] as const;

  return (
    <div data-testid="driver-profile" className="-mx-4 -mt-5 -mb-4 md:-mx-8 md:-mt-2 md:-mb-8 min-h-full bg-[#FAFAFB] overflow-x-clip max-lg:min-w-0">
      <Tabs value={tab} onValueChange={setTab} className="w-full">
        {/* Header + record navigation scroll with the profile */}
        <div className="bg-[#FAFAFB] border-b border-[#EDEDF0] px-4 sm:px-8 pt-3 pb-3">
          <BlacklistMatchAlert applicationId={driver.id} canClear={isOwner} />
          <FleetNeedsStaffBanner applicationId={driver.id} canResolve={isManager || isOwner} canClearBlacklistMatch={isOwner} />
          <BotTextPauseBanner applicationId={driver.id} />
          <InsuranceReminderBanner applicationId={driver.id} canClose={isManager || isOwner} isOwner={isOwner} />
          {/* Identity: its own box, with the record tabs directly below it */}
          <div className="rounded-xl border border-[#EDEDF0] bg-white p-4">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-4 sm:flex max-lg:flex-wrap">

            <div className="flex min-w-0 flex-1 items-center gap-4">
              <div className="h-12 w-12 shrink-0 rounded-full bg-[#141416] text-white grid place-items-center text-[15px] font-semibold">
                {initials}
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 flex-wrap">
                  <h2 className="text-[18px] font-semibold text-[#111114] truncate">
                    {driver.full_name ? displayPersonName(driver.full_name) : "Unnamed"}
                  </h2>
                  {isManager ? (
                    <button
                      type="button"
                      aria-label="Edit Profile"
                      data-testid="edit-driver-profile"
                      onClick={() => setEditProfileOpen(true)}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-md text-[#55555E] hover:bg-[#F4F4F6] hover:text-[#111114]"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                  {blacklistEntry ? <BlacklistedBadge title={blacklistEntry.reasonLabel} /> : null}
                  <DncBadge entry={dncEntry} />
                  <StatusPill status={driver.status} />
                  {driver.gclid && (
                    <span className="text-[10px] font-semibold tracking-[0.04em] text-[#946800] bg-[rgba(255,204,51,0.20)] rounded px-1.5 py-0.5">
                      Google Ads
                    </span>
                  )}
                  <RenterTags tags={profileRenterTags} />
                  <CardPendingBadge applicationId={driver.id} />
                  {(driver.resubmission_count ?? 0) > 0 && (
                    <span className="text-[10px] font-semibold text-[#55555E] bg-[#F4F4F6] rounded px-1.5 py-0.5">
                      Merged {driver.resubmission_count} Duplicate
                      {driver.resubmission_count === 1 ? "" : "s"}
                    </span>
                  )}
                </div>
                <div className="mt-1 flex flex-wrap items-center gap-3 text-[12px] text-[#55555E]">
                  {(driver.city || driver.state) && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3 h-3 text-[#9A9AA3]" />{" "}
                      {[driver.city, driver.state].filter(Boolean).join(", ")}
                    </span>
                  )}
                  {driver.phone && (
                    <span className="inline-flex items-center gap-1">
                      <Phone className="w-3 h-3 text-[#9A9AA3]" /> {formatPhone(driver.phone)}
                    </span>
                  )}
                  {driver.email && (
                    <span className="inline-flex items-center gap-1 truncate max-w-[240px] max-lg:max-w-full max-lg:min-w-0">
                      <Mail className="w-3 h-3 text-[#9A9AA3]" /> {driver.email}
                    </span>
                  )}
                  {driver.created_at && (
                    <span className="text-[#9A9AA3]">
                      Applied {fmtDate(driver.created_at)}
                    </span>
                  )}
                  {driver.contacted_at && (
                    <span className="text-[#9A9AA3]">
                      · Last Contact {fmtDate(driver.contacted_at)}
                    </span>
                  )}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1 sm:gap-2 shrink-0">
              {(isOwner || isManager) && driver.user_id ? (
                <button
                  type="button"
                  onClick={() => {
                    // Staff View As: read only, audit logged, staff stay signed in as themselves.
                    storeExperience("driver");
                    window.location.assign(viewAsHref({ driverId: driver.user_id }));
                  }}
                  data-testid="profile-view-as"
                  title="See this driver's portal from their side. View Only."
                  className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-[#EDEDF0] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#55555E] hover:border-[#C4C4CB] hover:text-[#111114] transition-colors"
                >
                  <Eye className="w-3.5 h-3.5" strokeWidth={2} /> View As Driver
                </button>
              ) : null}
              {canSwap ? (
                <button
                  type="button"
                  onClick={() => setSwapOpen(true)}
                  data-testid="profile-swap"
                  className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-[#EDEDF0] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#55555E] hover:border-[#C4C4CB] hover:text-[#111114] transition-colors"
                >
                  <Repeat className="w-3.5 h-3.5" strokeWidth={2} /> Swap
                </button>
              ) : null}
              {canDecline ? (
                <button
                  type="button"
                  onClick={() => setDeclineOpen(true)}
                  disabled={declining}
                  data-testid="profile-decline"
                  className="hidden sm:inline-flex items-center gap-1.5 rounded-md border border-[#D03020] bg-white px-3 py-1.5 text-[12px] font-semibold text-[#D03020] hover:bg-[#D03020]/5 disabled:opacity-50 transition-colors"
                >
                  Decline
                </button>
              ) : null}
              <button
                onClick={primaryAction.onClick}
                disabled={primaryAction.disabled}
                data-testid="profile-primary"
                className="disabled:opacity-50 disabled:cursor-not-allowed hidden sm:inline-flex items-center gap-1.5 rounded-md bg-[#D03020] text-white px-3.5 py-1.5 text-[12px] font-semibold hover:bg-[#B00000] transition-colors"
              >
                <PrimaryIcon className="w-3.5 h-3.5" strokeWidth={2} /> {primaryAction.label}
              </button>
              {driver.phone && (
                <a
                  href={`tel:${driver.phone}`}
                  className="hidden sm:inline-flex items-center justify-center h-8 w-8 rounded-md text-[#55555E] hover:text-[#111114] hover:bg-[#F4F4F6] transition-colors"
                  title="Call"
                  aria-label="Call"
                >
                  <Phone className="w-3.5 h-3.5" />
                </a>
              )}
              {driver.phone && (
                <a
                  href={smsHref(driver.phone)}
                  className="hidden sm:inline-flex items-center justify-center h-8 w-8 rounded-md text-[#55555E] hover:text-[#111114] hover:bg-[#F4F4F6] transition-colors"
                  title="Text"
                  aria-label="Text"
                >
                  <MessageSquare className="w-3.5 h-3.5" />
                </a>
              )}
              {driver.email && (
                <a
                  href={`mailto:${driver.email}`}
                  className="hidden sm:inline-flex items-center justify-center h-8 w-8 rounded-md text-[#55555E] hover:text-[#111114] hover:bg-[#F4F4F6] transition-colors"
                  title="Email"
                  aria-label="Email"
                >
                  <Mail className="w-3.5 h-3.5" />
                </a>
              )}
              <DropdownMenu>
                <DropdownMenuTrigger aria-label="More Actions" className="h-8 w-8 inline-flex items-center justify-center rounded-md text-[#55555E] hover:text-[#111114] hover:bg-[#F4F4F6] transition-colors">
                  <MoreVertical className="w-4 h-4" />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 max-w-[calc(100vw-2rem)] [&>button]:gap-2 [&>*>svg]:mr-0 [&>*>svg]:size-4 [&>*>svg]:shrink-0">
                  {driver.phone && (
                    <DropdownMenuItem className="sm:hidden" onClick={() => void confirmContact(dncWho, "Call Them").then((ok) => { if (ok) window.location.href = `tel:${driver.phone}`; })}>
                      <Phone className="w-4 h-4 mr-2" /> Call
                    </DropdownMenuItem>
                  )}
                  {driver.email && (
                    <DropdownMenuItem className="sm:hidden" onClick={() => void confirmContact(dncWho, "Email Them").then((ok) => { if (ok) window.location.href = `mailto:${driver.email}`; })}>
                      <Mail className="w-4 h-4 mr-2" /> Email
                    </DropdownMenuItem>
                  )}
                  {isManager ? (
                    <DropdownMenuItem data-testid="edit-driver-profile-menu" onClick={() => setEditProfileOpen(true)}>
                      <Pencil className="w-4 h-4 mr-2" /> Edit Profile
                    </DropdownMenuItem>
                  ) : null}
                  <DropdownMenuItem title="Open In Messages" aria-label="Open In Messages" onClick={() => window.dispatchEvent(new CustomEvent("open-messages", { detail: { applicationId: driver.id } }))}>
                    <MessageSquare className="w-4 h-4 mr-2" /> Messages
                  </DropdownMenuItem>
                  <DropdownMenuItem title="Optional Interview Script" aria-label="Interview Script" onClick={() => setInterviewOpen(true)}>
                    <ClipboardList className="w-4 h-4 mr-2" /> Interview Script
                  </DropdownMenuItem>
                  {!dncEntry || (dncEntry.applicationId === driver.id && (isManager || isOwner)) ? (
                    <DropdownMenuItem data-testid="dnc-menu-item" onClick={() => openDncDialog({ applicationId: driver.id })}>
                      <PhoneOff className="w-4 h-4 mr-2" /> {dncEntry ? REMOVE_FROM_DNC_LABEL : MOVE_TO_DNC_LABEL}
                    </DropdownMenuItem>
                  ) : null}
                  {showResendApproval ? (
                    <DropdownMenuItem
                      data-testid="resend-approval-menu"
                      onClick={() => setResendApprovalOpen(true)}
                    >
                      <Mail className="w-4 h-4 mr-2" /> Resend Approval
                    </DropdownMenuItem>
                  ) : null}
                  <RequestDocumentsAction driver={driver} onUpdate={onSaved} />
                  <ReissueLinkAction applicationId={driver.id} />
                  <CardOnFileActions driver={driver} onUpdate={onSaved} canIssue={canIssueCardLink} />
{isOwner && (<DropdownMenuItem
                    className="text-[#D03020] focus:text-[#D03020]"
                    onClick={onDelete}
                  >
                    <Trash2 className="w-4 h-4 mr-2" /> Delete Driver
                  </DropdownMenuItem>)}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
            </div>
            {/* Mobile primary action: full width under identity */}
            <div className="pt-3 sm:hidden space-y-2">
              <button
                onClick={primaryAction.onClick}
                disabled={primaryAction.disabled}
                className="disabled:opacity-50 w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-[#D03020] text-white px-3.5 py-2 text-[13px] font-semibold"
              >
                <PrimaryIcon className="w-3.5 h-3.5" strokeWidth={2} /> {primaryAction.label}
              </button>
              {canDecline ? (
                <button
                  type="button"
                  onClick={() => setDeclineOpen(true)}
                  disabled={declining}
                  data-testid="profile-decline-mobile"
                  className="w-full inline-flex items-center justify-center rounded-md border border-[#D03020] bg-white px-3.5 py-2 text-[13px] font-semibold text-[#D03020] disabled:opacity-50"
                >
                  Decline
                </button>
              ) : null}
            </div>
          </div>
          <div className="mt-3">
            <LifecycleRail
              stages={lifecycle}
              evidenceTones={CHECKLIST_EVIDENCE_ENABLED ? {
                // Same rows as the checklist's License / Gig Profile / Income.
                documents: stepperReadiness.documentsTone,
                ...(screeningEvidenceTone ? { screening: screeningEvidenceTone } : {}),
                ...(insuranceEvidenceTone ? { insurance: insuranceEvidenceTone } : {}),
                ...(inspectionEvidenceTone ? { inspection: inspectionEvidenceTone } : {}),
                ...(agreementEvidenceTone ? { agreement: agreementEvidenceTone } : {}),
                ...(pickupEvidenceTone && pickupEvidenceTone !== "red" ? { pickup: pickupEvidenceTone } : {}),
              } : undefined}
              percent={percentComplete}
              timeInStage={timeInStage}
              stageNotes={railStageNotes({ facts: rail, fleet: Object.fromEntries(Object.entries(fleetByStage).map(([k, m]) => [k, { caption: k === "agreement" ? "Sent By FLEET" : "By FLEET", title: `${m!.summary} · ${fmtDateTime(m!.at)}` }])) })}
              blocker={readiness.disqualifiers[0]}
              onStageClick={stageTargets}
            />
          </div>
          {/* Primary record navigation: below identity and lifecycle progress */}
          <div className="mt-3 overflow-x-auto [scrollbar-width:none]">

            <TabsList className="flex h-auto w-max gap-1 rounded-none border-b border-[#EDEDF0] bg-transparent p-0">
              {tabs.map(([value, label]) => (
                <TabsTrigger
                  key={value}
                  value={value}
                  id={`tab-${value}`}
                  className="min-h-11 shrink-0 rounded-none border-b-2 border-transparent bg-transparent px-4 text-sm text-[#55555E] shadow-none data-[state=active]:border-[#111114] data-[state=active]:bg-transparent data-[state=active]:font-medium data-[state=active]:text-[#111114] data-[state=active]:shadow-none"
                >
                  {label}
                </TabsTrigger>
              ))}
            </TabsList>

          </div>
        </div>

        <div className="px-4 sm:px-8 py-6">
              <TabsContent value="overview" className="mt-0 space-y-5">
                <DmvLicenseCheckCard applicationId={driver.id} licenseState={driver.license_state ?? null} />
                {APPLICATION_QUICK_REVIEW_ENABLED && isManager && isPendingReviewStatus(driver.status) ? (
                  <ApplicationQuickReview
                    applicationId={driver.id}
                    documents={vaultDocs}
                    onRefreshDocuments={refreshVault}
                    onOpenDocuments={() => setTab("documents")}
                  />
                ) : null}
                <NewRentalCard applicationId={driver.id} isManager={isManager || isOwner} onStarted={() => onSaved({ status: "approved", vehicle_id: null, weekly_rent: null, deposit_amount: null, contract_start_date: null, contract_end_date: null } as Partial<Application>)} />
                <NextStepCard
                  onReturn={RETURN_FLOW_ENABLED ? () => setReturnFlowOpen(true) : undefined}
                  onSwap={canSwap ? () => setSwapOpen(true) : undefined}
                  model={next}
                  readiness={rentalTabReadiness}
                  renderEvidence={renderChecklistEvidence}
                  evidence={evidencePresentation}
                  reservationPaymentStatus={reservationDepositStatus}
                  reservationFeeAmount={reservationFeeAmount}
                  reservationFeeDue={reservationFeeDue}
                  termsConfirmed={termsConfirmedRow}
                  onRun={runTarget}
                  onActivate={() => runTarget({ kind: "activate" })}
                  onReserve={() => runTarget({ kind: "reserve" })}
                  onBookPickup={() => setBookPickupOpen(true)}
                  onSendPickupLink={() => setPickupLinkOpen(true)}
                  canReserve={canReserve && !hasReservation}
                  canEditCallNotes={Boolean(screening?.interview_completed_at)}
                  onRetry={() => setReadinessNonce((n) => n + 1)}
                />
                <RenterCreditsCard
                  canManage={isManager}
                  applicationId={driver.id}
                  driverName={driver.full_name ?? null}
                  rentals={[]}
                  showOffer
                />
                <BlacklistCard
                  applicationId={driver.id}
                  driverName={driver.full_name ?? null}
                  isOwner={isOwner}
                  isManager={isManager}
                  onNotesChanged={(notes) => onSaved({ notes })}
                  onBlacklistChanged={onBlacklistChanged}
                />
                <DncCard
                  applicationId={driver.id}
                  name={driver.full_name ? displayPersonName(driver.full_name) : null}
                  phone={driver.phone}
                  email={driver.email}
                  canRemove={isManager || isOwner}
                />
                {isManager ? <AdditionalDriversSection applicationId={driver.id} /> : null}
                {isManager ? <AddDriverRequestsSection applicationId={driver.id} /> : null}
                <CollectionsCard applicationId={driver.id} canSee={isOwner || isManager} />
                {summaryRow}
                <details className="text-xs text-muted-foreground">
                  <summary className="cursor-pointer">Review Notes</summary>
                  <div className="mt-3">{readinessCard}</div>
                </details>
                {moreActions}
                <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)]" data-testid="driver-facts-activity-grid">
                  {factsCard}
                  {activityCard}
                </div>
              </TabsContent>

              <TabsContent value="documents" className="mt-0 space-y-4">
                <div id="profile-agreements" className="scroll-mt-48"><AgreementsCard applicationId={driver.id} applicationStatus={driver.status ?? null} renterName={driver.full_name ?? null} renterEmail={driver.email ?? null} onOpenTab={(t) => setTab(t)} /></div>
                <SectionCard
                  title="Documents"
                  subtitle="Everything this applicant sent us. Shared with the driver unless marked team only."
                  padded={false}
                >
                  <div className="p-5 scroll-mt-48" id="profile-documents">
                    {/* One view over the document vault. It used to be three
                        stacked surfaces — the vault as a text list, a card
                        backed by a different table, and two one-off cards
                        reading the raw application columns — so the same
                        licence could appear three times with different
                        controls and the insurance document appeared nowhere. */}
                    <div className="mb-4"><InsuranceCardPendingCard applicationId={driver.id} /></div>
                    <ApplicantDocuments
                      applicationId={driver.id}
                      docs={vaultDocs}
                      loading={vaultLoading}
                      onRefresh={async () => {
                        await refreshVault();
                        readinessChanged();
                      }}
                    />
                  </div>
                </SectionCard>
              </TabsContent>

              <TabsContent value="screening" className="mt-0 space-y-4">
                <div id="profile-insurance" className="scroll-mt-48">
                <InsuranceVerificationCard
                  leadId={driver.id}
                  screening={screening}
                  isOwner={isOwner}
                  canDecide={isManager}
                  onScreening={(s) => {
                    setScreening(s);
                    onScreeningChange?.(s);
                    readinessChanged();
                  }}
                />
                <div className="mt-4">
                  <RenterPolicyStatusCard applicationId={driver.id} canDecide={isManager} />
                </div>
                <div className="mt-4">
                  <InsuranceDecisionCard applicationId={driver.id} driverName={driver.full_name ?? null} canDecide={isManager} onChanged={readinessChanged} />
                </div>
                </div>
                {isManager ? <BackgroundReportsCard applicationId={driver.id} canAdd={isManager} /> : null}
                <IdentityReviewCard applicationId={driver.id} />
                <AISnapshotCard driver={driver} />
              </TabsContent>

              <TabsContent value="application" className="mt-0 space-y-4">
                <Card title="Contact" icon={<Phone className="w-4 h-4" />}>
                  <DriverContactsEditor
                    applicationId={driver.id}
                    primaryPhone={driver.phone}
                    primaryEmail={driver.email}
                    canEdit={isManager}
                    onPrimaryChange={(patch) => onUpdate(patch)}
                  />
                </Card>
                <Card title="Addresses" icon={<MapPin className="w-4 h-4" />}>
                  <DriverAddressesEditor
                    applicationId={driver.id}
                    primary={{ line1: driver.address, city: driver.city, state: driver.state, zip: driver.zip }}
                    canEdit={isManager}
                    onPrimarySaved={(saved) => onSaved({ address: saved.address, city: saved.city, state: saved.state, zip: saved.zip } as Partial<Application>)}
                  />
                </Card>
                <ReferenceContactCard
                  values={driver as any}
                  canEdit={isManager}
                  onSave={(k, v) => onUpdate({ [k]: v } as any)}
                />
                <Card title="Driver Info" icon={<UserIcon className="w-4 h-4" />}>
                  {isManager ? (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        <DateField label="DOB" value={driver.dob} onSave={(v) => onUpdate({ dob: v })} />
                        <TxtField label="License #" value={driver.license_number} onSave={(v) => onUpdate({ license_number: v })} />
                        <TxtField label="License State" value={driver.license_state ?? screening?.license_state ?? null} onSave={(v) => onUpdate({ license_state: v })} />
                        <DateField label="License Exp." value={driver.license_expiration} onSave={(v) => onUpdate({ license_expiration: v })} />
                        <NumField label="Years Licensed" value={driver.years_licensed ?? screening?.license_years ?? null} onSave={(v) => onUpdate({ years_licensed: v })} />
                        <TxtField
                          label="Platforms"
                          value={(driver.platforms ?? screening?.gig_apps)?.join(", ") || null}
                          onSave={(v) => onUpdate({ platforms: v ? v.split(",").map((item) => item.trim()).filter(Boolean) : null })}
                        />
                        <NumField label="Weekly Hours" value={driver.weekly_hours} onSave={(v) => onUpdate({ weekly_hours: v })} />
                        <TxtField label="Term" value={driver.expected_duration ?? driver.rental_term} onSave={(v) => onUpdate({ expected_duration: v } as any)} />
                        <TxtField label="Payment Method" value={driver.payment_method} onSave={(v) => onUpdate({ payment_method: v })} />
                      </div>
                      <p className="mt-3 text-[11px] text-muted-foreground">Saved automatically when you click away. Enter only details supplied or confirmed by the driver.</p>
                    </>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                      <Field label="City" value={driver.city} />
                      <Field label="State" value={driver.state} />
                    </div>
                  )}
                </Card>
                <Card title="Status & Compliance" icon={<ShieldCheck className="w-4 h-4" />}>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    <SelField
                      label="Application Status"
                      value={driver.status}
                      options={applicationStatusMenu(driver.status, panelTier(isOwner, isManager)).map((s) => s.value)}
                      labels={Object.fromEntries(applicationStatusMenu(driver.status, panelTier(isOwner, isManager)).map((s) => [s.value, s.label]))}
                      disabledValues={applicationStatusMenu(driver.status, panelTier(isOwner, isManager)).filter((s) => s.disabled).map((s) => s.value)}
                      onChange={(v) => {
                        if (applicationStatusChoiceDisabled(driver.status, v, panelTier(isOwner, isManager))) return;
                        if (v === "approved") {
                          requestApprove();
                          return;
                        }
                        if (v === "closed" && driver.status !== "closed") {
                          setCloseOpen(true);
                          return;
                        }
                        onUpdate({ status: v });
                      }}
                    />
                    <DerivedPayFields driverId={driver.id} />
                    <SelField
                      label="Background Check"
                      value={driver.background_check_status}
                      options={[...CHECK_STATUSES]}
                      labels={CHECK_STATUS_LABELS}
                      onChange={(v) => onUpdate({ background_check_status: v })}
                    />
                    <SelField
                      label="MVR Status"
                      value={driver.mvr_status}
                      options={[...CHECK_STATUSES]}
                      labels={CHECK_STATUS_LABELS}
                      onChange={(v) => onUpdate({ mvr_status: v })}
                    />
                    <NumField
                      label="Incident Count"
                      value={driver.incident_count}
                      onSave={(v) => onUpdate({ incident_count: v ?? 0 })}
                    />
                  </div>
                </Card>
                <Card
                  title="Attribution"
                  icon={
                    driver.gclid ? (
                      <BadgeDollarSign className="w-4 h-4" />
                    ) : (
                      <Globe className="w-4 h-4" />
                    )
                  }
                >
                  <AttributionDetails data={driver} />
                </Card>
              </TabsContent>

              <TabsContent value="rental" className="mt-0">
                <button className={btnSecondary} disabled={!RECORD_RENTAL_CONTRACT_ENABLED} onClick={()=>setRecordOpen(true)}>Record Rental — Pending Acceptance</button>
                {activeRentalId ? <button className={btnSecondary} disabled={!RECORD_RENTAL_CONTRACT_ENABLED} onClick={()=>setRecordCloseOpen(true)}>Close Recorded Rental — Pending Acceptance</button> : null}
                <div id="profile-vehicle" className="scroll-mt-48">
                <Card title="Assigned Vehicle" icon={<Car className="w-4 h-4" />}>
                  <div className="rounded-lg border border-[#EDEDF0] bg-[#FAFAFB] p-4 mb-3">
                    {veh ? (
                      <div>
                        <LinkedVehicleCell
                          vehicleId={veh.id}
                          fallback={{ year: veh.year, make: veh.make, model: veh.model, plate: veh.license_plate, vin: veh.vin, unitNumber: veh.unit_number }}
                        />
                        <div className="text-[11px] text-[#55555E] mt-1">
                          {[veh.trim, veh.body_type, veh.fuel_type, veh.status].filter(Boolean).map((part) => formatStatusLabel(String(part))).join(" · ")}
                        </div>
                      </div>
                    ) : (
                      <div className="text-[13px] text-[#55555E]">No vehicle assigned</div>
                    )}
                  </div>
                  <VehiclePicker
                    vehicles={vehicles.filter((v) => !isForSaleVehicleStatus(v.status))}
                    value={driver.vehicle_id}
                    onChange={(id) => onUpdate({ vehicle_id: id })}
                  />
                </Card>
                </div>
                <DriverRentalDetails key={activeRentalId ?? driver.id} rentalId={activeRentalId} applicationId={driver.id}
                  lookupLoading={rentalLookupLoading} lookupFailed={rentalLookupFailed} />
              </TabsContent>

              <TabsContent value="pictures" className="mt-0 space-y-4">
                <TripMediaPanel applicationId={driver.id} />
              </TabsContent>

              <TabsContent value="payments" className="mt-0 space-y-4">
                <RenterPayments driverId={driver.id} />
                <CollectionsCard applicationId={driver.id} canSee={isOwner || isManager} />
                {(isOwner || isManager) && activeRentalId && rentalStatus === "active" ? (
                  <LateFeesCard rentalId={activeRentalId} driverName={driver.full_name ? displayPersonName(driver.full_name) : "Driver"} />
                ) : null}
                {isManager && <DriverStatement driverId={driver.id} />}
                <Card title="Payment Terms" icon={<CreditCard className="w-4 h-4" />}>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <NumField
                      label="Deposit Amount ($)"
                      value={driver.deposit_amount as any}
                      onSave={(v) => onUpdate({ deposit_amount: v as any })}
                    />
                    <NumField
                      label="Deposit Paid ($)"
                      value={driver.deposit_paid as any}
                      onSave={(v) => onUpdate({ deposit_paid: v as any })}
                    />
                    <NumField
                      label="Weekly Rent ($)"
                      value={driver.weekly_rent as any}
                      onSave={(v) => onUpdate({ weekly_rent: v as any })}
                    />
                  </div>
                  <p className="mt-3 text-[11px] text-muted-foreground">Changes save when you click Save or click away.</p>
                </Card>
                <Card title="Contract Dates" icon={<CalendarDays className="w-4 h-4" />}>
                  {/* These are the agreement's dates, and only these. What the
                      applicant told us — their desired start and how long they
                      expect to need the car — is shown alongside as context,
                      never copied in. An estimate typed on a marketing page is
                      not a term somebody should be asked to sign. */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <DateField
                      label="Contract Start"
                      value={(driver as any).contract_start_date ?? null}
                      onSave={(v) => onUpdate({ contract_start_date: v } as any)}
                    />
                    <DateField
                      label="Scheduled End"
                      value={(driver as any).contract_end_date ?? null}
                      onSave={(v) => onUpdate({ contract_end_date: v } as any)}
                    />
                  </div>
                  <p className="text-[11px] text-[#9A9AA3] mt-2">
                    They asked to start{" "}
                    <span className="font-medium text-[#55555E]">
                      {driver.pickup_date
                        ? fmtDate(driver.pickup_date)
                        : "— no date given"}
                    </span>
                    {(driver as any).expected_duration
                      ? ` and expect to need the vehicle for ${DURATION_LABEL[(driver as any).expected_duration as string] ?? (driver as any).expected_duration}`
                      : ""}
                    . Agree the real dates with them before sending an agreement — it will not send
                    without both.
                  </p>
                </Card>
                <CardOnFileCard driver={driver} onUpdate={onSaved} canIssue={canIssueCardLink} />
              </TabsContent>

              <TabsContent value="activity" className="mt-0">
                <LeadActivity applicationId={driver.id} />
              </TabsContent>

              <TabsContent value="notes" className="mt-0 space-y-4">
                <ApplicantContactHistory
                  applicationId={driver.id}
                  legacyNotes={driver.notes ?? null}
                  showPreviousNotes={!legacyNotesDirty}
                  onInstalled={setContactHistoryOn}
                />
                {contactHistoryOn && !legacyNotesDirty ? null : (
                  <Card title="Internal Notes" icon={<FileText className="w-4 h-4" />}>
                    <textarea
                      // Remount when Notes change outside this box (a blacklist
                      // or warning note was appended), so it shows the saved text.
                      key={`notes-${(driver.notes ?? "").length}`}
                      defaultValue={driver.notes || ""}
                      rows={6}
                      aria-label="Internal Notes"
                      placeholder="Add internal notes about this driver…"
                      onChange={() => setLegacyNotesDirty(true)}
                      onBlur={(e) => {
                        const why = legacyApplicantNotesError(e.target.value);
                        if (why) {
                          toast.error(why);
                          return;
                        }
                        void onUpdate({ notes: e.target.value });
                      }}
                      className="w-full border border-[#EDEDF0] rounded-md px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-[#D03020]/15"
                    />
                    <p className="text-[11px] text-[#9A9AA3] mt-2">
                      Saved automatically when you click away.
                    </p>
                  </Card>
                )}
              </TabsContent>
        </div>
      </Tabs>

      <InterviewDrawer
        open={interviewOpen}
        onOpenChange={setInterviewOpen}
        driver={driver}
        screening={screening}
        onSaved={(next) => {
          setScreening(next);
          onScreeningChange?.(next);
          readinessChanged();
        }}
      />

      {recordCallOpen ? <RecordCallDialog applicationId={driver.id} name={driver.full_name ?? "Driver"} screening={screening}
        onClose={() => setRecordCallOpen(false)}
        onInterview={() => { setRecordCallOpen(false); setInterviewOpen(true); }}
        onSaved={(saved) => { setScreening(saved); onScreeningChange?.(saved); readinessChanged(); }}
      /> : null}

      {swapOpen && canSwap && activeRentalId ? (
        <DriverSwapDialog rentalId={activeRentalId} driverName={driver.full_name ? displayPersonName(driver.full_name) : null} onClose={() => setSwapOpen(false)} onChanged={() => {
          refreshRentalUi();
          void supabase.from("applications").select("vehicle_id").eq("id", driver.id).maybeSingle().then(({ data }) => {
            if (data) onSaved({ vehicle_id: (data.vehicle_id as string | null) ?? null });
          });
        }} />
      ) : null}

      {depositRentalId ? (
        <DepositDialog rentalId={depositRentalId} onClose={() => setDepositRentalId(null)} />
      ) : null}

      {recordCloseOpen && activeRentalId && RECORD_RENTAL_CONTRACT_ENABLED ? <RecordedRentalCloseout key={activeRentalId} rentalId={activeRentalId} onClose={()=>setRecordCloseOpen(false)} onSaved={()=>{setRecordCloseOpen(false);onRentalStarted?.();}}/> : null}
      {recordOpen && RECORD_RENTAL_CONTRACT_ENABLED ? <RecordRentalDialog key={driver.id} driver={driver} vehicles={vehicles} onClose={()=>setRecordOpen(false)} onRecorded={()=>{setRecordOpen(false);onRentalStarted?.();}}/> : null}
      {resendApprovalOpen && driver.email ? (
        <ConfirmDialog
          title="Resend Approval"
          confirmLabel={resendApprovalBusy ? "Sending…" : "Resend Approval"}
          busy={resendApprovalBusy}
          onCancel={() => { if (!resendApprovalBusy) setResendApprovalOpen(false); }}
          onConfirm={() => {
            void (async () => {
              if (!(await confirmContact(dncWho, "Resend Approval"))) return;
              setResendApprovalBusy(true);
              try {
                const res = await resendApproval({ data: { id: driver.id } });
                if (!res.ok) {
                  toast.error(res.error ?? "Approval Confirmation Could Not Be Sent.");
                  return;
                }
                toast.success("Approval Confirmation Sent.");
                setResendApprovalOpen(false);
                setProfileAuditNonce((n) => n + 1);
              } catch (err) {
                toast.error(err instanceof Error ? err.message : "Approval Confirmation Could Not Be Sent.");
              } finally {
                setResendApprovalBusy(false);
              }
            })();
          }}
        >
          <p className="text-sm text-[#111114]" data-testid="resend-approval-email">{driver.email}</p>
        </ConfirmDialog>
      ) : null}
      {approveOpen ? (
        <ConfirmDialog
          title="Approve Application"
          confirmLabel={approving ? "Approving…" : "Approve Application"}
          busy={approving}
          onCancel={() => { if (!approving) setApproveOpen(false); }}
          onConfirm={() => { void approveOnly().then((ok) => { if (ok) setApproveOpen(false); }); }}
        >
          <p className="text-sm text-muted-foreground">
            This runs the approval checks. If they pass, the application is marked Approved and the Approval Confirmation email is sent. Login details are sent at Reserved.
          </p>
        </ConfirmDialog>
      ) : null}
      {editProfileOpen && isManager ? (
        <EditDriverProfileDialog
          driver={driver}
          onClose={() => setEditProfileOpen(false)}
          onSaved={(patch) => {
            onSaved(patch);
            setProfileAuditNonce((n) => n + 1);
          }}
        />
      ) : null}
      {declineOpen ? (
        <DeclineApplicationDialog
          name={driver.full_name ? displayPersonName(driver.full_name) : "This Applicant"}
          busy={declining}
          onCancel={() => { if (!declining) setDeclineOpen(false); }}
          onConfirm={(reason) => { void confirmDecline(reason); }}
        />
      ) : null}
      {closeOpen ? (
        <CloseApplicationDialog
          busy={closeBusy}
          onCancel={() => { if (!closeBusy) setCloseOpen(false); }}
          onConfirm={(reason, notes) => {
            if (!onCloseApplication) return;
            setCloseBusy(true);
            void onCloseApplication(reason, notes)
              .then((ok) => { if (ok) setCloseOpen(false); })
              .finally(() => setCloseBusy(false));
          }}
        />
      ) : null}

      {pickupPaymentOpen ? <PickupPaymentDialog busy={evidenceSaving} onClose={() => setPickupPaymentOpen(false)} onConfirm={confirmPickupPayment} /> : null}

      {activateOpen ? (
        <ActivateRentalDialog
          driver={driver}
          vehicles={vehicles}
          isOwner={isOwner}
          renderEvidence={renderChecklistEvidence}
          evidence={evidencePresentation}
          evidenceItems={evidenceItems}
          onRun={(target) => { setActivateOpen(false); runTarget(target); }}
          onClose={() => setActivateOpen(false)}
          onActivated={() => {
            setActivateOpen(false);
            void clearReservation({ data: { applicationId: driver.id } }).catch(() => undefined);
            // activate_rental_tx already set the stage in the same transaction;
            // only refresh the screen — no second browser write.
            onRentalStarted?.();
          }}
        />
      ) : null}

      {reserveOpen ? (
        <ReserveCarDialog
          open={reserveOpen}
          onOpenChange={setReserveOpen}
          applicationId={driver.id}
          driverName={driver.full_name}
          onSaved={() => {
            setHasReservation(true);
            setReadinessNonce((n) => n + 1);
            onReserved?.();
          }}
        />
      ) : null}
      <ReleaseReservationFeeDialog
        open={releaseFeeOpen}
        driverName={driver.full_name ?? null}
        busy={releasingFee}
        onOpenChange={(open) => { if (!releasingFee) setReleaseFeeOpen(open); }}
        onConfirm={() => {
          if (releasingFee) return;
          setReleasingFee(true);
          void releaseFee({ data: { applicationId: driver.id } })
            .then(() => {
              toast.success("Hold Released");
              setReleaseFeeOpen(false);
              setReadinessNonce((n) => n + 1);
            })
            .catch((e) => toast.error(e instanceof Error ? e.message : "Could Not Release The Hold"))
            .finally(() => setReleasingFee(false));
        }}
      />
      {bookPickupOpen ? (
        <ReserveCarDialog
          open={bookPickupOpen}
          onOpenChange={setBookPickupOpen}
          applicationId={driver.id}
          driverName={driver.full_name}
          intent="book_pickup"
          defaultVehicleId={pickupGap?.vehicleId ?? driver.vehicle_id ?? null}
          defaultPickupDate={pickupGap?.startDate ?? (driver as { contract_start_date?: string | null }).contract_start_date ?? null}
          onSaved={() => {
            setHasReservation(true);
            setPickupGap((g) => (g ? { ...g, show: false, openRental: true } : g));
            setReadinessNonce((n) => n + 1);
            onReserved?.();
          }}
        />
      ) : null}
      {pickupLinkOpen ? (
        <PickupLinkDialog
          open={pickupLinkOpen}
          onOpenChange={setPickupLinkOpen}
          applicationId={driver.id}
          driverName={driver.full_name}
        />
      ) : null}
    </div>
  );
}

function PickupPaymentDialog({ busy, onClose, onConfirm }: { busy: boolean; onClose: () => void; onConfirm: (method: string, amount: string) => void }) {
  const [method, setMethod] = useState<string>("Cash");
  const [amount, setAmount] = useState("");
  const valid = pickupAmountCents(amount) !== null;
  return <Dialog open onOpenChange={(open) => { if (!open && !busy) onClose(); }}>
    <DialogContent className="sm:max-w-md">
      <DialogHeader><DialogTitle>Confirm Pickup Payment</DialogTitle></DialogHeader>
      <div className="space-y-4 text-sm">
        <p className="text-muted-foreground">Record payment already received. This does not create a charge or start the rental.</p>
        <label className="block space-y-1.5"><span className="font-medium">Payment Method</span>
          <Select value={method} onValueChange={setMethod}><SelectTrigger className="w-full bg-white"><SelectValue /></SelectTrigger><SelectContent>{PICKUP_PAYMENT_METHODS.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select>
        </label>
        <label className="block space-y-1.5"><span className="font-medium">Amount Received</span><div className="flex items-center gap-2"><span>$</span><input autoFocus inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" className="h-10 min-w-0 flex-1 rounded-md border border-input bg-white px-3 text-sm" aria-label="Amount Received" /></div></label>
      </div>
      <DialogFooter><Button type="button" variant="outline" onClick={onClose} disabled={busy}>Cancel</Button><Button type="button" disabled={!valid || busy} onClick={() => onConfirm(method, amount)}>{busy ? "Saving…" : "Confirm Payment"}</Button></DialogFooter>
    </DialogContent>
  </Dialog>;
}

function Row2({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="text-[#9A9AA3]">{label}</dt>
      <dd className="font-medium text-[#111114] text-right truncate max-w-[180px]">
        {value ?? "—"}
      </dd>
    </div>
  );
}
function QuickAction({
  icon: Icon,
  label,
  onClick,
}: {
  icon: any;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="w-full flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[12px] text-[#111114] hover:bg-[#FAFAFB] transition-colors text-left"
    >
      <Icon className="w-3.5 h-3.5 text-[#55555E]" strokeWidth={1.75} />
      {label}
    </button>
  );
}
function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div>
      <MicroLabel>{label}</MicroLabel>
      <div className="mt-1 text-[13px] font-medium text-[#111114] truncate">{value ?? "—"}</div>
    </div>
  );
}
function ReqRow({ ok, label }: { ok: boolean; label: string }) {
  return (
    <li
      className={`flex items-center gap-2 rounded-md border px-3 py-2 text-[12px] ${
        ok
          ? "border-[#EDEDF0] bg-[#FAFAFB] text-[#111114]"
          : "border-[#EDEDF0] bg-white text-[#55555E]"
      }`}
    >
      <span
        className={`h-4 w-4 rounded-full grid place-items-center ${ok ? "text-white" : "bg-[#F4F4F6] text-[#9A9AA3]"}`}
        style={ok ? { backgroundColor: STATUS_COLORS.green } : undefined}
      >
        {ok ? (
          <Check className="w-2.5 h-2.5" strokeWidth={3} />
        ) : (
          <span className="text-[8px]">·</span>
        )}
      </span>
      {label}
    </li>
  );
}

/** Application tab card. Manager+ edits; everyone else sees the same fields read-only. */
export function ReferenceContactCard({
  values,
  canEdit,
  onSave,
}: {
  values: Partial<Record<(typeof CONTACT_PEOPLE_FIELDS)[number], string | null>>;
  canEdit: boolean;
  onSave: (key: (typeof CONTACT_PEOPLE_FIELDS)[number], value: string | null) => EditableSaveResult;
}) {
  return (
    <Card title="Reference And Emergency Contact" icon={<UserIcon className="w-4 h-4" />}>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {CONTACT_PEOPLE_FIELDS.map((k) =>
          canEdit ? (
            <TxtField
              key={k}
              label={CONTACT_PEOPLE_LABELS[k]}
              value={values[k] ?? null}
              onSave={(v) => {
                const next = v && (k === "reference_phone" || k === "emergency_contact_phone") ? formatUsPhoneInput(v) : v;
                return onSave(k, next);
              }}
            />
          ) : (
            <Field key={k} label={CONTACT_PEOPLE_LABELS[k]} value={values[k] ?? null} />
          ),
        )}
      </div>
      <p className="mt-3 text-[11px] text-muted-foreground">Optional. Checked against the Blacklist: a blacklisted person listed here (by name or phone) is flagged for an Admin to review.</p>
    </Card>
  );
}

function Card({
  title,
  icon,
  children,
}: {
  title: string;
  icon?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border bg-white shadow-[0_1px_0_rgba(0,0,0,0.02)]">
      <div className="px-4 py-3 border-b border-border flex items-center gap-2">
        {icon && <span className="text-muted-foreground">{icon}</span>}
        <div className="text-sm font-semibold">{title}</div>
      </div>
      <div className="p-4">{children}</div>
    </div>
  );
}

function StatCard({
  icon,
  label,
  value,
  hint,
  hintTone,
  muted,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  hint?: string;
  hintTone?: "good" | "warn";
  muted?: boolean;
}) {
  return (
    <div className="rounded-xl border border-border bg-white p-5">
      <div className="flex items-center gap-2 text-[11px] tracking-wider text-muted-foreground">
        {icon}
        <span>{label}</span>
      </div>
      <div
        className={`mt-2 text-lg font-semibold truncate ${muted ? "text-muted-foreground" : ""}`}
      >
        {value}
      </div>
      {hint && (
        <div
          className={`mt-1 text-[11px] ${hintTone === "good" ? "text-[#1F7F36]" : "text-[#946800]"}`}
        >
          {hint}
        </div>
      )}
    </div>
  );
}

function SidebarStat({
  icon,
  label,
  value,
  tone,
  muted,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  tone?: "good" | "warn";
  muted?: boolean;
}) {
  const toneCls = tone === "good" ? "text-[#1F7F36]" : tone === "warn" ? "text-[#946800]" : "";
  return (
    <div className="flex items-center justify-between gap-3">
      <dt className="inline-flex items-center gap-2 text-xs text-muted-foreground">
        <span className="text-muted-foreground">{icon}</span>
        {label}
      </dt>
      <dd
        className={`text-xs font-medium text-right truncate ${muted ? "text-muted-foreground" : toneCls || "text-foreground"}`}
      >
        {value}
      </dd>
    </div>
  );
}

/**
 * The AI second opinion, read-only.
 *
 * Re-scoring used to write ai_score, ai_tier, ai_flags and ai_summary back to
 * the applications row from here, on the staff member's own session. It was a
 * duplicate — runScoring has already persisted exactly those values server-side
 * by the time the call returns — and it was a second write path into columns
 * whose whole point is that nothing reaches them without passing the
 * assessment guard. The fresh result is now held locally for display and the
 * database copy is the server's alone.
 */
function AISnapshotCard({ driver }: { driver: Application }) {
  const [busy, setBusy] = useState(false);
  const [fresh, setFresh] = useState<{
    score: number;
    tier: string;
    flags: string[];
    summary: string;
  } | null>(null);
  const rescore = useServerFn(scoreApplication);
  const storedFlags = Array.isArray(driver.ai_flags) ? (driver.ai_flags as string[]) : [];
  const flags = fresh ? fresh.flags : storedFlags;
  const summary = fresh ? fresh.summary : driver.ai_summary;
  const scoredAt = fresh ? new Date() : driver.scored_at ? new Date(driver.scored_at) : null;
  const score = fresh ? fresh.score : typeof driver.ai_score === "number" ? driver.ai_score : null;
  const tier = fresh ? fresh.tier : (driver.ai_tier as string | null | undefined);
  const tierFill =
    tier === "hot"
      ? "bg-[#D03020] text-white"
      : tier === "warm"
        ? "bg-[#FFCC33] text-[#111114]"
        : tier === "cold"
          ? "bg-[#55555E] text-white"
          : "bg-[#F4F4F6] text-[#55555E]";
  async function run() {
    setBusy(true);
    try {
      const res = await rescore({ data: { id: driver.id } });
      if (res && (res as any).ok !== false) {
        const r = res as any;
        setFresh({
          score: r.score,
          tier: r.tier,
          flags: Array.isArray(r.flags) ? r.flags : [],
          summary: typeof r.summary === "string" ? r.summary : "",
        });
        toast.success(`AI scored: ${r.tier} (${r.score})`);
      } else {
        toast.error(`Scoring failed: ${(res as any)?.error ?? "unknown"}`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Scoring failed");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="rounded-xl border border-[#EDEDF0] bg-white px-4 py-3 flex items-center gap-4">
      <div className="shrink-0 flex items-center gap-2.5">
        <span
          className={`h-8 w-8 rounded-full ${tierFill} grid place-items-center text-[11px] font-bold tabular-nums`}
        >
          {score ?? "—"}
        </span>
        <div className="leading-tight">
          <div className="text-[10px] font-semibold tracking-[0.12em] text-[#9A9AA3]">
            AI Score
          </div>
          <div className="text-[12px] font-semibold text-[#111114] ">
            {tier ?? "Unscored"}
          </div>
        </div>
      </div>
      <div className="min-w-0 flex-1 flex items-center gap-2">
        <Sparkles className="w-3.5 h-3.5 text-[#D03020] shrink-0" />
        <p className="text-[12px] text-[#55555E] leading-snug truncate">
          {summary ||
            "Not yet scored. Run the AI review to grade trips, rating, license, and screenshots."}
        </p>
        {flags.length > 0 && (
          <span className={`shrink-0 inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded border ${DANGER_BADGE_BORDERED}`}>
            <AlertTriangle className="w-3 h-3" /> {flags.length}
          </span>
        )}
      </div>
      <div className="shrink-0 flex items-center gap-2">
        {scoredAt && (
          <span className="hidden sm:block text-[11px] text-[#9A9AA3]">
            {fmtDate(scoredAt)}
          </span>
        )}
        <button
          onClick={run}
          disabled={busy}
          className="inline-flex items-center gap-1 text-[12px] px-2.5 py-1 rounded-md border border-[#EDEDF0] bg-white hover:bg-[#FAFAFB] disabled:opacity-60 transition-colors"
        >
          <Sparkles className="w-3.5 h-3.5" /> {busy ? "Scoring…" : tier ? "Re-score" : "Score"}
        </button>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="mt-4">
      <div className="text-[11px] tracking-wider text-muted-foreground mb-2">{title}</div>
      <div className="grid grid-cols-2 gap-3 text-sm">{children}</div>
    </div>
  );
}
function Field({ label, value }: { label: string; value: any }) {
  return (
    <div className="bg-soft rounded-md px-3 py-2">
      <div className="text-[10px] tracking-wider text-muted-foreground">{label}</div>
      <div className="text-sm">{value ?? "—"}</div>
    </div>
  );
}
function SelField({
  label,
  value,
  options,
  labels,
  disabledValues,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  labels?: Record<string, string>;
  disabledValues?: string[];
  onChange: (v: string) => void;
}) {
  return (
    <div className="bg-soft rounded-md px-3 py-2">
      <div className="text-[10px] tracking-wider text-muted-foreground mb-1">{label}</div>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger className="h-8 bg-white text-foreground" aria-label={label}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {options.map((o) => (
            <SelectItem key={o} value={o} disabled={disabledValues?.includes(o)}>
              {labels?.[o] ?? enumDisplayLabel(o)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
type EditableSaveResult = void | boolean | Promise<void | boolean>;
type EditableSaveState = "idle" | "saving" | "saved" | "error";

/** One save path for profile fields: explicit Save or click-away, with a real result. */
function useEditableField<T>(onSave: (value: T | null) => EditableSaveResult, parse: (raw: string) => T | null) {
  const inputRef = useRef<HTMLInputElement>(null);
  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const [dirty, setDirty] = useState(false);
  const [state, setState] = useState<EditableSaveState>("idle");

  async function save() {
    if (!dirtyRef.current || savingRef.current || !inputRef.current) return;
    savingRef.current = true;
    setState("saving");
    try {
      const result = await onSave(parse(inputRef.current.value));
      if (result === false) {
        setState("error");
        return;
      }
      dirtyRef.current = false;
      setDirty(false);
      setState("saved");
    } catch {
      setState("error");
    } finally {
      savingRef.current = false;
    }
  }

  return {
    inputRef,
    dirty,
    state,
    save,
    changed: () => {
      dirtyRef.current = true;
      setDirty(true);
      setState("idle");
    },
  };
}

function EditableField({
  label,
  value,
  type,
  onSave,
  parse,
}: {
  label: string;
  value: string | number | null;
  type: "text" | "number" | "date";
  onSave: (value: any) => EditableSaveResult;
  parse: (raw: string) => any;
}) {
  const field = useEditableField(onSave, parse);
  return (
    <div className="bg-soft rounded-md px-3 py-2">
      <div className="text-[10px] tracking-wider text-muted-foreground mb-1">{label}</div>
      <div className="flex min-w-0 items-center gap-2">
        <input
          ref={field.inputRef}
          type={type}
          aria-label={label}
          defaultValue={value ?? ""}
          disabled={field.state === "saving"}
          onChange={field.changed}
          onBlur={() => void field.save()}
          onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); }}
          className="min-w-0 flex-1 bg-white border border-border rounded-md px-2 py-1 text-sm disabled:opacity-60"
        />
        {field.dirty ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 shrink-0 px-2.5 text-[11px]"
            disabled={field.state === "saving"}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void field.save()}
          >
            {field.state === "saving" ? "Saving…" : "Save"}
          </Button>
        ) : null}
      </div>
      {field.state === "saved" ? <div role="status" className="mt-1 text-[11px] text-success">Saved</div> : null}
      {field.state === "error" ? <div role="status" className="mt-1 text-[11px] text-destructive">Not Saved</div> : null}
    </div>
  );
}

function NumField({ label, value, onSave }: { label: string; value: number | null; onSave: (v: number | null) => EditableSaveResult }) {
  return <EditableField label={label} value={value} type="number" onSave={onSave} parse={(raw) => raw === "" ? null : Number(raw)} />;
}

function TxtField({ label, value, onSave }: { label: string; value: string | null; onSave: (v: string | null) => EditableSaveResult }) {
  return <EditableField label={label} value={value} type="text" onSave={onSave} parse={(raw) => raw.trim() || null} />;
}

function DateField({ label, value, onSave }: { label: string; value: string | null; onSave: (v: string | null) => EditableSaveResult }) {
  return <EditableField label={label} value={value} type="date" onSave={onSave} parse={(raw) => raw || null} />;
}

/** How the applicant's duration band reads to a person. */
const DURATION_LABEL: Record<string, string> = {
  // Current vocabulary.
  "1_month": "1 month",
  "2_months": "2 months",
  "3_months": "3 months",
  "4plus_months": "4+ months",
  not_sure: "a period they weren't sure of yet",
  // Historical. Applications answered before the options changed still read
  // the way the applicant meant them; nothing was rewritten.
  "1-2_weeks": "1–2 weeks",
  "3-4_weeks": "3–4 weeks",
  "1-2_months": "1–2 months",
  "2plus_months": "2+ months",
  ongoing: "an open-ended period",
};

function VehiclePicker({
  vehicles,
  value,
  onChange,
}: {
  vehicles: Vehicle[];
  value: string | null;
  onChange: (id: string | null) => void;
}) {
  return (
    <VehicleCombobox
      vehicles={vehicles as any}
      value={value}
      onChange={onChange}
      placeholder="Assign Vehicle"
      noneLabel="— None —"
      aria-label="Assign Vehicle"
      photoColumns
    />
  );
}


function ReissueLinkAction({ applicationId }: { applicationId: string }) {
  const reissue = useServerFn(reissueApplicantLink);
  const { confirmContact } = useDnc();
  const [busy, setBusy] = useState(false);
  return (
    <DropdownMenuItem
      title="Copy A Fresh Application Link (Older Links Are Revoked)"
      aria-label="Copy A Fresh Application Link"
      onSelect={async (e) => {
        e.preventDefault();
        if (busy) return;
        if (!(await confirmContact({ applicationId }, "Copy An Application Link To Send"))) return;
        setBusy(true);
        try {
          const res = await reissue({ data: { id: applicationId } });
          forgetCardOnFileLink(applicationId);
          await navigator.clipboard.writeText(res.url).catch(() => {});
          toast.success(
            res.revoked
              ? `New link copied. ${res.revoked} older ${res.revoked === 1 ? "link" : "links"} revoked.`
              : "New link copied.",
          );
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Could not reissue the link");
        } finally {
          setBusy(false);
        }
      }}
    >
      <LinkIcon className="w-4 h-4 mr-2" /> {busy ? "Reissuing…" : "Copy Link"}
    </DropdownMenuItem>
  );
}

const cardLinkCache = new Map<string, CachedCardLink>();
const cardLinkPending = new Map<string, Promise<CachedCardLink>>();
const cardLinkListeners = new Set<() => void>();

function notifyCardLinks() {
  for (const listener of cardLinkListeners) listener();
}

function forgetCardOnFileLink(applicationId: string) {
  forgetCachedCardLink(cardLinkCache, applicationId);
  cardLinkPending.delete(applicationId);
  notifyCardLinks();
}

function useCardOnFileLink(applicationId: string) {
  const issue = useServerFn(issueCardOnFileLink);
  const [, setTick] = useState(0);
  useEffect(() => {
    const listener = () => setTick((tick) => tick + 1);
    cardLinkListeners.add(listener);
    return () => {
      cardLinkListeners.delete(listener);
    };
  }, []);
  const ensure = useCallback(() => {
    const cached = readCachedCardLink(cardLinkCache, applicationId);
    if (cached) return Promise.resolve(cached);
    const pending = cardLinkPending.get(applicationId);
    if (pending) return pending;
    const next = issue({ data: { applicationId } })
      .then((res) => {
        if (typeof res.expiresAt !== "number" || !cardLinkFresh(res.expiresAt)) {
          forgetCardOnFileLink(applicationId);
          throw new Error("Could not prepare the card link.");
        }
        const entry = {
          link: publicAppUrl(res.path),
          expiresAt: res.expiresAt,
        };
        rememberCachedCardLink(cardLinkCache, applicationId, entry);
        cardLinkPending.delete(applicationId);
        notifyCardLinks();
        return entry;
      })
      .catch((error: unknown) => {
        forgetCardOnFileLink(applicationId);
        throw error;
      });
    cardLinkPending.set(applicationId, next);
    return next;
  }, [applicationId, issue]);
  return { ensure, cached: readCachedCardLink(cardLinkCache, applicationId) };
}

function cardLinkText(ensure: () => Promise<CachedCardLink>) {
  return () => ensure().then((entry) => entry.link);
}

/**
 * Copy starts in the click turn. The link is minted inside the clipboard item,
 * so Safari still treats the write as part of the gesture.
 */
function copyCardLink(ensureLink: () => Promise<string>, success: string, failure: (e: unknown) => string = () => "Failed to copy link") {
  const clipboard = navigator.clipboard;
  const writeText = () =>
    ensureLink()
      .then((link) => clipboard.writeText(link))
      .then(() => toast.success(success))
      .catch((e) => toast.error(failure(e)));
  if (!clipboard?.write || typeof ClipboardItem === "undefined") {
    writeText();
    return;
  }
  void clipboard
    .write([
      new ClipboardItem({
        "text/plain": ensureLink().then((link) => new Blob([link], { type: "text/plain" })),
      }),
    ])
    .then(() => toast.success(success))
    .catch(() => writeText());
}

/** Open the window in the click turn, then navigate once the link exists. */
function previewCardLink(ensureLink: () => Promise<string>) {
  const opened = window.open("", "_blank");
  if (!opened) {
    toast.error("Failed to prepare the link");
    return;
  }
  opened.opener = null;
  void ensureLink()
    .then((link) => {
      opened.location.href = link;
    })
    .catch(() => {
      opened.close();
      toast.error("Failed to prepare the link");
    });
}

const handoffItemClass =
  "relative flex cursor-pointer select-none items-center rounded-sm px-2 py-1.5 text-sm outline-none bg-white text-foreground hover:bg-muted [&>svg]:size-4 [&>svg]:shrink-0";

function CardOnFileActions({ driver, onUpdate, canIssue }: { driver: any; onUpdate: (p: any) => void; canIssue: boolean }) {
  const { ensure: ensureLink, cached } = useCardOnFileLink(driver.id);
  const feeLink = useServerFn(staffReservationFeeLink);
  const { confirmContact } = useDnc();
  const dncWho = { applicationId: driver.id, phone: driver.phone, email: driver.email };
  // One server call per click, shared by the clipboard item and its fallback.
  async function copyReservationFeeLink() {
    if (!(await confirmContact(dncWho, "Copy A Reservation Fee Link To Send"))) return;
    let pending: Promise<string> | null = null;
    const ensure = () => (pending ??= feeLink({ data: { applicationId: driver.id } }).then((r) => r.url));
    copyCardLink(ensure, "Reservation Fee link copied. Nothing was sent to the renter.", (e) =>
      e instanceof Error && e.message && e.message.length < 140 ? e.message : "Could not create the Reservation Fee link",
    );
  }
  const hasCard = !!driver.card_last4;
  const [chargeOpen, setChargeOpen] = useState(false);
  const [preparing, setPreparing] = useState(false);
  const ready = cached && cardLinkFresh(cached.expiresAt) ? cached : null;
  const canHandoff = !!(driver.phone || driver.email);

  async function copyLink() {
    if (!(await confirmContact(dncWho, "Copy A Card-On-File Link To Send"))) return;
    copyCardLink(cardLinkText(ensureLink), "Card-on-file link copied");
  }

  function prepare(event: Event) {
    event.preventDefault();
    if (preparing || ready) return;
    setPreparing(true);
    void ensureLink()
      .catch(() => toast.error("Failed to prepare the link"))
      .finally(() => setPreparing(false));
  }

  async function remove() {
    if (!confirm("Remove card on file?")) return;
    try {
      const res = await removeCardOnFile({
        data: { applicationId: driver.id, environment: getStripeEnvironment() },
      });
      if ("error" in res) throw new Error(res.error);
      onUpdate({
        stripe_payment_method_id: null,
        card_brand: null,
        card_last4: null,
        card_exp_month: null,
        card_exp_year: null,
        card_on_file_at: null,
      });
      toast.success("Card removed");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to remove card");
    }
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger title="Card On File" aria-label="Card On File" className="w-full inline-flex items-center rounded-sm px-2 py-1.5 text-sm outline-none text-[#111114] hover:bg-[#F4F4F6] focus:bg-[#F4F4F6] transition-colors cursor-pointer">
          <CreditCard className="w-4 h-4 mr-2" />
          {hasCard ? `Card ····${driver.card_last4}` : "Payment Card"}
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {hasCard && (
            <DropdownMenuItem onClick={() => setChargeOpen(true)}>
              <CreditCard className="w-4 h-4 mr-2" /> Charge Card…
            </DropdownMenuItem>
          )}
          {canIssue ? (
            <>
              <DropdownMenuItem onClick={copyLink}>
                <Copy className="w-4 h-4 mr-2" /> Copy Card-On-File Link
              </DropdownMenuItem>
              <DropdownMenuItem onClick={copyReservationFeeLink} title="The $50 Reservation Fee checkout for the latest signed agreement. Copies the link only; nothing is sent.">
                <Copy className="w-4 h-4 mr-2" /> Copy Reservation Fee Link
              </DropdownMenuItem>
              {canHandoff && !ready && (
                <DropdownMenuItem onSelect={prepare} disabled={preparing}>
                  <LinkIcon className="w-4 h-4 mr-2" /> {preparing ? "Preparing Link…" : "Prepare Link"}
                </DropdownMenuItem>
              )}
              {ready && driver.phone && (
                <a href={cardTextHref(driver.phone, ready.link)} className={handoffItemClass}>
                  <MessageSquare className="w-4 h-4 mr-2" /> Text Link To Driver
                </a>
              )}
              {ready && driver.email && (
                <a href={cardEmailHref(driver.email, ready.link)} className={handoffItemClass}>
                  <Mail className="w-4 h-4 mr-2" /> Email Link To Driver
                </a>
              )}
            </>
          ) : (
            <DropdownMenuItem disabled>Manager Required</DropdownMenuItem>
          )}
          {hasCard && (
            <DropdownMenuItem className="text-real-red focus:text-real-red" onClick={remove}>
              <Trash2 className="w-4 h-4 mr-2" /> Remove Card
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {chargeOpen && <ChargeCardDialog driver={driver} onClose={() => setChargeOpen(false)} />}
    </>
  );
}

function ChargeCardDialog({ driver, onClose }: { driver: any; onClose: () => void }) {
  const [amount, setAmount] = useState<string>("");
  const [reason, setReason] = useState<ChargeReason>("rent");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [rentalId, setRentalId] = useState<string | null>(null);

  useEffect(() => {
    supabase
      .from("rentals")
      .select("id")
      .eq("application_id", driver.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => setRentalId((data?.id as string) ?? null));
  }, [driver.id]);

  async function submit() {
    const cents = Math.round(parseFloat(amount || "0") * 100);
    if (!rentalId) return toast.error("No active rental found for this driver");
    if (!Number.isFinite(cents) || cents < 50) return toast.error("Amount must be at least $0.50");
    setBusy(true);
    try {
      const res = await chargeCardOnRental({
        data: {
          rentalId,
          amountCents: cents,
          reason,
          note: note || undefined,
          environment: getStripeEnvironment(),
        },
      });
      if ("error" in res) throw new Error(res.error);
      // Only a charge Stripe reports as succeeded is Paid. Anything else (for example the card
      // needs the driver's authentication) stays Pending until the webhook settles it.
      if (res.status === "paid") toast.success(`Paid: $${(cents / 100).toFixed(2)} collected`);
      else
        toast.warning(
          `Charge of $${(cents / 100).toFixed(2)} submitted but not confirmed; Payments shows it as Processing. Don't charge again: check the payment in Stripe.`,
        );
      onClose();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Charge failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl max-w-md w-full p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-lg font-semibold mb-1">Charge Card On File</h2>
        <p className="text-xs text-muted-foreground mb-4">
          {driver.card_brand} ····{driver.card_last4} — {driver.full_name ? displayPersonName(driver.full_name) : ""}
        </p>
        {!rentalId && (
          <p className="text-xs text-real-red mb-3">No active rental linked to this driver.</p>
        )}
        <div className="space-y-3 text-sm">
          <label className="block text-xs">
            Amount (USD)
            <input
              type="number"
              step="0.01"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-full bg-soft rounded-md px-3 py-2 mt-1"
              placeholder="0.00"
              autoFocus
            />
          </label>
          <label className="block text-xs">
            Reason
            <Select value={reason} onValueChange={(v) => setReason(v as ChargeReason)}>
              <SelectTrigger className="bg-white text-foreground mt-1">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="rent">Rent</SelectItem>
                <SelectItem value="late_fee">Late Fee</SelectItem>
                <SelectItem value="toll">Toll</SelectItem>
                <SelectItem value="damage">Damage</SelectItem>
                <SelectItem value="cleaning">Cleaning</SelectItem>
                <SelectItem value="fuel">Fuel</SelectItem>
                <SelectItem value="other">Other</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <label className="block text-xs">
            Note (Optional)
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="w-full bg-soft rounded-md px-3 py-2 mt-1"
              placeholder="Toll from 3/12 SunPass"
            />
          </label>
        </div>
        <div className="mt-5 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-lg border border-border px-4 py-2 text-sm">
            Cancel
          </button>
          <button
            onClick={submit}
            disabled={busy || !rentalId}
            className="rounded-lg bg-real-red text-white px-4 py-2 text-sm disabled:opacity-50"
          >
            {busy ? "Charging…" : "Charge Card"}
          </button>
        </div>
      </div>
    </div>
  );
}

function AutopayActions({ driver }: { driver: any }) {
  const [rental, setRental] = useState<{
    id: string;
    status: string | null;
    autopay_active: boolean;
    stripe_subscription_id: string | null;
    weekly_rate: number | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  // Autopay On and Next Charge from the shared ledger (autopay-status.ts), the same as Bookings and Payments.
  const fetchAutopay = useServerFn(getRentalAutopayStatus);
  const [autopayStatus, setAutopayStatus] = useState<{ autopay: boolean; nextCharge: string | null } | null>(null);

  async function refresh() {
    const { data } = await supabase
      .from("rentals")
      .select("id, status, autopay_active, stripe_subscription_id, weekly_rate")
      .eq("application_id", driver.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    setRental((data as any) ?? null);
    setAutopayStatus(null);
    if ((data as any)?.id) {
      fetchAutopay({ data: { rentalId: (data as any).id } })
        .then((res) => setAutopayStatus(res ?? null))
        .catch(() => setAutopayStatus(null));
    }
  }
  useEffect(() => {
    refresh();
  }, [driver.id]);

  if (!rental) return null;
  // Stop is always offered while a subscription exists, even on a closed rental.
  const active = rental.autopay_active || !!rental.stripe_subscription_id;
  if (!active && rental.status !== "active") return null;
  if (!active && !RENTAL_AUTOPAY_START_ENABLED) {
    return (
      <span
        title={AUTOPAY_START_OFF_MESSAGE}
        className="inline-flex items-center gap-1.5 rounded-md border border-border bg-soft px-3 py-1.5 text-xs font-medium text-muted-foreground"
      >
        <Wallet className="w-3.5 h-3.5" />
        Autopay Off · Charge Weekly
      </span>
    );
  }

  async function toggle() {
    setBusy(true);
    try {
      const fn = active ? stopRentalAutopay : startRentalAutopay;
      const res = await fn({ data: { rentalId: rental!.id, environment: getStripeEnvironment() } });
      if ("error" in res) throw new Error(res.error);
      toast.success(active ? "Autopay stopped" : "Weekly autopay started");
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Autopay update failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <button
      onClick={toggle}
      disabled={busy}
      className={`inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-soft disabled:opacity-50 ${
        active ? "border-[#4CD964] bg-[rgba(76,217,100,0.14)] text-[#1F7F36]" : "border-border bg-white"
      }`}
    >
      <Wallet className="w-3.5 h-3.5" />
      {busy ? "Working…" : active ? profileAutopayLabel(autopayStatus) : "Start Autopay"}
    </button>
  );
}

/** The profile's Autopay button: "Autopay On · Dec 2" (same as the Bookings row), "Stop Autopay" for a subscription Stripe is not charging. */
function profileAutopayLabel(status: { autopay: boolean; nextCharge: string | null } | null): string {
  if (!status) return "Autopay On";
  return autopayRowLabel(status.autopay, status.nextCharge) ?? "Stop Autopay";
}

function CardOnFileCard({
  driver,
  onUpdate: _onUpdate,
  canIssue,
}: {
  driver: any;
  onUpdate: (p: any) => void;
  canIssue: boolean;
}) {
  const { ensure: ensureLink } = useCardOnFileLink(driver.id);
  const hasCard = !!driver.card_last4;
  return (
    <div className="rounded-xl border border-border bg-white p-5">
      <div className="flex items-center justify-between mb-3">
        <div className="text-[10px] tracking-wider text-muted-foreground">
          Card On File
        </div>
        {hasCard ? (
          <Badge
            variant="secondary"
            className="bg-[rgba(76,217,100,0.14)] text-[#1F7F36] hover:bg-[rgba(76,217,100,0.14)] text-[10px]"
          >
            Saved
          </Badge>
        ) : (
          <Badge
            variant="secondary"
            className="bg-[rgba(142,142,147,0.14)] text-[#636366] hover:bg-[rgba(142,142,147,0.14)] text-[10px]"
          >
            Not On File
          </Badge>
        )}
      </div>
      {hasCard ? (
        <div className="space-y-1.5 text-sm">
          <div className="font-medium">
            {driver.card_brand} ····{driver.card_last4}
          </div>
          {driver.card_exp_month && driver.card_exp_year && (
            <div className="text-xs text-muted-foreground">
              Expires {String(driver.card_exp_month).padStart(2, "0")}/
              {String(driver.card_exp_year).slice(-2)}
            </div>
          )}
          {driver.card_on_file_at && (
            <div className="text-xs text-muted-foreground">
              Saved {fmtDate(driver.card_on_file_at)}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Send this driver a secure link to save a card. No charge is made.
          </p>
          {canIssue ? (
            <div className="flex gap-1.5">
              <button
                onClick={() => copyCardLink(cardLinkText(ensureLink), "Link copied")}
                className="flex-1 h-7 text-xs rounded-md border border-border bg-white hover:bg-soft"
              >
                Copy Link
              </button>
              <button
                type="button"
                onClick={() => previewCardLink(cardLinkText(ensureLink))}
                className="flex-1 h-7 text-xs rounded-md border border-border bg-white hover:bg-soft inline-flex items-center justify-center"
              >
                Preview
              </button>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">Manager Required</p>
          )}
        </div>
      )}
    </div>
  );
}
const DOC_ITEMS: { key: "license" | "gig_screenshot" | "insurance" | "other"; label: string }[] = [
  { key: "license", label: "License Photo" },
  { key: "gig_screenshot", label: "Driving Profile Screenshot (Uber, Lyft, DoorDash, Etc.)" },
  { key: "insurance", label: "Insurance Information" },
  { key: "other", label: "Other (Specify Below)" },
];

function RequestDocumentsAction({
  driver,
  onUpdate,
}: {
  driver: Application;
  onUpdate: (patch: Partial<Application>) => void;
}) {
  const requestDocs = useServerFn(requestApplicationDocuments);
  const { confirmContact } = useDnc();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<Set<string>>(new Set());
  const [note, setNote] = useState("");
  const [sending, setSending] = useState(false);

  const sentAt = driver.doc_request_sent_at ? new Date(driver.doc_request_sent_at) : null;
  const hoursSince = sentAt ? (Date.now() - sentAt.getTime()) / 3600000 : Infinity;
  const canResend = hoursSince >= 24;

  function toggle(k: string) {
    setItems((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k);
      else next.add(k);
      return next;
    });
  }

  async function send() {
    if (items.size === 0) return toast.error("Select at least one item");
    if (!driver.email) return toast.error("No email on file for this applicant");
    if (!(await confirmContact({ applicationId: driver.id, phone: driver.phone, email: driver.email }, "Email A Document Request"))) return;
    setSending(true);
    try {
      const res: any = await requestDocs({
        data: {
          applicationId: driver.id,
          items: Array.from(items) as any,
          note: note.trim() || null,
        },
      });
      onUpdate({
        doc_request_sent_at: res.sent_at,
        requested_docs: res.items,
        doc_request_note: note.trim() || null,
      } as any);
      toast.success("Document request sent");
      setOpen(false);
      setItems(new Set());
      setNote("");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Failed to send");
    } finally {
      setSending(false);
    }
  }

  const requested = Array.isArray((driver as any).requested_docs)
    ? ((driver as any).requested_docs as string[])
    : [];

  return (
    <>
      <button
        onClick={() => setOpen(true)}
        disabled={!driver.email || (sentAt !== null && !canResend)}
        title={
          !driver.email
            ? "No Email on File"
            : sentAt && !canResend
              ? `Sent ${fmtDateTime(sentAt)} — can resend after 24h`
              : "Request Missing Documents"
        }
        className="w-full inline-flex items-center rounded-sm px-2 py-1.5 text-sm outline-none text-[#111114] hover:bg-[#F4F4F6] focus:bg-[#F4F4F6] transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
      >
        <FileText className="w-3.5 h-3.5" />
        {sentAt ? "Re-request Docs" : "Request Docs"}
      </button>

      {sentAt && (
        <span className="text-[10px] text-muted-foreground hidden md:inline">
          Sent {fmtDate(sentAt)} ({requested.length} items)
        </span>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Request Documents</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 py-2">
            <p className="text-xs text-muted-foreground">
              Select what's needed. We'll email {driver.email} with a checklist and a link back to
              their application.
            </p>
            {DOC_ITEMS.map((it) => (
              <label
                key={it.key}
                className="flex items-start gap-2.5 rounded-md border border-border p-2.5 cursor-pointer hover:bg-soft"
              >
                <Checkbox
                  checked={items.has(it.key)}
                  onCheckedChange={() => toggle(it.key)}
                  className="mt-0.5"
                />
                <span className="text-sm">{it.label}</span>
              </label>
            ))}
            <div>
              <div className="text-[10px] tracking-wider text-muted-foreground font-semibold mb-1.5">
                Note (optional)
              </div>
              <Textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Anything specific the applicant should know"
                rows={3}
                maxLength={500}
              />
            </div>
          </div>
          <DialogFooter>
            <button
              onClick={() => setOpen(false)}
              className="px-4 py-2 text-sm rounded-md border border-border hover:bg-soft"
            >
              Cancel
            </button>
            <button
              onClick={send}
              disabled={sending || items.size === 0}
              className="px-4 py-2 text-sm rounded-md bg-real-red text-white hover:opacity-90 disabled:opacity-50"
            >
              {sending ? "Sending…" : "Send Email"}
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Read-only: the same calculation the Drivers list uses, for one driver. */
function DerivedPayFields({ driverId }: { driverId: string }) {
  const [e, setE] = useState<PayCells | undefined>();
  const loadPay = useServerFn(getDriverPayStatuses);
  useEffect(() => { void loadPay({ data: { driverIds: [driverId] } }).then((i) => setE(i[driverId])).catch(() => setE(undefined)); }, [driverId, loadPay]);
  const { pay, dep } = payCells(e);
  return (
    <>
      <Field label="Deposit" value={dep.detail ? `${dep.text} · ${dep.detail}` : dep.text} />
      <Field label="Payment Status" value={pay} />
    </>
  );
}
