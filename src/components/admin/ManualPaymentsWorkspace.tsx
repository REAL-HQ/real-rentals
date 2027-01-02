import { etToday } from "@/lib/money-rules";
import { AppSelect } from "@/components/ui/app-select";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { SortableColumnHeader } from "./SortableColumnHeader";
import { useTableSort } from "@/lib/use-table-sort";
import { toast } from "sonner";
import { ModalShell, ModalHeader, ModalBody, ModalFooter, ModalButton, inputCls } from "./modal";
import { FileUploader } from "@/components/FileUploader";
import { LinkedVehicleCell } from "./VehicleCell";
import { fmtDate, fmtDateTime } from "@/lib/date-format";
import { paymentCategoryLabel } from "@/lib/payment-category";
import { durationForRow, type DurationRental } from "@/lib/rental-renter-lookup";
import type { DurationSwap } from "@/lib/rental-duration";
import { TIER_LABELS } from "@/lib/roles";
import type { Payment, Application, Vehicle } from "./types";
import {
  METHOD_LABEL, STATUS_LABEL, reserved, sweepExpired,
  validateRecord, validateVerify, validateReconcile, timeLeft, validateReason, validateExtend, canRecord, canDecide,
  validateRecordAndVerify,
  type Collection, type Method, type Role, type Charge,
} from "@/lib/manual-payments";
import {
  getManualPaymentsActor, listManualPaymentCollections, recordManualPaymentCollection,
  verifyManualPaymentCollection, rejectManualPaymentCollection, reverseManualPaymentCollection,
  extendManualPaymentCollection, reconcileManualPaymentCollection, uploadManualPaymentReceipt,
  getManualPaymentReceiptUrl,
} from "@/lib/manual-payments.functions";
import { DatePickerInput } from "@/components/ui/date-picker-input";

type Dialog = null | { kind: "record"; chargeId: string } | { kind: "verify" | "reject" | "reverse" | "extend" | "reconcile"; id: string };
type RentalLite = DurationRental;
type PreviewActor = { userId: string; role: Role; name: string };

