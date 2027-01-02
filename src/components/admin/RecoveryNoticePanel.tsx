import { useCallback, useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Copy, ExternalLink } from "lucide-react";
import { VehicleRenterCell } from "./VehicleRenterCell";
import { StatusPill } from "./ui";
import { ModalShell, ModalHeader, ModalBody, ModalFooter, ModalButton, inputCls } from "./modal";
import { fmtDate } from "@/lib/date-format";
import { etToday } from "@/lib/money-rules";
import { formatRentalDuration } from "@/lib/rental-duration";
import { collectionBalance } from "@/lib/collections";
import {
  FINAL_NOTICE_DEFAULT_DAYS,
  NOTICE_STATUS_LABEL,
  NOTICE_STATUS_TONE,
  buildFinalNoticeText,
  defaultNoticeDueDate,
  groupRecovery,
  isMissingRepoRecoveryFee,
  latestNotice,
  noticeDisplayStatus,
  noticeLineLabel,
  noticeSync,
  recoveryTotal,
  snapshotRecoveryLines,
  type FinalNoticeRow,
  type RecoveryGroup,
} from "@/lib/recovery-final-notice";
import {
  addMissingRecoveryFee,
  listRecoveryNotices,
  recordFinalNotice,
  setFinalNoticeStatus,
  type RecoveryNoticesData,
} from "@/lib/final-notices.functions";
import { DatePickerInput } from "@/components/ui/date-picker-input";

