import { useEffect, useMemo, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { ModalBody, ModalHeader, ModalShell } from "@/components/admin/modal";
import { VehicleCell } from "@/components/admin/VehicleCell";
import { stepPhotoIndex } from "@/components/admin/owner-vehicle-photos";
import { resolvePhotoUrl } from "@/lib/photoUrl";
import type { PartnerExpenseView, PartnerPortalVehicle } from "@/lib/partner-portal";

export type ReceiptExpense = PartnerExpenseView & { vehicleLabel: string };

function money(n: number) {
  return `$${Number(n ?? 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function fmtDate(d: string | null | undefined) {
  if (!d) return "Not Set";
  const dt = new Date(`${d.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(dt.getTime()) ? d : dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "America/New_York" });
}

function monthTitle(month: string) {
  const [y, mo] = month.split("-").map(Number);
  if (!y || !mo) return "This Month";
  return new Date(Date.UTC(y, mo - 1, 15)).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
}

function isReceiptImage(url: string | undefined, mime?: string | null) {
  if (mime?.startsWith("image/")) return true;
  return /\.(png|jpe?g|gif|webp|svg)(\?|$)/i.test(url ?? "");
}

/**
 * Three panels for one car's expenses: the vehicle, the receipt in view, and
 * every invoice for that car. Left and right arrows (and the buttons) move
 * between receipts. Clicking the image opens it larger. Esc closes the
 * enlargement first.
 */
