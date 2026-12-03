import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Clock, Loader2 } from "lucide-react";
import { Modal } from "@/components/admin/BookingModal";
import { approveLatePickup, getLatePickupReview, keepLatePickup } from "@/lib/late-pickup.functions";

type Review = { status: "review" | "released" | "kept"; detail: string | null } | null;

/**
 * Late Pickup Review on a Reserved booking. The 5-minute job only flags it; a Manager or Owner
 * decides. Approve Release cancels the reservation, frees the car and keeps the Reservation Fee;
 * the renter text goes only when "Text Renter" is ticked. Keep Reservation changes nothing.
 */
export function LatePickupReviewPanel({ rentalId, canManage, onDecided }: { rentalId: string; canManage: boolean; onDecided: () => void }) {
  const read = useServerFn(getLatePickupReview);
  const approve = useServerFn(approveLatePickup);
  const keep = useServerFn(keepLatePickup);
  const [review, setReview] = useState<Review>(null);
  const [confirming, setConfirming] = useState(false);
  const [notify, setNotify] = useState(false);
  const [busy, setBusy] = useState<"approve" | "keep" | null>(null);

  const load = useCallback(async () => {
    try {
      const r = await read({ data: { rentalId } });
      setReview((r?.review as Review) ?? null);
    } catch {
      setReview(null);
    }
  }, [read, rentalId]);
  useEffect(() => { void load(); }, [load]);

  if (!review || review.status !== "review") return null;

  const doKeep = async () => {
    setBusy("keep");
    try {
      await keep({ data: { rentalId } });
      toast.success("Reservation Kept");
      await load();
      onDecided();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not keep the reservation.");
    } finally {
      setBusy(null);
    }
  };
  const doApprove = async () => {
    setBusy("approve");
    try {
      await approve({ data: { rentalId, notifyRenter: notify } });
      toast.success("Reservation Released");
      setConfirming(false);
      await load();
      onDecided();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not release the reservation.");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-lg border border-[#F2D19A] bg-[#FFF8EC] p-3 mb-3" data-testid="late-pickup-review">
      <div className="flex items-center gap-2 text-[13px] font-semibold text-[#8A5A00]">
        <Clock className="w-4 h-4" strokeWidth={1.75} />
        Late Pickup Review
      </div>
      <p className="mt-1 text-[13px] text-[#55555E]">
        30+ minutes past pickup with no checklist started{review.detail ? ` (${review.detail})` : ""}. Nothing has been released and the renter has not been texted.
      </p>
      {canManage ? (
        <div className="mt-2 flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="late-pickup-keep"
            disabled={busy !== null}
            onClick={doKeep}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-[13px] text-[#111114] hover:border-[#D7D7DC] disabled:opacity-40"
          >
            {busy === "keep" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Keep Reservation
          </button>
          <button
            type="button"
            data-testid="late-pickup-approve"
            disabled={busy !== null}
            onClick={() => setConfirming(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#D03020] bg-[#D03020] px-3 py-2 text-[13px] text-white hover:bg-[#B52A1C] disabled:opacity-40"
          >
            Approve Release
          </button>
        </div>
      ) : (
        <p className="mt-2 text-[12px] text-[#6B6B75]">A Manager or Admin decides this review.</p>
      )}
      {confirming && (
        <Modal title="Approve Release" onClose={() => setConfirming(false)} testId="late-pickup-approve-modal">
          <p className="text-[14px] text-[#333]">
            This cancels the reservation, puts the car back to Available and keeps the Reservation Fee. Check with the field rep first.
          </p>
          <label className="mt-3 flex items-center gap-2 text-[13px] text-[#111114]">
            <input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} data-testid="late-pickup-notify" />
            Text Renter
          </label>
          <div className="mt-4 flex justify-end gap-2">
            <button type="button" onClick={() => setConfirming(false)} className="rounded-lg border border-[#EDEDF0] bg-white px-3 py-2 text-[13px]">Cancel</button>
            <button
              type="button"
              data-testid="late-pickup-approve-confirm"
              disabled={busy !== null}
              onClick={doApprove}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#D03020] bg-[#D03020] px-3 py-2 text-[13px] text-white disabled:opacity-40"
            >
              {busy === "approve" && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Release
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}