export function ManualPaymentsWorkspace({
  payments, driverMap, vehicleMap = {}, rentals = [], swaps = [], onClose, tab: tabProp, onTab, onChanged,
  previewActor, previewCollections,
}: {
  payments: Payment[]; driverMap: Record<string, Application>; onClose: () => void;
  vehicleMap?: Record<string, Vehicle>;
  rentals?: RentalLite[];
  swaps?: DurationSwap[];
  tab?: "open" | "pending" | "history"; onTab?: (tab: "open" | "pending" | "history") => void;
  onChanged?: () => void;
  previewActor?: PreviewActor;
  previewCollections?: Collection[];
}) {
  const preview = Boolean(previewActor);
  const [role, setRole] = useState<Role>(previewActor?.role ?? "coordinator");
  const [actor, setActor] = useState(previewActor?.name ?? "Team");
  const [actorId, setActorId] = useState(previewActor?.userId ?? "");
  const [colls, setColls] = useState<Collection[]>(previewCollections ?? []);
  const [dlg, setDlg] = useState<Dialog>(null);
  const [localTab, setLocalTab] = useState<"open" | "pending" | "history">("open");
  const tab = tabProp ?? localTab;
  const setTab = (next: "open" | "pending" | "history") => (onTab ? onTab(next) : setLocalTab(next));
  const now = new Date();
  const loadActor = useServerFn(getManualPaymentsActor);
  const loadColls = useServerFn(listManualPaymentCollections);
  const recordFn = useServerFn(recordManualPaymentCollection);
  const verifyFn = useServerFn(verifyManualPaymentCollection);
  const rejectFn = useServerFn(rejectManualPaymentCollection);
  const reverseFn = useServerFn(reverseManualPaymentCollection);
  const extendFn = useServerFn(extendManualPaymentCollection);
  const reconcileFn = useServerFn(reconcileManualPaymentCollection);
  const uploadFn = useServerFn(uploadManualPaymentReceipt);

  const refresh = useCallback(async () => {
    if (preview) { setColls((c) => sweepExpired(c, new Date())); return; }
    const res = await loadColls();
    if ("error" in res) { toast.error(res.error); return; }
    setColls(res.collections);
  }, [preview, loadColls]);

  useEffect(() => {
    if (preview) return;
    void loadActor().then((a) => { setRole(a.role); setActor(a.name); setActorId(a.userId); }).catch(() => toast.error("Could not load your staff role."));
    void refresh();
  }, [preview, loadActor, refresh]);

  useEffect(() => { const t = setInterval(() => { void refresh(); }, 30_000); return () => clearInterval(t); }, [refresh]);

  const charges: Charge[] = useMemo(() => payments
    .filter((p) => !["paid", "refunded", "waived", "void"].includes(String(p.status)))
    .map((p) => {
      const open = p.balance_due == null ? Number(p.amount || 0) : Number(p.balance_due);
      return { id: p.id, amount: Number(p.amount || 0), balance: Math.max(0, open), status: String(p.status), stripeInProgress: String(p.status) === "pending" };
    }), [payments]);
  const chargeMap = Object.fromEntries(charges.map((c) => [c.id, c]));
  const paymentOf = (id: string) => payments.find((x) => x.id === id);
  const info = (id: string) => {
    const p = paymentOf(id);
    const d = p && driverMap[(p as { driver_id?: string }).driver_id ?? ""];
    const v = p && vehicleMap[(p as { vehicle_id?: string }).vehicle_id ?? ""];
    const vehicle = v ? [v.year, v.make, v.model, v.license_plate].filter(Boolean).join(" ") : "";
    return { driver: d?.full_name ?? "Driver", purpose: paymentCategoryLabel(p ?? { type: "other" }), vehicle };
  };

  const [review, setReview] = useState<string | null>(null);
  const evidence = (c: Collection) => (c.hasReceipt ? "Receipt" : c.method === "cash" ? `Cash Note · ${c.cashRecipient}` : "Reference Only");
  const actions = (c: Collection) => (<>
                  {c.status === "pending" && canDecide(role) && <><Btn onClick={() => setDlg({ kind: "verify", id: c.id })}>Verify</Btn><Btn onClick={() => setDlg({ kind: "reject", id: c.id })}>Reject</Btn></>}
                  {c.status === "verified" && canDecide(role) && <Btn onClick={() => setDlg({ kind: "reverse", id: c.id })}>Reverse</Btn>}
                  {(c.status === "pending" || c.status === "expired") && role === "owner" && c.status === "pending" && <Btn onClick={() => setDlg({ kind: "extend", id: c.id })}>Extend</Btn>}
                  {c.status === "expired" && canDecide(role) && <Btn onClick={() => setDlg({ kind: "reconcile", id: c.id })}>Reconcile</Btn>}
  </>);
  const pending = colls.filter((c) => c.status === "pending");
  const payRows = tab === "pending" ? pending : colls;
  const openSort = useTableSort(charges, {
    vehicle: { kind: "text", get: (c) => `${info(c.id).vehicle} ${info(c.id).driver}`.trim() },
    type: { kind: "text", get: (c) => info(c.id).purpose },
    due: { kind: "date", get: (c) => (paymentOf(c.id) as { due_date?: string } | undefined)?.due_date },
    balance: { kind: "number", firstDir: "desc", get: (c) => c.balance },
    pending: { kind: "number", firstDir: "desc", get: (c) => reserved(c.id, colls, now) },
    available: { kind: "number", firstDir: "desc", get: (c) => Math.max(0, c.balance - reserved(c.id, colls, now)) },
  });
  const paySort = useTableSort(payRows, {
    driver: { kind: "text", get: (c) => info(c.chargeId).driver },
    purpose: { kind: "text", get: (c) => info(c.chargeId).purpose },
    amount: { kind: "number", firstDir: "desc", get: (c) => c.amount },
    method: { kind: "text", get: (c) => METHOD_LABEL[c.method] },
    received: { kind: "date", get: (c) => c.receivedOn },
    reference: { kind: "text", get: (c) => c.reference },
    evidence: { kind: "text", get: (c) => evidence(c) },
    recordedBy: { kind: "text", get: (c) => c.recordedBy },
    deadline: { kind: "date", get: (c) => (c.status === "pending" ? c.expiresAt : null) },
    timeLeft: { kind: "number", firstDir: "desc", get: (c) => (c.status === "pending" ? new Date(c.expiresAt).getTime() - now.getTime() : null) },
    status: { kind: "status", get: (c) => STATUS_LABEL[c.status] },
  });

  const afterWrite = async (message: string) => {
    toast.success(message);
    setDlg(null);
    await refresh();
    onChanged?.();
  };

  return (
    <ModalShell onClose={onClose} size="wide" label="Manual Payments">
      <ModalHeader title="Manual Payments" subtitle="Record, verify, reject and reverse payments received outside card checkout." onClose={onClose} />
      <ModalBody>
        <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Acting:</span>
          <b>{actor}</b>
          <span className="rounded-md border border-border bg-card px-2 py-0.5 text-xs">{TIER_LABELS[role === "driver" ? "coordinator" : role]}</span>
        </div>
        <div className="mb-3 flex gap-2 text-sm">
          {([["open", `Open Charges (${charges.length})`], ["pending", `Pending Verification (${pending.length})`], ["history", `Payment History (${colls.length})`]] as const).map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)} className={`rounded-md px-3 py-1.5 ${tab === k ? "bg-foreground text-background" : "border border-border"}`}>{l}</button>
          ))}
        </div>

        {tab === "open" && (
          <Table headers={<>
            <SortableColumnHeader label="Vehicle & Renter" className="p-2 font-semibold" {...openSort.header("vehicle")} />
            <SortableColumnHeader label="Type" align="center" className="p-2 font-semibold" {...openSort.header("type")} />
            <SortableColumnHeader label="Due" align="center" className="p-2 font-semibold" {...openSort.header("due")} />
            <SortableColumnHeader label="Open Balance" align="center" className="p-2 font-semibold" {...openSort.header("balance")} />
            <SortableColumnHeader label="Pending" align="center" className="p-2 font-semibold" {...openSort.header("pending")} />
            <SortableColumnHeader label="Available" align="center" className="p-2 font-semibold" {...openSort.header("available")} />
            <th className="p-2 font-semibold" />
          </>} empty="No open charges.">
            {openSort.rows.map((c) => { const r = reserved(c.id, colls, now); const p = paymentOf(c.id); return (
              <tr key={c.id} className="border-t border-border">
                <td className="p-2 align-middle">
                  <ChargeVehicleRenter payment={p} driverMap={driverMap} vehicleMap={vehicleMap} rentals={rentals} swaps={swaps} />
                </td>
                <td className="whitespace-nowrap p-2 text-center text-[13px]">{info(c.id).purpose}</td>
                <td className="whitespace-nowrap p-2 text-center tabular-nums text-[13px]">{fmtDate((p as { due_date?: string } | undefined)?.due_date)}</td>
                <td className="whitespace-nowrap p-2 text-center tabular-nums text-[13px]">${c.balance.toFixed(2)}</td>
                <td className="whitespace-nowrap p-2 text-center tabular-nums text-[13px]">${r.toFixed(2)}</td>
                <td className="whitespace-nowrap p-2 text-center tabular-nums text-[13px]">${Math.max(0, c.balance - r).toFixed(2)}</td>
                <td className="whitespace-nowrap p-2 text-right"><button disabled={!canRecord(role)} title={canRecord(role) ? "" : "Not allowed for this role"} onClick={() => setDlg({ kind: "record", chargeId: c.id })} className="rounded-md bg-primary px-3 py-1 text-primary-foreground disabled:opacity-40">Record Payment</button></td>
              </tr>); })}
          </Table>
        )}
        {(tab === "pending" || tab === "history") && (() => { const list = tab === "pending" ? pending : colls; return (<>
          <div className="space-y-3 sm:hidden">
            {list.length === 0 && <p className="rounded-xl border border-border p-6 text-center text-sm text-muted-foreground">{tab === "pending" ? "Nothing waiting for verification." : "No payments recorded yet."}</p>}
            {list.map((c) => (
              <article key={c.id} className="rounded-xl border border-border bg-card p-4 text-sm">
                <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
                  <div className="min-w-0"><div className="truncate font-semibold">{info(c.chargeId).driver}</div>
                    <div className="text-muted-foreground">{METHOD_LABEL[c.method]} · {info(c.chargeId).purpose}</div></div>
                  <div className="shrink-0 text-lg font-semibold tabular-nums">${c.amount.toFixed(2)}</div>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
                  <dt className="text-muted-foreground">Status</dt><dd className={c.status === "expired" ? "font-medium text-[#946800]" : ""}>{STATUS_LABEL[c.status]}</dd>
                  <dt className="text-muted-foreground">Deadline</dt><dd>{c.status === "pending" ? `${fmtDateTime(c.expiresAt)} · ${timeLeft(c.expiresAt, now)}` : "—"}</dd>
                  <dt className="text-muted-foreground">Recorded By</dt><dd>{c.recordedBy}</dd>
                  <dt className="text-muted-foreground">Reference</dt><dd className="break-all">{c.reference ?? "—"}</dd>
                  <dt className="text-muted-foreground">Evidence</dt><dd><ReceiptLink c={c} preview={preview} /></dd>
                </dl>
                <button onClick={() => setReview(c.id)} className="mt-3 w-full rounded-md bg-primary py-2 font-medium text-primary-foreground">Review</button>
              </article>
            ))}
          </div>
          <div className="hidden sm:block">
          <Table headers={<>
            <SortableColumnHeader label="Driver" className="p-2 font-semibold" {...paySort.header("driver")} />
            <SortableColumnHeader label="Purpose" align="center" className="p-2 font-semibold" {...paySort.header("purpose")} />
            <SortableColumnHeader label="Amount" align="center" className="p-2 font-semibold" {...paySort.header("amount")} />
            <SortableColumnHeader label="Method" align="center" className="p-2 font-semibold" {...paySort.header("method")} />
            <SortableColumnHeader label="Received" align="center" className="p-2 font-semibold" {...paySort.header("received")} />
            <SortableColumnHeader label="Reference" align="center" className="p-2 font-semibold" {...paySort.header("reference")} />
            <SortableColumnHeader label="Evidence" align="center" className="p-2 font-semibold" {...paySort.header("evidence")} />
            <SortableColumnHeader label="Recorded By" align="center" className="p-2 font-semibold" {...paySort.header("recordedBy")} />
            <SortableColumnHeader label="Deadline" align="center" className="p-2 font-semibold" {...paySort.header("deadline")} />
            <SortableColumnHeader label="Status" align="center" className="p-2 font-semibold" {...paySort.header("status")} />
            <th className="p-2 font-semibold" />
          </>} empty={tab === "pending" ? "Nothing waiting for verification." : "No payments recorded yet."}>
            {paySort.rows.map((c) => (
              <tr key={c.id} className="border-t border-border align-middle">
                <td className="whitespace-nowrap p-2 text-left">{info(c.chargeId).driver}<History c={c} /></td>
                <td className="whitespace-nowrap p-2 text-center">{info(c.chargeId).purpose}</td>
                <td className="whitespace-nowrap p-2 text-center tabular-nums">${c.amount.toFixed(2)}</td>
                <td className="whitespace-nowrap p-2 text-center">{METHOD_LABEL[c.method]}</td>
                <td className="whitespace-nowrap p-2 text-center">{fmtDate(c.receivedOn)}</td>
                <td className="whitespace-nowrap p-2 text-center">{c.reference ?? "—"}</td>
                <td className="whitespace-nowrap p-2 text-center"><ReceiptLink c={c} preview={preview} /></td>
                <td className="whitespace-nowrap p-2 text-center">{c.recordedBy}</td>
                <td className="whitespace-nowrap p-2 text-center">
                  {c.status === "pending" ? (
                    <div>
                      <div>{shortDeadline(c.expiresAt)}</div>
                      <div className="text-[11px] text-muted-foreground">{timeLeft(c.expiresAt, now)} left</div>
                    </div>
                  ) : "—"}
                </td>
                <td className="whitespace-nowrap p-2 text-center"><StatusBadge status={c.status} /></td>
                <td className="whitespace-nowrap p-2 text-right"><div className="flex items-center justify-end gap-1.5 whitespace-nowrap">{actions(c)}</div></td>
              </tr>
            ))}
          </Table>
          </div>
        </>); })()}
      </ModalBody>
      <ModalFooter><ModalButton onClick={onClose}>Close</ModalButton></ModalFooter>

      {review && !dlg && (() => { const c = colls.find((x) => x.id === review); if (!c) return null; return (
        <ModalShell onClose={() => setReview(null)} size="md" label="Review Payment" z="z-[55]">
          <ModalHeader title="Review Payment" subtitle={`${info(c.chargeId).driver} · $${c.amount.toFixed(2)}`} onClose={() => setReview(null)} />
          <ModalBody>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-sm">
              <dt className="text-muted-foreground">Method</dt><dd>{METHOD_LABEL[c.method]}</dd>
              <dt className="text-muted-foreground">Purpose</dt><dd>{info(c.chargeId).purpose}</dd>
              <dt className="text-muted-foreground">Received</dt><dd>{fmtDate(c.receivedOn)}</dd>
              <dt className="text-muted-foreground">Reference</dt><dd className="break-all">{c.reference ?? "—"}</dd>
              <dt className="text-muted-foreground">Evidence</dt><dd><ReceiptLink c={c} preview={preview} /></dd>
              <dt className="text-muted-foreground">Recorded By</dt><dd>{c.recordedBy}</dd>
              <dt className="text-muted-foreground">Status</dt><dd>{STATUS_LABEL[c.status]}</dd>
              <dt className="text-muted-foreground">Deadline</dt><dd>{c.status === "pending" ? `${fmtDateTime(c.expiresAt)} · ${timeLeft(c.expiresAt, now)}` : "—"}</dd>
            </dl>
            <History c={c} />
            <div className="mt-4 flex flex-wrap gap-2">{actions(c)}</div>
            {!canDecide(role) && <p className="mt-3 text-xs text-muted-foreground">Only a Manager or Admin can decide on payments.</p>}
          </ModalBody>
        </ModalShell>); })()}

      {dlg?.kind === "record" && chargeMap[dlg.chargeId] && (
        <RecordDialog
          charge={chargeMap[dlg.chargeId]}
          title={info(dlg.chargeId).driver}
          role={role}
          preview={preview}
          onClose={() => setDlg(null)}
          onSubmit={async (i) => {
            if (i.verifyNow) {
              const err = validateRecordAndVerify(i, chargeMap[dlg.chargeId], colls, role, i.fundsConfirmed, i.verifyNote, new Date());
              if (err) { toast.error(err); return; }
            } else {
              const err = validateRecord(i, chargeMap[dlg.chargeId], colls, role, new Date());
              if (err) { toast.error(err); return; }
            }
            if (preview) {
              const at = new Date();
              const id = crypto.randomUUID();
              setColls((cs) => [...cs, {
                ...i, id, chargeId: dlg.chargeId, status: i.verifyNow ? "verified" : "pending",
                recordedBy: actor, recordedById: actorId, recordedAt: at.toISOString(),
                expiresAt: new Date(at.getTime() + 48 * 3600_000).toISOString(),
                hasReceipt: Boolean(i.receiptPath) || i.hasReceipt,
                audit: [{ at: at.toISOString(), actor, action: i.verifyNow ? "Recorded & Verified" : "Recorded" }],
              }]);
              toast.success(i.verifyNow ? "Recorded and verified" : "Recorded as Pending Verification");
              setDlg(null); setTab(i.verifyNow ? "history" : "pending");
              return;
            }
            let receiptPath = i.receiptPath;
            if (i.file) {
              const buf = await i.file.arrayBuffer();
              const bytes = new Uint8Array(buf);
              let binary = "";
              for (let n = 0; n < bytes.length; n++) binary += String.fromCharCode(bytes[n]!);
              const uploaded = await uploadFn({ data: { paymentId: dlg.chargeId, fileName: i.file.name, contentType: i.file.type || "application/octet-stream", base64: btoa(binary) } });
              if ("error" in uploaded) { toast.error(uploaded.error); return; }
              receiptPath = uploaded.path;
            }
            const saved = await recordFn({ data: {
              paymentId: dlg.chargeId, method: i.method, amount: i.amount, receivedOn: i.receivedOn,
              reference: i.reference ?? null, receiptPath: receiptPath ?? null, hasReceipt: Boolean(receiptPath) || i.hasReceipt,
              cashRecipient: i.cashRecipient ?? null, notes: i.notes ?? null, idempotencyKey: crypto.randomUUID(),
              verifyNow: i.verifyNow, fundsConfirmed: i.fundsConfirmed, verifyNote: i.verifyNote || null,
            } });
            if ("error" in saved) { toast.error(saved.error); return; }
            await afterWrite(i.verifyNow ? "Recorded and verified" : "Recorded as Pending Verification");
            setTab(i.verifyNow ? "history" : "pending");
          }}
        />
      )}
      {dlg && dlg.kind !== "record" && (() => { const c = colls.find((x) => x.id === dlg.id)!; return (
        <DecisionDialog kind={dlg.kind} c={c} isSelf={(c.recordedById ?? c.recordedBy) === (actorId || actor)} role={role} preview={preview} onClose={() => setDlg(null)} onSubmit={async (f) => {
          const t = new Date(); const ch = chargeMap[c.chargeId] ?? { id: c.chargeId, amount: 0, balance: 0, status: "paid" };
          let err: string | null = null;
          if (dlg.kind === "verify") err = validateVerify(c, ch, colls, role, actorId || actor, f.confirmed, f.text, f.self, t);
          if (dlg.kind === "reject") err = validateReason(role, c, "pending", f.text);
          if (dlg.kind === "reverse") err = validateReason(role, c, "verified", f.text);
          if (dlg.kind === "extend") err = validateExtend(role, c, f.text, t);
          if (dlg.kind === "reconcile") err = validateReconcile(role, c, ch, colls, f.text, t);
          if (err) { toast.error(err); return; }
          if (preview) {
            if (dlg.kind === "verify") setColls((cs) => cs.map((x) => x.id === c.id ? { ...x, status: "verified", decidedBy: actor, audit: [...x.audit, { at: t.toISOString(), actor, action: "Verified", reason: f.text }] } : x));
            if (dlg.kind === "reject") setColls((cs) => cs.map((x) => x.id === c.id ? { ...x, status: "rejected", reason: f.text, audit: [...x.audit, { at: t.toISOString(), actor, action: "Rejected", reason: f.text }] } : x));
            if (dlg.kind === "reverse") setColls((cs) => cs.map((x) => x.id === c.id ? { ...x, status: "reversed", reason: f.text, audit: [...x.audit, { at: t.toISOString(), actor, action: "Reversed", reason: f.text }] } : x));
            toast.success("Done"); setDlg(null); return;
          }
          const res = dlg.kind === "verify" ? await verifyFn({ data: { id: c.id, fundsConfirmed: f.confirmed, note: f.text, selfException: f.self || null } })
            : dlg.kind === "reject" ? await rejectFn({ data: { id: c.id, reason: f.text } })
            : dlg.kind === "reverse" ? await reverseFn({ data: { id: c.id, reason: f.text } })
            : dlg.kind === "extend" ? await extendFn({ data: { id: c.id, reason: f.text } })
            : await reconcileFn({ data: { id: c.id, reason: f.text } });
          if ("error" in res) { toast.error(res.error); return; }
          await afterWrite("Saved");
        }} />); })()}
    </ModalShell>
  );
}