const usd = (v: number) => `$${v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

type Item = RecoveryNoticesData["items"][number];

/**
 * Recovery: every renter whose rental ended with a balance, with the exact open Recovery lines,
 * the latest Final Notice, and whether the notice still matches Recovery to the penny.
 * Recording a notice never emails anyone: staff copy the generated text and send it themselves.
 */
export function RecoveryNoticePanel({
  canEdit,
  previewData = null,
  todayEt,
  onChanged,
}: {
  canEdit: boolean;
  previewData?: RecoveryNoticesData | null;
  todayEt?: string;
  onChanged?: () => void;
}) {
  const load = useServerFn(listRecoveryNotices);
  const [data, setData] = useState<RecoveryNoticesData | null>(previewData);
  const [failed, setFailed] = useState(false);
  const [noticeFor, setNoticeFor] = useState<RecoveryGroup<Item> | null>(null);
  const today = todayEt ?? etToday();

  const refresh = useCallback(() => {
    if (previewData) return;
    load()
      .then((d) => { setData(d); setFailed(false); })
      .catch(() => setFailed(true));
  }, [load, previewData]);
  useEffect(refresh, [refresh]);
  const changed = () => { refresh(); onChanged?.(); };

  const groups = useMemo(() => (data ? groupRecovery(data.items) : []), [data]);

  if (failed) return <p className="text-sm text-[#D03020]" data-testid="recovery-error">Could not load Recovery.</p>;
  if (!data) return <p className="text-sm text-muted-foreground">Loading Recovery…</p>;

  const rentals = new Map(data.rentals.map((r) => [r.id, r]));
  const vehicles = new Map(data.vehicles.map((v) => [v.id, v]));
  const renters = new Map(data.renters.map((a) => [a.id, a]));
  const total = recoveryTotal(data.items);

  return (
    <div className="space-y-4" data-testid="recovery-notice-panel">
      {groups.length === 0 ? <p className="text-sm text-muted-foreground">Nothing In Recovery</p> : null}

      <div className="space-y-3">
        {groups.map((g) => {
          const r = g.rentalId ? rentals.get(g.rentalId) ?? null : null;
          const vehicleId = g.vehicleId ?? r?.vehicle_id ?? null;
          const v = vehicleId ? vehicles.get(vehicleId) ?? null : null;
          const renter = renters.get(g.applicationId) ?? null;
          const name = renter?.full_name ?? "Renter";
          const notice = data.installed ? latestNotice(data.notices, g.applicationId, g.rentalId) : null;
          const status = noticeDisplayStatus({ notice, currentRecoveryTotal: g.total, todayEt: today });
          const sync = notice ? noticeSync(notice.notice_amount, g.total) : { state: "no_notice" as const };
          const missingFee = !!r && isMissingRepoRecoveryFee({
            rentalId: r.id,
            closeReason: r.close_reason,
            repossessedOn: r.repossessed_on,
            returnLocation: r.return_location,
            recoveryFeePaymentId: r.recovery_fee_payment_id,
            hasRecoveryFeeRow: r.has_recovery_fee_row,
            recoveryTotal: g.total,
          });
          const repo = !!r && (String(r.close_reason ?? "").toLowerCase() === "repossessed" || !!r.repossessed_on);
          return (
            <section key={g.key} className="rounded-2xl border border-[#EDEDF0] bg-white shadow-sm" data-testid="recovery-group">
              <header className="flex flex-wrap items-start gap-x-4 gap-y-2 border-b border-[#EDEDF0] px-4 py-3">
                <div className="min-w-[240px]">
                  <VehicleRenterCell
                    vehicleId={vehicleId}
                    vehicle={v ? { year: v.year, make: v.make, model: v.model, plate: v.license_plate, vin: v.vin } : undefined}
                    renterName={name}
                    renterId={g.applicationId}
                    duration={r ? formatRentalDuration(r.start_date, r.end_date, today) : null}
                  />
                </div>
                {r ? (
                  <span className="whitespace-nowrap pt-0.5 text-xs text-[#55555E]">
                    {repo ? "Repossessed" : "Ended"} {fmtDate(r.repossessed_on ?? r.end_date ?? "")}
                  </span>
                ) : null}
                <div className="ml-auto flex flex-wrap items-start justify-end gap-2">
                  {data.installed ? (
                    <StatusPill tone={NOTICE_STATUS_TONE[status]}>{NOTICE_STATUS_LABEL[status]}</StatusPill>
                  ) : null}
                  {sync.state === "out_of_sync" ? (
                    <span className="inline-flex items-center whitespace-nowrap rounded-full border border-[#FDE047] bg-[#FEF9C3] px-2 py-0.5 text-[11px] font-semibold text-[#A16207]" data-testid="recovery-out-of-sync">
                      Out Of Sync {sync.label}
                    </span>
                  ) : null}
                  <span className="whitespace-nowrap text-base font-semibold tabular-nums text-[#1D4ED8]" data-testid="recovery-group-total">{usd(g.total)}</span>
                </div>
              </header>

              <div className="grid gap-4 px-4 py-3 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
                <table className="w-full text-[13px]" data-testid="recovery-lines">
                  <tbody>
                    {g.openItems.map((it) => (
                      <tr key={it.id} className="border-b border-[#F3F3F5] last:border-b-0 [&>td]:py-1.5 [&>td]:align-top">
                        <td className="pr-3 text-[#111114]">{noticeLineLabel(it)}</td>
                        <td className="whitespace-nowrap text-right tabular-nums text-[#111114]">{usd(collectionBalance(it))}</td>
                      </tr>
                    ))}
                    <tr className="[&>td]:pt-2 [&>td]:align-top">
                      <td className="pr-3 font-semibold text-[#111114]">Recovery Total</td>
                      <td className="whitespace-nowrap text-right font-semibold tabular-nums text-[#111114]">{usd(g.total)}</td>
                    </tr>
                  </tbody>
                </table>

                <div className="space-y-2 text-[12px] text-[#55555E]" data-testid="recovery-notice-facts">
                  {data.installed && notice ? (
                    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
                      <dt>Notice Amount</dt>
                      <dd className="whitespace-nowrap text-right tabular-nums text-[#111114]">{usd(notice.notice_amount)}</dd>
                      <dt>Sent</dt>
                      <dd className="whitespace-nowrap text-right text-[#111114]">{notice.sent_at ? fmtDate(notice.sent_at) : "Not Sent"}</dd>
                      <dt>Due Date</dt>
                      <dd className="whitespace-nowrap text-right text-[#111114]">{notice.due_date ? fmtDate(notice.due_date) : "Not Set"}</dd>
                      {notice.stripe_payment_url ? (
                        <>
                          <dt>Payment Link</dt>
                          <dd className="flex items-center justify-end gap-1.5">
                            <a href={notice.stripe_payment_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 whitespace-nowrap text-[#1D4ED8] underline underline-offset-2">
                              Stripe Link <ExternalLink className="h-3 w-3" />
                            </a>
                            <button type="button" aria-label="Copy Payment Link" className="text-muted-foreground hover:text-foreground" onClick={() => { void navigator.clipboard?.writeText(notice.stripe_payment_url ?? ""); toast.success("Payment Link Copied"); }}>
                              <Copy className="h-3.5 w-3.5" />
                            </button>
                          </dd>
                        </>
                      ) : null}
                    </dl>
                  ) : null}
                  {missingFee ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FDE047] bg-[#FEF9C3] px-3 py-2 text-[#854D0E]" data-testid="recovery-missing-fee">
                      <span className="whitespace-nowrap font-medium">Vehicle Recovery Fee Missing · {usd(data.recoveryFeeAmount)}</span>
                      {canEdit && r ? <AddFeeButton rentalId={r.id} onDone={changed} /> : null}
                    </div>
                  ) : null}
                  {canEdit && data.installed ? (
                    <div className="flex flex-wrap justify-end gap-2 pt-1">
                      <button type="button" className="whitespace-nowrap rounded-md border border-border bg-white px-2.5 py-1 text-xs font-medium" onClick={() => setNoticeFor(g)} data-testid="recovery-record-notice">
                        {notice ? "Record Revised Notice" : "Record Final Notice"}
                      </button>
                      {notice && (status === "ready_for_collections" || status === "due_today" || status === "notice_sent") ? (
                        <MarkCollectionsButton notice={notice} emphasize={status === "ready_for_collections"} onDone={changed} />
                      ) : null}
                    </div>
                  ) : null}
                </div>
              </div>
            </section>
          );
        })}
      </div>

      {noticeFor ? (
        <RecordNoticeDialog
          group={noticeFor}
          data={data}
          today={today}
          onClose={() => setNoticeFor(null)}
          onDone={() => { setNoticeFor(null); changed(); }}
        />
      ) : null}
    </div>
  );
}

function AddFeeButton({ rentalId, onDone }: { rentalId: string; onDone: () => void }) {
  const add = useServerFn(addMissingRecoveryFee);
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      className="whitespace-nowrap rounded-md bg-[#A16207] px-2.5 py-1 text-xs font-medium text-white disabled:opacity-60"
      onClick={async () => {
        setBusy(true);
        const res = await add({ data: { rentalId } }).catch(() => ({ error: "Could not reach the server." }));
        setBusy(false);
        if ("error" in res) return void toast.error(res.error);
        toast.success(res.added ? `Vehicle Recovery Fee Added · ${usd(res.amount)}` : "Vehicle Recovery Fee Already On File");
        onDone();
      }}
    >
      Add Fee
    </button>
  );
}

function MarkCollectionsButton({ notice, emphasize, onDone }: { notice: FinalNoticeRow; emphasize: boolean; onDone: () => void }) {
  const save = useServerFn(setFinalNoticeStatus);
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      disabled={busy}
      className={`whitespace-nowrap rounded-md px-2.5 py-1 text-xs font-medium disabled:opacity-60 ${emphasize ? "bg-[#D03020] text-white" : "border border-border bg-white"}`}
      data-testid="recovery-mark-collections"
      onClick={async () => {
        if (!window.confirm("Mark Sent To Collections? The renter's open Recovery lines move to Sent To Collections.")) return;
        setBusy(true);
        const res = await save({ data: { noticeId: notice.id, to: "sent_to_collections" } }).catch(() => ({ error: "Could not reach the server." }));
        setBusy(false);
        if ("error" in res) return void toast.error(res.error);
        toast.success("Sent To Collections");
        onDone();
      }}
    >
      Mark Sent To Collections
    </button>
  );
}

function RecordNoticeDialog({ group, data, today, onClose, onDone }: { group: RecoveryGroup<Item>; data: RecoveryNoticesData; today: string; onClose: () => void; onDone: () => void }) {
  const save = useServerFn(recordFinalNotice);
  const renter = data.renters.find((a) => a.id === group.applicationId) ?? null;
  const r = group.rentalId ? data.rentals.find((x) => x.id === group.rentalId) ?? null : null;
  const vehicleId = group.vehicleId ?? r?.vehicle_id ?? null;
  const v = vehicleId ? data.vehicles.find((x) => x.id === vehicleId) ?? null : null;
  const lines = snapshotRecoveryLines(group.items);
  const [dueDate, setDueDate] = useState(defaultNoticeDueDate(today, FINAL_NOTICE_DEFAULT_DAYS));
  const [link, setLink] = useState("");
  const [email, setEmail] = useState(renter?.email ?? "");
  const [busy, setBusy] = useState(false);
  const text = buildFinalNoticeText({
    renterName: renter?.full_name ?? "Renter",
    plate: v?.license_plate ?? null,
    recoveredOn: r?.repossessed_on ?? r?.end_date ?? null,
    repossessed: !!r && (String(r.close_reason ?? "").toLowerCase() === "repossessed" || !!r.repossessed_on),
    lines,
    total: group.total,
    dueDate: /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : defaultNoticeDueDate(today),
    paymentUrl: link,
  });
  const record = async (status: "draft" | "sent") => {
    setBusy(true);
    const res = await save({ data: { applicationId: group.applicationId, rentalId: group.rentalId, status, dueDate, recipientEmail: email, stripePaymentUrl: link } }).catch(() => ({ error: "Could not reach the server." }));
    setBusy(false);
    if ("error" in res) return void toast.error(res.error);
    toast.success(`Final Notice Recorded · ${usd(res.amount)}`);
    onDone();
  };
  return (
    <ModalShell onClose={onClose} label="Record Final Notice" size="lg">
      <ModalHeader title="Record Final Notice" subtitle={renter?.full_name ?? undefined} onClose={onClose} />
      <ModalBody>
        <div className="grid gap-4 sm:grid-cols-3">
          <label className="block text-xs">Notice Amount
            <input readOnly value={usd(group.total)} className={`${inputCls} mt-1.5 tabular-nums`} data-testid="notice-amount" />
          </label>
          <label className="block text-xs">Due Date
            <DatePickerInput type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} className={`${inputCls} mt-1.5`} />
          </label>
          <label className="block text-xs">Recipient Email
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className={`${inputCls} mt-1.5`} />
          </label>
          <label className="block text-xs sm:col-span-3">Stripe Payment Link
            <input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://buy.stripe.com/…" className={`${inputCls} mt-1.5`} />
          </label>
        </div>
        <div>
          <div className="mb-1 flex items-center justify-between">
            <span className="text-xs font-semibold text-[#111114]">Final Notice Text</span>
            <button type="button" className="inline-flex items-center gap-1 rounded-md border border-border bg-white px-2 py-1 text-xs" onClick={() => { void navigator.clipboard?.writeText(`Subject: ${text.subject}\n\n${text.body}`); toast.success("Final Notice Copied"); }}>
              <Copy className="h-3 w-3" /> Copy
            </button>
          </div>
          <div className="mb-2 text-xs text-[#55555E]">Subject: {text.subject}</div>
          <textarea readOnly value={text.body} rows={16} className="w-full rounded-lg border border-border bg-[#FAFAFB] p-3 font-mono text-[12px] leading-relaxed" data-testid="notice-text" />
        </div>
      </ModalBody>
      <ModalFooter>
        <ModalButton onClick={onClose}>Cancel</ModalButton>
        <ModalButton disabled={busy} onClick={() => record("draft")}>Save Draft</ModalButton>
        <ModalButton variant="primary" disabled={busy || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate)} onClick={() => record("sent")}>Mark Sent</ModalButton>
      </ModalFooter>
    </ModalShell>
  );
}
