import { useAdminSearchState } from "@/lib/use-admin-search-state";
import { useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { AppSelect } from "@/components/ui/app-select";
import { FileUploader } from "@/components/FileUploader";
import { VehicleCombobox } from "@/components/admin/VehicleCombobox";
import { VehicleStaffPhoto } from "./VehicleStaffPhoto";
import { supabase } from "@/integrations/supabase/client";
import { getClaimPhotoUpload, listVehicleClaims, saveVehicleClaim, type ClaimsResult } from "@/lib/vehicle-claims.functions";
import { CLAIM_PHOTO_BUCKET, CLAIM_PHOTO_LIMIT, CLAIM_STATUSES, claimTotals, type ClaimStatus } from "@/lib/vehicle-claims";
import { ClaimsList, claimDate as dateText, claimMoney as money } from "@/components/claims/ClaimsList";
import { etToday } from "@/lib/money-rules";
import { DatePickerInput } from "@/components/ui/date-picker-input";

type Claim = ClaimsResult["claims"][number];

type Draft = { id: string | null; vehicleId: string | null; rentalId: string; title: string; status: ClaimStatus; amountClaimed: string; amountApproved: string; amountPaid: string; openedOn: string; notes: string; photoPaths: string[]; decidedOn: string | null; paidOn: string | null; closedOn: string | null };
const blank = (): Draft => ({ id: null, vehicleId: null, rentalId: "", title: "", status: "open", amountClaimed: "", amountApproved: "", amountPaid: "", openedOn: etToday(), notes: "", photoPaths: [], decidedOn: null, paidOn: null, closedOn: null });
const fromClaim = (c: Claim): Draft => ({ id: c.id, vehicleId: c.vehicleId, rentalId: c.rentalId ?? "", title: c.title, status: c.status, amountClaimed: String(c.amountClaimed), amountApproved: c.amountApproved == null ? "" : String(c.amountApproved), amountPaid: c.amountPaid == null ? "" : String(c.amountPaid), openedOn: c.openedOn, notes: c.notes ?? "", photoPaths: c.photoPaths, decidedOn: c.decidedOn, paidOn: c.paidOn, closedOn: c.closedOn });
const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));