function ChargeVehicleRenter({ payment, driverMap, vehicleMap, rentals, swaps = [] }: {
  payment?: Payment; driverMap: Record<string, Application>; vehicleMap: Record<string, Vehicle>; rentals: RentalLite[]; swaps?: DurationSwap[];
}) {
  const navigate = useNavigate();
  const driverId = (payment as { driver_id?: string } | undefined)?.driver_id;
  const vehicleId = (payment as { vehicle_id?: string } | undefined)?.vehicle_id;
  const rentalId = (payment as { rental_id?: string } | undefined)?.rental_id;
  const d = driverId ? driverMap[driverId] : null;
  const v = vehicleId ? vehicleMap[vehicleId] : null;
  const renterName = d?.full_name || (driverId ? "Unnamed Driver" : "–");
  const duration = durationForRow(rentals, {
    rentalId,
    driverId,
    vehicleId,
    rowDate: payment?.paid_date || payment?.due_date || payment?.created_at,
    today: etToday(),
  }, swaps);
  return (
    <div className="flex min-w-0 items-center gap-3" data-testid="vehicle-renter-cell">
      {vehicleId ? (
        <LinkedVehicleCell
          vehicleId={vehicleId}
          compactPlateVin
          fallback={v ? { year: v.year, make: v.make, model: v.model, plate: v.license_plate, vin: v.vin } : undefined}
          after={(
            <div className="mt-0.5 truncate text-left text-[12px] font-medium text-[#111114]">
              <button
                type="button"
                data-no-row-click
                className="underline underline-offset-2"
                onClick={(e) => {
                  e.stopPropagation();
                  if (driverId) void navigate({ to: "/admin", search: { tab: "drivers", id: driverId } as never });
                }}
              >
                {renterName}
              </button>
              {duration ? <span className="no-underline"> · {duration}</span> : null}
            </div>
          )}
        />
      ) : (
        <div className="truncate text-left text-[13px] font-medium">
          <button
            type="button"
            className="underline underline-offset-2"
            onClick={() => { if (driverId) void navigate({ to: "/admin", search: { tab: "drivers", id: driverId } as never }); }}
          >
            {renterName}
          </button>
          {duration ? <span> · {duration}</span> : null}
        </div>
      )}
    </div>
  );
}

