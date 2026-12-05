import { AppSelect } from "@/components/ui/app-select";
import { useNavigate } from "@tanstack/react-router";
import { rowOpenProps, ROW_OPEN_CLASS, rowNav } from "@/lib/row-click";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Car, Hourglass, MailCheck, MapPin, ShieldAlert, Tag as TagIcon, UserPlus } from "lucide-react";
import { WaitlistConflictDialog } from "./WaitlistConflictDialog";
import { WaitlistTagsDialog } from "./WaitlistTagsDialog";
import { DncBadge, useDnc } from "./DncGuard";
import { DncActionDialog } from "./DncControls";
import { MOVE_TO_DNC_LABEL, REMOVE_FROM_DNC_LABEL } from "@/lib/dnc";
import {
  listWaitlist,
  setCarsAvailable,
  notifyWaitlistTop,
  promoteToApplicant,
  setWaitlistTags,
  type WaitlistEntry,
} from "@/lib/waitlist.functions";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";
import { AdminTableScroll } from "./AdminTableScroll";
import { EmptyState, MicroLabel, ReadinessCell, SectionCard, StatusPill } from "./ui";
import type { FleetAvailability } from "@/lib/waitlist.functions";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { fmtDate } from "@/lib/date-format";
import { APPLICATION_RESUME_ENABLED } from "@/lib/application-resume-flag";
import { WAITLIST_AGING_ENABLED, failedWaitlistAging, type WaitlistAgingResult } from "@/lib/waitlist-aging";
import { getWaitlistAging } from "@/lib/waitlist-aging.functions";
import { WaitlistAging } from "./WaitlistAging";
import { filterWaitlistByTag, waitlistLocation } from "@/lib/waitlist-tags";

