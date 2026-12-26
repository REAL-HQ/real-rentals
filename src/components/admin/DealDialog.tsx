import { useEffect, useMemo, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AppSelect } from "@/components/ui/app-select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { HelpTip } from "./accounting/HelpTip";
import { useInvalidateLedger } from "@/lib/ledger-refresh";
import { etToday } from "@/lib/money-rules";
import { DEAL_FIELD_LABEL, DEAL_FORM_TYPES, FEE_WAIVER_TYPES, LATE_FEE_CHOICES, WAIVER_MODES, WAIVER_SCOPES, dealDateLabel, fieldsFor, type DealForm, type DealFormLine, type DealPreview } from "@/lib/deal-form";
import type { FeeWaiverType } from "@/lib/fee-waiver";
import { previewDeal, saveDeal, type ChargeOption } from "@/lib/deals.functions";

// New Deal (DESIGN.md section 3): type, the fields that type needs, a Before / After preview from the shared
// resolver, then Save. The site changes on Save; nothing here touches Stripe.

const input = "w-full rounded-lg border border-border bg-white px-3 py-2 text-sm";
const usd = (n: number) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const blank = (): DealFormLine => ({ type: "waive_days" });

export function DealDialog({ open, onOpenChange, rentalId, charges, approvers, supersedesDealId, initial, onSaved }: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rentalId: string;
  charges: ChargeOption[];
  approvers: string[];
  /** Editing: the deal this one replaces. */
  supersedesDealId?: string | null;
  initial?: DealForm | null;
  onSaved?: (dealId: string) => void;
}) {
  const runPreview = useServerFn(previewDeal);
  const runSave = useServerFn(saveDeal);
  const invalidate = useInvalidateLedger();
  const fresh = (): DealForm => initial ?? { rentalId, agreedOn: etToday(), approvedBy: approvers[0] ?? "Dolmar", lines: [blank()] };
  const [form, setForm] = useState<DealForm>(fresh);
  const [preview, setPreview] = useState<(DealPreview & { problems: string[] }) | null>(null);
  const [busy, setBusy] = useState(false);
  const [key, setKey] = useState(() => "admin:" + crypto.randomUUID());
  useEffect(() => { if (open) { setForm(fresh()); setPreview(null); setKey("admin:" + crypto.randomUUID()); } }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  // The preview follows every change.
  const sig = useMemo(() => JSON.stringify(form), [form]);
  useEffect(() => {
    if (!open) return;
    const t = setTimeout(() => { void runPreview({ data: { form } }).then(setPreview).catch((e) => setPreview({ rows: [], owesBefore: 0, owesAfter: 0, nextBefore: null, nextAfter: null, warnings: [], problems: [e instanceof Error ? e.message : "Preview failed."] })); }, 350);
    return () => clearTimeout(t);
  }, [sig, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const setLine = (i: number, patch: Partial<DealFormLine>) => setForm((f) => ({ ...f, lines: f.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const canSave = !!preview && !preview.problems.length && !busy;

  async function save() {
    setBusy(true);
    try {
      const r = await runSave({ data: { form, idempotencyKey: key, supersedesDealId: supersedesDealId ?? null } });
      toast.success("Deal saved.");
      invalidate();
      onSaved?.(r.dealId);
      onOpenChange(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not save the deal.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="bg-white sm:max-w-3xl" data-testid="deal-dialog" onClick={(e) => e.stopPropagation()}>
        <DialogHeader>
          <DialogTitle>{supersedesDealId ? "Edit Deal" : "New Deal"}</DialogTitle>
          <DialogDescription>Check the preview before you save. The site changes on save.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 text-sm">
          {form.lines.map((l, i) => (
            <div key={i} className="grid gap-3 rounded-lg border border-border p-3" data-testid="deal-line">
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="grid gap-1">
                  <span className="text-[12px] font-medium text-[#55555E]">Type</span>
                  <AppSelect className={input} value={l.type} aria-label="Type" onChange={(e) => {
                    const type = e.target.value as DealFormLine["type"];
                    setLine(i, type === "waiver" ? { type, feeTypes: ["all"], waiverScope: "standing", waiverMode: "full", from: etToday() } : { ...blank(), type });
                  }}>
                    {DEAL_FORM_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </AppSelect>
                </label>
                {l.type === "late_fee" ? (
                  <label className="grid gap-1">
                    <span className="text-[12px] font-medium text-[#55555E]">Late Fee</span>
                    <AppSelect className={input} value={l.lateFee ?? ""} aria-label="Late Fee" onChange={(e) => setLine(i, { lateFee: e.target.value as DealFormLine["lateFee"] })}>
                      <option value="">Choose One</option>
                      {LATE_FEE_CHOICES.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                    </AppSelect>
                  </label>
                ) : null}
              </div>
              <div className="grid gap-3 sm:grid-cols-3">
                {fieldsFor(l).filter((f) => f !== "parts").map((f) => (
                  <label key={f} className="grid gap-1">
                    <span className="flex items-center gap-1 text-[12px] font-medium text-[#55555E]">
                      {DEAL_FIELD_LABEL[f]}
                      {f === "fees" ? <HelpTip label="Fees" help="Which agreement fees this waiver covers." /> : null}
                      {f === "scope" ? <HelpTip label="Scope" help="One charge, a date range, or Standing until ended." /> : null}
                      {f === "mode" ? <HelpTip label="Mode" help="Full, a dollar amount, or a percent." /> : null}
                    </span>
                    {f === "fees" ? (
                      <AppSelect className={input} value={(l.feeTypes ?? ["all"])[0] ?? "all"} aria-label="Fees" onChange={(e) => setLine(i, { feeTypes: [e.target.value as FeeWaiverType] })}>
                        {FEE_WAIVER_TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                      </AppSelect>
                    ) : f === "scope" ? (
                      <AppSelect className={input} value={l.waiverScope ?? "standing"} aria-label="Scope" onChange={(e) => setLine(i, { waiverScope: e.target.value as DealFormLine["waiverScope"] })}>
                        {WAIVER_SCOPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                      </AppSelect>
                    ) : f === "mode" ? (
                      <AppSelect className={input} value={l.waiverMode ?? "full"} aria-label="Mode" onChange={(e) => setLine(i, { waiverMode: e.target.value as DealFormLine["waiverMode"] })}>
                        {WAIVER_MODES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                      </AppSelect>
                    ) : f === "target" ? (
                      <AppSelect className={input} value={l.target ?? ""} aria-label="Charge" onChange={(e) => setLine(i, { target: e.target.value })}>
                        <option value="">Choose A Charge</option>
                        {charges.map((c) => <option key={c.value} value={c.value}>{c.label}</option>)}
                      </AppSelect>
                    ) : f === "chargeKind" ? (
                      <AppSelect className={input} value={l.chargeKind ?? "other"} aria-label="Kind" onChange={(e) => setLine(i, { chargeKind: e.target.value as DealFormLine["chargeKind"] })}>
                        <option value="rent">Rent</option>
                        <option value="fee">Fee</option>
                        <option value="toll">Toll</option>
                        <option value="other">Other</option>
                      </AppSelect>
                    ) : (
                      <input
                        className={input}
                        type={f === "from" || f === "through" || f === "due" ? "date" : "text"}
                        inputMode={f === "reason" || f === "label" ? undefined : "decimal"}
                        value={(l as unknown as Record<string, string | undefined>)[f === "note" ? "note" : f] ?? ""}
                        onChange={(e) => setLine(i, { [f]: e.target.value } as Partial<DealFormLine>)}
                        aria-label={DEAL_FIELD_LABEL[f]}
                      />
                    )}
                  </label>
                ))}
              </div>
              {l.type === "waiver" && !(l.feeTypes ?? []).includes("all") ? (
                <div className="flex flex-wrap items-center gap-2">
                  {(l.feeTypes ?? []).slice(1).map((t) => (
                    <span key={t} className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-0.5 text-[12px]">
                      {FEE_WAIVER_TYPES.find((x) => x.value === t)?.label ?? t}
                      <button type="button" className="text-[#D03020]" onClick={() => setLine(i, { feeTypes: (l.feeTypes ?? []).filter((x) => x !== t) })}>Remove</button>
                    </span>
                  ))}
                  <AppSelect className={input + " max-w-[180px]"} value="" aria-label="Add Fee" onChange={(e) => {
                    const v = e.target.value as FeeWaiverType;
                    if (!v || (l.feeTypes ?? []).includes(v) || v === "all") return;
                    setLine(i, { feeTypes: [...(l.feeTypes ?? []), v] });
                  }}>
                    <option value="">Add Fee</option>
                    {FEE_WAIVER_TYPES.filter((t) => t.value !== "all" && !(l.feeTypes ?? []).includes(t.value)).map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </AppSelect>
                </div>
              ) : null}
              {l.type === "installment" ? (
                <div className="grid gap-2">
                  <span className="text-[12px] font-medium text-[#55555E]">Parts</span>
                  {(l.parts ?? []).map((p, k) => (
                    <div key={k} className="grid grid-cols-2 gap-2">
                      <input className={input} type="date" aria-label="Due" value={p.due} onChange={(e) => setLine(i, { parts: (l.parts ?? []).map((x, j) => (j === k ? { ...x, due: e.target.value } : x)) })} />
                      <input className={input} inputMode="decimal" aria-label="Amount" value={p.amount} onChange={(e) => setLine(i, { parts: (l.parts ?? []).map((x, j) => (j === k ? { ...x, amount: e.target.value } : x)) })} />
                    </div>
                  ))}
                  <button type="button" className="justify-self-start text-[13px] font-medium text-[#3B5BDB]" onClick={() => setLine(i, { parts: [...(l.parts ?? []), { due: "", amount: "" }] })}>Add Part</button>
                </div>
              ) : null}
              {form.lines.length > 1 ? (
                <button type="button" className="justify-self-end text-[13px] text-[#D03020]" onClick={() => setForm((f) => ({ ...f, lines: f.lines.filter((_, j) => j !== i) }))}>Remove</button>
              ) : null}
            </div>
          ))}
          <button type="button" className="justify-self-start text-[13px] font-medium text-[#3B5BDB]" onClick={() => setForm((f) => ({ ...f, lines: [...f.lines, blank()] }))}>Add Line</button>

          <div className="grid gap-3 sm:grid-cols-3">
            <label className="grid gap-1">
              <span className="text-[12px] font-medium text-[#55555E]">Agreed</span>
              <input className={input} type="date" aria-label="Agreed" value={form.agreedOn} onChange={(e) => setForm((f) => ({ ...f, agreedOn: e.target.value }))} />
            </label>
            <label className="grid gap-1">
              <span className="text-[12px] font-medium text-[#55555E]">Approved By</span>
              <AppSelect className={input} value={form.approvedBy} aria-label="Approved By" onChange={(e) => setForm((f) => ({ ...f, approvedBy: e.target.value }))}>
                {approvers.map((a) => <option key={a} value={a}>{a}</option>)}
              </AppSelect>
            </label>
            <label className="grid gap-1">
              <span className="flex items-center gap-1 text-[12px] font-medium text-[#55555E]">Renter Note <HelpTip label="Renter Note" help="What we may tell the renter about this deal." /></span>
              <input className={input} aria-label="Renter Note" value={form.renterNote ?? ""} onChange={(e) => setForm((f) => ({ ...f, renterNote: e.target.value }))} />
            </label>
          </div>
          <label className="grid gap-1">
            <span className="text-[12px] font-medium text-[#55555E]">Reason</span>
            <input className={input} aria-label="Reason" value={form.reason ?? ""} onChange={(e) => setForm((f) => ({ ...f, reason: e.target.value }))} />
          </label>

          <div className="grid gap-2" data-testid="deal-preview">
            <span className="text-[12px] font-medium text-[#55555E]">Preview</span>
            {preview?.problems.length ? <ul className="list-disc pl-5 text-[#D03020]">{preview.problems.map((p) => <li key={p}>{p}</li>)}</ul> : null}
            {preview && !preview.problems.length ? (
              <>
                <table className="w-full text-[13px]">
                  <thead><tr className="text-left text-[#55555E]"><th className="py-1">Date</th><th>Item</th><th className="text-right">Before</th><th className="text-right">After</th></tr></thead>
                  <tbody>
                    {preview.rows.length ? preview.rows.map((r, k) => (
                      <tr key={k} className="border-t border-border"><td className="py-1">{dealDateLabel(r.date)}</td><td>{r.item}</td><td className="text-right tabular-nums">{r.before}</td><td className="text-right tabular-nums">{r.after}</td></tr>
                    )) : <tr><td colSpan={4} className="py-1 text-[#55555E]">No change to the schedule.</td></tr>}
                  </tbody>
                </table>
                <div className="flex flex-wrap gap-x-5 gap-y-1">
                  <span>Owes <strong className="tabular-nums">{usd(preview.owesBefore)}</strong> to <strong className="tabular-nums">{usd(preview.owesAfter)}</strong></span>
                  <span>Next Due <strong>{preview.nextAfter ? usd(preview.nextAfter.amount) + " on " + dealDateLabel(preview.nextAfter.date) : "None"}</strong></span>
                </div>
                {preview.warnings.length ? <ul className="list-disc pl-5 text-[#B45309]">{preview.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
              </>
            ) : null}
          </div>
        </div>
        <DialogFooter>
          <button type="button" className="rounded-lg border border-border bg-white px-4 py-2 text-sm" onClick={() => onOpenChange(false)}>Cancel</button>
          <button type="button" disabled={!canSave} className="rounded-lg bg-[#111114] px-4 py-2 text-sm font-medium text-white disabled:opacity-40" onClick={() => void save()}>Save</button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