function ReceiptLink({ c, preview }: { c: Collection; preview: boolean }) {
  const getUrl = useServerFn(getManualPaymentReceiptUrl);
  if (!c.hasReceipt && !c.receiptPath) return <>{c.method === "cash" ? `Cash Note · ${c.cashRecipient}` : "Reference Only"}</>;
  if (!c.receiptPath) return <>Receipt</>;
  return (
    <button
      type="button"
      className="whitespace-nowrap text-center font-medium underline underline-offset-2"
      onClick={async () => {
        if (preview) { toast.message("Receipt preview uses a stored file in live mode."); return; }
        const res = await getUrl({ data: { path: c.receiptPath! } });
        if ("error" in res) return toast.error(res.error);
        window.open(res.url, "_blank", "noopener,noreferrer");
      }}
    >
      View Receipt
    </button>
  );
}

const STATUS_BADGE: Record<string, { label: string; bg: string; border: string; fg: string }> = {
  pending: { label: "Pending", bg: "#FEF9C3", border: "#FDE047", fg: "#A16207" },
  verified: { label: "Verified", bg: "#DCFCE7", border: "#86EFAC", fg: "#15803D" },
  rejected: { label: "Rejected", bg: "#FEE2E2", border: "#FCA5A5", fg: "#DC2626" },
  reversed: { label: "Reversed", bg: "#FEE2E2", border: "#FCA5A5", fg: "#DC2626" },
  expired: { label: "Expired", bg: "#FEF9C3", border: "#FDE047", fg: "#A16207" },
};