export function ExpenseReceiptsModal({
  vehicle,
  expenses,
  initialId,
  receiptUrls,
  onClose,
}: {
  vehicle: PartnerPortalVehicle | null;
  expenses: ReceiptExpense[];
  initialId: string;
  receiptUrls: Record<string, string>;
  onClose: () => void;
}) {
  const receipts = useMemo(
    () => expenses.filter((e) => Boolean(receiptUrls[e.id] || e.previewUrl)),
    [expenses, receiptUrls],
  );
  const [selectedId, setSelectedId] = useState(initialId);
  const [zoom, setZoom] = useState(false);
  const current = expenses.find((e) => e.id === selectedId) ?? expenses[0] ?? null;
  const receiptIndex = receipts.findIndex((e) => e.id === current?.id);
  const url = current ? receiptUrls[current.id] || current.previewUrl || "" : "";
  const image = Boolean(url) && isReceiptImage(url);
  const month = (current?.date ?? "").slice(0, 7);
  const monthItems = expenses.filter((e) => e.date.slice(0, 7) === month);
  const monthTotal = monthItems.reduce((sum, e) => sum + e.amount, 0);
  const multiple = receipts.length > 1;
  const counter = receiptIndex >= 0 ? `${receiptIndex + 1} / ${receipts.length}` : "";

  function go(delta: number) {
    const from = receiptIndex >= 0 ? receiptIndex : 0;
    const next = stepPhotoIndex(from, receipts.length, delta);
    if (next == null) return;
    const row = receipts[next];
    if (!row) return;
    setSelectedId(row.id);
    setZoom(false);
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const typing = !!target && (target.isContentEditable || !!target.closest("input, textarea, select"));
      if (event.key === "Escape" && zoom) {
        event.preventDefault();
        event.stopPropagation();
        setZoom(false);
        return;
      }
      if (typing) return;
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        go(-1);
      } else if (event.key === "ArrowRight") {
        event.preventDefault();
        go(1);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const photo = resolvePhotoUrl(vehicle?.photoPath ?? null);
  const title = vehicle ? [vehicle.year, vehicle.make, vehicle.model].filter(Boolean).join(" ") || vehicle.label : current?.vehicleLabel || "Vehicle";

  return (
    <>
      <ModalShell onClose={onClose} size="workspace" label="Vehicle Receipts" z="z-50">
        <ModalHeader title="Vehicle Receipts" subtitle={title} onClose={onClose} />
        <ModalBody className="!space-y-0">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[240px_minmax(0,1fr)_280px]" data-testid="expense-receipts-modal">
            <section className="rounded-xl bg-soft p-4" data-testid="expense-receipts-vehicle">
              <div className="text-[11px] font-semibold tracking-wider text-muted-foreground">Vehicle</div>
              <div className="mt-3">
                <VehicleCell
                  size="lg"
                  photoUrl={photo}
                  vehicle={{
                    year: vehicle?.year,
                    make: vehicle?.make,
                    model: vehicle?.model,
                    label: title,
                    plate: vehicle?.plate,
                    vin: vehicle?.vin,
                  }}
                />
              </div>
              <dl className="mt-4 space-y-2 text-sm">
                <Detail label="Color" value={vehicle?.color || "Not Set"} />
                <Detail label="Status" value={vehicle?.statusLabel || "Not Set"} />
                <Detail label="Weekly Rate" value={vehicle?.weeklyRate ? `${money(vehicle.weeklyRate)} / Week` : "Not Set"} />
              </dl>
            </section>

            <section className="rounded-xl bg-soft p-4" data-testid="expense-receipts-viewer">
              <div className="flex items-center justify-between gap-2">
                <div className="text-[11px] font-semibold tracking-wider text-muted-foreground">Receipt</div>
                {multiple && counter ? (
                  <div className="text-xs tabular-nums text-muted-foreground">{counter}</div>
                ) : null}
              </div>
              <div className="relative mt-3">
                {multiple ? (
                  <>
                    <button type="button" aria-label="Previous Receipt" data-testid="receipt-prev" onClick={() => go(-1)} className="absolute left-2 top-1/2 z-10 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-white text-foreground shadow-sm">
                      <ChevronLeft className="h-5 w-5" />
                    </button>
                    <button type="button" aria-label="Next Receipt" data-testid="receipt-next" onClick={() => go(1)} className="absolute right-2 top-1/2 z-10 grid h-9 w-9 -translate-y-1/2 place-items-center rounded-full bg-white text-foreground shadow-sm">
                      <ChevronRight className="h-5 w-5" />
                    </button>
                  </>
                ) : null}
                {image ? (
                  <button type="button" onClick={() => setZoom(true)} className="block w-full cursor-zoom-in overflow-hidden rounded-lg bg-white" data-testid="expense-receipt-image" aria-label="Enlarge Receipt">
                    <img src={url} alt={current ? `${current.label} receipt` : "Receipt"} className="max-h-[360px] w-full object-contain" />
                  </button>
                ) : url ? (
                  <a href={url} target="_blank" rel="noopener noreferrer" className="flex h-48 items-center justify-center rounded-lg bg-white text-sm text-real-red underline">Open Receipt</a>
                ) : (
                  <div className="flex h-48 items-center justify-center rounded-lg bg-white text-sm text-muted-foreground">No Receipt On File</div>
                )}
              </div>
              {current ? (
                <dl className="mt-4 grid grid-cols-3 gap-3 text-sm">
                  <Detail label="Date" value={fmtDate(current.date)} />
                  <Detail label="Category" value={current.label} />
                  <Detail label="Amount" value={money(current.amount)} />
                </dl>
              ) : (
                <p className="mt-4 text-sm text-muted-foreground">No expenses for this vehicle.</p>
              )}
            </section>

            <section className="rounded-xl bg-soft p-4" data-testid="expense-receipts-list">
              <div className="text-[11px] font-semibold tracking-wider text-muted-foreground">Invoices</div>
              <ul className="mt-3 max-h-[420px] space-y-1 overflow-y-auto">
                {expenses.map((e) => {
                  const selected = e.id === current?.id;
                  return (
                    <li key={e.id}>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedId(e.id);
                          setZoom(false);
                        }}
                        className={`grid w-full grid-cols-[1fr_auto] gap-2 rounded-lg px-3 py-2 text-left text-sm ${selected ? "bg-white" : "hover:bg-white/70"}`}
                        data-testid="expense-receipt-row"
                      >
                        <span className="min-w-0">
                          <span className="block truncate font-medium">{e.label}</span>
                          <span className="block text-xs text-muted-foreground">{fmtDate(e.date)}</span>
                        </span>
                        <span className="tabular-nums">{money(e.amount)}</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="mt-3 flex items-center justify-between rounded-lg bg-white px-3 py-2 text-sm" data-testid="expense-month-total">
                <span className="text-muted-foreground">{monthTitle(month)} Total</span>
                <span className="font-semibold tabular-nums">{money(monthTotal)}</span>
              </div>
            </section>
          </div>
        </ModalBody>
      </ModalShell>
      {zoom && image ? (
        <div
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/80 p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Enlarged Receipt"
          data-testid="expense-receipt-lightbox"
          onClick={() => setZoom(false)}
        >
          <img src={url} alt={current ? `${current.label} receipt` : "Receipt"} className="max-h-[90vh] max-w-5xl object-contain" onClick={(e) => e.stopPropagation()} />
        </div>
      ) : null}
    </>
  );
}

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <dt className="text-[11px] tracking-wider text-muted-foreground">{label}</dt>
      <dd className="mt-0.5">{value}</dd>
    </div>
  );
}