/** Issues > Claims (Dolmar t993u). Staff log and track damage or incident claims per vehicle and rental. */
export function ClaimsPanel() {
  const qc = useQueryClient();
  const list = useServerFn(listVehicleClaims);
  const save = useServerFn(saveVehicleClaim);
  const uploadSlot = useServerFn(getClaimPhotoUpload);
  const q = useQuery({ queryKey: ["vehicle-claims"], queryFn: () => list(), staleTime: 30_000 });
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useAdminSearchState<"all" | ClaimStatus>("cfilter", "all");
  const d = q.data;
  const byId = new Map((d?.vehicles ?? []).map((v) => [v.id, v]));
  const claims = (d?.claims ?? []).filter((c) => filter === "all" || c.status === filter);
  const totals = claimTotals(d?.claims ?? []);

  async function addPhotos(files: File[]) {
    if (!draft?.vehicleId || !files.length) return;
    setBusy(true);
    try {
      const added: string[] = [];
      for (const file of files.slice(0, CLAIM_PHOTO_LIMIT - draft.photoPaths.length)) {
        const slot = await uploadSlot({ data: { vehicleId: draft.vehicleId, fileName: file.name } });
        const up = await supabase.storage.from(CLAIM_PHOTO_BUCKET).uploadToSignedUrl(slot.path, slot.token, file);
        if (up.error) throw new Error(up.error.message);
        added.push(slot.path);
      }
      setDraft((x) => (x ? { ...x, photoPaths: [...x.photoPaths, ...added] } : x));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Photo Upload Failed");
    } finally { setBusy(false); }
  }

  async function submit() {
    if (!draft?.vehicleId || !draft.title.trim()) { toast.error("Vehicle And Title Are Required"); return; }
    setBusy(true);
    try {
      await save({ data: {
        id: draft.id, vehicleId: draft.vehicleId, rentalId: draft.rentalId || null, title: draft.title, status: draft.status,
        amountClaimed: Number(draft.amountClaimed || 0), amountApproved: numOrNull(draft.amountApproved), amountPaid: numOrNull(draft.amountPaid),
        openedOn: draft.openedOn, decidedOn: draft.decidedOn, paidOn: draft.paidOn, closedOn: draft.status === "closed" ? draft.closedOn : null, notes: draft.notes || null, photoPaths: draft.photoPaths,
      } });
      toast.success("Claim Saved");
      setDraft(null);
      await qc.invalidateQueries({ queryKey: ["vehicle-claims"] });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Claim Not Saved");
    } finally { setBusy(false); }
  }

  const rentals = (d?.rentals ?? []).filter((r) => r.vehicleId === draft?.vehicleId);
  const field = "h-9 w-full rounded-lg border border-border bg-white px-3 text-[13px]";
  return (
    <section className="space-y-3" data-testid="claims-panel">
      {d && !d.available ? (
        <p className="rounded-xl border border-border bg-white p-6 text-center text-sm text-[#55555E]" data-testid="claims-off">Claims Turn On Soon</p>
      ) : null}
      {q.isError ? <p className="text-sm text-[#D03020]">Could Not Load Claims.</p> : null}
      {d?.available ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <AppSelect aria-label="Claim Status" value={filter} onChange={(e) => setFilter(e.target.value as never)} className="h-9 w-40">
              <option value="all">All Statuses</option>
              {CLAIM_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </AppSelect>
            <span className="text-[12.5px] text-muted-foreground">{totals.open} Open · {money(totals.claimed)} Claimed · {money(totals.paid)} Paid</span>
            <button type="button" onClick={() => setDraft(blank())} className="ml-auto inline-flex h-9 items-center rounded-lg bg-[#111114] px-3 text-[13px] font-medium text-white">New Claim</button>
          </div>
          {draft ? (
            <div className="grid gap-3 rounded-xl border border-border bg-white p-4 sm:grid-cols-2" data-testid="claim-form">
              <label className="space-y-1 text-[12px] text-muted-foreground sm:col-span-2">Vehicle
                <VehicleCombobox vehicles={d.vehicles} value={draft.vehicleId} onChange={(id) => setDraft({ ...draft, vehicleId: id, rentalId: "" })} allowNone={false} placeholder="Select Vehicle" aria-label="Vehicle" />
              </label>
              <label className="space-y-1 text-[12px] text-muted-foreground">Title
                <input className={field} value={draft.title} maxLength={120} onChange={(e) => setDraft({ ...draft, title: e.target.value })} placeholder="Rear Bumper Damage" />
              </label>
              <label className="space-y-1 text-[12px] text-muted-foreground">Rental
                <AppSelect aria-label="Rental" value={draft.rentalId} onChange={(e) => setDraft({ ...draft, rentalId: e.target.value })} className="h-9 w-full">
                  <option value="">No Rental</option>
                  {rentals.map((r) => <option key={r.id} value={r.id}>{dateText(r.startDate)} – {r.endDate ? dateText(r.endDate) : "Now"}</option>)}
                </AppSelect>
              </label>
              <label className="space-y-1 text-[12px] text-muted-foreground">Status
                <AppSelect aria-label="Status" value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as ClaimStatus })} className="h-9 w-full">
                  {CLAIM_STATUSES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </AppSelect>
              </label>
              <label className="space-y-1 text-[12px] text-muted-foreground">Opened
                <DatePickerInput type="date" className={field} value={draft.openedOn} onChange={(e) => setDraft({ ...draft, openedOn: e.target.value })} />
              </label>
              <label className="space-y-1 text-[12px] text-muted-foreground">Claimed
                <input inputMode="decimal" className={field} value={draft.amountClaimed} onChange={(e) => setDraft({ ...draft, amountClaimed: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="0.00" />
              </label>
              <label className="space-y-1 text-[12px] text-muted-foreground">Approved
                <input inputMode="decimal" className={field} value={draft.amountApproved} onChange={(e) => setDraft({ ...draft, amountApproved: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="0.00" />
              </label>
              <label className="space-y-1 text-[12px] text-muted-foreground">Paid
                <input inputMode="decimal" className={field} value={draft.amountPaid} onChange={(e) => setDraft({ ...draft, amountPaid: e.target.value.replace(/[^0-9.]/g, "") })} placeholder="0.00" />
              </label>
              <label className="space-y-1 text-[12px] text-muted-foreground sm:col-span-2">Notes
                <textarea className="min-h-[72px] w-full rounded-lg border border-border bg-white px-3 py-2 text-[13px]" maxLength={4000} value={draft.notes} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} />
              </label>
              <div className="space-y-1 text-[12px] text-muted-foreground sm:col-span-2">Photos ({draft.photoPaths.length} of {CLAIM_PHOTO_LIMIT})
                <FileUploader variant="inline" accept="image/*" multiple camera maxFiles={CLAIM_PHOTO_LIMIT - draft.photoPaths.length} disabled={!draft.vehicleId || busy || draft.photoPaths.length >= CLAIM_PHOTO_LIMIT} busy={busy} label="Add Photos" context="claim photos" onFiles={(files) => addPhotos(files)} />
              </div>
              <div className="flex gap-2 sm:col-span-2">
                <button type="button" disabled={busy} onClick={() => void submit()} className="inline-flex h-9 items-center rounded-lg bg-[#111114] px-3 text-[13px] font-medium text-white disabled:opacity-50">Save Claim</button>
                <button type="button" onClick={() => setDraft(null)} className="inline-flex h-9 items-center rounded-lg border border-border bg-white px-3 text-[13px]">Cancel</button>
              </div>
            </div>
          ) : null}
          <ClaimsList claims={claims} vehicleById={byId} onEdit={(c) => setDraft(fromClaim(c))} renderPhoto={(id, name) => <VehicleStaffPhoto path={byId.get(id)?.photoPath ?? null} name={name} className="h-full w-full object-cover" />} />
        </>
      ) : null}
    </section>
  );
}