function StatusBadge({ status }: { status: string }) {
  const tone = STATUS_BADGE[status] ?? STATUS_BADGE.pending;
  return (
    <span className="inline-flex items-center whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-medium" style={{ backgroundColor: tone.bg, borderColor: tone.border, color: tone.fg }}>
      {tone.label}
    </span>
  );
}

function shortDeadline(iso: string) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const time = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  return `${months[d.getMonth()]} ${d.getDate()}, ${time}`;
}

function Btn({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return <button onClick={onClick} className="whitespace-nowrap rounded-md border border-border px-2 py-1 text-xs hover:bg-muted">{children}</button>;
}
function Table({ headers, empty, children }: { headers: ReactNode; empty: string; children: React.ReactNode[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-sm">
        <thead className="bg-muted text-left text-xs text-muted-foreground"><tr>{headers}</tr></thead>
        <tbody>{children.length ? children : <tr><td colSpan={12} className="p-6 text-center text-muted-foreground">{empty}</td></tr>}</tbody>
      </table>
    </div>
  );
}
function History({ c }: { c: Collection }) {
  return (
    <details className="mt-1 text-xs text-muted-foreground"><summary className="cursor-pointer">History ({c.audit.length})</summary>
      <ul className="mt-1 space-y-0.5">{c.audit.map((a, i) => <li key={i}>{fmtDateTime(a.at)} · {a.actor} · {a.action}{a.reason ? ` — ${a.reason}` : ""}</li>)}</ul>
    </details>
  );
}

type RecordSubmit = {
  method: Method; amount: number; receivedOn: string; reference?: string; hasReceipt: boolean;
  cashRecipient?: string; notes?: string; file?: File; receiptPath?: string;
  verifyNow: boolean; fundsConfirmed: boolean; verifyNote: string;
};

function RecordDialog({ charge, title, role, preview, onClose, onSubmit }: {
  charge: Charge; title: string; role: Role; preview?: boolean; onClose: () => void; onSubmit: (i: RecordSubmit) => void | Promise<void>;
}) {
  const [method, setMethod] = useState<Method>("zelle");
  const [amount, setAmount] = useState("");
  const [receivedOn, setReceivedOn] = useState(etToday());
  const [reference, setReference] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [cashRecipient, setCashRecipient] = useState("");
  const [notes, setNotes] = useState("");
  const [verifyNow, setVerifyNow] = useState(role === "owner");
  const [confirmed, setConfirmed] = useState(false);
  const [verifyNote, setVerifyNote] = useState("");
  const [busy, setBusy] = useState(false);
  const adminFast = role === "owner";
  return (
    <ModalShell onClose={onClose} size="md" label="Record Payment" z="z-[60]">
      <ModalHeader title="Record Payment" subtitle={`${title} · Open $${charge.balance.toFixed(2)}`} onClose={onClose} />
      <ModalBody>
        <div className="grid gap-3 sm:grid-cols-2 text-sm">
          <label>Method<AppSelect aria-label="Method" className={inputCls} value={method} onChange={(e) => setMethod(e.target.value as Method)}>{Object.entries(METHOD_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</AppSelect></label>
          <label>Amount<input className={`${inputCls} tabular-nums`} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="0.00" /></label>
          <label>Date Received<DatePickerInput type="date" className={inputCls} value={receivedOn} onChange={(e) => setReceivedOn(e.target.value)} /></label>
          <label>Transaction Reference<input className={inputCls} value={reference} onChange={(e) => setReference(e.target.value)} placeholder="Confirmation number" /></label>
          {method === "cash" && <label className="sm:col-span-2">Received By<input className={inputCls} value={cashRecipient} onChange={(e) => setCashRecipient(e.target.value)} /></label>}
          <label className="sm:col-span-2">Notes<textarea className={inputCls} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} /></label>
          <div className="sm:col-span-2">
            <div className="mb-1">Receipt</div>
            <FileUploader value={files} onChange={setFiles} accept="image/*,application/pdf" multiple={false} />
          </div>
          {adminFast && (
            <label className="sm:col-span-2 flex items-center gap-2">
              <input type="checkbox" checked={verifyNow} onChange={(e) => setVerifyNow(e.target.checked)} />
              Record & Verify
            </label>
          )}
          {adminFast && verifyNow && (
            <>
              <label className="sm:col-span-2 flex gap-2"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I confirmed the money arrived in our account or cash drawer.</label>
              <label className="sm:col-span-2">How You Checked<textarea className={inputCls} rows={2} value={verifyNote} onChange={(e) => setVerifyNote(e.target.value)} /></label>
            </>
          )}
        </div>
      </ModalBody>
      <ModalFooter>
        <ModalButton onClick={onClose}>Cancel</ModalButton>
        {adminFast && !verifyNow && (
          <ModalButton onClick={() => { setBusy(true); void Promise.resolve(onSubmit({ method, amount: Number(amount), receivedOn, reference: reference || undefined, hasReceipt: files.length > 0, cashRecipient, notes, file: files[0], verifyNow: false, fundsConfirmed: false, verifyNote: "" })).finally(() => setBusy(false)); }}>Record Pending</ModalButton>
        )}
        <ModalButton variant="primary" disabled={busy} onClick={() => {
          setBusy(true);
          const goVerify = adminFast && verifyNow;
          void Promise.resolve(onSubmit({ method, amount: Number(amount), receivedOn, reference: reference || undefined, hasReceipt: files.length > 0, cashRecipient, notes, file: files[0], verifyNow: goVerify, fundsConfirmed: confirmed, verifyNote })).finally(() => setBusy(false));
        }}>{adminFast && verifyNow ? "Record & Verify" : "Record Pending"}</ModalButton>
      </ModalFooter>
    </ModalShell>
  );
}

const DTITLE = { verify: "Verify Payment", reject: "Reject Payment", reverse: "Reverse Payment", extend: "Extend Deadline", reconcile: "Reconcile Payment" } as const;
function DecisionDialog({ kind, c, onClose, onSubmit }: { kind: keyof typeof DTITLE; c: Collection; isSelf?: boolean; role?: Role; preview?: boolean; onClose: () => void; onSubmit: (f: { confirmed: boolean; text: string; self: string }) => void }) {
  const [confirmed, setConfirmed] = useState(false);
  const [text, setText] = useState("");
  return (
    <ModalShell onClose={onClose} size="sm" label={DTITLE[kind]} z="z-[60]">
      <ModalHeader title={DTITLE[kind]} subtitle={`${METHOD_LABEL[c.method]} · $${c.amount.toFixed(2)} · recorded by ${c.recordedBy}`} onClose={onClose} />
      <ModalBody>
        <div className="space-y-3 text-sm">
          {kind === "verify" && <label className="flex gap-2"><input type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />I confirmed the money arrived in our account or cash drawer.</label>}
          <label className="block">{kind === "verify" ? "How You Checked" : "Reason"}<textarea className={inputCls} rows={2} value={text} onChange={(e) => setText(e.target.value)} /></label>
        </div>
      </ModalBody>
      <ModalFooter><ModalButton onClick={onClose}>Cancel</ModalButton><ModalButton variant="primary" onClick={() => onSubmit({ confirmed, text, self: "" })}>{DTITLE[kind].split(" ")[0]}</ModalButton></ModalFooter>
    </ModalShell>
  );
}
