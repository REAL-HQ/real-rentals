import { useCallback, useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { FileCheck2 } from "lucide-react";
import { clearInsuranceCardPending, getInsuranceCardPending, markInsuranceCardPending } from "@/lib/insurance-card-pending.functions";
import { CARD_PENDING_CLEARED_LABEL, CARD_PENDING_LABEL, CARD_PENDING_NOTE_MAX, CARD_PENDING_TITLE, PICKUP_PENDING_LABEL, reservedStageTag, type CardPending } from "@/lib/insurance-card-pending";
import { fmtDate } from "@/lib/date-format";

/** Same event the Insurance Reminder banner uses: any change here refreshes every ID Card Pending chip on screen. */
export const CARD_PENDING_CHANGED_EVENT = "real:card-pending-changed";

/**
 * The small "ID Card Pending" chip. Staff only: the renter's card is already on
 * file and counts; this says a corrected card is still coming.
 */
export function CardPendingChip({ note, className }: { note?: string | null; className?: string }) {
  return (
    <span
      data-testid="card-pending-chip"
      title={note ? `${CARD_PENDING_TITLE}: ${note}` : CARD_PENDING_TITLE}
      className={`inline-flex shrink-0 cursor-default items-center whitespace-nowrap rounded-full bg-[#FFF4CC] px-2 py-0.5 text-[11px] font-medium leading-none text-[#7A5B00] ${className ?? ""}`}
    >
      {CARD_PENDING_LABEL}
    </span>
  );
}

/** "Pickup Pending": a confirmed reservation waiting for the renter to pick up. Staff only. */
export function PickupPendingChip({ className }: { className?: string }) {
  return (
    <span
      data-testid="pickup-pending-chip"
      title="Reserved and waiting for pickup"
      className={`inline-flex shrink-0 cursor-default items-center whitespace-nowrap rounded-full bg-[#E6F0FB] px-2 py-0.5 text-[11px] font-medium leading-none text-[#1F4E86] ${className ?? ""}`}
    >
      {PICKUP_PENDING_LABEL}
    </span>
  );
}

/** The one process tag for a Reserved row: ID Card Pending, then Pickup Pending. */
export function ReservedStageChip({ status, cardPending, className }: { status: string | null | undefined; cardPending: { note: string | null } | null | undefined; className?: string }) {
  const tag = reservedStageTag({ status, cardPending: !!cardPending });
  if (tag === "id_card_pending") return <CardPendingChip note={cardPending?.note} className={className} />;
  if (tag === "pickup_pending") return <PickupPendingChip className={className} />;
  return null;
}

function useCardPending(applicationId: string | null | undefined) {
  const load = useServerFn(getInsuranceCardPending);
  const [state, setState] = useState<{ pending: CardPending | null; hasCard: boolean; loaded: boolean }>({ pending: null, hasCard: false, loaded: false });
  const refresh = useCallback(() => {
    if (!applicationId) return;
    load({ data: { applicationId } })
      .then((r) => setState({ pending: r.pending, hasCard: r.hasCard, loaded: true }))
      .catch(() => setState({ pending: null, hasCard: false, loaded: true }));
  }, [applicationId, load]);
  useEffect(() => {
    setState({ pending: null, hasCard: false, loaded: false });
    refresh();
    window.addEventListener(CARD_PENDING_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(CARD_PENDING_CHANGED_EVENT, refresh);
  }, [refresh]);
  return { ...state, refresh };
}

/** Self-loading chip for a profile or booking header. Renders nothing when no flag is in force. */
export function CardPendingBadge({ applicationId }: { applicationId: string | null | undefined }) {
  const { pending } = useCardPending(applicationId);
  return pending ? <CardPendingChip note={pending.note} /> : null;
}

/**
 * Booking header: same process tag as the Reserved row. Before the flag has
 * loaded it shows nothing, so Pickup Pending never flashes over ID Card Pending.
 */
export function ReservedStageBadge({ applicationId, status }: { applicationId: string | null | undefined; status: string | null | undefined }) {
  const { pending, loaded } = useCardPending(applicationId);
  if (applicationId && !loaded) return null;
  return <ReservedStageChip status={status} cardPending={pending} />;
}

/**
 * Documents tab, above the card: mark that an updated card is still coming,
 * with an optional short note. It clears itself when a newer card is filed, or
 * by hand. Never verifies insurance or messages anyone.
 */
export function InsuranceCardPendingCard({ applicationId }: { applicationId: string }) {
  const mark = useServerFn(markInsuranceCardPending);
  const clear = useServerFn(clearInsuranceCardPending);
  const { pending, hasCard, loaded, refresh } = useCardPending(applicationId);
  const [checked, setChecked] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const changed = () => {
    refresh();
    window.dispatchEvent(new Event(CARD_PENDING_CHANGED_EVENT));
  };
  const save = async () => {
    setBusy(true);
    try {
      await mark({ data: { applicationId, note: note.trim() || undefined } });
      toast.success(CARD_PENDING_TITLE);
      setChecked(false);
      setNote("");
      changed();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Save");
    } finally {
      setBusy(false);
    }
  };
  const onClear = async () => {
    setBusy(true);
    try {
      await clear({ data: { applicationId } });
      toast.success(CARD_PENDING_CLEARED_LABEL);
      changed();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could Not Clear");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-xl border border-border bg-white" data-testid="insurance-card-pending">
      <div className="flex items-center gap-2 border-b border-border px-4 py-3">
        <FileCheck2 className="h-4 w-4 text-muted-foreground" />
        <div className="text-sm font-semibold">Insurance Card</div>
        {pending ? <CardPendingChip note={pending.note} className="ml-2" /> : null}
      </div>
      <div className="space-y-2 p-4">
        {!loaded ? (
          <p className="text-[12px] text-[#55555E]">Loading</p>
        ) : pending ? (
          <>
            <p className="text-[12px] text-[#55555E]" data-testid="card-pending-detail">
              {pending.note ? `${pending.note} · ` : ""}
              {pending.at ? fmtDate(pending.at) : ""}
              {pending.byEmail ? ` · ${pending.byEmail}` : ""}
            </p>
            <p className="text-[11px] text-muted-foreground">Clears itself when the new card is filed.</p>
            <button type="button" disabled={busy} className="text-xs font-medium text-[#55555E] hover:underline disabled:opacity-50" onClick={() => void onClear()}>
              {busy ? "Saving…" : "Clear"}
            </button>
          </>
        ) : !hasCard ? (
          <p className="text-[12px] text-[#55555E]">Upload the card first. Then you can mark that an updated one is coming.</p>
        ) : (
          <>
            <label className="flex items-center gap-2 text-sm text-[#111114]">
              <input type="checkbox" className="h-4 w-4" checked={checked} onChange={(e) => setChecked(e.target.checked)} data-testid="card-pending-toggle" />
              {CARD_PENDING_TITLE}
            </label>
            {checked ? (
              <div className="flex flex-wrap items-center gap-2">
                <input
                  className="min-w-0 flex-1 rounded-lg border border-border bg-white px-3 py-2 text-sm"
                  placeholder="Note (Optional)"
                  maxLength={CARD_PENDING_NOTE_MAX}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  data-testid="card-pending-note"
                />
                <button type="button" disabled={busy} onClick={() => void save()} className="h-9 rounded-lg bg-[#D03020] px-3 text-sm font-semibold text-white hover:bg-[#B5281A] disabled:opacity-50" data-testid="card-pending-save">
                  Save
                </button>
              </div>
            ) : (
              <p className="text-[12px] text-[#55555E]">The card on file counts. This tells the team a corrected one is still coming.</p>
            )}
          </>
        )}
      </div>
    </div>
  );
}