function readinessSort(entry: { readiness: { result: { state: string } | null } | null }): string {
  if (!entry.readiness) return "Not Started";
  const state = entry.readiness.result?.state;
  if (!state) return "—";
  return state.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function stageLabel(status: string | null): string {
  const raw = String(status ?? "").trim();
  if (!raw) return "—";
  return raw.replace(/[_-]+/g, " ").replace(/\b\w/g, (letter) => letter.toUpperCase());
}

// Waitlist back office.
//
// Public waitlist mode follows the real Available count unless staff set the
// optional override (0 on, a number above 0 off). Approved applicants go on
// an ordered queue when the count is 0. "Email the top N" is still the
// one-click follow-on for the marketing waitlist.

export function WaitlistPanel({
  canManage = false,
  onEntriesChange,
  onPromoted,
}: {
  /** Owner + Manager may edit staff tags; the server enforces the same boundary. */
  canManage?: boolean;
  /** Reports the live count of entries not yet promoted (for the Drivers filter). */
  onEntriesChange?: (n: number) => void;
  onPromoted?: () => void;
} = {}) {
  const navigate = useNavigate();
  const list = useServerFn(listWaitlist);
  const saveAvailability = useServerFn(setCarsAvailable);
  const notifyTop = useServerFn(notifyWaitlistTop);
  const promote = useServerFn(promoteToApplicant);
  const saveTags = useServerFn(setWaitlistTags);
  const loadAging = useServerFn(getWaitlistAging);
  const [aging, setAging] = useState<WaitlistAgingResult | null>(null);

  const [entries, setEntries] = useState<WaitlistEntry[] | null>(null);
  const [approvedQueue, setApprovedQueue] = useState<{ applicationId: string; fullName: string; status: string | null; addedAt: string; approvedAt: string | null; position: number }[]>([]);
  const [waitlistMode, setWaitlistMode] = useState(false);
  const [carsAvailable, setCarsAvailableState] = useState<number | null>(null);
  const [fleet, setFleet] = useState<FleetAvailability | null>(null);
  const [countInput, setCountInput] = useState("");
  const [saving, setSaving] = useState(false);
  const [notifyOpen, setNotifyOpen] = useState(false);
  const [notifyCount, setNotifyCount] = useState("5");
  const [promotingId, setPromotingId] = useState<string | null>(null);
  const [conflictIds, setConflictIds] = useState<Set<string>>(new Set());
  const [reviewId, setReviewId] = useState<string | null>(null);
  const [resumeLink, setResumeLink] = useState<{ href: string; name: string } | null>(null);
  const [tagsAvailable, setTagsAvailable] = useState(true);
  const [tagFilter, setTagFilter] = useState("");
  const [tagEditorId, setTagEditorId] = useState<string | null>(null);
  const [savingTags, setSavingTags] = useState(false);
  const { lookup: dncLookup } = useDnc();
  const [dncTarget, setDncTarget] = useState<{ mode: "add" | "remove"; entry: WaitlistEntry; dncId: string | null } | null>(null);

  const refresh = useCallback(async () => {
    setFleet(null); // Never leave a previous successful count visible after a failed refresh.
    setEntries(null); // Unknown readiness is not the last successful screening result.
    const r = await list();
    setEntries(r.entries);
    setApprovedQueue(r.approvedQueue ?? []);
    setWaitlistMode(r.waitlistMode === true);
    setCarsAvailableState(r.carsAvailable);
    setFleet(r.fleet);
    setTagsAvailable(r.tagsAvailable);
    onEntriesChange?.(r.entries.filter((e) => e.status !== "promoted").length);
    return r;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);

  useEffect(() => {
    refresh().catch((e) => toast.error(e?.message ?? "Could not load the waitlist."));
  }, [refresh]);

  useEffect(() => {
    if (WAITLIST_AGING_ENABLED !== true) return;
    let cancelled = false;
    loadAging()
      .then((result) => {
        if (!cancelled) setAging(result);
      })
      .catch(() => {
        if (!cancelled) setAging(failedWaitlistAging());
      });
    return () => {
      cancelled = true;
    };
  }, [loadAging]);

  const waitingCount = entries?.filter((e) => e.status === "waiting").length ?? 0;
  const availableTags = useMemo(() => {
    const unique = new Map<string, string>();
    for (const tag of (entries ?? []).flatMap((entry) => entry.tags)) {
      const key = tag.toLocaleLowerCase("en-US");
      if (!unique.has(key)) unique.set(key, tag);
    }
    return [...unique.values()].sort((a, b) => a.localeCompare(b));
  }, [entries]);
  const visibleEntries = useMemo(() => filterWaitlistByTag(entries ?? [], tagFilter), [entries, tagFilter]);
  const tagEditorEntry = entries?.find((entry) => entry.id === tagEditorId) ?? null;

  async function handleSave(clear: boolean) {
    setSaving(true);
    try {
      let next: number | null = null;
      if (!clear) {
        const raw = countInput.trim();
        const n = Number(raw);
        if (raw === "" || !Number.isInteger(n) || n < 0) {
          toast.error("Enter a whole number — 0 puts the site in waitlist mode.");
          return;
        }
        next = n;
      }
      const res = await saveAvailability({ data: { count: next } });
      if (!res.ok) throw new Error(res.error ?? "Could not save.");
      setCountInput("");
      const r = await refresh();
      if (next === 0) {
        toast.success("Waitlist mode is on — the site now collects waitlist signups.");
      } else if (next === null) {
        toast.success("Availability cleared — the site no longer shows a scarcity or waitlist message.");
      } else {
        toast.success(`Saved — ${next} ${next === 1 ? "car" : "cars"} available.`);
        // Coming back from empty is the moment somebody on the list should
        // hear about it, before the car is advertised anywhere else.
        if ((res.previous === 0 || res.previous === null) && r.waitingCount > 0) {
          setNotifyCount(String(Math.min(5, r.waitingCount)));
          setNotifyOpen(true);
        }
      }
    } catch (e: any) {
      toast.error(e?.message ?? "Could not save.");
    } finally {
      setSaving(false);
    }
  }

  async function handleNotify() {
    const n = Number(notifyCount);
    if (!Number.isInteger(n) || n < 1) {
      toast.error("Enter how many drivers to email.");
      return;
    }
    try {
      const res = await notifyTop({ data: { limit: n } });
      toast.success(
        res.notified === 1
          ? "Emailed the first driver on the list."
          : `Emailed the first ${res.notified} drivers on the list.`,
      );
      setNotifyOpen(false);
      await refresh();
    } catch (e: any) {
      toast.error(e?.message ?? "Could not send.");
    }
  }

  async function handlePromote(entry: WaitlistEntry) {
    setPromotingId(entry.id);
    setResumeLink(null);
    try {
      const res = await promote({ data: { entryId: entry.id } });
      if (!res.ok) {
        setResumeLink(null);
        if ("conflict" in res && res.conflict) {
          setConflictIds((s) => new Set(s).add(entry.id));
          toast.warning("Needs review: the email matches an existing driver but the phone differs. Use Review Conflict.");
          return;
        }
        throw new Error(res.error);
      }
      toast.success(`${entry.full_name} is now an applicant — you'll find them under New.`);
      if (APPLICATION_RESUME_ENABLED === true) {
        const { resumeLinkForPromotion } = await import("@/lib/application-resume");
        const link = resumeLinkForPromotion({ ok: res.ok, token: res.token, name: entry.full_name });
        setResumeLink(link?.href && link.name ? link : null);
      } else {
        setResumeLink(null);
      }
      await refresh();
      onPromoted?.();
    } catch (e: any) {
      setResumeLink(null);
      toast.error(e?.message ?? "Could not promote.");
    } finally {
      setPromotingId(null);
    }
  }

  async function handleSaveTags(tags: string[]) {
    if (!tagEditorId) return;
    setSavingTags(true);
    try {
      const result = await saveTags({ data: { entryId: tagEditorId, tags } });
      if (!result.ok) throw new Error(result.error);
      setEntries((current) => current?.map((entry) => entry.id === tagEditorId ? { ...entry, tags: result.ok ? result.tags : entry.tags } : entry) ?? current);
      toast.success("Waitlist tags saved.");
      setTagEditorId(null);
    } catch (e: any) {
      toast.error(e?.message ?? "Could not save tags.");
    } finally {
      setSavingTags(false);
    }
  }

  const statusTone = (s: string): "green" | "amber" =>
    s === "promoted" ? "green" : "amber";
  const statusLabel = (s: string) => (s === "waiting" ? "Waiting" : s === "notified" ? "Notified" : "Promoted");
  const approvedSort = useTableSort(approvedQueue, {
    applicant: { kind: "text", get: (row) => row.fullName },
    stage: { kind: "status", get: (row) => stageLabel(row.status) },
    added: { kind: "date", get: (row) => row.approvedAt || row.addedAt },
  });
  const interestSort = useTableSort(visibleEntries, {
    position: { kind: "number", firstDir: "desc", get: (row) => row.position },
    driver: { kind: "text", get: (row) => row.full_name },
    tags: { kind: "text", get: (row) => row.tags.join(", ") },
    start: { kind: "date", get: (row) => row.pickup_date },
    readiness: { kind: "status", get: (row) => readinessSort(row) },
    status: { kind: "status", get: (row) => statusLabel(row.status) },
    joined: { kind: "date", get: (row) => row.created_at },
  });

  async function copyResumeLink() {
    if (!resumeLink) return;
    try {
      await navigator.clipboard.writeText(resumeLink.href);
      toast.success("Link copied.");
    } catch {
      toast.error("Select the link and copy it.");
    }
  }

  return (
    <div className="space-y-4">
      {APPLICATION_RESUME_ENABLED === true && resumeLink?.href && resumeLink.name ? (
        <section className="rounded-xl border border-[#EDEDF0] bg-white px-5 py-4" aria-label={`Resume Link For ${resumeLink.name}`}>
          <div className="text-sm font-semibold text-[#111114]">Resume Link For {resumeLink.name}</div>
          <p className="mt-1 text-[13px] leading-snug text-[#55555E]">
            Promotion created this application for {resumeLink.name}. Copy this link and give it to them. This page does not send an email.
          </p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row sm:items-center">
            <input
              readOnly
              aria-label={`Resume Link For ${resumeLink.name}`}
              value={resumeLink.href}
              className="min-h-11 w-full rounded-lg border border-[#EDEDF0] bg-[#FAFAFB] px-3 text-sm text-[#111114]"
              onFocus={(e) => e.currentTarget.select()}
            />
            <button
              type="button"
              onClick={() => void copyResumeLink()}
              className="inline-flex min-h-11 shrink-0 items-center justify-center rounded-lg bg-[#D03020] px-4 text-sm font-semibold text-white hover:opacity-90"
            >
              Copy Link
            </button>
          </div>
        </section>
      ) : null}
      <SectionCard
        title="Cars Available"
        subtitle="Fleet counts come from your vehicles. The public override is optional and only changes what the website shows."
        icon={<Car className="w-4 h-4" strokeWidth={1.75} />}
        right={
          waitlistMode ? (
            <StatusPill tone="amber">Waitlist Mode</StatusPill>
          ) : carsAvailable != null && carsAvailable > 0 ? (
            <StatusPill tone="green">
              {carsAvailable} {carsAvailable === 1 ? "Car" : "Cars"} Available
            </StatusPill>
          ) : (
            <StatusPill tone="neutral">Taking Applications</StatusPill>
          )
        }
      >
        <div className="mb-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-[#EDEDF0] px-4 py-3">
            <MicroLabel>Fleet Available</MicroLabel>
            <div className="mt-1 text-xl font-semibold tabular-nums text-[#111114]">{fleet ? fleet.fleetAvailable : "—"}</div>
            <div className="text-[11px] leading-snug text-[#9A9AA3]">Vehicles with status Available. Same count as Overview.</div>
          </div>
          <div className="rounded-xl border border-[#EDEDF0] px-4 py-3">
            <MicroLabel>Ready To Rent Now</MicroLabel>
            <div className="mt-1 text-xl font-semibold tabular-nums text-[#111114]">{fleet ? fleet.rentalReady : "—"}</div>
            <div className="text-[11px] leading-snug text-[#9A9AA3]">Available cars with no active rental, a passed pre-delivery inspection, and identity, VIN and rate complete. Registration and insurance expiry are not counted yet.</div>
          </div>
          <div className="rounded-xl border border-[#EDEDF0] px-4 py-3">
            <MicroLabel>Public Availability Override</MicroLabel>
            <div className="mt-1 text-xl font-semibold tabular-nums text-[#111114]">{carsAvailable === null ? "Not Set" : carsAvailable}</div>
            <div className="text-[11px] leading-snug text-[#9A9AA3]">Optional manual number the website uses for scarcity and waitlist mode.</div>
          </div>
        </div>
        <div className="mb-2"><MicroLabel>Set Public Override</MicroLabel></div>
        <div className="flex flex-wrap items-center gap-3">
          <input
            type="number"
            min={0}
            inputMode="numeric"
            placeholder={carsAvailable === null ? "Not Set" : String(carsAvailable)}
            value={countInput}
            onChange={(e) => setCountInput(e.target.value)}
            className="w-28 rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-sm text-[#111114] outline-none focus:border-[#C7C7CC]"
          />
          <button
            type="button"
            onClick={() => handleSave(false)}
            disabled={saving}
            className="rounded-lg bg-[#D03020] px-4 py-2 text-xs font-semibold text-white transition hover:opacity-90 disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save"}
          </button>
          {carsAvailable !== null && (
            <button
              type="button"
              onClick={() => handleSave(true)}
              disabled={saving}
              className="rounded-lg border border-[#EDEDF0] px-3 py-2 text-xs font-medium text-[#55555E] transition hover:bg-[#FAFAFB] disabled:opacity-50"
            >
              Clear
            </button>
          )}
          <div className="ml-auto text-xs text-[#9A9AA3]">
            {waitingCount} {waitingCount === 1 ? "driver" : "drivers"} waiting
          </div>
        </div>
        <p className="mt-3 text-[11px] leading-snug text-[#9A9AA3]">
          {waitlistMode
            ? "Waitlist mode is on: city pages collect waitlist signups instead of applications, because no cars are Available" + (carsAvailable === 0 ? " (or the override is 0)." : ".")
            : "City pages are taking applications. Leave the override empty to follow the real Available count, set 0 to force the waitlist on, or set a number above 0 to force it off."}
          {" "}Approved applicants are told their waitlist position when that Automations switch is on.
        </p>
      </SectionCard>

      {WAITLIST_AGING_ENABLED === true ? <WaitlistAging result={aging} /> : null}

      <SectionCard
        title="Approved Waitlist"
        subtitle="First approved is first served. When no cars are Available, approved applicants are added here automatically and given a spot number."
        icon={<Hourglass className="w-4 h-4" strokeWidth={1.75} />}
        padded={false}
      >
        {approvedQueue.length === 0 ? (
          <div className="p-5">
            <EmptyState
              icon={<Hourglass className="w-6 h-6" strokeWidth={1.75} />}
              title="No Approved Applicants On The Waitlist"
              hint="When the last Available car is taken, approved applicants who are not already renting appear here in order."
            />
          </div>
        ) : (
          <AdminTableScroll>
            <table className="w-full text-left text-sm">
              <thead className="border-b border-border text-[11px] font-medium text-[#9A9AA3]">
                <tr>
                  <th className="px-5 py-3 w-16">#</th>
                  <SortableColumnHeader label="Applicant" className="px-5 py-3" {...approvedSort.header("applicant")} />
                  <SortableColumnHeader label="Stage" className="px-5 py-3" {...approvedSort.header("stage")} />
                  <SortableColumnHeader label="Approved / Added" className="px-5 py-3" {...approvedSort.header("added")} />
                </tr>
              </thead>
              <tbody>
                {approvedSort.rows.map((e) => (
                  <tr key={e.applicationId} className="border-b border-border last:border-0">
                    <td className="px-5 py-3 tabular-nums font-semibold text-[#111114]">#{e.position}</td>
                    <td className="px-5 py-3">
                      <div className="text-[13px] font-medium text-[#111114]">{e.fullName}</div>
                    </td>
                    <td className="px-5 py-3">
                      <StatusPill status={e.status ?? undefined}>{stageLabel(e.status)}</StatusPill>
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap text-[13px] text-[#55555E]">
                      {fmtDate(e.approvedAt || e.addedAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AdminTableScroll>
        )}
      </SectionCard>

      <SectionCard
        title="Interest Waitlist"
        subtitle="First joined is first served. Promote someone as soon as a car frees up. Email the top N is the one-click follow-on when a car opens."
        icon={<Hourglass className="w-4 h-4" strokeWidth={1.75} />}
        padded={false}
      >
        {entries === null ? (
          <div className="px-5 py-10 text-center text-[13px] text-[#9A9AA3]">Loading…</div>
        ) : entries.length === 0 ? (
          <div className="p-5">
            <EmptyState
              icon={<Hourglass className="w-6 h-6" strokeWidth={1.75} />}
              title="No Drivers On The Waitlist"
              hint="City pages add someone here when no cars are Available, or when the override is 0."
            />
          </div>
        ) : (
          <>
          <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-3">
            <TagIcon className="h-4 w-4 text-muted-foreground" strokeWidth={1.75} />
            <label htmlFor="waitlist-tag-filter" className="text-xs font-medium text-foreground">Filter By Tag</label>
            <AppSelect
              id="waitlist-tag-filter"
              value={tagFilter}
              onChange={(event) => setTagFilter(event.target.value)}
              disabled={!tagsAvailable || availableTags.length === 0}
              className="min-h-9 rounded-lg border border-border bg-white px-3 pr-9 text-xs text-foreground disabled:opacity-50"
            >
              <option value="">All Tags</option>
              {availableTags.map((tag) => <option key={tag} value={tag}>{tag}</option>)}
            </AppSelect>
            <span className="ml-auto text-xs text-muted-foreground">Showing {visibleEntries.length} Of {entries.length}</span>
            {!tagsAvailable ? (
              <p className="w-full text-xs text-amber-700">Tag storage is not connected yet. City display is available; no tags have been changed.</p>
            ) : null}
          </div>
          <AdminTableScroll>
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-[#EDEDF0] text-left">
                  <SortableColumnHeader label="Position" className="px-5 py-2.5" {...interestSort.header("position")} />
                  <SortableColumnHeader label="Driver" className="px-5 py-2.5" {...interestSort.header("driver")} />
                  <SortableColumnHeader label="Tags" className="px-5 py-2.5" {...interestSort.header("tags")} />
                  <SortableColumnHeader label="Wants To Start" className="px-5 py-2.5" {...interestSort.header("start")} />
                  <SortableColumnHeader label="Readiness" className="px-5 py-2.5" {...interestSort.header("readiness")} />
                  <SortableColumnHeader label="Status" className="px-5 py-2.5" {...interestSort.header("status")} />
                  <SortableColumnHeader label="Joined" className="px-5 py-2.5" {...interestSort.header("joined")} />
                  <th className="px-5 py-2.5"></th>
                </tr>
              </thead>
              <tbody>
                {visibleEntries.length === 0 ? (
                  <tr><td colSpan={8} className="p-5"><EmptyState title="No Matching Entries" hint="Clear the tag filter to see the full Waitlist." /></td></tr>
                ) : interestSort.rows.map((e) => (
                  <tr key={e.id} {...rowNav(navigate, e.promoted_application_id ? { tab: "drivers", id: e.promoted_application_id } : null, "border-b border-[#EDEDF0] last:border-0")}>
                    <td className="px-5 py-3 text-[13px] font-semibold text-[#111114]">
                      {e.position ?? "—"}
                    </td>
                    <td className="px-5 py-3">
                      <div className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium text-[#111114]">
                        <span>{e.full_name}</span>
                        <DncBadge entry={dncLookup({ waitlistId: e.id, applicationId: e.promoted_application_id, phone: e.phone, email: e.email })} />
                      </div>
                      <div className="text-[11px] text-[#9A9AA3]">
                        {e.email}
                        {e.phone ? ` · ${e.phone}` : ""}
                      </div>
                      <div className="mt-1 flex items-center gap-1 text-[11px] text-[#55555E]">
                        <MapPin className="h-3 w-3 shrink-0 text-[#9A9AA3]" strokeWidth={1.75} />
                        {waitlistLocation(e.city, e.state)}
                      </div>
                    </td>
                    <td className="px-5 py-3 align-top">
                      <div className="flex max-w-64 flex-wrap gap-1.5">
                        {!tagsAvailable ? <span className="text-[11px] text-[#9A9AA3]">Unavailable</span> : e.tags.length ? e.tags.map((tag) => (
                          <span key={tag} className="rounded-full bg-muted px-2.5 py-1 text-[11px] font-medium text-foreground">{tag}</span>
                        )) : <span className="text-[11px] text-[#9A9AA3]">No Tags</span>}
                      </div>
                      {canManage ? (
                        <button
                          type="button"
                          onClick={() => setTagEditorId(e.id)}
                          title="Edit staff tags"
                          className="mt-2 inline-flex min-h-8 items-center gap-1 rounded-lg border border-border bg-white px-2.5 text-[11px] font-medium text-foreground hover:bg-muted"
                        >
                          <TagIcon className="h-3 w-3" /> Edit Tags
                        </button>
                      ) : null}
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap text-[13px] text-[#55555E]">
                      {e.pickup_date ? fmtDate(e.pickup_date) : "—"}
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap">
                      <ReadinessCell
                        notStarted={!e.readiness}
                        result={e.readiness?.result}
                        docCount={e.readiness?.docCount ?? 0}
                      />
                    </td>
                    <td className="px-5 py-3">
                      <StatusPill tone={statusTone(e.status)}>{statusLabel(e.status)}</StatusPill>
                    </td>
                    <td className="px-5 py-3 whitespace-nowrap text-[13px] text-[#55555E]">
                      {fmtDate(e.created_at)}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {(() => {
                        const dnc = dncLookup({ waitlistId: e.id, applicationId: e.promoted_application_id, phone: e.phone, email: e.email });
                        if (dnc && (!canManage || dnc.waitlistId !== e.id)) return null;
                        return (
                          <button
                            type="button"
                            data-testid="waitlist-dnc"
                            onClick={(ev) => { ev.stopPropagation(); setDncTarget({ mode: dnc ? "remove" : "add", entry: e, dncId: dnc?.id ?? null }); }}
                            className="mb-1.5 block w-full text-right text-[11px] font-medium text-[#55555E] underline-offset-2 hover:text-[#111114] hover:underline"
                          >
                            {dnc ? REMOVE_FROM_DNC_LABEL : MOVE_TO_DNC_LABEL}
                          </button>
                        );
                      })()}
                      {e.status !== "promoted" && (conflictIds.has(e.id) || e.review_reason === "email_match_phone_differs") ? (
                        <button
                          type="button"
                          onClick={() => setReviewId(e.id)}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#D03020] px-3 py-1.5 text-xs font-medium text-[#D03020] transition hover:bg-[#D03020] hover:text-white"
                        >
                          <ShieldAlert className="h-3.5 w-3.5" strokeWidth={1.75} />
                          Review Conflict
                        </button>
                      ) : e.status !== "promoted" ? (
                        <button
                          type="button"
                          onClick={() => handlePromote(e)}
                          disabled={promotingId === e.id}
                          className="inline-flex items-center gap-1.5 rounded-lg border border-[#EDEDF0] px-3 py-1.5 text-xs font-medium text-[#111114] transition hover:border-[#D03020] hover:bg-[#D03020] hover:text-white disabled:opacity-50"
                        >
                          <UserPlus className="h-3.5 w-3.5" strokeWidth={1.75} />
                          {promotingId === e.id ? "Promoting…" : "Promote To Applicant"}
                        </button>
                      ) : (
                        <span className="text-[11px] text-[#9A9AA3]">
                          {e.promoted_application_id ? "In Drivers" : "—"}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </AdminTableScroll>
          </>
        )}
      </SectionCard>

      <WaitlistTagsDialog
        entry={tagEditorEntry}
        saving={savingTags}
        storageAvailable={tagsAvailable}
        onClose={() => setTagEditorId(null)}
        onSave={(tags) => void handleSaveTags(tags)}
      />

      <WaitlistConflictDialog
        entryId={reviewId}
        onClose={() => setReviewId(null)}
        onResolved={(_appId) => {
          const id = reviewId;
          if (id) setConflictIds((s) => { const n = new Set(s); n.delete(id); return n; });
          refresh().catch(() => {});
          onPromoted?.();
        }}
      />

      {dncTarget ? (
        <DncActionDialog
          mode={dncTarget.mode}
          target={{ waitlistId: dncTarget.entry.id, name: dncTarget.entry.full_name }}
          entryId={dncTarget.dncId}
          onClose={() => setDncTarget(null)}
        />
      ) : null}

      <Dialog open={notifyOpen} onOpenChange={setNotifyOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <MailCheck className="h-4 w-4 text-[#D03020]" strokeWidth={1.75} />
              A Car Just Opened Up
            </DialogTitle>
            <DialogDescription>
              Email the first drivers on the waitlist before the car is offered anywhere else. Each
              driver is marked as notified once their email goes out. Anyone on the DNC List is skipped.
            </DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-3 py-2">
            <label className="text-[13px] text-[#55555E]">How Many</label>
            <input
              type="number"
              min={1}
              max={50}
              inputMode="numeric"
              value={notifyCount}
              onChange={(e) => setNotifyCount(e.target.value)}
              className="w-20 rounded-lg border border-[#EDEDF0] px-3 py-2 text-sm outline-none focus:border-[#C7C7CC]"
            />
            <span className="text-[13px] text-[#9A9AA3]">
              of {waitingCount} waiting
            </span>
          </div>
          <DialogFooter>
            <button
              type="button"
              onClick={() => setNotifyOpen(false)}
              className="rounded-lg border border-[#EDEDF0] px-4 py-2 text-xs font-medium text-[#55555E] hover:bg-[#FAFAFB]"
            >
              Not Now
            </button>
            <button
              type="button"
              onClick={handleNotify}
              className="rounded-lg bg-[#D03020] px-4 py-2 text-xs font-semibold text-white hover:opacity-90"
            >
              Email Them
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
