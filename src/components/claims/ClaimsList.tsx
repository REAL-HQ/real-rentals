import type * as React from "react";
import type { ClaimsResult } from "@/lib/vehicle-claims.functions";
import { CLAIM_STATUS_LABEL, type ClaimStatus } from "@/lib/vehicle-claims";
import { formatEarnings, formatEarningsDate } from "@/lib/earnings-hub";
import { Thumbnail } from "@/components/Thumbnail";

type Claim = ClaimsResult["claims"][number];
export const claimMoney = (v: number | null) => (v == null ? "None" : formatEarnings(Math.round(v * 100), v % 1 !== 0));
export const claimDate = (v: string | null) => (v ? formatEarningsDate(v) : "None");
export const CLAIM_TONE: Record<ClaimStatus, string> = {
  open: "border-[#FBD5B5] bg-[#FFF4EA] text-[#B45309]",
  in_review: "border-[#C7D7FE] bg-[#EEF2FF] text-[#3730A3]",
  approved: "border-[#BBE5C8] bg-[#ECF8F0] text-[#1E7B3C]",
  paid: "border-[#BBE5C8] bg-[#1E7B3C] text-white",
  closed: "border-[#E4E4E8] bg-[#F6F6F8] text-[#55555E]",
};

/** Shared by staff and the owner portal. Owners get no onEdit, so it is read only. */
export function ClaimsList({ claims, vehicleById, onEdit, renderPhoto }: {
  claims: Claim[];
  vehicleById: Map<string, ClaimsResult["vehicles"][number]>;
  onEdit?: (c: Claim) => void;
  renderPhoto: (vehicleId: string, name: string) => React.ReactNode;
}) {
  if (!claims.length) return <p className="rounded-xl border border-border bg-white p-6 text-center text-sm text-[#55555E]">No Claims Yet</p>;
  return (
    <div className="space-y-2" data-testid="claims-list">
      {claims.map((c) => {
        const v = vehicleById.get(c.vehicleId);
        const name = [v?.year, v?.make, v?.model].filter(Boolean).join(" ");
        return (
          <div key={c.id} className="rounded-xl border border-border bg-white p-3" data-testid="claim-row">
            <div className="flex flex-wrap items-start gap-3">
              <span className="h-10 w-14 shrink-0 overflow-hidden rounded bg-[#F1F1F4]">{renderPhoto(c.vehicleId, name)}</span>
              <div className="min-w-0 flex-1 basis-40">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold">{c.title}</span>
                  <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11.5px] font-medium ${CLAIM_TONE[c.status]}`}>{CLAIM_STATUS_LABEL[c.status]}</span>
                </div>
                <div className="text-[12px] text-muted-foreground">{v?.license_plate || "No Plate"}{v?.vinLast6 ? ` · VIN ${v.vinLast6}` : ""} · Opened {claimDate(c.openedOn)}</div>
              </div>
              <div className="order-last grid basis-full grid-cols-3 gap-3 text-[12px] sm:order-none sm:basis-auto sm:text-right">
                <div><div className="text-muted-foreground">Claimed</div><div className="font-semibold tabular-nums">{claimMoney(c.amountClaimed)}</div></div>
                <div><div className="text-muted-foreground">Approved</div><div className="font-semibold tabular-nums">{claimMoney(c.amountApproved)}</div></div>
                <div><div className="text-muted-foreground">Paid</div><div className="font-semibold tabular-nums">{claimMoney(c.amountPaid)}</div></div>
              </div>
              {onEdit ? <button type="button" onClick={() => onEdit(c)} className="h-8 rounded-lg border border-border bg-white px-3 text-[12.5px]">Edit</button> : null}
            </div>
            {c.notes ? <p className="mt-2 whitespace-pre-wrap text-[12.5px] text-[#55555E]">{c.notes}</p> : null}
            {c.photoUrls.length ? (
              <div className="mt-2 flex flex-wrap gap-2">{c.photoUrls.map((u, i) => <a key={u} href={u} target="_blank" rel="noreferrer"><Thumbnail src={u} alt={`Claim Photo ${i + 1}`} size="sm" loading="lazy" /></a>)}</div>
            ) : null}
            {c.decidedOn || c.paidOn || c.closedOn ? (
              <div className="mt-2 text-[11.5px] text-muted-foreground">{[c.decidedOn && `Decided ${claimDate(c.decidedOn)}`, c.paidOn && `Paid ${claimDate(c.paidOn)}`, c.closedOn && `Closed ${claimDate(c.closedOn)}`].filter(Boolean).join(" · ")}</div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
